import { defineStore } from 'pinia'
import { ref, computed, watch, nextTick } from 'vue'
import type { CampaignGeoJSON, CampaignParams, GithubSource } from '../types/campaign'
import { fetchCampaignFile, putCampaignFile, fetchLogin, GithubError, type GithubErrorKind } from '../services/githubApi'
import { saveCampaignSource, loadCampaignSource, loadCampaignSchema, findCampaignBySource } from '../utils/campaignIdb'
import { stringifyCampaign } from '../utils/campaignJson'
import { useCampaignStore, sameDefinition } from './campaign'
import { useAppStore } from './app'
import { useLabellingStore } from './labelling'
import { errorMessage } from '../utils/error'
import {
  githubLoginAvailable, hasGithubSession, fetchGithubToken, logoutGithub, githubPopup, loginResultMessage,
  GithubLoginError, type GithubToken,
} from '../services/githubLogin'

/** Why what is open may not be what's on GitHub. */
export interface LoadFailure {
  /** Campaign this is about, or null when nothing could be opened. */
  campaign: string | null
  message: string
  kind: GithubErrorKind
  /** Whether the local copy is shown instead. */
  hasCopy: boolean
  /** When that copy was last in sync; null if unknown. */
  syncedAt: number | null
}

const STORAGE_KEY = 'github-token'

export const useGithubStore = defineStore('github', () => {
  /**
   * Bearer token for GitHub: the app's user token after "Log in with GitHub", or a
   * fine-grained PAT. Empty string = anonymous (public repos, read-only). Requests
   * should go through {@link accessToken}, which renews the app's token in time.
   */
  const token = ref('')

  /** Where `token` came from. */
  const authKind = ref<'app' | 'pat' | null>(null)

  /** When the app's token expires (ms since epoch); 0 = it doesn't. */
  let tokenExpiresAt = 0

  /** Set while a login or install popup is open. */
  const loggingIn = ref(false)

  /** Why the last login didn't work, or a note about it (e.g. an install awaiting approval). */
  const loginError = ref<string | null>(null)

  /** Bumped whenever the repositories the app can reach may have changed. */
  const accessVersion = ref(0)

  /** Account the token belongs to, once verified. */
  const login = ref<string | null>(null)

  /** Where a campaign is synced to. null = no GitHub source loaded. */
  const source = ref<GithubSource | null>(null)

  /**
   * Which campaign `source` belongs to.
   *
   * A file pointer is only meaningful for the campaign it was pulled for, so
   * everything downstream goes through `hasSource`, which requires this to match
   * the active campaign. Without that, switching campaigns would leave the old
   * pointer in place and a push would commit the new campaign into the old file.
   */
  const sourceCampaign = ref<string | null>(null)

  const status = ref<'idle' | 'pulling' | 'pushing'>('idle')
  const error = ref<string | null>(null)
  const lastSyncedAt = ref<number | null>(null)

  /**
   * Campaign revision that matches what's currently in the file on GitHub.
   * Anything past it is local work that hasn't been pushed.
   */
  const syncedRevision = ref(-1)

  /** The campaign's definition as last seen on GitHub, if known. */
  const syncedSchema = ref<CampaignParams | null>(null)

  const failure = ref<LoadFailure | null>(null)

  const campaignStore = useCampaignStore()
  const appStore = useAppStore()

  const isConnected = computed(() => login.value !== null)
  /** Logged in through the GitHub App (rather than with a PAT). */
  const isApp = computed(() => authKind.value === 'app')
  const isBusy = computed(() => status.value !== 'idle')

  /** True only when the pointer belongs to the campaign that's actually open. */
  const hasSource = computed(() =>
    source.value !== null && !campaignStore.readOnly && sourceCampaign.value === campaignStore.schema?.name
  )
  /** Set until the open campaign has been loaded from GitHub successfully. */
  const loadFailure = computed(() =>
    failure.value?.campaign === (campaignStore.schema?.name ?? null) ? failure.value : null
  )
  /** The form, flags or dates were changed here and not pushed, so pushing replaces GitHub's. */
  const hasDefinitionChanges = computed(() =>
    hasSource.value && syncedSchema.value !== null && campaignStore.schema !== null &&
    !sameDefinition(syncedSchema.value, campaignStore.schema)
  )
  const isDirty = computed(() =>
    hasSource.value && campaignStore.revision !== syncedRevision.value
  )
  /** Pushing needs write access; anonymous reads are fine. */
  const canPush = computed(() => hasSource.value && token.value !== '')

  // ── Token persistence ──────────────────────────────────────────────────────

  function loadPersisted(): boolean {
    try {
      const raw = localStorage.getItem(STORAGE_KEY)
      if (raw) { token.value = raw; return true }
    } catch { /* storage unavailable */ }
    return false
  }

  function savePersisted() {
    try { localStorage.setItem(STORAGE_KEY, token.value) } catch { /* quota */ }
  }

  function clearPersisted() {
    try { localStorage.removeItem(STORAGE_KEY) } catch { /* storage unavailable */ }
  }

  function isPersisted(): boolean {
    try { return localStorage.getItem(STORAGE_KEY) !== null } catch { return false }
  }

  /** Verify a PAT and remember the account it belongs to. */
  async function connect(newToken: string, remember: boolean): Promise<void> {
    error.value = null
    const verified = await fetchLogin(newToken).catch((e: unknown) => {
      error.value = errorMessage(e)
      throw e
    })
    if (authKind.value === 'app') void logoutGithub()
    token.value = newToken
    authKind.value = 'pat'
    login.value = verified
    loginError.value = null
    if (remember) savePersisted()
    else clearPersisted()
  }

  function disconnect() {
    if (authKind.value === 'app') void logoutGithub()
    token.value = ''
    authKind.value = null
    tokenExpiresAt = 0
    login.value = null
    clearPersisted()
  }

  // ── GitHub App login ───────────────────────────────────────────────────────

  function applyAppToken(t: GithubToken) {
    token.value = t.access_token
    authKind.value = 'app'
    tokenExpiresAt = t.expires_in != null ? Date.now() + t.expires_in * 1000 : 0
  }

  /** The session ended on the server side (expired, or revoked on GitHub). */
  function appSessionEnded() {
    token.value = ''
    authKind.value = null
    tokenExpiresAt = 0
    login.value = null
    loginError.value = loginResultMessage('no_session')
  }

  let renewing: Promise<void> | null = null

  function renewAppToken(): Promise<void> {
    renewing ??= fetchGithubToken()
      .then(applyAppToken)
      .catch((e: unknown) => {
        if (e instanceof GithubLoginError && e.code === 'no_session') appSessionEnded()
        throw e
      })
      .finally(() => { renewing = null })
    return renewing
  }

  /**
   * The token to send to GitHub, or undefined when anonymous. The app's token is
   * renewed shortly before it expires; if that fails for now, the old one goes and
   * GitHub's answer tells.
   */
  async function accessToken(): Promise<string | undefined> {
    if (authKind.value === 'app' && tokenExpiresAt && Date.now() > tokenExpiresAt - 60_000) {
      await renewAppToken().catch(() => {})
    }
    return token.value || undefined
  }

  let popupAbort: AbortController | null = null

  async function runPopup(kind: 'login' | 'install'): Promise<boolean> {
    popupAbort?.abort()
    const abort = popupAbort = new AbortController()
    loggingIn.value = true
    loginError.value = null
    try {
      await githubPopup(kind, abort.signal)
      await renewAppToken()
      clearPersisted()
      login.value = await fetchLogin(token.value)
      accessVersion.value++
      return true
    } catch (e) {
      if (!(e instanceof GithubLoginError && e.code === 'cancelled')) loginError.value = errorMessage(e)
      return false
    } finally {
      if (popupAbort === abort) {
        popupAbort = null
        loggingIn.value = false
      }
    }
  }

  /** "Log in with GitHub", in a popup. Resolves to whether it worked; `loginError` says why not. */
  const loginWithGithub = () => runPopup('login')

  /** Let the user grant the app more repositories (or accounts), then log in again. */
  const grantAccess = () => runPopup('install')

  function cancelLogin() {
    popupAbort?.abort()
  }

  /**
   * Restore a login at startup: the app's session if there is one, else a
   * persisted PAT. `loginResult` is the `gh_auth` code a login that went through
   * the whole page (no popup) came back with.
   *
   * Only getting the token is awaited, so a campaign link can use it right away;
   * the account name follows in the background, so a stale PAT never delays mount
   * — it just leaves the account unshown and fails at the first real request.
   */
  async function init(loginResult?: string | null): Promise<void> {
    if (loginResult) loginError.value = loginResultMessage(loginResult)
    if (hasGithubSession()) {
      try {
        applyAppToken(await fetchGithubToken())
        fetchLogin(token.value).then(l => { login.value = l }).catch(() => {})
        return
      } catch (e) {
        if (e instanceof GithubLoginError && e.code === 'no_session') loginError.value = loginResultMessage('no_session')
      }
    }
    if (!loadPersisted()) return
    authKind.value = 'pat'
    fetchLogin(token.value)
      .then(l => { login.value = l })
      .catch(() => { login.value = null })
  }

  // ── Sync ───────────────────────────────────────────────────────────────────

  /**
   * Bumped whenever the source is set directly. An in-flight `restoreSource`
   * compares against it and drops its result if anything moved on meanwhile,
   * so a slow IDB read can't overwrite a source that was just pulled.
   */
  let sourceSeq = 0

  /**
   * The running pull or push. Opening another campaign, or starting another
   * operation, supersedes it: its result must no longer touch what is shown.
   */
  let currentOp = 0

  function beginOp(kind: 'pulling' | 'pushing'): number {
    status.value = kind
    error.value = null
    return ++currentOp
  }

  function endOp(op: number) {
    if (op === currentOp) status.value = 'idle'
  }

  function remember(src: GithubSource, campaignName: string, schema: CampaignParams) {
    saveCampaignSource(campaignName, { ...src, syncedAt: Date.now(), schema }).catch(() => {})
  }

  function setSource(src: GithubSource, campaignName: string, revision: number, schema: CampaignParams) {
    sourceSeq++
    source.value = src
    sourceCampaign.value = campaignName
    syncedRevision.value = revision
    syncedSchema.value = schema
    lastSyncedAt.value = Date.now()
    failure.value = null
    remember(src, campaignName, schema)
  }

  function parseCampaign(text: string, path: string): CampaignGeoJSON {
    let geojson: CampaignGeoJSON
    try {
      geojson = JSON.parse(text) as CampaignGeoJSON
    } catch {
      throw new GithubError(`${path} is not valid JSON.`, 'other')
    }
    if (geojson?.type !== 'FeatureCollection' || !Array.isArray(geojson.features)) {
      throw new GithubError(`${path} is not a GeoJSON FeatureCollection.`, 'other')
    }
    if (!geojson.campaign) {
      throw new GithubError(`${path} has no top-level "campaign" key — it isn't a campaign file.`, 'other')
    }
    return geojson
  }

  /** The local definition, if it was edited here since the last sync. */
  async function editedSchema(file: CampaignParams, sha: string): Promise<CampaignParams | undefined> {
    const { name } = file
    const isOpen = campaignStore.schema?.name === name && !campaignStore.readOnly
    const local = isOpen ? campaignStore.schema : await loadCampaignSchema(name)
    if (!local || sameDefinition(local, file)) return undefined
    const synced = await loadCampaignSource(name)
    if (!synced) return undefined
    // Without a remembered definition, an unchanged file still tells: any
    // difference to it must have been made here.
    const edited = synced.schema ? !sameDefinition(local, synced.schema) : synced.sha === sha
    return edited ? local : undefined
  }

  /**
   * Fetch the campaign file and load it. Resolves to false if another campaign
   * was opened in the meantime, in which case nothing is changed.
   *
   * By default what was edited here wins over the file, so pulling never
   * destroys unpushed work; `prefer: 'remote'` is the explicit "discard mine" path.
   */
  async function pull(src: GithubSource, opts?: { prefer?: 'local' | 'remote' }): Promise<boolean> {
    const op = beginOp('pulling')
    try {
      const { text, sha } = await fetchCampaignFile(src, await accessToken())
      if (op !== currentOp) return false
      const geojson = parseCampaign(text, src.path)
      const fileSchema: CampaignParams = geojson.campaign
      const keepSchema = opts?.prefer === 'remote'
        ? undefined
        : await editedSchema(fileSchema, sha).catch(() => undefined)
      if (op !== currentOp) return false

      // Claimed before the campaign changes, so the watcher below leaves it alone.
      sourceSeq++
      source.value = { ...src, sha }
      sourceCampaign.value = fileSchema.name
      const { fileRevision } = await campaignStore.loadGeoJSON(geojson, { ...opts, keepSchema })
      if (op !== currentOp) {
        remember({ ...src, sha }, fileSchema.name, fileSchema)
        return false
      }
      // Discarding local labels includes the ones still in the form.
      if (opts?.prefer === 'remote') useLabellingStore().reloadDraft()

      setSource({ ...src, sha }, fileSchema.name, fileRevision, fileSchema)
      return true
    } catch (e) {
      if (op !== currentOp) return false
      error.value = errorMessage(e)
      throw e
    } finally {
      endOp(op)
    }
  }

  /** Re-pull the current source. */
  async function refresh(opts?: { prefer?: 'local' | 'remote' }): Promise<boolean> {
    if (!hasSource.value) throw new Error('No GitHub source configured for this campaign.')
    return pull(source.value!, opts)
  }

  // ── Opening ────────────────────────────────────────────────────────────────
  //
  // Opening a campaign that lives on GitHub always tries GitHub. When that fails
  // the local copy may stand in, but never silently: `loadFailure` says so until
  // a load succeeds.

  function failedWith(e: unknown, hasCopy: boolean): LoadFailure {
    return {
      campaign: campaignStore.schema?.name ?? null,
      message: errorMessage(e),
      kind: e instanceof GithubError ? e.kind : 'other',
      hasCopy,
      syncedAt: hasCopy ? lastSyncedAt.value : null,
    }
  }

  /**
   * Open the campaign a `gh` link points to. `linkSchema` is the definition
   * older links carry along, shown when there is nothing better.
   */
  async function openLink(src: GithubSource, linkSchema?: CampaignParams): Promise<void> {
    try {
      await pull(src)
    } catch (e) {
      const name = await findCampaignBySource(src).catch(() => null)
      if (name && await campaignStore.loadFromIdb(name).catch(() => false)) {
        await restoreSource(name)
        failure.value = failedWith(e, true)
        return
      }
      // Keep the pointer, for retrying and so the URL doesn't lose it.
      sourceSeq++
      source.value = src
      sourceCampaign.value = linkSchema?.name ?? null
      if (linkSchema) campaignStore.loadShared(linkSchema)
      failure.value = failedWith(e, false)
    }
  }

  /** Bring the campaign just opened from local storage up to date, if it has a source. */
  async function checkForUpdates(): Promise<void> {
    const name = campaignStore.schema?.name
    if (!name || campaignStore.readOnly) return
    if (sourceCampaign.value !== name) await restoreSource(name)
    if (!hasSource.value || campaignStore.schema?.name !== name) return
    try {
      await pull(source.value!)
    } catch (e) {
      failure.value = failedWith(e, true)
    }
  }

  /** Try again after a {@link loadFailure}. */
  async function retry(): Promise<void> {
    const failed = loadFailure.value
    if (!failed || !source.value) return
    const labelling = useLabellingStore()
    const { startDate, endDate } = appStore
    // Without a copy, the form and dates hold what came with the link.
    if (!failed.hasCopy) labelling.keepDraftOnLoad(true)
    try {
      const loaded = await pull(source.value)
      await nextTick()
      if (!loaded || failed.hasCopy) return
      appStore.setDateRange(startDate, endDate)
      const draftIsEmpty = !Object.keys(appStore.flags).length && !Object.keys(appStore.sampleMeta).length
      if (draftIsEmpty) labelling.goToFirstOpen()
    } catch (e) {
      failure.value = failedWith(e, failed.hasCopy)
    } finally {
      if (!failed.hasCopy) labelling.keepDraftOnLoad(false)
    }
  }

  /** Commit the current campaign state back to its file. */
  async function push(message?: string): Promise<void> {
    if (!hasSource.value) throw new Error('No GitHub source configured for this campaign.')
    await commit(source.value!, message)
  }

  /** Put a campaign that isn't on GitHub yet into a new file there, and keep it synced with that. */
  async function publish(src: GithubSource, message?: string): Promise<void> {
    await commit(src, message, true)
  }

  async function commit(src: GithubSource, message: string | undefined, isNew = false): Promise<void> {
    if (!token.value) throw new Error('Log in to GitHub to push.')
    if (!campaignStore.schema || campaignStore.readOnly) throw new Error('No campaign to push.')

    const op = beginOp('pushing')
    try {
      // Captured before any request: labelling can continue while they're in
      // flight, and that later work is genuinely unpushed.
      const geojson = campaignStore.exportGeoJSON(appStore.startDate, appStore.endDate)
      const pushedRevision = campaignStore.revision
      const pushedSchema = campaignStore.schema
      const subject = message ?? defaultMessage()
      const text = stringifyCampaign(geojson)
      const pushed = JSON.parse(text) as CampaignGeoJSON

      const bearer = await accessToken() ?? ''
      if (isNew && await fileExists(src, bearer)) {
        throw new GithubError(`${src.path} already exists there. Choose another name, or open that file instead.`, 'other')
      }
      const sha = await putCampaignFile(src, text, subject, bearer)

      await campaignStore.markPushed(pushed)
      if (op === currentOp) setSource({ ...src, sha }, pushedSchema.name, pushedRevision, pushedSchema)
      else remember({ ...src, sha }, pushedSchema.name, pushedSchema)
    } catch (e) {
      if (op === currentOp) {
        error.value = e instanceof GithubError && e.kind === 'conflict'
          ? 'The file changed on GitHub since you last pulled. Pull first, then push again.'
          : errorMessage(e)
      }
      throw e
    } finally {
      endOp(op)
    }
  }

  async function fileExists(src: GithubSource, bearer: string): Promise<boolean> {
    try {
      await fetchCampaignFile(src, bearer)
      return true
    } catch (e) {
      if (e instanceof GithubError && e.kind === 'notfound') return false
      throw e
    }
  }

  /** Commit subject used when the user doesn't write one. */
  function defaultMessage(): string {
    const name = campaignStore.schema?.name ?? 'campaign'
    const total = campaignStore.features.length
    const done = campaignStore.completedCount
    return `Update ${name} labels (${done}/${total} complete)`
  }

  /**
   * Reconnect a campaign to the file it was last pulled from, or drop the
   * pointer when it has none. Nothing has been checked against the remote this
   * session, so the campaign is treated as unpushed rather than claimed in sync.
   */
  function restoreSource(campaignName: string): Promise<void> {
    // The watcher below and whoever opens the campaign both ask for this.
    if (restoring?.name !== campaignName || restoring.seq !== sourceSeq) {
      const seq = ++sourceSeq
      restoring = { name: campaignName, seq, done: readStoredSource(campaignName, seq) }
    }
    return restoring.done
  }

  let restoring: { name: string; seq: number; done: Promise<void> } | null = null

  async function readStoredSource(campaignName: string, seq: number): Promise<void> {
    const stored = await loadCampaignSource(campaignName).catch(() => null)
    // A pull (or another switch) landed while IDB was reading — that wins.
    if (seq !== sourceSeq) return
    restoring = null
    if (campaignStore.schema?.name !== campaignName) return

    const { syncedAt = null, schema = null, ...src } = stored ?? {}
    source.value = stored ? src as GithubSource : null
    sourceCampaign.value = stored ? campaignName : null
    syncedRevision.value = -1
    syncedSchema.value = schema
    lastSyncedAt.value = syncedAt
  }

  function clearSource() {
    sourceSeq++
    source.value = null
    sourceCampaign.value = null
    syncedRevision.value = -1
    syncedSchema.value = null
    lastSyncedAt.value = null
    error.value = null
  }

  /**
   * Follow the active campaign. Switching campaigns, renaming one, or loading a
   * file all land here, so nothing else has to remember to reconnect or clear
   * the pointer itself.
   *
   * A pull claims its campaign before loading it, so it isn't affected. Any
   * other change of campaign supersedes a pull or push still in flight.
   */
  watch(() => campaignStore.schema?.name, (name) => {
    if (name === (sourceCampaign.value ?? undefined)) return
    currentOp++
    status.value = 'idle'
    if (!name) { clearSource(); return }
    restoreSource(name)
  })

  return {
    token,
    authKind,
    login,
    loggingIn,
    loginError,
    accessVersion,
    loginAvailable: githubLoginAvailable,
    source,
    sourceCampaign,
    status,
    error,
    lastSyncedAt,
    isConnected,
    isApp,
    hasSource,
    hasDefinitionChanges,
    loadFailure,
    isBusy,
    isDirty,
    canPush,
    init,
    connect,
    disconnect,
    accessToken,
    loginWithGithub,
    grantAccess,
    cancelLogin,
    isPersisted,
    pull,
    refresh,
    openLink,
    checkForUpdates,
    retry,
    push,
    publish,
    defaultMessage,
    restoreSource,
    clearSource,
  }
})

<template>
  <div class="dlg-section">
    <form class="dlg-row" @submit.prevent="browse">
      <input
        v-model="repoInput"
        type="text"
        class="dlg-input"
        placeholder="owner/repo, or paste a GitHub file URL"
        aria-label="Repository"
        spellcheck="false"
      />
      <button type="submit" class="dlg-btn" :disabled="!repoInput.trim() || browsing">{{ browsing ? 'Reading…' : 'Browse' }}</button>
    </form>

    <template v-if="branches.length">
      <div class="dlg-row">
        <div class="dlg-field">
          <label class="dlg-label" for="gh-branch">Branch</label>
          <select id="gh-branch" v-model="branch" class="dlg-input" :disabled="browsing" @change="loadFiles()">
            <option v-for="b in branches" :key="b" :value="b">{{ b }}</option>
          </select>
        </div>
        <div v-if="save" class="dlg-field">
          <label class="dlg-label" for="gh-path">New file</label>
          <input id="gh-path" v-model="path" type="text" class="dlg-input" spellcheck="false" />
        </div>
        <div v-else class="dlg-field">
          <label class="dlg-label" for="gh-file">File</label>
          <select id="gh-file" v-model="path" class="dlg-input" :disabled="browsing || !files.length">
            <option v-if="!files.length" value="">{{ browsing ? 'Reading…' : 'No .geojson files found' }}</option>
            <option v-else-if="!path" value="" disabled>Choose…</option>
            <option v-for="f in files" :key="f" :value="f">{{ f }}</option>
          </select>
        </div>
      </div>
      <p v-if="truncated && !save" class="dlg-hint">
        This repository is too large to list in full, so some files may be missing. Paste the file's URL if yours is.
      </p>
      <div>
        <button class="dlg-btn dlg-btn-primary" :disabled="disabled || browsing || !path.trim()" @click="choose">
          {{ save ? 'Save to GitHub' : 'Open campaign' }}
        </button>
      </div>
    </template>
    <p v-if="error" class="dlg-error" role="alert">{{ error }}</p>
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import type { GithubSource } from '../../types/campaign'
import { useGithubStore } from '../../stores/github'
import {
  fetchDefaultBranch, listBranches, listCampaignFiles, parseRepoInput, parseSourceSpec, resolveRefAndPath,
  type RepoFiles, type RepoRef,
} from '../../services/githubApi'
import { errorMessage } from '../../utils/error'

const props = defineProps<{
  disabled?: boolean
  /** Choose where to put a new file, with this name by default, instead of an existing one. */
  save?: string
}>()
const emit = defineEmits<{ open: [src: GithubSource] }>()

const githubStore = useGithubStore()

const repoInput = ref(githubStore.source ? `${githubStore.source.owner}/${githubStore.source.repo}` : '')
const repo = ref<RepoRef | null>(null)
const branches = ref<string[]>([])
const branch = ref('')
const files = ref<string[]>([])
const path = ref('')
const truncated = ref(false)
const browsing = ref(false)
const error = ref('')

/** Ask the repository what it has: branches, then candidate files on one of them. */
async function browse() {
  error.value = ''
  const input = repoInput.value.trim()

  // An exact file, as in the `gh` parameter of links; needs no listing.
  const exact = props.save ? null : parseSourceSpec(input)
  if (exact && !input.includes('://')) { emit('open', exact); return }

  const parsed = parseRepoInput(input)
  if (!parsed) {
    error.value = 'Expected owner/repo, or a GitHub URL such as https://github.com/owner/repo/blob/main/campaign.geojson'
    return
  }

  browsing.value = true
  branches.value = []
  files.value = []
  path.value = ''
  const target: RepoRef = { owner: parsed.owner, repo: parsed.repo }
  repo.value = target
  const token = githubStore.token || undefined
  try {
    const [defaultBranch, list] = await Promise.all([fetchDefaultBranch(target, token), listBranches(target, token)])
    // Past 100 branches the listing is partial, and the default may not be in it.
    branches.value = list.includes(defaultBranch) ? list : [defaultBranch, ...list]
    // A pasted file URL carries a ref and a path glued together; now that the
    // real refs are known, they can be told apart.
    const resolved = parsed.rest ? resolveRefAndPath(parsed.rest, branches.value) : null
    branch.value = resolved?.ref ?? defaultBranch
    await loadFiles(resolved?.path)
  } catch (e) {
    error.value = errorMessage(e)
  } finally {
    browsing.value = false
  }
}

async function loadFiles(preferred = '') {
  if (!repo.value) return
  if (props.save) {
    path.value ||= props.save
    return
  }
  browsing.value = true
  error.value = ''
  try {
    const found: RepoFiles = await listCampaignFiles(repo.value, branch.value, githubStore.token || undefined)
    truncated.value = found.truncated
    // One from a pasted URL exists even if a partial listing lacks it.
    files.value = preferred && found.truncated && !found.paths.includes(preferred) ? [preferred, ...found.paths] : found.paths
    path.value = files.value.includes(preferred) ? preferred
      : files.value.length === 1 ? files.value[0]
      : files.value.find(p => /campaign/i.test(p)) ?? ''
  } catch (e) {
    files.value = []
    path.value = ''
    error.value = errorMessage(e)
  } finally {
    browsing.value = false
  }
}

function choose() {
  if (repo.value) emit('open', { ...repo.value, ref: branch.value, path: path.value.trim().replace(/^\/+/, '') })
}
</script>

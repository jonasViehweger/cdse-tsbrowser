import { createApp } from 'vue'
import { createPinia } from 'pinia'
import 'dockview-vue/dist/styles/dockview.css'
import './styles/themes.css'
import App from './App.vue'
import { useAuthStore } from './stores/auth'
import { fetchToken, resumeCdseSession } from './services/auth'
import { useCampaignStore } from './stores/campaign'
import { useGithubStore } from './stores/github'
import { useCampaignUrlStore } from './stores/campaignUrl'
import { useAppStore } from './stores/app'
import { ignoreStrayFileDrops } from './utils/fileDrop'
import { parseUrl } from './utils/url'
import TimeSeriesPanel from './plugins/timeSeries/TimeSeriesPanel.vue'
import FlagEditorPanel from './plugins/flagEditor/FlagEditorPanel.vue'
import MapPanel from './plugins/map/MapPanel.vue'
import WaybackPanel from './plugins/wayback/WaybackPanel.vue'
import CampaignMapPanel from './plugins/campaign/CampaignMapPanel.vue'
import LabellingFormPanel from './plugins/campaign/LabellingFormPanel.vue'
import CoordinateInputPanel from './plugins/coordinateInput/CoordinateInputPanel.vue'
import PanelSettingsButton from './components/PanelSettingsButton.vue'

async function init() {
  const app = createApp(App)
  const pinia = createPinia()
  app.use(pinia)

  // dockview-vue resolves panel components by name via Vue's component registry
  app.component('timeSeriesPanel', TimeSeriesPanel)
  app.component('flagEditorPanel', FlagEditorPanel)
  app.component('mapPanel', MapPanel)
  app.component('waybackPanel', WaybackPanel)
  app.component('campaignMapPanel', CampaignMapPanel)
  app.component('labellingFormPanel', LabellingFormPanel)
  app.component('coordinateInputPanel', CoordinateInputPanel)
  app.component('panelSettingsButton', PanelSettingsButton)

  const authStore = useAuthStore()

  // Load persisted credentials (localStorage), then allow dev env to override.
  authStore.loadPersisted()
  const devClientId = import.meta.env.VITE_CDSE_CLIENT_ID as string | undefined
  const devClientSecret = import.meta.env.VITE_CDSE_CLIENT_SECRET as string | undefined
  if (devClientId && devClientSecret) {
    authStore.setCredentials(devClientId, devClientSecret)
  }

  // Resume a "Log in with CDSE" session (cookie set by the login proxy), else auto-fetch a token
  // if credentials are available (persisted or dev).
  const resumed = await resumeCdseSession()
  if (resumed) {
    authStore.setCredentials('', '')
  } else if (authStore.clientId && authStore.clientSecret) {
    await fetchToken(authStore.clientId, authStore.clientSecret).catch(() => {})
  }

  // If a campaign is referenced in the URL, load all its data
  // *before* mounting so components see correct state immediately (no races).
  const parsed = parseUrl(window.location.search)
  const campaignStore = useCampaignStore()
  const githubStore = useGithubStore()

  // `gh_auth` is set when a GitHub login without popup came back with a problem.
  await githubStore.init(takeLoginResult())

  // Links to a campaign on GitHub only point to it; others (and older ones)
  // carry its definition.
  const linkSchema = parsed.schema?.campaign ? {
    name:       parsed.schema.campaign,
    flagLabels: parsed.schema.flagLabels,
    fields:     parsed.schema.fields,
  } : undefined

  if (parsed.github || parsed.url) {
    if (parsed.github) await githubStore.openLink(parsed.github, linkSchema)
    else await useCampaignUrlStore().openLink(parsed.url!)
    // A campaign opened straight from a link has no coordinate yet.
    if (parsed.lon == null && parsed.lat == null && campaignStore.features.length > 0) {
      const [lon, lat] = campaignStore.features[0].geometry.coordinates
      useAppStore().setCoordinate(lon, lat)
    }
  } else if (linkSchema) {
    await campaignStore.openFromLink(linkSchema)
    await githubStore.checkForUpdates()
  }

  ignoreStrayFileDrops()
  app.mount('#app')
}

/** Read the `gh_auth` parameter and drop it from the address, so a reload doesn't repeat it. */
function takeLoginResult(): string | null {
  const url = new URL(window.location.href)
  const result = url.searchParams.get('gh_auth')
  if (result === null) return null
  url.searchParams.delete('gh_auth')
  history.replaceState(null, '', url)
  return result
}

init()

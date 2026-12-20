<template>
  <header class="toolbar">
    <a class="toolbar-home" :href="homeUrl" title="Back to the start page" @click="goHome">
      <img src="/favicon.svg" alt="" class="toolbar-logo" />
      <span class="toolbar-title">CDSE TS Browser</span>
    </a>

    <nav class="menubar" aria-label="Menu">
      <CampaignMenu />
      <LayoutMenu />
      <ToolbarMenu label="View">
        <div class="menu-heading">Theme</div>
        <button
          v-for="t in THEMES"
          :key="t.value"
          role="menuitemradio"
          :aria-checked="appStore.theme === t.value"
          @click="appStore.setTheme(t.value)"
        >{{ t.label }}</button>
      </ToolbarMenu>
      <ToolbarMenu label="Help">
        <button role="menuitem" @click="$emit('openShortcuts')">Keyboard shortcuts<kbd>?</kbd></button>
        <hr />
        <button role="menuitem" @click="goHome">Start page</button>
      </ToolbarMenu>
    </nav>

    <CampaignStatus />

    <div class="toolbar-right">
      <button v-if="authStore.hasLogin" class="connect-btn" :title="authTitle" @click="disconnect()">Log out</button>
      <button v-else class="connect-btn" title="Log in to CDSE" @click="$emit('openSettings')">Log in</button>
    </div>
  </header>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useAuthStore } from '../stores/auth'
import { disconnect } from '../services/auth'
import { useAppStore } from '../stores/app'
import { useCampaignStore } from '../stores/campaign'
import { useCampaignActions } from '../composables/useCampaignActions'
import CampaignMenu from './campaign/CampaignMenu.vue'
import CampaignStatus from './campaign/CampaignStatus.vue'
import LayoutMenu from './LayoutMenu.vue'
import ToolbarMenu from './ToolbarMenu.vue'

defineEmits<{ openSettings: []; openShortcuts: [] }>()

const appStore = useAppStore()

const THEMES = [
  { value: 'system', label: 'Same as the system' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
] as const
const authStore = useAuthStore()
const campaignStore = useCampaignStore()
const { keepDraft } = useCampaignActions()

// The start page is the app with no coordinate in the query string, and App.vue
// reads that once at setup — so this has to be a real navigation, not a route swap.
const homeUrl = import.meta.env.BASE_URL

async function goHome(e: MouseEvent) {
  // Opening it in another tab leaves this one as it is.
  if (e.currentTarget instanceof HTMLAnchorElement && (e.ctrlKey || e.metaKey || e.shiftKey)) return
  e.preventDefault()
  if (!keepDraft()) return
  await campaignStore.flush()
  window.location.href = homeUrl
}

const authTitle = computed(() => {
  if (authStore.cdseUser) return `Logged in to CDSE as ${authStore.cdseUser}`
  if (!authStore.isAuthenticated) return `Client credentials ${authStore.clientId} (no valid token: check them or log in again)`
  return `Logged in with client credentials ${authStore.clientId}`
})
</script>

<style scoped>
.toolbar {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 0 10px;
  height: 36px;
  background: var(--bg-panel);
  border-bottom: 1px solid var(--border);
  flex-shrink: 0;
  color: var(--text);
  font-size: 0.82rem;
  /* Scroll the bar sideways rather than letting its controls squash together
     when the window is too narrow to hold them all. */
  overflow-x: auto;
  overflow-y: hidden;
  scrollbar-width: thin;
}

/* Each control group keeps its natural width; the bar scrolls instead. */
.toolbar > * {
  flex-shrink: 0;
}

.toolbar-home {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-right: 4px;
  text-decoration: none;
  border-radius: 4px;
  transition: opacity 0.1s;
}

.toolbar-home:hover {
  opacity: 0.75;
}

.toolbar-home:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.toolbar-logo {
  width: 22px;
  height: 22px;
  flex-shrink: 0;
}

.toolbar-title {
  font-weight: 600;
  font-size: 0.9rem;
  white-space: nowrap;
  color: var(--accent);
}

.menubar {
  display: flex;
  align-items: center;
  gap: 2px;
}

.toolbar-right {
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: 10px;
}

.connect-btn {
  background: var(--bg-input);
  border: 1px solid var(--border-mid);
  border-radius: 4px;
  color: var(--text);
  cursor: pointer;
  font-size: 0.82rem;
  padding: 4px 10px;
}

.connect-btn:hover {
  background: var(--bg-hover);
}
</style>

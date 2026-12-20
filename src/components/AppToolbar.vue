<template>
  <header class="toolbar">
    <a class="toolbar-home" :href="homeUrl" title="Back to the start page" @click="goHome">
      <img src="/favicon.svg" alt="" class="toolbar-logo" />
      <span class="toolbar-title">CDSE TS Browser</span>
    </a>

    <!-- Layout preset selector + save/delete -->
    <div class="layout-controls">
      <span class="layout-label">Layout:</span>
      <select class="layout-select" :value="layoutStore.currentPresetId ?? ''" @change="onPresetChange">
        <option v-if="layoutStore.currentPresetId === null" value="" disabled>Layout</option>
        <optgroup label="Presets">
          <option v-for="preset in LAYOUT_PRESETS" :key="preset.id" :value="preset.id">
            {{ preset.name }}
          </option>
        </optgroup>
        <optgroup v-if="layoutStore.userLayouts.length" label="Saved">
          <option v-for="layout in layoutStore.userLayouts" :key="layout.id" :value="layout.id">
            {{ layout.name }}
          </option>
        </optgroup>
      </select>

      <!-- Inline save UI -->
      <template v-if="saving">
        <input
          ref="saveInputRef"
          v-model="saveName"
          type="text"
          class="save-input"
          placeholder="Layout name…"
          @keydown.enter="confirmSave"
          @keydown.escape="saving = false"
        />
        <button class="layout-btn" :disabled="!saveName.trim()" @click="confirmSave">Save</button>
        <button class="layout-btn" @click="saving = false">Cancel</button>
      </template>
      <template v-else>
        <button class="layout-btn" title="Save current layout…" @click="startSave">Save…</button>
        <button
          v-if="layoutStore.isUserLayout(layoutStore.currentPresetId)"
          class="layout-btn layout-btn-danger"
          title="Delete this saved layout"
          @click="deleteCurrentLayout"
        >Delete</button>
      </template>
    </div>

    <CampaignMenu />

    <ToolbarMenu label="+ Add Panel">
      <button
        v-for="plugin in PANEL_PLUGINS"
        :key="plugin.id"
        :disabled="isDisabled(plugin)"
        :title="isDisabled(plugin) ? 'Already open' : ''"
        @click="addPanel(plugin)"
      >{{ plugin.name }}</button>
    </ToolbarMenu>

    <div class="toolbar-right">
      <button class="theme-btn" :title="`Theme: ${appStore.theme} — click to cycle`" @click="appStore.toggleTheme()">
        {{ appStore.theme === 'system' ? 'Auto' : appStore.theme === 'dark' ? 'Dark' : 'Light' }}
      </button>
      <button class="help-btn" title="Keyboard shortcuts (?)" @click="$emit('openShortcuts')">?</button>
      <button v-if="authStore.hasLogin" class="connect-btn" :title="authTitle" @click="disconnect()">Log out</button>
      <button v-else class="connect-btn" title="Log in to CDSE" @click="$emit('openSettings')">Log in</button>
    </div>
  </header>
</template>

<script setup lang="ts">
import { ref, computed, nextTick } from 'vue'
import { useAuthStore } from '../stores/auth'
import { disconnect } from '../services/auth'
import { useAppStore } from '../stores/app'
import { useLayoutStore } from '../stores/layout'
import { useCampaignStore } from '../stores/campaign'
import { useCampaignActions } from '../composables/useCampaignActions'
import { PANEL_PLUGINS, type PanelPlugin } from '../plugins/registry'
import { LAYOUT_PRESETS } from '../layout/presets'
import ToolbarMenu from './ToolbarMenu.vue'
import CampaignMenu from './campaign/CampaignMenu.vue'

defineEmits<{ openSettings: []; openShortcuts: [] }>()

const appStore = useAppStore()
const authStore = useAuthStore()
const layoutStore = useLayoutStore()
const campaignStore = useCampaignStore()
const { keepDraft } = useCampaignActions()

// The start page is the app with no coordinate in the query string, and App.vue
// reads that once at setup — so this has to be a real navigation, not a route swap.
const homeUrl = import.meta.env.BASE_URL

async function goHome(e: MouseEvent) {
  // Opening it in another tab leaves this one as it is.
  if (e.ctrlKey || e.metaKey || e.shiftKey) return
  e.preventDefault()
  if (!keepDraft()) return
  await campaignStore.flush()
  window.location.href = homeUrl
}

const saving = ref(false)
const saveName = ref('')
const saveInputRef = ref<HTMLInputElement | null>(null)

function isDisabled(plugin: PanelPlugin): boolean {
  if (!plugin.singleton) return false
  return layoutStore.api?.getPanel(plugin.id) != null
}

function onPresetChange(e: Event) {
  layoutStore.applyPresetById((e.target as HTMLSelectElement).value)
}

async function startSave() {
  saveName.value = ''
  saving.value = true
  await nextTick()
  saveInputRef.value?.focus()
}

function confirmSave() {
  if (!saveName.value.trim()) return
  layoutStore.saveAsUserLayout(saveName.value.trim())
  saving.value = false
  saveName.value = ''
}

function deleteCurrentLayout() {
  const id = layoutStore.currentPresetId
  if (id) layoutStore.deleteUserLayout(id)
}

/**
 * First `<plugin>-<n>` id not in use. A counter would restart at 1 on every
 * load while the restored layout may already hold `mapPanel-1`.
 */
function freePanelId(pluginId: string, api: NonNullable<typeof layoutStore.api>): string {
  for (let n = 1; ; n++) {
    const id = `${pluginId}-${n}`
    if (!api.getPanel(id)) return id
  }
}

function addPanel(plugin: PanelPlugin) {
  const api = layoutStore.api
  if (!api) return

  const id = plugin.singleton ? plugin.id : freePanelId(plugin.id, api)
  api.addPanel({
    id,
    component: plugin.id,
    title: plugin.defaultTitle,
    params: plugin.defaultParams,
  })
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
  gap: 12px;
  padding: 0 12px;
  height: 40px;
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
  gap: 12px;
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

.layout-controls {
  display: flex;
  align-items: center;
  gap: 4px;
}

.layout-label {
  color: var(--text-muted);
  font-size: 0.78rem;
  white-space: nowrap;
}

.layout-select {
  background: var(--bg-input);
  border: 1px solid var(--border-mid);
  border-radius: 4px;
  color: var(--text);
  font-size: 0.82rem;
  padding: 4px 6px;
}

.save-input {
  background: var(--bg-input);
  border: 1px solid var(--border-mid);
  border-radius: 4px;
  color: var(--text);
  font-size: 0.82rem;
  padding: 4px 8px;
  width: 130px;
}

.save-input:focus {
  outline: none;
  border-color: var(--accent);
}

.layout-btn {
  background: var(--bg-input);
  border: 1px solid var(--border-mid);
  border-radius: 4px;
  color: var(--text);
  cursor: pointer;
  font-size: 0.78rem;
  padding: 3px 8px;
  white-space: nowrap;
}

.layout-btn:hover:not(:disabled) {
  background: var(--bg-hover);
}

.layout-btn:disabled {
  opacity: 0.4;
  cursor: default;
}

.layout-btn-danger {
  border-color: var(--red);
  color: var(--red);
}

.layout-btn-danger:hover {
  background: color-mix(in srgb, var(--red) 12%, transparent) !important;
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

.theme-btn {
  background: transparent;
  border: 1px solid var(--border-mid);
  border-radius: 4px;
  color: var(--text-muted);
  cursor: pointer;
  font-size: 0.75rem;
  padding: 3px 7px;
}

.theme-btn:hover {
  color: var(--text);
  border-color: var(--text);
}

.help-btn {
  background: transparent;
  border: 1px solid var(--border-mid);
  border-radius: 50%;
  color: var(--text-muted);
  cursor: pointer;
  font-size: 0.82rem;
  font-weight: 600;
  width: 22px;
  height: 22px;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  flex-shrink: 0;
}

.help-btn:hover {
  color: var(--text);
  border-color: var(--text);
}
</style>

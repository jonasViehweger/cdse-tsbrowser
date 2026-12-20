<template>
  <ToolbarMenu label="Layout">
    <div class="menu-heading">Presets</div>
    <button
      v-for="preset in LAYOUT_PRESETS"
      :key="preset.id"
      role="menuitemradio"
      :aria-checked="layoutStore.currentPresetId === preset.id"
      @click="layoutStore.applyPreset(preset)"
    >{{ preset.name }}</button>

    <template v-if="layoutStore.userLayouts.length">
      <div class="menu-heading">Saved</div>
      <button
        v-for="layout in layoutStore.userLayouts"
        :key="layout.id"
        role="menuitemradio"
        :title="layout.name"
        :aria-checked="layoutStore.currentPresetId === layout.id"
        @click="layoutStore.applyUserLayout(layout)"
      >{{ layout.name }}</button>
    </template>

    <hr />
    <button role="menuitem" @click="startSave">Save layout as…</button>
    <button v-if="current" role="menuitem" :title="`Delete “${current.name}”`" @click="remove(current)">Delete “{{ current.name }}”…</button>

    <hr />
    <div class="menu-heading">Add panel</div>
    <button
      v-for="plugin in PANEL_PLUGINS"
      :key="plugin.id"
      role="menuitem"
      :disabled="isOpen(plugin)"
      :title="isOpen(plugin) ? 'Already open' : ''"
      @click="addPanel(plugin)"
    >{{ plugin.name }}</button>
  </ToolbarMenu>

  <BaseDialog v-if="saving" title="Save layout" :width="400" @close="saving = false">
    <form id="save-layout" class="dlg-section" @submit.prevent="confirmSave">
      <label class="dlg-label" for="layout-name">Name</label>
      <input id="layout-name" v-model="name" type="text" class="dlg-input" autocomplete="off" autofocus />
      <p v-if="replaces" class="dlg-hint">This replaces the saved layout “{{ replaces.name }}”.</p>
      <p v-else class="dlg-hint">It is listed under Layout, in this browser only.</p>
    </form>
    <template #footer>
      <button class="dlg-btn" @click="saving = false">Cancel</button>
      <button type="submit" form="save-layout" class="dlg-btn dlg-btn-primary" :disabled="!name.trim()">
        {{ replaces ? 'Replace' : 'Save' }}
      </button>
    </template>
  </BaseDialog>
</template>

<script setup lang="ts">
import { ref, computed } from 'vue'
import { useLayoutStore, type UserLayout } from '../stores/layout'
import { PANEL_PLUGINS, type PanelPlugin } from '../plugins/registry'
import { LAYOUT_PRESETS } from '../layout/presets'
import ToolbarMenu from './ToolbarMenu.vue'
import BaseDialog from './BaseDialog.vue'

const layoutStore = useLayoutStore()

/** The saved layout last applied, if one is. */
const current = computed(() => layoutStore.userLayouts.find(l => l.id === layoutStore.currentPresetId))

const saving = ref(false)
const name = ref('')
const replaces = computed(() => name.value.trim() ? layoutStore.findUserLayout(name.value) : undefined)

function startSave() {
  name.value = current.value?.name ?? ''
  saving.value = true
}

function confirmSave() {
  if (!name.value.trim()) return
  layoutStore.saveAsUserLayout(name.value.trim())
  saving.value = false
}

function remove(layout: UserLayout) {
  if (window.confirm(`Delete the saved layout “${layout.name}”?`)) layoutStore.deleteUserLayout(layout.id)
}

function isOpen(plugin: PanelPlugin): boolean {
  return !!plugin.singleton && layoutStore.api?.getPanel(plugin.id) != null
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
  api.addPanel({ id, component: plugin.id, title: plugin.defaultTitle, params: plugin.defaultParams })
}
</script>

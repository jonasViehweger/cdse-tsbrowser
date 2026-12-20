import { reactive, watch, onUnmounted, type UnwrapRef } from 'vue'
import type { IDockviewPanelProps } from 'dockview-vue'
import { useLayoutStore } from '../stores/layout'
import { usePanelSettingsStore, type PanelAction } from '../stores/panelSettings'
import { deepEqual } from '../utils/url'

/** Plain deep copy; also strips Vue proxies, which structuredClone rejects. */
const clone = <V>(value: V): V => JSON.parse(JSON.stringify(value))

/**
 * The single `params` prop dockview-vue gives a panel component: the
 * user-defined params under `params.params`, the panel API under `params.api`.
 * Optional, since the component can render before dockview has filled it in.
 */
export type PanelProps<T extends object = Record<string, unknown>> = {
  params?: Partial<IDockviewPanelProps<Partial<T>>>
}

/**
 * Offer `fn` as one of this panel's group-header actions (settings, download).
 * Follows the panel's id and unregisters on unmount.
 */
export function usePanelAction(props: PanelProps<object>, action: PanelAction, fn: () => void) {
  const settingsStore = usePanelSettingsStore()
  const panelId = () => props.params?.api?.id ?? ''

  watch(panelId, (id, oldId) => {
    if (oldId) settingsStore.unregister(oldId, action)
    if (id) settingsStore.register(id, action, fn)
  }, { immediate: true })

  onUnmounted(() => {
    const id = panelId()
    if (id) settingsStore.unregister(id, action)
  })
}

/**
 * Panel settings kept in dockview's params, so the saved layout carries them.
 *
 * Starts from `defaults` overlaid with whatever params the panel was added
 * with. Changes are written back with `updateParameters` and the layout saved
 * (updateParameters does not fire onDidLayoutChange). Params dockview delivers
 * later, when restoring a layout via fromJSON() after mount, are taken over.
 */
export function usePanelParams<T extends object>(props: PanelProps<T>, defaults: T): UnwrapRef<T> {
  const layoutStore = useLayoutStore()
  const keys = Object.keys(defaults) as (keyof T)[]

  const initial = clone(defaults)
  const given: Partial<T> = props.params?.params ?? {}
  for (const key of keys) {
    if (given[key] !== undefined) initial[key] = clone(given[key]) as T[keyof T]
  }
  const config = reactive(initial) as T

  watch(() => props.params?.params, (p) => {
    if (!p) return
    for (const key of keys) {
      if (p[key] !== undefined && !deepEqual(p[key], config[key])) {
        config[key] = clone(p[key]) as T[keyof T]
      }
    }
  })

  watch(() => JSON.stringify(config), () => {
    const api = props.params?.api
    if (!api) return
    api.updateParameters(clone(config) as Record<string, unknown>)
    layoutStore.saveLayout()
  })

  return config as UnwrapRef<T>
}

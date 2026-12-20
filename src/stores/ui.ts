import { defineStore } from 'pinia'
import { ref, shallowRef } from 'vue'
import type { PointCandidate } from '../utils/samples'

export type CampaignDialog = 'new' | 'open' | 'edit' | 'points' | 'github'

/** What is on screen besides the panels: the start page and the campaign dialogs. */
export const useUiStore = defineStore('ui', () => {
  const showHome = ref(false)
  const dialog = ref<CampaignDialog | null>(null)
  /** Points the dialog starts out with. */
  const initialPoints = shallowRef<PointCandidate[]>([])
  /** Why the last action chosen from the Campaign menu failed. */
  const menuError = ref('')

  function openDialog(next: CampaignDialog, points: PointCandidate[] = []) {
    initialPoints.value = points
    dialog.value = next
  }

  function closeDialog() {
    dialog.value = null
    initialPoints.value = []
  }

  /** Switch from the start page to the panels. Back in the browser returns to it. */
  function leaveHome() {
    if (!showHome.value) return
    // Only what Back does depends on this.
    try { history.pushState(null, '', window.location.href) } catch { /* refused by the browser */ }
    showHome.value = false
  }

  return { showHome, dialog, initialPoints, menuError, openDialog, closeDialog, leaveHome }
})

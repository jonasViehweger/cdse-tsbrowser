<template>
  <div ref="rootEl" class="menu-root" @keydown.esc="close(true)">
    <button ref="buttonEl" class="menu-button" aria-haspopup="true" :aria-expanded="isOpen" @click="toggle">{{ label }}</button>
    <!-- Choosing an entry closes the menu. -->
    <div v-if="isOpen" ref="menuEl" class="menu" :style="position" @click="close(false)"><slot /></div>
  </div>
</template>

<script setup lang="ts">
import { ref, nextTick, onUnmounted } from 'vue'

defineProps<{ label: string }>()
const emit = defineEmits<{ open: [] }>()

const VIEWPORT_MARGIN = 8

const rootEl = ref<HTMLElement | null>(null)
const buttonEl = ref<HTMLElement | null>(null)
const menuEl = ref<HTMLElement | null>(null)
const isOpen = ref(false)
const position = ref({ top: '0px', left: '0px' })

/** Anchor the menu under its button, kept inside the viewport. */
function reposition() {
  const button = buttonEl.value?.getBoundingClientRect()
  if (!button) return
  const maxLeft = window.innerWidth - (menuEl.value?.offsetWidth ?? 0) - VIEWPORT_MARGIN
  position.value = {
    top: `${button.bottom + 4}px`,
    left: `${Math.max(VIEWPORT_MARGIN, Math.min(button.left, maxLeft))}px`,
  }
}

function onPointerDown(e: Event) {
  if (!rootEl.value?.contains(e.target as Node)) close(false)
}

// The button moves when the toolbar is scrolled or the window resized, and a
// fixed menu does not follow it.
function listen(on: boolean) {
  const change = on ? 'addEventListener' : 'removeEventListener'
  document[change]('pointerdown', onPointerDown, true)
  window[change]('scroll', reposition, true)
  window[change]('resize', reposition)
}

async function toggle() {
  if (isOpen.value) { close(false); return }
  emit('open')
  isOpen.value = true
  listen(true)
  await nextTick()
  reposition()
}

function close(refocus: boolean) {
  if (!isOpen.value) return
  isOpen.value = false
  listen(false)
  if (refocus) buttonEl.value?.focus()
}

onUnmounted(() => listen(false))
</script>

<style scoped>
.menu-button {
  background: var(--bg-input);
  border: 1px solid var(--border-mid);
  border-radius: 4px;
  color: var(--text);
  cursor: pointer;
  font-size: 0.82rem;
  padding: 4px 10px;
  white-space: nowrap;
}

.menu-button:hover,
.menu-button[aria-expanded="true"] { background: var(--bg-hover); }

/* Fixed, not absolute: the toolbar is a scroll container, and an absolutely
   positioned child would be clipped inside its 40px height. */
.menu {
  position: fixed;
  background: var(--bg);
  border: 1px solid var(--border-mid);
  border-radius: 4px;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.4);
  max-height: calc(100vh - 60px);
  min-width: 200px;
  overflow-y: auto;
  padding: 4px 0;
  z-index: 1000;
}

.menu :slotted(button) {
  display: block;
  width: 100%;
  background: transparent;
  border: none;
  color: var(--text);
  cursor: pointer;
  font-size: 0.82rem;
  max-width: 320px;
  overflow: hidden;
  padding: 7px 14px;
  text-align: left;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.menu :slotted(button:hover:not(:disabled)),
.menu :slotted(button:focus-visible) { background: var(--bg-input); outline: none; }
.menu :slotted(button:disabled) { color: var(--text-muted); cursor: default; opacity: 0.6; }

.menu :slotted(hr) {
  border: none;
  border-top: 1px solid var(--border);
  margin: 4px 0;
}

.menu :slotted(.menu-heading) {
  color: var(--text-muted);
  font-size: 0.72rem;
  padding: 4px 14px 2px;
}
</style>

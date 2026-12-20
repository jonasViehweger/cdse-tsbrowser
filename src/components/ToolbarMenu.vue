<template>
  <div ref="rootEl" class="menu-root" @keydown="onKeydown">
    <button
      ref="buttonEl"
      class="menu-button"
      aria-haspopup="menu"
      :aria-expanded="isOpen"
      @click="onButtonClick"
      @mouseenter="onHover"
    >{{ label }}</button>
    <!-- Choosing an entry closes the menu. -->
    <div v-if="isOpen" ref="menuEl" class="menu" role="menu" :aria-label="label" :style="position" @click="onMenuClick"><slot /></div>
  </div>
</template>

<script lang="ts">
import { ref } from 'vue'

/**
 * Menus behave as one menu bar, as in desktop programs: one is open at a time,
 * and while one is, pointing at another opens that one instead.
 */
interface MenuHandle {
  id: symbol
  root: () => HTMLElement | null
  open: (focusFirst: boolean) => void
}

const openMenu = ref<symbol | null>(null)
const menus = new Set<MenuHandle>()

/** The other menus in the order they appear on screen. */
function inOrder(): MenuHandle[] {
  return [...menus].filter(m => m.root()).sort((a, b) =>
    a.root()!.compareDocumentPosition(b.root()!) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1)
}
</script>

<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, watch } from 'vue'

defineProps<{ label: string }>()
const emit = defineEmits<{ open: [] }>()

const VIEWPORT_MARGIN = 8

const id = Symbol('menu')
const rootEl = ref<HTMLElement | null>(null)
const buttonEl = ref<HTMLElement | null>(null)
const menuEl = ref<HTMLElement | null>(null)
const isOpen = computed(() => openMenu.value === id)
const position = ref({ top: '0px', left: '0px' })

const handle: MenuHandle = { id, root: () => rootEl.value, open }
onMounted(() => menus.add(handle))
onUnmounted(() => {
  menus.delete(handle)
  if (isOpen.value) openMenu.value = null
  listen(false)
})

/** Anchor the menu under its button, kept inside the viewport. */
function reposition() {
  const button = buttonEl.value?.getBoundingClientRect()
  if (!button) return
  const maxLeft = window.innerWidth - (menuEl.value?.offsetWidth ?? 0) - VIEWPORT_MARGIN
  position.value = {
    top: `${button.bottom + 2}px`,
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

// Another menu opening closes this one without it being told.
watch(isOpen, on => listen(on))

async function open(focusFirst: boolean) {
  if (!isOpen.value) {
    emit('open')
    openMenu.value = id
  }
  await nextTick()
  reposition()
  if (focusFirst) items()[0]?.focus()
  else buttonEl.value?.focus()
}

function close(refocus: boolean) {
  if (!isOpen.value) return
  // An entry that opened a dialog has already put the focus there, which stays.
  const active = document.activeElement
  const focusInMenu = !active || active === document.body || !!menuEl.value?.contains(active)
  openMenu.value = null
  if (refocus && focusInMenu) buttonEl.value?.focus()
}

function onButtonClick(e: MouseEvent) {
  if (isOpen.value) close(false)
  // From the keyboard (Enter or Space) the first entry gets the focus.
  else open(e.detail === 0)
}

function onHover() {
  if (openMenu.value !== null && !isOpen.value) open(false)
}

function onMenuClick(e: MouseEvent) {
  // Headings and separators are not entries.
  if ((e.target as HTMLElement).closest('button')) close(true)
}

function items(): HTMLElement[] {
  return [...(menuEl.value?.querySelectorAll<HTMLElement>('button:not(:disabled)') ?? [])]
}

function moveFocus(step: number | 'first' | 'last') {
  const list = items()
  if (!list.length) return
  const at = list.indexOf(document.activeElement as HTMLElement)
  const next = step === 'first' ? 0
    : step === 'last' ? list.length - 1
    : (at + step + list.length) % list.length
  list[next].focus()
}

function switchMenu(step: number) {
  const list = inOrder()
  const at = list.indexOf(handle)
  if (list.length < 2 || at < 0) return
  list[(at + step + list.length) % list.length].open(true)
}

function onKeydown(e: KeyboardEvent) {
  const inMenu = !!menuEl.value?.contains(e.target as Node)
  switch (e.key) {
    case 'Escape':
      if (!isOpen.value) return
      close(true)
      break
    case 'ArrowDown':
      if (inMenu) moveFocus(1)
      else open(true)
      break
    case 'ArrowUp':
      if (inMenu) moveFocus(-1)
      else open(false).then(() => moveFocus('last'))
      break
    case 'Home':
    case 'End':
      if (!inMenu) return
      moveFocus(e.key === 'Home' ? 'first' : 'last')
      break
    case 'ArrowLeft':
    case 'ArrowRight':
      if (!isOpen.value) return
      switchMenu(e.key === 'ArrowLeft' ? -1 : 1)
      break
    case 'Tab':
      close(false)
      return
    default:
      return
  }
  e.preventDefault()
  e.stopPropagation()
}
</script>

<style scoped>
.menu-button {
  background: transparent;
  border: 1px solid transparent;
  border-radius: 4px;
  color: var(--text);
  cursor: default;
  font-size: 0.82rem;
  padding: 3px 9px;
  white-space: nowrap;
}

.menu-button:hover,
.menu-button:focus-visible,
.menu-button[aria-expanded="true"] {
  background: var(--bg-hover);
  outline: none;
}

.menu-button[aria-expanded="true"] { border-color: var(--border-mid); }

/* Fixed, not absolute: the toolbar is a scroll container, and an absolutely
   positioned child would be clipped inside its height. */
.menu {
  position: fixed;
  background: var(--bg);
  border: 1px solid var(--border-mid);
  border-radius: 4px;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.4);
  max-height: calc(100vh - 60px);
  min-width: 220px;
  overflow-y: auto;
  padding: 4px 0;
  z-index: 1000;
}

/* Entries leave a gutter on the left for the check mark of the chosen one. */
.menu :slotted(button) {
  position: relative;
  display: block;
  width: 100%;
  background: transparent;
  border: none;
  color: var(--text);
  cursor: default;
  font-size: 0.82rem;
  max-width: 340px;
  overflow: hidden;
  padding: 6px 16px 6px 26px;
  text-align: left;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.menu :slotted(button[aria-checked="true"])::before {
  content: '✓';
  position: absolute;
  left: 9px;
}

.menu :slotted(button:hover:not(:disabled)),
.menu :slotted(button:focus-visible) {
  background: var(--accent);
  color: var(--bg);
  outline: none;
}

.menu :slotted(button:disabled) { color: var(--text-muted); opacity: 0.6; }

/* A key that does the same, at the right edge of the entry. */
.menu :slotted(kbd) {
  float: right;
  margin-left: 24px;
  font-family: inherit;
  opacity: 0.7;
}

.menu :slotted(hr) {
  border: none;
  border-top: 1px solid var(--border);
  margin: 4px 0;
}

.menu :slotted(.menu-heading) {
  color: var(--text-muted);
  font-size: 0.72rem;
  padding: 6px 16px 2px 26px;
  text-transform: uppercase;
  letter-spacing: 0.04em;
}
</style>

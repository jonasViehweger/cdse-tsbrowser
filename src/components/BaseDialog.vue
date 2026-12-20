<template>
  <Teleport to="body">
    <div class="overlay" @keydown.esc.stop="close" @drop="onDrop">
      <div ref="dialogEl" class="dialog dlg" role="dialog" aria-modal="true" :aria-label="title" tabindex="-1" :style="{ width: `${width}px` }">
        <div class="header">
          <h2>{{ title }}</h2>
          <button class="close-btn" aria-label="Close" :disabled="busy" @click="close">✕</button>
        </div>
        <div class="body"><slot /></div>
        <div v-if="$slots.footer" class="footer"><slot name="footer" /></div>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { ref, onMounted } from 'vue'
import { carriesFile } from '../utils/fileDrop'
import '../styles/dialogs.css'

const props = withDefaults(defineProps<{
  title: string
  width?: number
  /** Something is running that closing the dialog would not stop. */
  busy?: boolean
}>(), { width: 520 })
// No closing by clicking outside: these dialogs can hold a lot of input.
const emit = defineEmits<{
  close: []
  /** A file was dropped on the dialog; null if the browser withholds it. */
  file: [file: File | null]
}>()

function close() {
  if (!props.busy) emit('close')
}

function onDrop(e: DragEvent) {
  if (!carriesFile(e)) return
  e.preventDefault()
  if (!props.busy) emit('file', e.dataTransfer?.files[0] ?? null)
}

const dialogEl = ref<HTMLElement | null>(null)

onMounted(() => {
  const target = dialogEl.value?.querySelector<HTMLElement>('[autofocus]') ?? dialogEl.value
  target?.focus()
})
</script>

<style scoped>
.overlay {
  position: fixed;
  inset: 0;
  background: var(--bg-overlay);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 1100;
}

.dialog {
  display: flex;
  flex-direction: column;
  background: var(--bg);
  border: 1px solid var(--border-mid);
  border-radius: 8px;
  max-width: 94vw;
  max-height: 92vh;
  outline: none;
}

.header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 18px 20px 12px;
}

.header h2 { font-size: 1.05rem; font-weight: 600; }

.close-btn {
  background: none;
  border: none;
  color: var(--text-muted);
  cursor: pointer;
  font-size: 1rem;
  padding: 4px;
}

.close-btn:hover:not(:disabled) { color: var(--text); }
.close-btn:disabled { opacity: 0.4; cursor: default; }

.body {
  display: flex;
  flex-direction: column;
  gap: 16px;
  overflow-y: auto;
  padding: 4px 20px 16px;
}

.footer {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 10px;
  border-top: 1px solid var(--border);
  padding: 12px 20px;
}
</style>

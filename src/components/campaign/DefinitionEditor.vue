<template>
  <div class="dlg-section">
    <div class="dlg-heading">Flags</div>
    <p class="dlg-hint">What labellers can mark on a date in the time series.</p>
    <div v-for="(flag, idx) in draft.flags" :key="idx" class="dlg-row">
      <input v-model="flag.code" type="text" autocomplete="off" class="dlg-input code" placeholder="Code" aria-label="Flag code" />
      <input v-model="flag.label" type="text" autocomplete="off" class="dlg-input" placeholder="Meaning" aria-label="Flag meaning" />
      <button class="remove" aria-label="Remove flag" @click="draft.flags.splice(idx, 1)">×</button>
    </div>
    <div><button class="dlg-btn" @click="draft.flags.push({ code: '', label: '' })">+ Add flag</button></div>
  </div>

  <div class="dlg-section">
    <div class="dlg-heading">Form fields</div>
    <p class="dlg-hint">What labellers fill in once per sample.</p>
    <div v-for="(field, idx) in draft.fields" :key="idx" class="field">
      <div class="dlg-row">
        <input v-model="field.label" type="text" autocomplete="off" class="dlg-input" placeholder="Label" aria-label="Field label" />
        <input v-model="field.key" type="text" autocomplete="off" class="dlg-input" placeholder="Key in the file" aria-label="Field key" />
        <select v-model="field.type" class="dlg-input type" aria-label="Field type">
          <option value="text">Text</option>
          <option value="select">Choice</option>
          <option value="display">Show only</option>
        </select>
        <button class="remove" aria-label="Remove field" @click="draft.fields.splice(idx, 1)">×</button>
      </div>
      <input
        v-if="field.type === 'select'"
        v-model="field.options"
        type="text" autocomplete="off"
        class="dlg-input"
        placeholder="Options, separated by commas: High, Medium, Low"
        aria-label="Options"
      />
      <div v-if="field.type !== 'display'" class="dlg-row checks">
        <label class="dlg-check"><input v-model="field.required" type="checkbox" /> Required</label>
        <label class="dlg-check"><input v-model="field.session_persistent" type="checkbox" /> Keep value for the next sample</label>
      </div>
    </div>
    <div><button class="dlg-btn" @click="addField">+ Add field</button></div>
  </div>
</template>

<script setup lang="ts">
import type { DefinitionDraft } from '../../utils/campaignDraft'

const draft = defineModel<DefinitionDraft>({ required: true })

function addField() {
  draft.value.fields.push({ key: '', label: '', type: 'text', options: '', required: false, session_persistent: false })
}
</script>

<style scoped>
.code { flex: 0 0 90px; }
.type { flex: 0 0 110px; }
.checks { gap: 18px; }

.field {
  display: flex;
  flex-direction: column;
  gap: 8px;
  border: 1px solid var(--border);
  border-radius: 4px;
  padding: 8px;
}

.remove {
  background: none;
  border: none;
  color: var(--text-muted);
  cursor: pointer;
  font-size: 1.1rem;
  padding: 0 4px;
}

.remove:hover { color: var(--red); }
</style>

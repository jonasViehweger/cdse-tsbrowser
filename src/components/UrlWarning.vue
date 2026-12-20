<template>
  <div v-if="failure" class="url-warning" role="alert">
    <p class="message">
      <strong>⚠ This campaign could not be loaded from its web address.</strong>
      {{ reason }}
      <template v-if="failure.hasCopy">
        You're seeing your local copy from <strong>{{ copyDate }}</strong>; the file may have changed since.
      </template>
      <template v-else>
        There is no local copy in this browser either.
      </template>
    </p>
    <div class="actions">
      <button class="btn" :disabled="urlStore.loading" @click="urlStore.retry()">
        {{ urlStore.loading ? 'Loading…' : 'Retry' }}
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useCampaignUrlStore } from '../stores/campaignUrl'

const urlStore = useCampaignUrlStore()

const failure = computed(() => urlStore.loadFailure)

const reason = computed(() => failure.value?.message.trim().replace(/([^.!?])$/, '$1.'))

const copyDate = computed(() => {
  const at = failure.value?.loadedAt
  return at
    ? new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
    : 'an unknown date'
})
</script>

<style scoped>
.url-warning {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 16px;
  padding: 8px 16px;
  background: var(--bg-warning);
  border-bottom: 1px solid var(--orange);
  color: var(--text);
  font-size: 0.85rem;
  line-height: 1.45;
}

.message {
  flex: 1 1 420px;
  overflow-wrap: anywhere;
}

.actions {
  display: flex;
  gap: 8px;
}

.btn {
  background: var(--bg-input);
  border: 1px solid var(--border-mid);
  border-radius: 4px;
  color: var(--text);
  cursor: pointer;
  font-size: 0.82rem;
  padding: 4px 12px;
}
.btn:hover:not(:disabled) {
  background: var(--bg-hover);
}
.btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
</style>

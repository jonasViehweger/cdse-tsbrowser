<template>
  <div v-if="campaignStore.schema || ui.menuError" class="status">
    <span v-if="campaignStore.schema" class="name" :title="campaignStore.schema.name">{{ campaignStore.schema.name }}</span>
    <span v-if="ui.menuError" class="state state-error" role="alert">{{ ui.menuError }}</span>
    <span v-else-if="state" class="state" :class="{ 'state-dirty': githubStore.isDirty }">{{ state }}</span>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useCampaignStore } from '../../stores/campaign'
import { useGithubStore } from '../../stores/github'
import { useUiStore } from '../../stores/ui'

const campaignStore = useCampaignStore()
const githubStore = useGithubStore()
const ui = useUiStore()

const state = computed(() => {
  if (githubStore.status === 'pulling') return 'checking GitHub…'
  if (githubStore.status === 'pushing') return 'pushing…'
  if (!campaignStore.isActive) return ''
  if (campaignStore.readOnly) return 'read-only'
  if (!githubStore.hasSource) return 'saved in this browser'
  return githubStore.isDirty ? 'unpushed changes' : 'in sync with GitHub'
})
</script>

<style scoped>
.status {
  display: flex;
  align-items: baseline;
  gap: 8px;
  border-left: 1px solid var(--border);
  padding-left: 12px;
  min-width: 0;
}

.name {
  font-weight: 600;
  max-width: 240px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.state {
  color: var(--text-muted);
  font-size: 0.78rem;
  white-space: nowrap;
}

.state-dirty { color: var(--orange); }
.state-error { color: var(--red); }
</style>

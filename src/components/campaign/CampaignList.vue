<template>
  <ul class="campaigns">
    <li v-for="c in campaigns" :key="c.name">
      <button class="campaign" :disabled="disabled" :title="`Continue ${c.name}`" @click="$emit('open', c.name)">
        <span class="top">
          <span class="name">{{ c.name }}</span>
          <span class="count">{{ c.done }}/{{ c.total }}</span>
        </span>
        <span class="bar"><span :style="{ width: `${c.total ? (100 * c.done) / c.total : 0}%` }"></span></span>
        <span class="info">{{ [timeAgo(c.openedAt), c.onGithub ? 'GitHub' : 'this browser only'].filter(Boolean).join(' · ') }}</span>
      </button>
    </li>
  </ul>
</template>

<script setup lang="ts">
import { timeAgo, type CampaignSummary } from '../../utils/recentCampaigns'

defineProps<{ campaigns: CampaignSummary[]; disabled?: boolean }>()
defineEmits<{ open: [name: string] }>()
</script>

<style scoped>
.campaigns {
  display: flex;
  flex-direction: column;
  gap: 6px;
  list-style: none;
}

.campaign {
  display: flex;
  flex-direction: column;
  gap: 5px;
  width: 100%;
  background: var(--bg-input);
  border: 1px solid var(--border-mid);
  border-radius: 6px;
  color: var(--text);
  cursor: pointer;
  font: inherit;
  padding: 8px 12px;
  text-align: left;
}

.campaign:hover:not(:disabled) { background: var(--bg-hover); }
.campaign:focus-visible { outline: 2px solid var(--accent); }
.campaign:disabled { opacity: 0.6; cursor: default; }

.top { display: flex; gap: 10px; justify-content: space-between; }

.name {
  font-size: 0.88rem;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.count { color: var(--text-sub); font-size: 0.8rem; font-variant-numeric: tabular-nums; }

.bar {
  background: var(--border-mid);
  border-radius: 2px;
  height: 4px;
  overflow: hidden;
}

.bar span { display: block; background: var(--green); height: 100%; }
.info { color: var(--text-sub); font-size: 0.75rem; }
</style>

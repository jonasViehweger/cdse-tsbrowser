<template>
  <div class="campaign-menu">
    <ToolbarMenu label="Campaign ▾" @open="refresh">
      <button @click="ui.openDialog('new')">New…</button>
      <button @click="ui.openDialog('open')">Open…</button>
      <template v-if="recent.length">
        <div class="menu-heading">Recent</div>
        <button v-for="c in recent" :key="c.name" :title="c.name" @click="open(c.name)">{{ c.name }}</button>
      </template>
      <hr />
      <template v-if="campaignStore.isActive">
        <button v-if="isLoosePoint" :disabled="!canEdit" @click="addCurrentPoint">Add this point…</button>
        <button :disabled="!canEdit" @click="ui.openDialog('points')">Add points…</button>
        <button :disabled="!canEdit" @click="ui.openDialog('edit')">Edit labels &amp; form…</button>
        <hr />
        <button :disabled="!canEdit" @click="ui.openDialog('github')">
          {{ githubStore.hasSource ? 'Pull / Push…' : 'Save to GitHub…' }}
        </button>
        <button :disabled="!canEdit" @click="actions.download()">Download GeoJSON</button>
        <hr />
        <button :disabled="!canEdit" @click="remove">Remove from this browser…</button>
        <button @click="actions.close()">Close</button>
      </template>
      <button v-else @click="addCurrentPoint">Add this point to a campaign…</button>
    </ToolbarMenu>

    <span v-if="campaignStore.schema" class="name" :title="campaignStore.schema.name">{{ campaignStore.schema.name }}</span>
    <span v-if="error" class="state state-error">{{ error }}</span>
    <span v-else-if="state" class="state">{{ state }}</span>
  </div>
</template>

<script setup lang="ts">
import { ref, computed } from 'vue'
import { useAppStore } from '../../stores/app'
import { useCampaignStore } from '../../stores/campaign'
import { useGithubStore } from '../../stores/github'
import { useUiStore } from '../../stores/ui'
import { useCampaignActions } from '../../composables/useCampaignActions'
import { listCampaigns, type CampaignSummary } from '../../utils/recentCampaigns'
import { errorMessage } from '../../utils/error'
import ToolbarMenu from '../ToolbarMenu.vue'

const MAX_RECENT = 6

const appStore = useAppStore()
const campaignStore = useCampaignStore()
const githubStore = useGithubStore()
const ui = useUiStore()
const actions = useCampaignActions()

const campaigns = ref<CampaignSummary[]>([])
const error = ref('')

const recent = computed(() => campaigns.value.filter(c => c.name !== campaignStore.schema?.name).slice(0, MAX_RECENT))
const canEdit = computed(() => campaignStore.isActive && !campaignStore.readOnly)
const isLoosePoint = computed(() => campaignStore.currentSampleId == null)

const state = computed(() => {
  if (githubStore.status === 'pulling') return 'checking GitHub…'
  if (githubStore.status === 'pushing') return 'pushing…'
  if (!campaignStore.isActive) return ''
  if (campaignStore.readOnly) return 'read-only'
  if (!githubStore.hasSource) return 'saved in this browser'
  return githubStore.isDirty ? 'unpushed changes' : 'in sync with GitHub'
})

async function refresh() {
  error.value = ''
  campaigns.value = await listCampaigns().catch(() => [])
}

async function attempt(action: () => Promise<unknown>) {
  error.value = ''
  try { await action() } catch (e) { error.value = errorMessage(e) }
}

const open = (name: string) => attempt(() => actions.openStored(name))
const remove = () => attempt(() => actions.remove())

function addCurrentPoint() {
  const [lon, lat] = appStore.coordinate
  ui.openDialog('points', [{ lon, lat }])
}
</script>

<style scoped>
.campaign-menu {
  display: flex;
  align-items: center;
  gap: 8px;
}

.name {
  font-weight: 600;
  max-width: 220px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.state {
  color: var(--text-muted);
  font-size: 0.78rem;
  white-space: nowrap;
}

.state-error { color: var(--red); }
</style>

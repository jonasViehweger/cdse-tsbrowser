<template>
  <ToolbarMenu label="Campaign" @open="refresh">
    <button role="menuitem" @click="ui.openDialog('new')">New…</button>
    <button role="menuitem" @click="ui.openDialog('open')">Open…</button>
    <template v-if="recent.length">
      <div class="menu-heading">Recent</div>
      <button v-for="c in recent" :key="c.name" role="menuitem" :title="c.name" @click="open(c.name)">{{ c.name }}</button>
    </template>
    <hr />
    <template v-if="campaignStore.isActive">
      <button v-if="isLoosePoint" role="menuitem" :disabled="!canEdit" @click="addCurrentPoint">Add this point…</button>
      <button role="menuitem" :disabled="!canEdit" @click="ui.openDialog('points')">Add points…</button>
      <button role="menuitem" :disabled="!canEdit" @click="ui.openDialog('edit')">Edit labels &amp; form…</button>
      <hr />
      <button role="menuitem" :disabled="!canEdit" @click="ui.openDialog('github')">
        {{ githubStore.hasSource ? 'Pull / Push…' : 'Save to GitHub…' }}
      </button>
      <button role="menuitem" :disabled="!canEdit" @click="actions.download()">Download GeoJSON</button>
      <hr />
      <button role="menuitem" :disabled="!canEdit" @click="remove">Remove from this browser…</button>
      <button role="menuitem" @click="actions.close()">Close campaign</button>
    </template>
    <button v-else role="menuitem" @click="addCurrentPoint">Add this point to a campaign…</button>
  </ToolbarMenu>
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

const recent = computed(() => campaigns.value.filter(c => c.name !== campaignStore.schema?.name).slice(0, MAX_RECENT))
const canEdit = computed(() => campaignStore.isActive && !campaignStore.readOnly)
const isLoosePoint = computed(() => campaignStore.currentSampleId == null)

async function refresh() {
  ui.menuError = ''
  campaigns.value = await listCampaigns().catch(() => [])
}

async function attempt(action: () => Promise<unknown>) {
  ui.menuError = ''
  try { await action() } catch (e) { ui.menuError = errorMessage(e) }
}

const open = (name: string) => attempt(() => actions.openStored(name))
const remove = () => attempt(() => actions.remove())

function addCurrentPoint() {
  const [lon, lat] = appStore.coordinate
  ui.openDialog('points', [{ lon, lat }])
}
</script>

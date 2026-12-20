<template>
  <BaseDialog title="Open campaign" :width="560" :busy="busy" @close="$emit('close')" @file="openFile">
    <div class="dlg-tabs" role="tablist">
      <button v-for="t in TABS" :key="t.id" class="dlg-tab" role="tab" :aria-selected="tab === t.id" @click="tab = t.id">{{ t.label }}</button>
    </div>

    <div v-if="tab === 'browser'" class="dlg-section">
      <CampaignList v-if="campaigns.length" :campaigns="campaigns" :disabled="busy" @open="name => attempt(() => actions.openStored(name))" />
      <p v-else class="dlg-hint">No campaigns stored in this browser yet.</p>
    </div>

    <div v-else-if="tab === 'file'" class="dlg-section">
      <p class="dlg-hint">Choose or drop a campaign GeoJSON downloaded here, or a plain GeoJSON with points to start a new campaign from.</p>
      <div>
        <label class="dlg-btn dlg-btn-primary dlg-file">
          Choose file…
          <input type="file" accept=".geojson,.json" :disabled="busy" @change="onFile" />
        </label>
      </div>
    </div>

    <div v-else-if="tab === 'url'" class="dlg-section">
      <p class="dlg-hint">
        Open a campaign file from a web address, such as the raw link of a file on GitHub. No account needed:
        your labels stay in this browser, and you can download them or save them to GitHub later.
        Links to the campaign you then share open the same address.
      </p>
      <form class="dlg-row" @submit.prevent="attempt(() => actions.openUrl(url))">
        <input
          v-model="url"
          type="url"
          class="dlg-input"
          placeholder="https://…/campaign.geojson"
          aria-label="Web address of the campaign file"
          spellcheck="false"
        />
        <button type="submit" class="dlg-btn dlg-btn-primary" :disabled="!url.trim() || busy">{{ busy ? 'Loading…' : 'Open' }}</button>
      </form>
      <p class="dlg-hint">
        The server has to let other websites read the file (CORS). GitHub's raw links, gists and most file hosts do;
        share pages of cloud drives usually don't.
      </p>
    </div>

    <template v-else>
      <GithubConnection />
      <GithubFilePicker :disabled="busy" @open="src => attempt(() => actions.openGithub(src))" />
    </template>

    <p v-if="error" class="dlg-error" role="alert">{{ error }}</p>
  </BaseDialog>
</template>

<script setup lang="ts">
import { ref, onMounted } from 'vue'
import type { CampaignGeoJSON } from '../../types/campaign'
import { useUiStore } from '../../stores/ui'
import { useCampaignActions } from '../../composables/useCampaignActions'
import { listCampaigns, type CampaignSummary } from '../../utils/recentCampaigns'
import { pointsFromGeoJSON } from '../../utils/samples'
import { FILE_WITHHELD } from '../../utils/fileDrop'
import { errorMessage } from '../../utils/error'
import BaseDialog from '../BaseDialog.vue'
import CampaignList from './CampaignList.vue'
import GithubConnection from './GithubConnection.vue'
import GithubFilePicker from './GithubFilePicker.vue'

const emit = defineEmits<{ close: [] }>()

const TABS = [
  { id: 'browser', label: 'This browser' },
  { id: 'file', label: 'File' },
  { id: 'url', label: 'Web address' },
  { id: 'github', label: 'GitHub' },
] as const

const ui = useUiStore()
const actions = useCampaignActions()

const tab = ref<typeof TABS[number]['id']>('browser')
const campaigns = ref<CampaignSummary[]>([])
const error = ref('')
const busy = ref(false)
const url = ref('')

onMounted(async () => {
  campaigns.value = await listCampaigns().catch(() => [])
  if (!campaigns.value.length) tab.value = 'file'
})

async function attempt(open: () => Promise<boolean>) {
  error.value = ''
  busy.value = true
  try {
    if (await open()) emit('close')
  } catch (e) {
    error.value = errorMessage(e)
  } finally {
    busy.value = false
  }
}

async function onFile(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  if (file) await openFile(file)
  input.value = ''
}

async function openFile(file: File | null) {
  await attempt(async () => {
    if (!file) throw new Error(FILE_WITHHELD)
    const geojson = JSON.parse(await file.text()) as CampaignGeoJSON
    if (geojson?.campaign) return actions.openFile(geojson)
    const { points } = pointsFromGeoJSON(geojson)
    if (!points.length) throw new Error('This file has neither a campaign nor any points.')
    ui.openDialog('new', points)
    return false
  })
}
</script>

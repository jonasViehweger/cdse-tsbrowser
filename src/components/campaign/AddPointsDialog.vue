<template>
  <BaseDialog title="Add points" :width="640" :busy="busy" @close="$emit('close')" @file="file => pointsEditor?.addFile(file)">
    <div v-if="!campaignStore.isActive" class="dlg-field">
      <label class="dlg-label" for="target-campaign">Campaign to add to</label>
      <select id="target-campaign" class="dlg-input" :disabled="busy || !campaigns.length" @change="choose">
        <option value="" selected>{{ campaigns.length ? 'Choose…' : 'No campaigns in this browser yet' }}</option>
        <option v-for="c in campaigns" :key="c.name" :value="c.name">{{ c.name }}</option>
      </select>
      <p class="dlg-hint">
        This opens the campaign. Or <button class="dlg-link" @click="ui.openDialog('new', points)">start a new one</button> with this point.
      </p>
    </div>
    <PointsEditor ref="pointsEditor" v-model="points" :existing="campaignStore.features" />
    <p v-if="error" class="dlg-error" role="alert">{{ error }}</p>

    <template #footer>
      <button class="dlg-btn" :disabled="busy" @click="$emit('close')">Cancel</button>
      <button class="dlg-btn dlg-btn-primary" :disabled="!canAdd" @click="add">
        {{ campaignStore.schema ? `Add to ${campaignStore.schema.name}` : 'Add' }}
      </button>
    </template>
  </BaseDialog>
</template>

<script setup lang="ts">
import { ref, shallowRef, computed, onMounted } from 'vue'
import { useCampaignStore } from '../../stores/campaign'
import { useUiStore } from '../../stores/ui'
import { useCampaignActions } from '../../composables/useCampaignActions'
import { listCampaigns, type CampaignSummary } from '../../utils/recentCampaigns'
import { newSamples } from '../../utils/samples'
import { errorMessage } from '../../utils/error'
import BaseDialog from '../BaseDialog.vue'
import PointsEditor from './PointsEditor.vue'

const emit = defineEmits<{ close: [] }>()

const campaignStore = useCampaignStore()
const ui = useUiStore()
const actions = useCampaignActions()

const points = shallowRef(ui.initialPoints)
const pointsEditor = ref<InstanceType<typeof PointsEditor> | null>(null)
const campaigns = ref<CampaignSummary[]>([])
const error = ref('')
const busy = ref(false)

const samples = computed(() => newSamples(points.value, campaignStore.features, campaignStore.currentFields).features)
const canAdd = computed(() => campaignStore.isActive && !campaignStore.readOnly && !busy.value && samples.value.length > 0)

onMounted(async () => { campaigns.value = await listCampaigns().catch(() => []) })

async function attempt(action: () => Promise<unknown>): Promise<boolean> {
  error.value = ''
  busy.value = true
  try {
    await action()
    return true
  } catch (e) {
    error.value = errorMessage(e)
    return false
  } finally {
    busy.value = false
  }
}

function choose(e: Event) {
  const name = (e.target as HTMLSelectElement).value
  if (name) void attempt(() => actions.openStored(name, { stay: true }))
}

async function add() {
  if (await attempt(() => actions.addPoints(samples.value))) emit('close')
}
</script>

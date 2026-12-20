<template>
  <BaseDialog :title="`New campaign — ${STEPS[step]}`" :width="640" :busy="busy" @close="$emit('close')" @file="file => pointsEditor?.addFile(file)">
    <template v-if="step === 0">
      <div class="dlg-field">
        <label class="dlg-label" for="campaign-name">Name</label>
        <input id="campaign-name" v-model="name" type="text" autocomplete="off" class="dlg-input" autofocus @keydown.enter="next" />
      </div>
      <div class="dlg-row">
        <div class="dlg-field">
          <label class="dlg-label" for="campaign-start">Time series from</label>
          <input id="campaign-start" v-model="startDate" type="date" class="dlg-input" />
        </div>
        <div class="dlg-field">
          <label class="dlg-label" for="campaign-end">to</label>
          <input id="campaign-end" v-model="endDate" type="date" class="dlg-input" />
        </div>
      </div>
      <!-- Memoised: typing a name would otherwise update every option on each key. -->
      <div v-memo="[start, copyFrom, stored]" class="dlg-section" role="radiogroup" aria-label="Start from">
        <div class="dlg-label">Start from</div>
        <label v-for="t in CAMPAIGN_TEMPLATES" :key="t.id" class="template">
          <input v-model="start" type="radio" name="template" :value="t.id" />
          <span><strong>{{ t.name }}</strong><br /><span class="dlg-hint">{{ t.description }}</span></span>
        </label>
        <label v-if="stored.length" class="template">
          <input v-model="start" type="radio" name="template" value="copy" />
          <span class="copy">
            <strong>Labels and form of another campaign</strong>
            <select v-model="copyFrom" class="dlg-input" aria-label="Campaign to copy" @change="start = 'copy'">
              <option v-for="n in stored" :key="n" :value="n">{{ n }}</option>
            </select>
          </span>
        </label>
      </div>
    </template>

    <template v-else-if="step === 1">
      <p class="dlg-hint">You can leave this empty and add points at any time.</p>
      <PointsEditor ref="pointsEditor" v-model="points" :existing="NO_SAMPLES" />
    </template>

    <template v-else>
      <DefinitionEditor v-model="draft" />
      <p class="dlg-hint">
        The campaign is stored in this browser. To work on it with others, use
        Campaign ▸ Save to GitHub or Download GeoJSON afterwards.
      </p>
    </template>

    <p v-if="error" class="dlg-error" role="alert">{{ error }}</p>

    <template #footer>
      <button v-if="step > 0" class="dlg-btn back" :disabled="busy" @click="step--">Back</button>
      <button class="dlg-btn" :disabled="busy" @click="$emit('close')">Cancel</button>
      <button v-if="step < STEPS.length - 1" class="dlg-btn dlg-btn-primary" @click="next">Next</button>
      <button v-else class="dlg-btn dlg-btn-primary" :disabled="busy" @click="create">{{ busy ? 'Creating…' : 'Create campaign' }}</button>
    </template>
  </BaseDialog>
</template>

<script setup lang="ts">
import { ref, shallowRef, watch, onMounted } from 'vue'
import type { CampaignFeature } from '../../types/campaign'
import { useAppStore } from '../../stores/app'
import { useUiStore } from '../../stores/ui'
import { useCampaignActions } from '../../composables/useCampaignActions'
import { CAMPAIGN_TEMPLATES } from '../../campaigns/templates'
import { listCampaignNames, loadCampaignSchema } from '../../utils/campaignIdb'
import { draftProblem, fromDraft, toDraft } from '../../utils/campaignDraft'
import { newSamples } from '../../utils/samples'
import { errorMessage } from '../../utils/error'
import BaseDialog from '../BaseDialog.vue'
import PointsEditor from './PointsEditor.vue'
import DefinitionEditor from './DefinitionEditor.vue'

const emit = defineEmits<{ close: [] }>()

/** One array for all renders: the map starts over when it gets another. */
const NO_SAMPLES: CampaignFeature[] = []

const STEPS = ['name and template', 'points', 'labels and form']

const appStore = useAppStore()
const actions = useCampaignActions()

const step = ref(0)
const error = ref('')
const busy = ref(false)

const name = ref('')
const startDate = ref(appStore.startDate)
const endDate = ref(appStore.endDate)
const start = ref(CAMPAIGN_TEMPLATES[0]?.id ?? '')
const stored = ref<string[]>([])
const copyFrom = ref('')
const points = shallowRef(useUiStore().initialPoints)
const pointsEditor = ref<InstanceType<typeof PointsEditor> | null>(null)
const draft = ref(toDraft({}))

/** The template the draft was filled from, so going back and forth keeps edits. */
let filledFrom = ''

onMounted(async () => {
  stored.value = await listCampaignNames().catch(() => [])
  copyFrom.value = stored.value[0] ?? ''
})
watch(step, () => { error.value = '' })

async function next() {
  error.value = ''
  if (step.value === 0) {
    const problem = firstStepProblem()
    if (problem) { error.value = problem; return }
    try {
      await fillDraft()
    } catch (e) {
      error.value = errorMessage(e)
      return
    }
  }
  step.value++
}

function firstStepProblem(): string {
  if (!name.value.trim()) return 'Give the campaign a name.'
  if (stored.value.includes(name.value.trim())) return 'There already is a campaign with this name in this browser.'
  if (!startDate.value || !endDate.value) return 'Choose the period to look at.'
  if (startDate.value >= endDate.value) return 'The start date has to be before the end date.'
  return ''
}

async function fillDraft() {
  const choice = start.value === 'copy' ? `copy:${copyFrom.value}` : start.value
  if (choice === filledFrom) return
  const source = start.value === 'copy'
    ? await loadCampaignSchema(copyFrom.value)
    : CAMPAIGN_TEMPLATES.find(t => t.id === start.value)
  draft.value = toDraft(source ?? {})
  filledFrom = choice
}

async function create() {
  error.value = draftProblem(draft.value)
  if (error.value) return
  busy.value = true
  try {
    const definition = fromDraft(draft.value)
    const { features } = newSamples(points.value, [], definition.fields)
    const created = await actions.create(
      { name: name.value.trim(), startDate: startDate.value, endDate: endDate.value, ...definition }, features,
    )
    if (created) emit('close')
  } catch (e) {
    error.value = errorMessage(e)
  } finally {
    busy.value = false
  }
}
</script>

<style scoped>
.back { margin-right: auto; }

.template {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  border: 1px solid var(--border);
  border-radius: 4px;
  cursor: pointer;
  padding: 8px 10px;
}

.template:has(input:checked) { border-color: var(--accent); }
.template input[type="radio"] { margin-top: 3px; }
.copy { display: flex; flex: 1; flex-direction: column; gap: 6px; }
</style>

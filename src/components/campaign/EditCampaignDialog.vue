<template>
  <BaseDialog title="Edit labels & form" :width="640" :busy="busy" @close="$emit('close')">
    <div class="dlg-field">
      <label class="dlg-label" for="edit-name">Name</label>
      <input id="edit-name" v-model="name" type="text" autocomplete="off" class="dlg-input" :disabled="githubStore.hasSource" />
      <p v-if="githubStore.hasSource" class="dlg-hint">A campaign synced with GitHub can't be renamed here.</p>
    </div>
    <div class="dlg-row">
      <div class="dlg-field">
        <label class="dlg-label" for="edit-start">Time series from</label>
        <input id="edit-start" v-model="startDate" type="date" class="dlg-input" />
      </div>
      <div class="dlg-field">
        <label class="dlg-label" for="edit-end">to</label>
        <input id="edit-end" v-model="endDate" type="date" class="dlg-input" />
      </div>
    </div>
    <DefinitionEditor v-model="draft" />
    <p class="dlg-hint">Labels already collected are kept, also those for fields or flags you remove.</p>
    <p v-if="error" class="dlg-error" role="alert">{{ error }}</p>

    <template #footer>
      <button class="dlg-btn" :disabled="busy" @click="$emit('close')">Cancel</button>
      <button class="dlg-btn dlg-btn-primary" :disabled="busy" @click="apply">Apply</button>
    </template>
  </BaseDialog>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { useAppStore } from '../../stores/app'
import { useCampaignStore } from '../../stores/campaign'
import { useGithubStore } from '../../stores/github'
import { useCampaignActions } from '../../composables/useCampaignActions'
import { draftProblem, fromDraft, toDraft } from '../../utils/campaignDraft'
import { errorMessage } from '../../utils/error'
import BaseDialog from '../BaseDialog.vue'
import DefinitionEditor from './DefinitionEditor.vue'

const emit = defineEmits<{ close: [] }>()

const appStore = useAppStore()
const githubStore = useGithubStore()
const schema = useCampaignStore().schema
const actions = useCampaignActions()

const name = ref(schema?.name ?? '')
const startDate = ref(schema?.startDate ?? appStore.startDate)
const endDate = ref(schema?.endDate ?? appStore.endDate)
const draft = ref(toDraft(schema ?? {}))
const error = ref('')
const busy = ref(false)

async function apply() {
  error.value = !name.value.trim() ? 'Give the campaign a name.'
    : !startDate.value || !endDate.value || startDate.value >= endDate.value ? 'The start date has to be before the end date.'
    : draftProblem(draft.value)
  if (error.value) return
  busy.value = true
  try {
    await actions.edit({ name: name.value.trim(), startDate: startDate.value, endDate: endDate.value, ...fromDraft(draft.value) })
    emit('close')
  } catch (e) {
    error.value = errorMessage(e)
  } finally {
    busy.value = false
  }
}
</script>

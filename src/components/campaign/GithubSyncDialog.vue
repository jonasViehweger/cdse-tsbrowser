<template>
  <BaseDialog :title="githubStore.hasSource ? 'Sync with GitHub' : 'Save to GitHub'" :width="560" @close="$emit('close')">
    <GithubConnection />

    <template v-if="githubStore.hasSource">
      <div class="dlg-section">
        <p>
          <a :href="sourceWebUrl(githubStore.source!)" target="_blank" rel="noopener">{{ formatSourceSpec(githubStore.source!) }} ↗</a><br />
          <span v-if="githubStore.loadFailure">Not up to date: the last load failed.</span>
          <span v-else-if="githubStore.isDirty">You have changes that aren't on GitHub.</span>
          <span v-else>In sync{{ syncedAgo }}.</span>
          <span v-if="campaignStore.added.length">{{ ' ' }}{{ campaignStore.added.length }} added {{ campaignStore.added.length === 1 ? 'point is' : 'points are' }} not pushed yet.</span>
        </p>
        <p v-if="githubStore.hasDefinitionChanges" class="dlg-hint">
          Your form, flags or dates differ from the ones on GitHub. Pushing replaces those;
          links you share show GitHub's until then.
        </p>
      </div>

      <div class="dlg-section">
        <div class="dlg-heading">Pull</div>
        <label v-if="githubStore.isDirty" class="dlg-check">
          <input v-model="discardLocal" type="checkbox" /> Discard my unpushed labels, points and form changes
        </label>
        <div><button class="dlg-btn" :disabled="githubStore.isBusy" @click="pull">{{ githubStore.status === 'pulling' ? 'Pulling…' : 'Pull' }}</button></div>
      </div>

      <div class="dlg-section">
        <div class="dlg-heading">Push</div>
        <form class="dlg-row" @submit.prevent="push">
          <input v-model="message" type="text" class="dlg-input" :placeholder="githubStore.defaultMessage()" aria-label="Commit message" :disabled="!githubStore.canPush" />
          <button type="submit" class="dlg-btn dlg-btn-primary" :disabled="!githubStore.canPush || githubStore.isBusy">
            {{ githubStore.status === 'pushing' ? 'Pushing…' : 'Push' }}
          </button>
        </form>
      </div>
    </template>

    <template v-else-if="githubStore.token">
      <p class="dlg-hint">Choose where the campaign's file goes. The repository has to exist already.</p>
      <GithubFilePicker :save="fileName" :disabled="githubStore.isBusy" @open="publish" />
    </template>

    <p v-if="error" class="dlg-error" role="alert">{{ error }}</p>
    <p v-if="done" class="done" role="status">{{ done }}</p>
  </BaseDialog>
</template>

<script setup lang="ts">
import { ref, computed } from 'vue'
import type { GithubSource } from '../../types/campaign'
import { useCampaignStore } from '../../stores/campaign'
import { useGithubStore } from '../../stores/github'
import { useLabellingStore } from '../../stores/labelling'
import { formatSourceSpec, sourceWebUrl } from '../../services/githubApi'
import { timeAgo } from '../../utils/recentCampaigns'
import { errorMessage } from '../../utils/error'
import BaseDialog from '../BaseDialog.vue'
import GithubConnection from './GithubConnection.vue'
import GithubFilePicker from './GithubFilePicker.vue'

defineEmits<{ close: [] }>()

const campaignStore = useCampaignStore()
const githubStore = useGithubStore()

const message = ref('')
const discardLocal = ref(false)
const error = ref('')
const done = ref('')

const fileName = `${(campaignStore.schema?.name ?? 'campaign').trim().replace(/[\s/\\]+/g, '_')}.geojson`
const syncedAgo = computed(() => githubStore.lastSyncedAt ? ` — last checked ${timeAgo(githubStore.lastSyncedAt)}` : '')

async function attempt(action: () => Promise<unknown>, success: string) {
  error.value = ''
  done.value = ''
  try {
    if (await action() !== false) done.value = success
  } catch (e) {
    // The store words conflicts more helpfully than the error itself.
    error.value = githubStore.error ?? errorMessage(e)
  }
}

const pull = () => attempt(async () => {
  const pulled = await githubStore.refresh({ prefer: discardLocal.value ? 'remote' : 'local' })
  discardLocal.value = false
  if (pulled) useLabellingStore().goToFirstOpen()
  return pulled
}, 'Pulled.')

const push = () => attempt(async () => {
  await githubStore.push(message.value.trim() || undefined)
  message.value = ''
}, 'Pushed to GitHub.')

const publish = (src: GithubSource) => attempt(() => githubStore.publish(src, `Add ${campaignStore.schema?.name} campaign`), 'Saved to GitHub.')
</script>

<style scoped>
.done { color: var(--green); }
p { line-height: 1.5; }
</style>

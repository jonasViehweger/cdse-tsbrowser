<template>
  <div class="dlg-section">
    <p v-if="githubStore.isConnected" class="dlg-hint">
      Connected as <strong>{{ githubStore.login }}</strong> —
      <button class="dlg-link" @click="githubStore.disconnect()">disconnect</button>
    </p>
    <template v-else>
      <p class="dlg-hint">
        Public repositories can be opened without a token. For private ones, or to push, connect a
        <a href="https://github.com/settings/personal-access-tokens" target="_blank" rel="noopener">fine-grained token</a>
        for the campaign's repository with <strong>Contents: read and write</strong>.
      </p>
      <form class="dlg-row" @submit.prevent="connect">
        <input v-model="token" type="password" class="dlg-input" placeholder="github_pat_…" aria-label="GitHub token" autocomplete="off" />
        <button type="submit" class="dlg-btn" :disabled="!token.trim() || connecting">{{ connecting ? 'Checking…' : 'Connect' }}</button>
      </form>
      <label class="dlg-check"><input v-model="remember" type="checkbox" /> Remember token (saves it to localStorage)</label>
      <p v-if="error" class="dlg-error" role="alert">{{ error }}</p>
    </template>
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { useGithubStore } from '../../stores/github'
import { errorMessage } from '../../utils/error'

const githubStore = useGithubStore()

const token = ref('')
const remember = ref(githubStore.isPersisted())
const connecting = ref(false)
const error = ref('')

async function connect() {
  error.value = ''
  connecting.value = true
  try {
    await githubStore.connect(token.value.trim(), remember.value)
    token.value = ''
  } catch (e) {
    error.value = errorMessage(e)
  } finally {
    connecting.value = false
  }
}
</script>

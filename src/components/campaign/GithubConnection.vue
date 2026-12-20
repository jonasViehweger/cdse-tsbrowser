<template>
  <div class="dlg-section">
    <p v-if="connected" class="dlg-hint">
      Connected as <strong>{{ githubStore.login ?? '…' }}</strong>{{ githubStore.isApp ? '' : ' (personal access token)' }} —
      <button class="dlg-link" @click="githubStore.disconnect()">{{ githubStore.isApp ? 'log out' : 'disconnect' }}</button>
    </p>
    <template v-else>
      <template v-if="githubStore.loginAvailable">
        <p class="dlg-hint">
          Public repositories can be opened without logging in. Log in to open private ones and to push.
        </p>
        <div class="dlg-row">
          <button class="dlg-btn dlg-btn-primary" :disabled="githubStore.loggingIn" @click="githubStore.loginWithGithub()">
            {{ githubStore.loggingIn ? 'Waiting for GitHub…' : 'Log in with GitHub' }}
          </button>
          <button v-if="githubStore.loggingIn" class="dlg-link" @click="githubStore.cancelLogin()">Cancel</button>
        </div>
      </template>

      <component :is="githubStore.loginAvailable ? 'details' : 'div'" class="pat">
        <summary v-if="githubStore.loginAvailable">Use a personal access token instead</summary>
        <p class="dlg-hint">
          <template v-if="!githubStore.loginAvailable">Public repositories can be opened without a token. For private ones, or to push, connect a</template>
          <template v-else>A</template>
          <a href="https://github.com/settings/personal-access-tokens" target="_blank" rel="noopener">fine-grained token</a>
          for the campaign's repository with <strong>Contents: read and write</strong>{{ githubStore.loginAvailable ? ' works too.' : '.' }}
        </p>
        <form class="dlg-row" @submit.prevent="connect">
          <input v-model="token" type="password" class="dlg-input" placeholder="github_pat_…" aria-label="GitHub token" autocomplete="off" />
          <button type="submit" class="dlg-btn" :disabled="!token.trim() || connecting">{{ connecting ? 'Checking…' : 'Connect' }}</button>
        </form>
        <label class="dlg-check"><input v-model="remember" type="checkbox" /> Remember token (saves it to localStorage)</label>
        <p v-if="error" class="dlg-error" role="alert">{{ error }}</p>
      </component>
    </template>
    <p v-if="githubStore.loginError" class="dlg-error" role="alert">{{ githubStore.loginError }}</p>
  </div>
</template>

<script setup lang="ts">
import { ref, computed } from 'vue'
import { useGithubStore } from '../../stores/github'
import { errorMessage } from '../../utils/error'

const githubStore = useGithubStore()

/** The app's login counts from the token on; the account name may still be on its way. */
const connected = computed(() => githubStore.isConnected || githubStore.isApp)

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

<style scoped>
.pat { display: flex; flex-direction: column; gap: 8px; }
.pat > summary { cursor: pointer; color: var(--text-muted); font-size: 0.8rem; }
details.pat[open] > summary { margin-bottom: 4px; }
</style>

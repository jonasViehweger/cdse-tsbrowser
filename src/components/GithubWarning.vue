<template>
  <div v-if="failure" class="github-warning" role="alert">
    <p class="message">
      <strong>⚠ This campaign could not be loaded from GitHub.</strong>
      {{ reason }}
      <template v-if="failure.hasCopy">
        You're seeing your local copy from <strong>{{ copyDate }}</strong>.
        Samples, labels or the form may have changed since.
      </template>
      <template v-else>
        There is no local copy either, so this is only what the link itself contains, and it can't be saved.
      </template>
    </p>

    <div class="actions">
      <button class="btn" :disabled="githubStore.isBusy" @click="githubStore.retry()">
        {{ githubStore.status === 'pulling' ? 'Loading…' : 'Retry' }}
      </button>
      <template v-if="tokenMayHelp && githubStore.loginAvailable">
        <button v-if="githubStore.isApp" class="btn" :disabled="githubStore.loggingIn" @click="loginThen(githubStore.grantAccess)">
          {{ githubStore.loggingIn ? 'Waiting for GitHub…' : 'Grant access to this repository' }}
        </button>
        <button v-else class="btn" :disabled="githubStore.loggingIn" @click="loginThen(githubStore.loginWithGithub)">
          {{ githubStore.loggingIn ? 'Waiting for GitHub…' : 'Log in with GitHub' }}
        </button>
        <button v-if="githubStore.loggingIn" class="btn" @click="githubStore.cancelLogin()">Cancel</button>
      </template>
      <button v-if="tokenMayHelp && !showToken && !githubStore.isApp" class="btn" @click="showToken = true">
        {{ githubStore.token ? 'Change token' : 'Connect token' }}
      </button>
    </div>
    <span v-if="githubStore.loginError" class="token-error">{{ githubStore.loginError }}</span>

    <form v-if="tokenMayHelp && showToken" class="token-form" @submit.prevent="connect">
      <input v-model="token" type="password" placeholder="github_pat_…" aria-label="GitHub token" autocomplete="off" />
      <label><input v-model="remember" type="checkbox" /> Remember (saves it to localStorage)</label>
      <button type="submit" class="btn" :disabled="!token.trim() || connecting || githubStore.isBusy">
        {{ connecting ? 'Checking…' : 'Connect and retry' }}
      </button>
      <span v-if="tokenError" class="token-error">{{ tokenError }}</span>
    </form>
  </div>
</template>

<script setup lang="ts">
import { ref, computed } from 'vue'
import { useGithubStore } from '../stores/github'
import { errorMessage } from '../utils/error'

const githubStore = useGithubStore()

const failure = computed(() => githubStore.loadFailure)

/** GitHub's own messages often lack the full stop. */
const reason = computed(() => failure.value?.message.trim().replace(/([^.!?])$/, '$1.'))

const copyDate = computed(() => {
  const at = failure.value?.syncedAt
  return at
    ? new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
    : 'an unknown date'
})

/** Private repositories look missing without access, and tokens raise the rate limit. */
const tokenMayHelp = computed(() =>
  ['auth', 'notfound', 'ratelimit'].includes(failure.value?.kind ?? '')
)

const showToken = ref(false)
const token = ref('')
const remember = ref(githubStore.isPersisted())
const connecting = ref(false)
const tokenError = ref('')

/** Log in (or grant access) in a popup, then load again if that worked. */
async function loginThen(run: () => Promise<boolean>) {
  if (await run()) await githubStore.retry()
}

async function connect() {
  tokenError.value = ''
  connecting.value = true
  try {
    await githubStore.connect(token.value.trim(), remember.value)
    token.value = ''
    showToken.value = false
  } catch (e) {
    tokenError.value = errorMessage(e)
    return
  } finally {
    connecting.value = false
  }
  await githubStore.retry()
}
</script>

<style scoped>
.github-warning {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 16px;
  padding: 8px 16px;
  background: var(--bg-warning);
  border-bottom: 1px solid var(--orange);
  color: var(--text);
  font-size: 0.85rem;
  line-height: 1.45;
}

.message {
  flex: 1 1 420px;
}

.actions,
.token-form {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.token-form {
  flex-basis: 100%;
}

.token-form input[type="password"] {
  width: 260px;
  background: var(--bg-input);
  border: 1px solid var(--border-mid);
  border-radius: 4px;
  color: var(--text);
  padding: 4px 8px;
}

.token-form label {
  display: flex;
  align-items: center;
  gap: 6px;
}

.token-error {
  color: var(--red);
}

.btn {
  background: var(--bg-input);
  border: 1px solid var(--border-mid);
  border-radius: 4px;
  color: var(--text);
  cursor: pointer;
  font-size: 0.82rem;
  padding: 4px 12px;
}

.btn:hover:not(:disabled) {
  background: var(--bg-hover);
}

.btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
</style>

<template>
  <div class="cdse-login-form">
    <template v-if="cdseLoginAvailable">
      <p class="hint">Log in with your Copernicus Data Space account.</p>
      <CdseLoginButton />
    </template>

    <!-- Client credentials: the only option on static deployments, the fallback otherwise -->
    <component :is="cdseLoginAvailable ? 'details' : 'div'">
      <summary v-if="cdseLoginAvailable">Use OAuth client credentials instead</summary>

      <form class="credentials" @submit.prevent="connect">
        <p class="hint">
          Enter your Copernicus Dataspace OAuth2 client credentials.
          See <a href="https://documentation.dataspace.copernicus.eu/APIs/SentinelHub/Overview/Authentication.html" target="_blank" rel="noopener">the docs</a> on how to create them.
          Make sure to check <strong>Will be used by single-page application</strong> and allow all domains (<strong>*</strong>).
        </p>
        <label class="field">
          Client ID
          <input v-model="clientId" type="text" placeholder="your-client-id" autocomplete="username" />
        </label>
        <label class="field">
          Client Secret
          <input v-model="clientSecret" type="password" placeholder="your-client-secret" autocomplete="current-password" />
        </label>
        <label class="remember">
          <input v-model="remember" type="checkbox" />
          Remember me (saves credentials to localStorage)
        </label>
        <div v-if="error" class="error">{{ error }}</div>
        <button type="submit" class="btn-connect" :disabled="loading || !clientId || !clientSecret">
          {{ loading ? 'Connecting…' : 'Save and Connect' }}
        </button>
      </form>
    </component>
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { useAuthStore } from '../stores/auth'
import { connectWithCredentials } from '../services/auth'
import { cdseLoginAvailable } from '../services/cdseLogin'
import { errorMessage } from '../utils/error'
import CdseLoginButton from './CdseLoginButton.vue'

const authStore = useAuthStore()

const clientId = ref(authStore.clientId)
const clientSecret = ref(authStore.clientSecret)
const remember = ref(authStore.isPersisted())
const loading = ref(false)
const error = ref<string | null>(null)

async function connect() {
  error.value = null
  loading.value = true
  try {
    await connectWithCredentials(clientId.value, clientSecret.value, remember.value)
  } catch (e) {
    error.value = errorMessage(e)
  } finally {
    loading.value = false
  }
}
</script>

<style scoped>
.cdse-login-form,
.credentials {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.hint {
  font-size: 0.82rem;
  color: var(--text-muted);
  line-height: 1.55;
}

.hint a {
  color: var(--accent);
  text-decoration: underline;
}

summary {
  cursor: pointer;
  font-size: 0.8rem;
  color: var(--text-muted);
}

summary:hover {
  color: var(--text);
}

details[open] > summary {
  margin-bottom: 10px;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 0.78rem;
  color: var(--text-sub);
}

.field input {
  width: 100%;
  background: var(--bg-input);
  border: 1px solid var(--border-mid);
  border-radius: 4px;
  color: var(--text);
  padding: 7px 10px;
  font-size: 0.88rem;
  outline: none;
}

.field input:focus {
  border-color: var(--accent);
}

.remember {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 0.8rem;
  color: var(--text-muted);
  cursor: pointer;
  user-select: none;
}

.error {
  background: var(--bg-error);
  border: 1px solid var(--red);
  border-radius: 4px;
  color: var(--red);
  font-size: 0.82rem;
  padding: 7px 10px;
}

.btn-connect {
  width: 100%;
  border: none;
  border-radius: 4px;
  cursor: pointer;
  font-size: 0.9rem;
  font-weight: 600;
  padding: 8px 16px;
  background: var(--accent);
  color: var(--bg);
}

.btn-connect:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.btn-connect:not(:disabled):hover {
  background: color-mix(in srgb, var(--accent) 80%, white);
}
</style>

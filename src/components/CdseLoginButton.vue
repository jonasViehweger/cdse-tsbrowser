<template>
  <div class="cdse-login">
    <button v-if="!device" class="btn-login" @click="login">Log in with CDSE</button>

    <div v-else class="device">
      <p>Approve this code on the CDSE page that just opened:</p>
      <p class="code">{{ device.userCode || '…' }}</p>
      <p class="small">
        CDSE's page names the generic “openEO” client, not this site. Approving lets
        <b>{{ host }}</b> use your CDSE account, including its processing units, until you
        disconnect here. Only approve a code you started yourself.
      </p>
      <p class="small">
        <a v-if="device.url" :href="device.url" target="_blank" rel="noopener">Open the CDSE login page</a>
        <template v-if="device.url"> if no tab opened. </template>Waiting for approval…
        <button class="link" @click="cancel">Cancel</button>
      </p>
    </div>

    <div v-if="error" class="error">{{ error }}</div>
  </div>
</template>

<script setup lang="ts">
import { ref, onUnmounted } from 'vue'
import { loginWithCdse } from '../services/auth'
import { invalidateWmsInstance } from '../services/wmsConfigApi'

const host = location.host
const device = ref<{ userCode: string; url: string } | null>(null)
const error = ref<string | null>(null)
let abort: AbortController | null = null

async function login() {
  // Open the CDSE tab now, while we still have the click (popup blockers), and point it at the
  // approval page once CDSE issued a code. If it's blocked, the link above does the same.
  const tab = window.open('', '_blank')
  abort = new AbortController()
  error.value = null
  device.value = { userCode: '', url: '' }
  try {
    await loginWithCdse({
      signal: abort.signal,
      show: ({ userCode, url }) => {
        device.value = { userCode, url }
        if (tab) tab.location.href = url
      },
    })
    // The cached WMS instance may belong to a previous account and would 403.
    invalidateWmsInstance()
  } catch (e) {
    tab?.close()
    if (!abort?.signal.aborted) error.value = e instanceof Error ? e.message : String(e)
  } finally {
    device.value = null
    abort = null
  }
}

function cancel() {
  abort?.abort(new DOMException('cancelled', 'AbortError'))
}

onUnmounted(cancel)
</script>

<style scoped>
.btn-login {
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

.btn-login:hover {
  background: color-mix(in srgb, var(--accent) 80%, white);
}

.device p {
  margin: 0 0 8px;
  font-size: 0.85rem;
  line-height: 1.5;
}

.code {
  font-family: ui-monospace, monospace;
  font-size: 1.4rem !important;
  font-weight: 600;
  letter-spacing: 0.08em;
  text-align: center;
  padding: 6px 0;
  background: var(--bg-panel);
  border: 1px solid var(--border-mid);
  border-radius: 4px;
}

.small {
  font-size: 0.78rem !important;
  color: var(--text-muted);
}

.device a {
  color: var(--accent);
  text-decoration: underline;
}

.link {
  background: none;
  border: none;
  padding: 0;
  color: var(--accent);
  text-decoration: underline;
  cursor: pointer;
  font-size: inherit;
}

.error {
  margin-top: 10px;
  background: var(--bg-error);
  border: 1px solid var(--red);
  border-radius: 4px;
  color: var(--red);
  font-size: 0.85rem;
  padding: 8px 12px;
}
</style>

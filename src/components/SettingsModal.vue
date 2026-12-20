<template>
  <div class="modal-overlay" @click.self="$emit('close')">
    <div class="modal-card">
      <div class="modal-header">
        <h2>Log in to CDSE</h2>
        <button class="close-btn" @click="$emit('close')">✕</button>
      </div>

      <!-- Logged in -->
      <template v-if="authStore.isAuthenticated">
        <p class="modal-description">
          <template v-if="authStore.cdseUser">Logged in to CDSE as <strong>{{ authStore.cdseUser }}</strong>.</template>
          <template v-else>Connected with client credentials <strong>{{ authStore.clientId }}</strong>.</template>
        </p>
        <div class="modal-actions">
          <button class="btn btn-secondary" @click="disconnect">Log out</button>
        </div>
      </template>

      <CdseLogin v-else />
    </div>
  </div>
</template>

<script setup lang="ts">
import { watch } from 'vue'
import { useAuthStore } from '../stores/auth'
import { disconnect } from '../services/auth'
import CdseLogin from './CdseLogin.vue'

const emit = defineEmits<{ close: [] }>()

const authStore = useAuthStore()

// The dialog is for logging in: close it once that worked.
watch(() => authStore.isAuthenticated, (ok) => { if (ok) emit('close') })
</script>

<style scoped>
.modal-overlay {
  position: fixed;
  inset: 0;
  background: var(--bg-overlay);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 1000;
}

.modal-card {
  background: var(--bg);
  border: 1px solid var(--border-mid);
  border-radius: 8px;
  padding: 24px;
  width: 420px;
  max-width: 90vw;
  color: var(--text);
}

.modal-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 12px;
}

.modal-header h2 {
  margin: 0;
  font-size: 1.1rem;
  font-weight: 600;
}

.close-btn {
  background: none;
  border: none;
  color: var(--text-muted);
  cursor: pointer;
  font-size: 1rem;
  padding: 4px;
  line-height: 1;
}

.close-btn:hover {
  color: var(--text);
}

.modal-description {
  font-size: 0.85rem;
  color: var(--text-muted);
  margin-bottom: 20px;
  line-height: 1.5;
}

.modal-actions {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
  margin-top: 20px;
}

.btn {
  border: none;
  border-radius: 4px;
  cursor: pointer;
  font-size: 0.9rem;
  padding: 8px 16px;
}

.btn-secondary {
  background: var(--bg-input);
  color: var(--text);
}

.btn-secondary:hover {
  background: var(--bg-hover);
}
</style>

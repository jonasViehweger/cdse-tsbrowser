<template>
  <component :is="DIALOGS[ui.dialog]" v-if="ui.dialog" :key="ui.dialog" @close="ui.closeDialog()" />
</template>

<script setup lang="ts">
import type { Component } from 'vue'
import { useUiStore, type CampaignDialog } from '../../stores/ui'
import NewCampaignDialog from './NewCampaignDialog.vue'
import OpenCampaignDialog from './OpenCampaignDialog.vue'
import EditCampaignDialog from './EditCampaignDialog.vue'
import AddPointsDialog from './AddPointsDialog.vue'
import GithubSyncDialog from './GithubSyncDialog.vue'

const ui = useUiStore()

const DIALOGS: Record<CampaignDialog, Component> = {
  new: NewCampaignDialog,
  open: OpenCampaignDialog,
  edit: EditCampaignDialog,
  points: AddPointsDialog,
  github: GithubSyncDialog,
}
</script>

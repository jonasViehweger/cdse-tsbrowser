import type { CampaignParams } from '../types/campaign'

/** A starting point for new campaigns: one JSON file each in ./templates. */
export interface CampaignTemplate extends Pick<CampaignParams, 'flagLabels' | 'fields'> {
  id: string
  name: string
  description?: string
}

const modules = import.meta.glob<Omit<CampaignTemplate, 'id'>>('./templates/*.json', { eager: true, import: 'default' })

/** In the order of their file names. */
export const CAMPAIGN_TEMPLATES: CampaignTemplate[] = Object.entries(modules)
  .sort(([a], [b]) => a.localeCompare(b))
  .map(([path, template]) => ({ ...template, id: path }))

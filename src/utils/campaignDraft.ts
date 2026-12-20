import type { CampaignField, CampaignParams } from '../types/campaign'

/** A campaign's form and flags while they are being edited. */
export interface DefinitionDraft {
  flags: { code: string; label: string }[]
  fields: (Omit<CampaignField, 'options'> & { options: string })[]
}

export function toDraft({ flagLabels, fields }: Pick<CampaignParams, 'flagLabels' | 'fields'>): DefinitionDraft {
  return {
    flags: Object.entries(flagLabels ?? {}).map(([code, label]) => ({ code, label })),
    fields: (fields ?? []).map(f => ({ ...f, options: (f.options ?? []).join(', ') })),
  }
}

/** Rows without a code or key are left out. */
export function fromDraft(draft: DefinitionDraft): Required<Pick<CampaignParams, 'flagLabels' | 'fields'>> {
  return {
    flagLabels: Object.fromEntries(
      draft.flags.filter(f => f.code.trim()).map(f => [f.code.trim(), f.label.trim()])
    ),
    fields: draft.fields.filter(f => f.key.trim()).map(({ options, ...f }) => ({
      ...f,
      key: f.key.trim(),
      label: f.label.trim() || f.key.trim(),
      ...(f.type === 'select' ? { options: splitOptions(options) } : {}),
    })),
  }
}

const splitOptions = (options: string) => options.split(',').map(s => s.trim()).filter(Boolean)

/** What is wrong with a draft, or '' if it can be used. */
export function draftProblem(draft: DefinitionDraft): string {
  const repeated = (values: string[]) => values.find((v, i) => v && values.indexOf(v) !== i)

  const code = repeated(draft.flags.map(f => f.code.trim()))
  if (code) return `Flag ${code} is defined twice.`
  if (draft.flags.some(f => !f.code.trim() && f.label.trim())) return 'Every flag needs a code.'

  const key = repeated(draft.fields.map(f => f.key.trim()))
  if (key) return `There are two fields with the key "${key}".`
  for (const f of draft.fields) {
    const k = f.key.trim()
    if (!k && f.label.trim()) return `The field "${f.label.trim()}" needs a key.`
    if (k === 'flags' || (k === 'sample_id' && f.type !== 'display')) return `"${k}" can't be used as a key, it is reserved.`
    if (k && f.type === 'select' && !splitOptions(f.options).length) return `"${f.label.trim() || k}" needs at least one option.`
  }
  return ''
}

import { describe, it, expect } from 'vitest'
import { withoutUnknownPanels } from './migrate'

const KNOWN = new Set(['map'])
const leaf = (id: string, ...views: string[]) => ({ type: 'leaf', data: { id, views, activeView: views[0] }, size: 1 })
const layout = (data: unknown[], ...ids: string[]) => ({
  grid: { root: { type: 'branch', data } },
  panels: Object.fromEntries(ids.map(id => [id, { id, contentComponent: id.split('-')[0] }])),
  activeGroup: '1',
})

describe('withoutUnknownPanels', () => {
  it('returns layouts without any as they are', () => {
    const saved = layout([leaf('1', 'map-1')], 'map-1')
    expect(withoutUnknownPanels(saved, KNOWN)).toBe(saved)
  })
  it('removes them along with groups they leave empty', () => {
    const saved = layout(
      [leaf('1', 'admin'), { type: 'branch', data: [leaf('2', 'admin2')] }, leaf('3', 'admin3', 'map-1')],
      'admin', 'admin2', 'admin3', 'map-1',
    )
    expect(withoutUnknownPanels(saved, KNOWN)).toEqual({
      grid: { root: { type: 'branch', data: [leaf('3', 'map-1')] } },
      panels: { 'map-1': saved.panels['map-1'] },
    })
  })
  it('is null if nothing is left', () => {
    expect(withoutUnknownPanels(layout([leaf('1', 'admin')], 'admin'), KNOWN)).toBeNull()
  })
})

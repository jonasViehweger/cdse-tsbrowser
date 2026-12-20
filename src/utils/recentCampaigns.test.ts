import { describe, it, expect, vi, beforeEach } from 'vitest'
import { idb, clearIdb } from '../test/fakeCampaignIdb'
import { listCampaigns } from './recentCampaigns'

vi.mock('./campaignIdb', () => import('../test/fakeCampaignIdb'))

const point = (id: number) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [id, id] }, properties: { sample_id: id } })

beforeEach(() => {
  clearIdb()
  idb.schemas.set('A', JSON.stringify({ name: 'A' }))
  idb.features.set('A', JSON.stringify([point(1), point(2)]))
  idb.records.set('A', JSON.stringify({ 1: { kind: 'x' } }))
})

describe('listCampaigns', () => {
  it('works out the progress of campaigns from earlier versions only once', async () => {
    const expected = [{ name: 'A', openedAt: 0, total: 2, done: 1, onGithub: false }]
    expect(await listCampaigns()).toEqual(expected)
    idb.features.clear()
    expect(await listCampaigns()).toEqual(expected)
  })

  it('puts the last used one first', async () => {
    idb.schemas.set('B', JSON.stringify({ name: 'B' }))
    idb.meta.set('B', JSON.stringify({ openedAt: 5, total: 0, done: 0 }))
    expect((await listCampaigns()).map(c => c.name)).toEqual(['B', 'A'])
  })
})

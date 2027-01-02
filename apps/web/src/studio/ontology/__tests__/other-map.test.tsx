/** The list, the entry and the decisions for a map that is no project's (CMP-4): other calls, and other words where Studio speaks about its project. */
import { describe, expect, test } from 'bun:test'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import type { StudioMapEntry, StudioMapKey } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { platform } from '../../../shell/platform'
import { Decisions } from '../Decisions'
import { EntryStore } from '../entry-store'
import { EntryView } from '../EntryView'
import type { MapCalls } from '../map-calls'
import { MapStore } from '../map-store'
import { MapWords } from '../map-text'
import { NO_FILTERS, type MapFilters } from '../place'
import { DIGEST, entry, item, list } from './made-up'

setupI18n()
const html = (node: ReactNode) => renderToStaticMarkup(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>)

/** A map in memory, whose list can be asked for something that no project has. */
interface WithArea extends MapFilters { area: string | null }
function inMemory() {
  const asked: unknown[] = []
  const rule = entry({ id: 'refund', title: 'Refunds' })
  const calls: MapCalls<WithArea> = {
    name: 'company',
    list: async (filters, page) => { asked.push(['list', filters.area, page]); return list([item('refund')]) },
    get: async (key) => { asked.push(['get', key]); return rule },
    decide: async (key, body) => { asked.push(['decide', key, body.decision]); return { entry: { ...rule, state: 'approved', revision: 2 }, version: null } },
    approve: async () => ({ approved: [], version: 1 }),
    history: async () => ({ decisions: [], more: false }),
  }
  return { asked, calls, rule }
}

describe('a map that is no project', () => {
  test('is read and decided with its own calls and its own filters', async () => {
    const { asked, calls } = inMemory()
    const store = new MapStore(calls, 0, { ...NO_FILTERS, area: null })
    await store.read({ ...NO_FILTERS, area: 'sales' })
    expect(store.getSnapshot().entries.map(({ id }) => id)).toEqual(['refund'])
    const one = new EntryStore(calls)
    const key: StudioMapKey = { kind: 'rule', id: 'refund' }
    await one.open(key)
    expect((await one.decide(key, { decision: 'approve', seen: DIGEST('a'), revision: 1 }, () => {}))?.entry.state).toBe('approved')
    expect(asked).toEqual([['list', 'sales', { limit: 50 }], ['get', key], ['decide', key, 'approve']])
  })

  test('says its own words where Studio speaks about the project, and no word of a package or a file', () => {
    const { calls, rule } = inMemory()
    const draw = (one: StudioMapEntry) => (
      <EntryView calls={calls} entry={one} was={null} refused={null} busy={false} mayDecide uses={<p>Nobody</p>} hrefOf={() => '#'} onDecide={() => {}} onSeen={() => {}}>
        <Decisions formOf={null} entry={one} sending={null} calls={calls} client={platform} orgId="o" roles={[]} onDecide={() => {}} onChange={() => {}} onLater={() => {}} />
      </EntryView>
    )
    const words = { 'studio.map.does.rule': 'studio.map.kind.rule', 'studio.map.decide.later': 'common.close' }
    const [project, company] = [html(draw(rule)), html(<MapWords.Provider value={words}>{draw(rule)}</MapWords.Provider>)]
    expect(project).toContain(i18n.t('studio.map.does.rule'))
    expect(company).not.toContain(i18n.t('studio.map.does.rule'))
    expect(company).toMatch(new RegExp(`data-later="">${i18n.t('common.close')}<`))
    // everything else is the same
    expect(company.replace(i18n.t('common.close'), i18n.t('studio.map.decide.later')).length).toBe(project.length - i18n.t('studio.map.does.rule').length + i18n.t('studio.map.kind.rule').length)
    expect(company).not.toContain('data-entry-uses')
  })
})

/**
 * SCP-1's page of demands without a browser: the project's lists, what is read and what waits, a demand in the list and
 * one to decide, the filters, a change of many, and the sections; for people who change demands and for those who read.
 * The clicks are checked in a browser (`e2e/specs/specs-demands.e2e.ts`).
 */
import { describe, expect, test } from 'bun:test'
import { DEMAND_STATES } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { DemandSourceLine } from '../DemandDialog'
import { BulkBar, DemandFilterBar, DemandRow, StateCounts } from '../DemandRows'
import { AllLists, ListProgress, type ListHeadProps } from '../ListOverview'
import { NO_FILTERS } from '../model'
import { Quote, RequirementName, StateBadge, type DemandsClient } from '../parts'
import { SectionsView } from '../SectionsView'
import { WaitingRow } from '../WaitingRow'
import { demand, EDDIE, id, list, ORG, PROJECT, requirement, section } from './fixtures'

const noop = () => undefined
const client = { call: () => Promise.reject(new Error('no request here')), download: () => Promise.reject(new Error('no request here')) } as unknown as DemandsClient
const has = (markup: string, attribute: string) => markup.includes(attribute)

describe('the lists of a project', () => {
  const lists = (items: ReturnType<typeof list>[], mayEdit = true) => render(<AllLists lists={items} orgSlug="acme-dev" projectKey="NEX" titleId="t" mayEdit={mayEdit} />)
  test('each with its name, kind, numbers and what is left to do', () => {
    const markup = lists([list(), list({ id: id(30), name: '<b>Contract</b>', kind: 'contract', edition: 2, sections: { total: 9, read: 4 }, counts: { ...list().counts, listed: 1, open: 1, met: 0, refused: 0, waiting: 7 } })])
    const text = textOf(markup)
    expect(text).toContain('300 demands: 290 Open, 8 Met, 2 Refused')
    expect(text).toContain('1 demand: 1 Open')
    expect(text).toContain(en('specs.demands.list.edition', { edition: 2 }))
    expect(text).toContain(en('specs.demands.list.unread_other', { count: 5, total: 9 }))
    expect(text).toContain(en('specs.demands.list.waiting_other', { count: 7 }))
    expect(markup).not.toContain('<b>Contract')
    expect(markup).toContain(`/o/acme-dev/specs/NEX/demands?list=${id(30)}`)
  })
  test('none yet: a person who may make one is told how', () => {
    expect(textOf(lists([]))).toContain(en('specs.demands.emptyWriter'))
    expect(textOf(lists([], false))).toBe(en('specs.demands.empty'))
  })
})

describe('what is read and what waits', () => {
  const head = (over: Partial<ListHeadProps> = {}) => render(<ListProgress list={list()} mayEdit agentOn reading={null} waitingHref="/w" proposedHref="/p" onAgentRead={noop} onRulesRead={noop} onNewEdition={noop} {...over} />)
  const half = list({ sections: { total: 5, read: 2 }, counts: { ...list().counts, waiting: 3, proposed: 2 } })
  test('sections nobody read: the agent or the rules go on; a reader is only told', () => {
    expect([has(head({ list: half }), 'data-demands-agent-read'), has(head({ list: half }), 'data-demands-rules-read')]).toEqual([true, true])
    expect(has(head({ list: half, agentOn: false }), 'data-demands-agent-read')).toBe(false)
    const reader = head({ list: half, mayEdit: false })
    expect(reader).not.toContain('<button')
    expect(textOf(reader)).toContain('2 of 5')
    expect([...reader.matchAll(/href="([^"]+)"/g)].map((m) => m[1])).toEqual(['/w', '/p'])
    expect(head()).not.toContain('<button')
  })
  test('while the rules read, both buttons wait and say what is left', () => {
    const markup = head({ list: half, reading: { left: 3 } })
    expect(markup.match(/disabled=""/g)).toHaveLength(2)
    expect(textOf(markup)).toContain(en('specs.demands.progress.rulesBusy', { left: 3 }))
  })
  test('what the last comparison found, and a newer version of a file', () => {
    const comparison = { ready: true, same: 283, changed: 12, renumbered: 0, added: 3, dropped: 2 }
    const text = textOf(head({ list: list({ edition: 2, comparison }) }))
    for (const n of [283, 12, 3, 2]) expect(text).toContain(String(n))
    expect(textOf(head({ list: list({ edition: 2, comparison: { ...comparison, ready: false } }) }))).toContain(en('specs.demands.progress.comparing', { edition: 2 }))
    // the name of a file the reader may not open is not known
    const newer = list({ files: [{ ...list().files[0]!, name: null, isNewer: true }] })
    expect(textOf(head({ list: newer }))).toContain(en('specs.demands.files.hidden'))
    expect(has(head({ list: newer, mayEdit: false }), '<button')).toBe(false)
  })
})

describe('a demand in the list', () => {
  const row = (over: Parameters<typeof demand>[0], onTick: ((on: boolean) => void) | null = noop) => render(<ul><DemandRow demand={demand(over)} orgSlug="acme-dev" projectKey="NEX" href="/d" ticked={false} onTick={onTick} /></ul>)
  test('its number, words, state, requirements, owner and day; the words are text', () => {
    const markup = row({ text: '<img src=x onerror=alert(1)> must work', state: 'met', requirements: [requirement(), requirement({ id: id(21), anchor: '2.1', status: 'proposed' })], ownerUserId: EDDIE.userId, ownerName: EDDIE.name, dueOn: '2027-01-31' })
    expect(markup).not.toContain('<img')
    const text = textOf(markup)
    for (const words of ['1.1', 'Met', 'Must', 'Invoices 1.2', EDDIE.name, '2027']) expect(text).toContain(words)
    expect([...markup.matchAll(/data-row-requirement="([^"]+)" data-status="([a-z]+)"/g)].map((m) => [m[1], m[2]])).toEqual([['1.2', 'accepted'], ['2.1', 'proposed']])
    expect(markup).toContain('/o/acme-dev/specs/NEX/s/invoices/requirements')
    expect(markup).toContain(`aria-label="${en('specs.demands.bulk.tick', { name: '1.1' })}"`)
  })
  test('a reader ticks nothing; an owner whose account is gone has no name; the rest of many requirements is counted', () => {
    const markup = row({ ownerUserId: id(99), requirements: [1, 2, 3, 4, 5].map((n) => requirement({ id: id(40 + n), anchor: `1.${n}` })) }, null)
    expect(markup).not.toContain('checkbox')
    expect(textOf(markup)).toContain(en('specs.demands.owner.former'))
    expect(markup.match(/data-row-requirement/g)).toHaveLength(3)
    expect(textOf(markup)).toContain(en('specs.demands.requirement.more', { count: 2 }))
  })
  test('why it is open again is said while it is open', () => {
    expect(textOf(row({ note: 'requirement_gone' }))).toContain(en('specs.demands.note.requirementGone'))
    expect(textOf(row({ note: 'requirement_gone', state: 'refused', reason: 'x' }))).not.toContain(en('specs.demands.note.requirementGone'))
  })
  test('where its words stand: the file, the headings and the row; a file the reader may not open has no name', () => {
    const line = (over: Parameters<typeof demand>[0], files = list().files) => textOf(render(<DemandSourceLine demand={demand(over)} files={files} />))
    expect(line({})).toBe(`Annex A.xlsx › Invoices › ${en('specs.demands.field.row', { row: 3 })}`)
    expect(line({ headingPath: [], row: null }, [{ ...list().files[0]!, name: null }])).toBe(en('specs.demands.files.hidden'))
    expect(line({ fileId: null, headingPath: [], row: null })).toBe(en('specs.demands.field.byHand'))
  })
})

test('a requirement: a link to its document; one that is gone has none; a feature opens at its heading', () => {
  const name = (over: Parameters<typeof requirement>[0]) => render(<RequirementName orgSlug="acme-dev" projectKey="NEX" requirement={requirement(over)} />)
  expect(name({})).toContain('href="/o/acme-dev/specs/NEX/s/invoices/requirements')
  expect(name({ isGone: true })).not.toContain('<a ')
  expect(textOf(name({ isGone: true }))).toContain(en('specs.demands.requirement.gone'))
  const feature = name({ documentKind: 'feature', specSlug: null, documentName: 'billing', title: 'Billing', anchor: '#payment-rules' })
  expect(feature).toMatch(/href="[^"]*billing[^"]*#payment-rules"/)
  expect(textOf(feature)).not.toContain('#payment')
  // a document of a spec that has no page any more
  expect(name({ specSlug: null, documentName: null })).not.toContain('<a ')
})

test('each state is said in words, never by its colour alone', () => {
  const words = DEMAND_STATES.map((s) => textOf(render(<StateBadge state={s} />)))
  expect(new Set(words).size).toBe(DEMAND_STATES.length)
})

test('long words of the source are reached by the keyboard where they scroll', () => {
  expect(render(<Quote scrolls="The words">x</Quote>)).toMatch(/tabindex="0".*aria-label="The words"/)
  expect(render(<Quote>x</Quote>)).not.toContain('tabindex')
})

describe('to decide', () => {
  const row = (over: Parameters<typeof demand>[0], onDecide: ((d: string) => void) | null = noop) => render(<ul><WaitingRow demand={demand(over)} files={list().files} ticked={false} busy={false} onTick={onDecide ? noop : null} onDecide={onDecide} /></ul>)
  const replaces = { id: id(12), number: '1.1', text: 'Invoices must be kept for 10 years.' }
  test('other words stand beside the old ones, another number beside the old number', () => {
    const words = textOf(row({ status: 'found', pending: 'change', text: 'Invoices must be kept for 12 years.', replaces }))
    expect(words).toContain('for 10 years')
    expect(words).toContain('for 12 years')
    expect(words).toContain(en('specs.demands.waiting.takeWords'))
    expect(textOf(row({ status: 'found', pending: 'number', number: '1.2', replaces }))).toContain(en('specs.demands.waiting.numbers', { before: '1.1', now: '1.2' }))
  })
  test('each decision says what it does and to which demand; a reader decides nothing', () => {
    for (const pending of ['add', 'change', 'number', 'drop'] as const) {
      const markup = row({ status: pending === 'drop' ? 'listed' : 'found', pending, ...(pending === 'change' || pending === 'number' ? { replaces } : {}) })
      expect(markup.match(/<button[^>]*aria-label="[^"]*1\.1/g), pending).toHaveLength(2)
      expect(row({ status: 'found', pending }, null)).not.toContain('<button')
    }
  })
})

describe('filters and a change of many', () => {
  test('the numbers of the list are buttons, and one is pressed', () => {
    const markup = render(<StateCounts counts={list().counts} state="met" onState={noop} />)
    expect([...markup.matchAll(/aria-pressed="(true|false)"[^>]*data-demand-count="([a-z_]+)"/g)].filter((m) => m[1] === 'true').map((m) => m[2])).toEqual(['met'])
  })
  test('an owner who left the project stays in the filter; what waits has fewer filters', () => {
    const bar = (owner: string | null, isAnswered = true) => render(<DemandFilterBar filters={{ ...NO_FILTERS, owner, section: id(11) }} people={[EDDIE]} sectionTitle="Invoices" isAnswered={isAnswered} onFilters={noop} />)
    expect(textOf(bar(id(99)))).toContain(en('specs.demands.owner.former'))
    expect(textOf(bar(EDDIE.userId))).not.toContain(en('specs.demands.owner.former'))
    expect(bar(null, false)).not.toContain('data-demand-filter="owner"')
    expect(textOf(bar(null))).toContain(en('specs.demands.filter.section', { section: 'Invoices' }))
  })
  test('nothing to change yet: the button waits; proposed requirements are decided there too', () => {
    const bar = (proposed: number) => render(<BulkBar count={50} proposed={proposed} people={[EDDIE]} busy={false} onChange={noop} onLinks={noop} />)
    expect(bar(0)).toMatch(/<button[^>]*disabled=""[^>]*data-bulk-apply/)
    expect(textOf(bar(0))).toContain(en('specs.demands.bulk.apply_other', { count: 50 }))
    expect([bar(0), bar(3)].map((m) => (m.match(/data-bulk-links/g) ?? []).length)).toEqual([0, 2])
  })
})

test('sections: who read each, and the places nobody named; the file is named when there are several', () => {
  const sections = [section(), section({ id: id(12), position: 2, title: '', places: 5, found: 3 }), section({ id: id(13), position: 3, readBy: null, found: 0, places: 0 })]
  const view = (over = list()) => render(<SectionsView client={client} orgId={ORG} projectId={PROJECT} list={over} sections={{ status: 'ready', value: sections }} mayEdit demandsHref={() => '/d'} onRetry={noop} onChanged={noop} />)
  const markup = view()
  expect([...markup.matchAll(/data-section-gap="(\d+)"/g)].map((m) => m[1])).toEqual(['2'])
  const text = textOf(markup)
  for (const key of ['specs.demands.section.untitled', 'specs.demands.section.notRead', 'specs.demands.section.byAgent']) expect(text).toContain(en(key))
  expect(text).not.toContain('Annex A.xlsx')
  expect(textOf(view(list({ files: [...list().files, { ...list().files[0]!, fileId: id(50), name: 'Annex B.docx' }] })))).toContain('Annex A.xlsx')
})

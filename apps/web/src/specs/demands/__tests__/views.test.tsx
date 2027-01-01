/**
 * SCP-1's page of demands without a browser: the project's lists, what is read and what waits, a demand in the list and
 * one to decide, the filters, a change of many, and the sections; for people who change demands and for those who read.
 * SCP-2: clauses of a contract with how far they are, lists for named people, and what stands outside the contract.
 * The clicks are checked in a browser (`e2e/specs/specs-demands.e2e.ts`, `specs-contract-scope.e2e.ts`).
 */
import { describe, expect, test } from 'bun:test'
import { CLAUSE_DELIVERIES, DEMAND_LIMITS, DEMAND_STATES } from '@nexgile/platform-client'
import { setupI18n } from '@nexgile/shared/i18n'
import { en, render, textOf } from '../../__tests__/fixtures'
import { ClauseFacts, ClauseFields, clauseFormOf, ClauseLine, DeliveryCounts, DeliveryState } from '../clause'
import { DemandSourceLine } from '../DemandDialog'
import { BulkBar, DemandFilterBar, DemandRow, StateCounts } from '../DemandRows'
import { ListInShort } from '../ListBar'
import { AllLists, ListProgress, type ListHeadProps } from '../ListOverview'
import { LimitedLists, PeopleField } from '../ListPeople'
import { NO_FILTERS, todayOf } from '../model'
import { MarkBar, OutsideCounts, OutsideRow } from '../OutsideView'
import { Quote, RequirementName, StateBadge, type DemandsClient } from '../parts'
import { SectionsView } from '../SectionsView'
import { WaitingRow } from '../WaitingRow'
import { AT, clause, demand, EDDIE, id, list, ORG, outside, PROJECT, requirement, section } from './fixtures'

// the days that tell two of one name apart are written with the texts of the app
setupI18n()

const noop = () => undefined
const client = { call: () => Promise.reject(new Error('no request here')), download: () => Promise.reject(new Error('no request here')) } as unknown as DemandsClient
const has = (markup: string, attribute: string) => markup.includes(attribute)

describe('the lists of a project', () => {
  const lists = (items: ReturnType<typeof list>[], mayEdit = true, hasOthers = false) => render(<AllLists lists={items} hasOthers={hasOthers} orgSlug="acme-dev" projectKey="NEX" titleId="t" mayEdit={mayEdit} controlsOn />)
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
  test('two lists of one name are told apart by the day they are from, also in the link', () => {
    const markup = lists([list({ editionStartedAt: '2026-12-01T10:00:00.000Z' }), list({ id: id(33), name: list().name.toUpperCase(), editionStartedAt: '2026-12-20T10:00:00.000Z' }), list({ id: id(34), name: 'Another' })])
    const links = [...markup.matchAll(/data-demand-list-link="">(.*?)<\/a>/g)].map((m) => textOf(m[1]!))
    expect(links).toEqual([`${list().name} (since Dec 1, 2026)`, `${list().name.toUpperCase()} (since Dec 20, 2026)`, 'Another'])
  })
  test('a regulation: only what is not relevant is counted, since its other states are worked out; a list of the organisation says so', () => {
    const regulation = list({ kind: 'regulation', isOrganisations: true, counts: { ...list().counts, listed: 60, open: 58, met: 0, refused: 0, not_a_demand: 2 } })
    const markup = lists([regulation])
    expect(textOf(markup)).toContain(`60 demands: 2 ${en('specs.controls.answer.notRelevant')}`)
    expect(textOf(markup)).not.toContain(en('specs.demands.state.open'))
    expect(markup).toContain('data-list-organisations')
    expect(lists([list()])).not.toContain('data-list-organisations')
  })
  test('none yet: a person who may make one is told how', () => {
    expect(textOf(lists([]))).toContain(en('specs.demands.emptyWriter'))
    expect(textOf(lists([], false))).toBe(en('specs.demands.empty'))
    // SCP-2: there are some, for others
    expect(textOf(lists([], true, true))).toBe(en('specs.demands.emptyLimited'))
  })
})

test('under the bar of one list: what it was read from, its version, whose it is and whom it is for', () => {
  const short = (over: Partial<ReturnType<typeof list>>) => render(<ListInShort list={list(over)} />)
  const file = list().files[0]!
  expect(textOf(short({ files: [{ ...file, name: 'Tender <b>1</b>.pdf' }, { ...file, name: null }] }))).toContain(`Tender <b>1</b>.pdf, ${en('specs.demands.files.hidden')}`)
  // the bar says the kind
  expect(short({})).not.toContain('data-list-kind')
  expect(short({ edition: 2 })).toContain('data-list-edition="2"')
  expect(short({ isOrganisations: true })).toContain('data-list-organisations')
  expect(textOf(short({ files: [], sections: { total: 0, read: 0 } }))).toBe(en('specs.controls.list.noFile'))
  expect(textOf(short({ files: [] }))).toBe(en('specs.demands.files.gone'))
  const limited = short({ people: [{ userId: id(80), name: 'Ann' }, { userId: id(81), name: null }] })
  expect(limited).toContain('data-list-limited')
  expect(limited).toContain('data-list-people-names="2"')
  expect(textOf(limited)).toContain(`Ann and ${en('specs.demands.owner.former')}`)
})

test('the dialog of a new list says that the files may be in the Knowledge of the settings too', () => {
  expect(en('specs.demands.new.intro')).toContain('in Knowledge, here or in the settings')
})

describe('what is read and what waits', () => {
  const head = (over: Partial<ListHeadProps> = {}) => render(<ListProgress list={list()} mayEdit agentOn reading={null} waitingHref="/w" proposedHref="/p" onAgentRead={noop} onRulesRead={noop} onNewEdition={noop} {...over} />)
  const half = list({ sections: { total: 5, read: 2 }, counts: { ...list().counts, waiting: 3, proposed: 2 } })
  test('one place looks like a demand, more places look like one', () => {
    expect(textOf(head({ list: list({ places: 1, found: 0 }) }))).toContain('1 place looks like a demand, and 0 demands were found.')
    expect(textOf(head({ list: list({ places: 2, found: 1 }) }))).toContain('2 places look like a demand, and 1 demand was found.')
  })
  test('sections nobody read: the agent or the rules go on; a reader is only told', () => {
    expect([has(head({ list: half }), 'data-demands-agent-read'), has(head({ list: half }), 'data-demands-rules-read')]).toEqual([true, true])
    expect(has(head({ list: half, agentOn: false }), 'data-demands-agent-read')).toBe(false)
    const reader = head({ list: half, mayEdit: false })
    expect(reader).not.toContain('<button')
    expect(textOf(reader)).toContain('2 of 5')
    expect([...reader.matchAll(/href="([^"]+)"/g)].map((m) => m[1])).toEqual(['/w', '/p'])
    expect(head()).not.toContain('<button')
  })
  test('a list without a file has nothing to read', () => {
    const empty = list({ kind: 'regulation', files: [], sections: { total: 0, read: 0 }, places: 0, found: 0 })
    expect(head({ list: empty })).toBe('')
    // what the agent proposed still waits
    expect(textOf(head({ list: { ...empty, counts: { ...empty.counts, proposed: 2 } } }))).toBe(`${en('specs.demands.progress.proposed_other', { count: 2 })} ${en('specs.demands.progress.decide')}`)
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
  const row = (over: Parameters<typeof demand>[0], onTick: ((on: boolean) => void) | null = noop, isControl = false) => render(<ul><DemandRow demand={demand(over)} orgSlug="acme-dev" projectKey="NEX" href="/d" isControl={isControl} ticked={false} onTick={onTick} /></ul>)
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
  test('a control has a title beside its words, and is relevant or not: nobody types another state', () => {
    const text = textOf(row({ title: 'Access rights' }, noop, true))
    expect(text).toContain('Access rights')
    expect(text).toContain(en('specs.controls.answer.relevant'))
    expect(textOf(row({ state: 'not_a_demand', reason: 'x' }, noop, true))).toContain(en('specs.controls.answer.notRelevant'))
    expect(textOf(row({ state: 'not_a_demand' }))).toContain(en('specs.demands.state.notADemand'))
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
    const markup = render(<StateCounts counts={list().counts} state="met" isControls={false} onState={noop} />)
    expect([...markup.matchAll(/aria-pressed="(true|false)"[^>]*data-demand-count="([a-z_]+)"/g)].filter((m) => m[1] === 'true').map((m) => m[2])).toEqual(['met'])
  })
  test('the controls of a regulation are relevant or not', () => {
    const markup = render(<StateCounts counts={list().counts} state={null} isControls onState={noop} />)
    expect([...markup.matchAll(/data-demand-count="([a-z_]+)"/g)].map((m) => m[1])).toEqual(['listed', 'open', 'not_a_demand'])
    const bar = (isControls: boolean, mayEditList: boolean) => render(<BulkBar count={2} proposed={0} people={[]} busy={false} isControls={isControls} mayEditList={mayEditList} onChange={noop} onLinks={noop} onClear={noop} />)
    expect([...bar(true, true).matchAll(/<option value="(open|met|partly_met|refused|not_a_demand)"/g)].map((m) => m[1])).toEqual(['open', 'not_a_demand'])
    expect(bar(false, true)).toContain('value="met"')
    // the kind is the list's: a project that uses a list of the organisation does not change it
    expect([bar(true, true).includes('data-bulk-field="kind"'), bar(true, false).includes('data-bulk-field="kind"')]).toEqual([true, false])
  })
  test('an owner who left the project stays in the filter; what waits has fewer filters', () => {
    const bar = (owner: string | null, isAnswered = true) => render(<DemandFilterBar filters={{ ...NO_FILTERS, owner, section: id(11) }} people={[EDDIE]} sectionTitle="Invoices" isAnswered={isAnswered} onFilters={noop} />)
    expect(textOf(bar(id(99)))).toContain(en('specs.demands.owner.former'))
    expect(textOf(bar(EDDIE.userId))).not.toContain(en('specs.demands.owner.former'))
    expect(bar(null, false)).not.toContain('data-demand-filter="owner"')
    expect(textOf(bar(null))).toContain(en('specs.demands.filter.section', { section: 'Invoices' }))
  })
  test('nothing to change yet: the button waits; proposed requirements are decided there too', () => {
    const bar = (proposed: number) => render(<BulkBar count={50} proposed={proposed} people={[EDDIE]} busy={false} isControls={false} mayEditList onChange={noop} onLinks={noop} onClear={noop} />)
    expect(bar(0)).toMatch(/<button[^>]*disabled=""[^>]*data-bulk-apply/)
    expect(textOf(bar(0))).toContain(en('specs.demands.bulk.apply_other', { count: 50 }))
    expect([bar(0), bar(3)].map((m) => (m.match(/data-bulk-links/g) ?? []).length)).toEqual([0, 2])
  })
})

describe('a clause of a contract (SCP-2)', () => {
  test('its row says what is handed over, how far that is, and when it is overdue', () => {
    const line = (over: Parameters<typeof clause>[0], dueOn: string | null = null) => render(<ClauseLine demand={demand({ dueOn, clause: clause(over) })} today="2026-12-23" />)
    const late = line({ delivery: 'in_work', hasPenalty: true, deliverable: '<i>Archive</i>' }, '2026-12-22')
    expect([has(late, 'data-clause-overdue'), has(late, 'data-clause-penalty'), has(late, 'data-clause-delivery="in_work"'), has(late, '<i>')]).toEqual([true, true, true, false])
    expect([line({}, '2026-12-23'), line({ delivery: 'done' }, '2026-12-22')].map((m) => has(m, 'data-clause-overdue'))).toEqual([false, false])
    expect(textOf(line({ delivery: 'accepted', accepted: { on: '2026-12-01', proof: 'Record 12', byName: null } }))).toMatch(/Accepted on .*2026/)
    // one that only says something, and a demand of a tender
    expect(line({ deliverable: null })).toBe('')
    expect(render(<ClauseLine demand={demand()} today={todayOf()} />)).toBe('')
  })
  test('the numbers above the list are buttons; none when no clause names a deliverable', () => {
    const counts = { total: 5, not_started: 2, in_work: 1, done: 1, accepted: 1 }
    const markup = render(<DeliveryCounts counts={counts} chosen="done" onChoose={noop} />)
    expect([...markup.matchAll(/aria-pressed="(true|false)"[^>]*data-delivery-count="([a-z_]+)"/g)].map((m) => [m[2], m[1]])).toEqual([['named', 'false'], ...CLAUSE_DELIVERIES.map((d) => [d, String(d === 'done')])])
    expect([...markup.matchAll(/data-count="(\d)"/g)].map((m) => Number(m[1]))).toEqual([5, 2, 1, 1, 1])
    expect(render(<DeliveryCounts counts={{ total: 0, not_started: 0, in_work: 0, done: 0, accepted: 0 }} chosen={null} onChoose={noop} />)).toBe('')
  })
  test('a clause that waits is decided with its day, deliverable, acceptance and penalty', () => {
    const facts = (over: Parameters<typeof clause>[0] | null, isWaiting = true) => render(<ClauseFacts demand={demand({ dueOn: '2027-01-31', clause: over && clause(over) })} isWaiting={isWaiting} />)
    const names = (markup: string) => [...markup.matchAll(/data-clause-fact="([a-z]+)"/g)].map((m) => m[1])
    expect(names(facts({ acceptance: 'By a test', hasPenalty: false }))).toEqual(['deliverable', 'due', 'acceptance', 'penalty'])
    expect(names(facts({}, false))).toEqual(['deliverable'])
    expect(facts(null)).toBe('')
    expect(textOf(facts({ deliverable: null }, false))).toBe(en('specs.demands.clause.none'))
  })
  test('how far the work is, and who recorded the acceptance; nobody is named who left', () => {
    const state = (over: Parameters<typeof clause>[0]) => textOf(render(<DeliveryState clause={clause(over)} />))
    expect(state({})).toContain(en('specs.demands.delivery.noWork'))
    expect(state({ delivery: 'in_work', work: { total: 3, done: 1 } })).toContain(en('specs.demands.delivery.work_other', { count: 3, done: 1 }))
    expect(state({ accepted: { on: '2026-12-01', proof: 'Record 12', byName: EDDIE.name } })).toMatch(/recorded by Eddie Editor: +Record 12/)
    expect(state({ accepted: { on: '2026-12-01', proof: 'Record 12', byName: null } })).toMatch(/2026 Record 12/)
  })
  test('the fields of its dialog say what is missing only once the person saves', () => {
    const fields = (tried: boolean) => render(<ClauseFields id="d" form={{ ...clauseFormOf(clause()), acceptedOn: '2026-12-01' }} busy={false} tried={tried} onChange={noop} />)
    expect([...fields(true).matchAll(/data-clause-field="([A-Za-z]+)"/g)].map((m) => m[1])).toEqual(['deliverable', 'acceptance', 'penalty', 'acceptedOn', 'proof'])
    expect([fields(false), fields(true)].map((m) => textOf(m).includes(en('specs.demands.clause.proofMissing')))).toEqual([false, true])
    expect(fields(true)).toMatch(/id="d-proof"[^>]*aria-invalid="true"/)
  })
})

describe('a list for named people (SCP-2)', () => {
  const people = [EDDIE, { userId: id(8), name: null }]
  test('is marked, and names its people; who manages the project sees that others are there and not what is in them', () => {
    const open = render(<AllLists lists={[list({ people }), list({ id: id(31), kind: 'contract', delivery: { total: 4, not_started: 1, in_work: 1, done: 1, accepted: 1 } })]} hasOthers={false} orgSlug="acme-dev" projectKey="NEX" titleId="t" mayEdit controlsOn={false} />)
    expect(open.match(/data-list-limited/g)).toHaveLength(1)
    expect(textOf(open)).toContain(`Eddie Editor and ${en('specs.demands.owner.former')}`)
    expect(textOf(open)).toContain(en('specs.demands.delivery.summary_other', { count: 4, done: 2, accepted: 1 }))
    const others = (mayEdit: boolean) => render(<LimitedLists lists={[{ id: id(32), name: 'Contract', kind: 'contract', people, revision: 1 }]} mayEdit={mayEdit} onPeople={noop} />)
    expect(others(true)).not.toContain('<a ')
    expect([has(others(true), 'data-limited-list-people'), has(others(false), 'data-limited-list-people')]).toEqual([true, false])
    expect(render(<LimitedLists lists={[]} mayEdit onPeople={noop} />)).toBe('')
    // everybody on it left the organisation: a manager reads it, and names somebody
    const left = render(<LimitedLists lists={[{ id: id(32), name: 'Contract', kind: 'contract', people: [], revision: 1 }]} mayEdit onPeople={noop} />)
    expect([textOf(left).includes(en('specs.demands.people.nobody')), has(left, 'data-limited-list-people')]).toEqual([true, true])
  })
  test('who makes it is on it and cannot be taken off there; a full list takes nobody more', () => {
    const field = (value: Array<{ userId: string; name: string | null }> | null, fixed: typeof EDDIE | null = EDDIE) => render(<PeopleField client={client} orgId={ORG} value={value} fixed={fixed} busy={false} fault={null} onChange={noop} />)
    expect(field(null)).not.toContain('data-list-person=')
    const two = field([{ userId: id(8), name: 'Mia Member' }, EDDIE])
    expect([...two.matchAll(/data-list-person="([^"]+)"/g)].map((m) => m[1])).toEqual([EDDIE.userId, id(8)])
    expect(two.match(/data-list-person-remove/g)).toHaveLength(1)
    const full = field(Array.from({ length: DEMAND_LIMITS.peoplePerList - 1 }, (_, i) => ({ userId: id(200 + i), name: `Person ${i}` })))
    expect(textOf(full)).toContain(en('specs.demands.people.full', { max: DEMAND_LIMITS.peoplePerList }))
    expect(full).not.toContain('data-person-add')
  })
})

describe('outside the contract (SCP-2)', () => {
  const row = (over: Parameters<typeof outside>[0], onTick: ((on: boolean) => void) | null = noop) => render(<ul><OutsideRow item={outside(over)} orgSlug="acme-dev" projectKey="NEX" ticked={false} onTick={onTick} /></ul>)
  test('each with its kind, a link, its open work, and who marked it for which change request', () => {
    const markup = row({ title: '<b>Dark</b>', openItems: 2, mark: { kind: 'change_request', changeRequest: { number: 4, title: 'Dark mode' }, byName: EDDIE.name, at: AT } })
    expect([has(markup, '<b>'), has(markup, '/o/acme-dev/specs/NEX/s/dark-mode'), has(markup, '/changes/CR-4')]).toEqual([false, true, true])
    for (const words of [en('specs.demands.outside.type.spec'), en('specs.demands.outside.openItems_other', { count: 2 }), EDDIE.name, 'CR-4 Dark mode']) expect(textOf(markup)).toContain(words)
    expect(textOf(row({ type: 'work_item', ref: 'NEX-7', title: 'Fix' }))).toMatch(/NEX-7 ?Fix/)
    expect(textOf(row({ mark: { kind: 'internal', changeRequest: null, byName: null, at: AT } }))).toMatch(/Marked .*2026/)
    expect(row({}, null)).not.toContain('checkbox')
  })
  test('the four views with their numbers, and the one that is shown', () => {
    const markup = render(<OutsideCounts counts={{ open: 3, goodwill: 1, change_request: 0, internal: 2 }} view="goodwill" hrefOf={(v) => `/x?outside=${v}`} />)
    expect([...markup.matchAll(/data-count="(\d)"/g)].map((m) => Number(m[1]))).toEqual([3, 1, 0, 2])
    expect(markup.match(/aria-current="page"/g)).toHaveLength(1)
    expect(markup).toMatch(/aria-current="page"[^>]*data-outside-view="goodwill"|data-outside-view="goodwill"[^>]*aria-current="page"/)
  })
  test('a mark can be taken away only where there is one', () => {
    const bar = (view: 'open' | 'internal') => render(<MarkBar count={2} view={view} requests={{ items: null, problem: null, again: noop }} busy={false} onMark={noop} onClear={noop} />)
    expect([has(bar('open'), 'data-outside-mark-clear'), has(bar('internal'), 'data-outside-mark-clear')]).toEqual([false, true])
    expect(bar('open')).not.toContain('data-outside-request-choice')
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

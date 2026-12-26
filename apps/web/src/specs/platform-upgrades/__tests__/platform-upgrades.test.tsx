/**
 * IMP-9 in the web app: every way, list, state and refusal has its words, what the platform is asked for with the filters, a component
 * with what the notes say of it, the ways with their risk, the two kinds of API versions, and the test plan. Rendered with
 * `react-dom/server` and the real English strings; the requests run in the browser (`e2e/specs/specs-platform-upgrades.e2e.ts`).
 */
import { describe, expect, test } from 'bun:test'
import {
  API_VERSION_STATES,
  PLATFORM_CLASSES,
  PLATFORM_LIMITS,
  PLATFORM_READ_NOTES,
  PLATFORM_RISKS,
  PLATFORMS,
  PlatformApiError,
  PlatformObjectsQuery,
  SALESFORCE_WAY_NAMES,
  SAP_WAY_NAMES,
  SINCE_BEFORE,
  UPGRADE_LISTS,
  UPGRADE_VERDICTS,
  type PlatformObjectJson,
  type PlatformUpgrade,
} from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { ComponentFilters, ComponentRow, NO_FILTERS, objectsQuery, type Filters } from '../Components'
import { API_STATE_KEYS, CLASS_KEYS, isAtWork, lineFault, LIST_KEYS, LIST_TEXT_KEYS, LISTS, listOf, NOTE_KEYS, PLATFORM_KEYS, READ_NOTE_KEYS, RISK_KEYS, roundOf, SAY_KEYS, SINCE_KEYS, upgradesProblem, wayWords } from '../model'
import { AtWork, RepositoryLine, UnreadRepositories } from '../parts'
import { PlanView } from '../TestPlan'
import { Notes, SinceBefore, ToDoAgain } from '../UpgradePage'
import { ApiVersions, UpgradeList, Ways } from '../UpgradesPage'
import { AT, component, finding, ID, overview, plan, repository, summary, upgrade, versions, way, word } from './fixtures'

const noop = () => undefined
const refusal = (code: string, details?: Record<string, unknown>, status = 409) => new PlatformApiError({ status, code: code as never, message: 'no', ...(details ? { details } : {}) })
const said = (words: { key: string; values?: Record<string, unknown> } | null) => (words ? en(words.key, words.values) : null)
const row = (over: Partial<PlatformObjectJson> = {}, before: string | null = null, onSay?: () => void) => render(<ComponentRow component={component(over)} at={AT} upgrade={{ before }} onSay={onSay} />)

describe('words', () => {
  test('every way of both platforms has its own name and says why an upgrade puts it at its risk', () => {
    const names = [...SALESFORCE_WAY_NAMES.map((w) => ['salesforce', w] as const), ...SAP_WAY_NAMES.map((w) => ['sap', w] as const)].map(([p, w]) => {
      const { name, text } = wayWords(p, w)
      expect(en(name), `${p} ${w}`).not.toContain('specs.')
      expect(en(text), `${p} ${w}`).not.toContain('specs.')
      expect(en(text).length, `${p} ${w}`).toBeGreaterThan(40)
      return `${p} ${en(name)}`
    })
    expect(new Set(names).size).toBe(16)
  })
  test('every list, verdict, state, class and note of the platform has a word', () => {
    const maps = [
      [PLATFORMS, PLATFORM_KEYS],
      [PLATFORM_RISKS, RISK_KEYS],
      [PLATFORM_CLASSES, CLASS_KEYS],
      [UPGRADE_LISTS, LIST_KEYS],
      [UPGRADE_LISTS, LIST_TEXT_KEYS],
      [UPGRADE_VERDICTS, SAY_KEYS],
      [SINCE_BEFORE, SINCE_KEYS],
      [PLATFORM_READ_NOTES, READ_NOTE_KEYS],
      [API_VERSION_STATES, API_STATE_KEYS],
      [['waiting', 'read', 'not_read', 'changed'], NOTE_KEYS],
    ] as const
    for (const [names, keys] of maps) {
      expect(Object.keys(keys).sort()).toEqual([...names].sort())
      for (const key of Object.values(keys)) expect(en(key, { name: 'x', version: '58.0', release: 'y' })).not.toMatch(/specs\.|\{\{/)
    }
    expect([...LISTS].sort()).toEqual([...UPGRADE_LISTS].sort())
  })
  test('"not named" says that it is no word on whether a component goes on working', () => {
    expect(en(LIST_TEXT_KEYS.not_named)).toContain('That does not say that they go on working')
    for (const key of [...Object.values(LIST_KEYS), ...Object.values(LIST_TEXT_KEYS), ...Object.values(SAY_KEYS)]) expect(en(key)).not.toMatch(/\bsafe\b/i)
  })
  test('refusals: what happened, and whether the page behind is out of date', () => {
    expect(said(upgradesProblem(refusal('conflict', { reason: 'upgrade_closed' })))).toContain('A later upgrade is there meanwhile')
    expect(upgradesProblem(refusal('conflict', { reason: 'inventory_changed' })).stale).toBe(true)
    expect(upgradesProblem(refusal('conflict', { reason: 'not_compared' })).stale).toBe(true)
    expect(upgradesProblem(refusal('feature_disabled')).stale).toBe(true)
    expect(said(upgradesProblem(refusal('limit_reached')))).toBe(`There are ${PLATFORM_LIMITS.upgrades} upgrades, the most there can be. Delete one first.`)
    for (const reason of ['file_not_found', 'file_not_ready']) expect(upgradesProblem(refusal('validation_failed', { reason }, 400)).stale).toBeUndefined()
    expect(upgradesProblem(refusal('not_found', undefined, 404))).toEqual({ key: 'specs.upgrades.errors.gone', stale: true, gone: true })
    expect(upgradesProblem(refusal('internal_error', undefined, 500)).key.startsWith('specs.upgrades.')).toBe(false)
  })
  test('a line somebody types: missing, too long by characters and not by bytes, fine', () => {
    expect(lineFault('  ', 5, 'specs.upgrades.dialog.nameMissing')).toEqual({ key: 'specs.upgrades.dialog.nameMissing' })
    expect(lineFault('😀😀😀😀😀', 5, 'x')).toBeNull()
    expect(said(lineFault('abcdef', 5, 'x'))).toBe('Use at most 5 characters.')
  })
  test('at work while it waits or runs', () => {
    expect((['none', 'waiting', 'running', 'ready', 'failed'] as const).filter(isAtWork)).toEqual(['waiting', 'running'])
  })
})

describe('the components', () => {
  test('the list is read again after a new reading and after a changed risk, not after a changed count of upgrades', () => {
    const inventory = overview().inventory!
    const [salesforce] = inventory.platforms
    expect(roundOf({ ...inventory })).toBe(roundOf(inventory))
    expect(roundOf({ ...inventory, takenAt: '2026-12-02T10:00:00.000Z' })).not.toBe(roundOf(inventory))
    expect(roundOf({ ...inventory, platforms: [{ ...salesforce!, ways: salesforce!.ways.map((w) => ({ ...w, risk: w.risk === 'high' ? ('low' as const) : ('high' as const) })) }] })).not.toBe(roundOf(inventory))
  })
  test('what the platform is asked for: only what is chosen, and no list of verdicts for what is gone', () => {
    expect(objectsQuery(NO_FILTERS, null)).toEqual({})
    const all: Filters = { platform: 'salesforce', way: 'apex', risk: 'high', api: 'calls', query: '  order ', list: 'touched', show: 'new' }
    expect(objectsQuery(all, ID(1))).toEqual({ upgradeId: ID(1), platform: 'salesforce', way: 'apex', risk: 'high', api: 'calls', query: 'order', list: 'touched', since: 'new' })
    expect(objectsQuery({ ...all, show: 'gone' }, ID(1))).not.toHaveProperty('list')
    expect(objectsQuery({ ...NO_FILTERS, show: 'outdated' }, ID(1))).toEqual({ upgradeId: ID(1), outdated: 'true' })
    for (const show of ['new', 'changed', 'gone', 'outdated', ''] as const) expect(() => PlatformObjectsQuery.parse(objectsQuery({ ...all, show }, ID(1)))).not.toThrow()
  })
  test('touched: what goes away and what is spoken of, each at its passage, and names of notes the reader cannot open only counted', () => {
    const names = [
      { name: 'LegacyShipping', goes: true, fileId: ID(300), passage: '72' },
      { name: 'System.Http', goes: false, fileId: ID(301), passage: null },
    ]
    const html = row({ finding: finding({ names, hiddenNames: 2 }) }, null, noop)
    const text = textOf(html)
    expect(html).toContain('data-component-list="touched"')
    expect(text).toContain('The notes say that this goes away: LegacyShipping')
    expect(text).toContain('The notes speak of: System.Http')
    expect(text).toContain('2 names are in notes that you cannot open.')
    expect(html).toMatch(new RegExp(`href="[^"]*${ID(300)}\\?passage=72"`))
    // notes with a newer version: the file, since its passages are other ones
    expect(html).toMatch(new RegExp(`href="[^"]*${ID(301)}"`))
    expect(html).toContain('aria-label="Say what you know of ApexClass OrderSync"')
  })
  test('without a word of the notes it is "Not named", with no tick and no "safe"', () => {
    const html = row({ finding: null })
    expect(html).toContain('data-component-list="not_named"')
    expect(textOf(html)).toContain('Not named')
    expect(textOf(html)).not.toMatch(/safe|fine|nothing to do/i)
    expect(html).not.toContain('lucide-check')
    expect(listOf(finding({ verdict: null, found: null }))).toBe('not_named')
  })
  test('what a person said and what the agent found, and that it needs another look', () => {
    const person = textOf(row({ finding: finding({ verdict: 'nothing_to_do', said: word() }) }))
    expect(person).toContain('Ana Editor said on Dec 1, 2026: Nothing to do Tried it in the sandbox.')
    const agent = row({ finding: finding({ verdict: 'maybe', found: null, said: word({ verdict: 'maybe', agent: true, reason: 'The notes speak of sending orders by post.', from: { fileId: ID(300), passage: '73' }, outdated: true }) }) })
    expect(textOf(agent)).toContain('The agent found on Dec 1, 2026: May be touched')
    expect(textOf(agent)).toContain('It changed since. Look at it again.')
    expect(agent).toMatch(/passage=73"[^>]*data-said-from/)
    expect(textOf(row({ finding: finding({ said: word({ by: null }) }) }))).toContain('Somebody said on')
  })
  test('gone since the upgrade before: no verdict and no button', () => {
    const html = row({ since: 'gone' }, 'Spring ’27', noop)
    expect(textOf(html)).toContain('Gone since Spring ’27')
    expect(html).not.toContain('data-upgrade-verdict')
    expect(html).not.toContain('data-say=')
  })
  test('a call with a version that ends has its line in the code; the version it was saved with is said beside', () => {
    const calls = [
      { version: 30, state: 'retired' as const, since: 'Summer ’25', path: 'force-app/classes/OrderSync.cls', line: 12, url: 'https://github.test/x#L12' },
      { version: 32, state: 'ending' as const, since: 'Summer ’28', path: 'force-app/classes/OrderSync.cls', line: 40, url: null },
    ]
    const html = row({ calls, apiVersion: { version: 29, state: 'retired', since: 'Summer ’25' } })
    const text = textOf(html)
    expect(text).toContain('Calls API version 30.0, which does not answer any more since Summer ’25: force-app/classes/OrderSync.cls, line 12')
    expect(text).toContain('Calls API version 32.0, which stops with Summer ’28:')
    expect(text).toContain('Saved with API version 29.0')
    expect(html).toContain('href="https://github.test/x#L12"')
    expect(textOf(row({ apiVersion: { version: 60, state: 'supported', since: null } }))).not.toContain('Saved with')
  })
  test('its files, the standard program it is a copy of', () => {
    const files = Array.from({ length: 5 }, (_, i) => ({ path: `src/zrvkred${i}.abap`, url: null }))
    const text = textOf(row({ platform: 'sap', type: 'PROG', name: 'ZRVKRED01', way: 'copy', of: 'RVKRED01', files, fileCount: 7, apiVersion: null }))
    expect(text).toContain('Copy of a program of SAP')
    expect(text).toContain('Belongs to RVKRED01 of SAP')
    expect(text).toContain('src/zrvkred2.abap and 4 more files')
    expect(text).not.toContain('src/zrvkred3.abap')
  })
  test('the filters: lists with their numbers, what is new only after an upgrade before, API versions only for Salesforce', () => {
    const of = (value: PlatformUpgrade | null, filters = NO_FILTERS, platforms: Array<'salesforce' | 'sap'> = ['salesforce']) => render(<ComponentFilters filters={filters} platforms={platforms} upgrade={value} onFilters={noop} />)
    const first = of(upgrade())
    expect(textOf(first)).toContain('Not named (5)')
    expect(first).not.toContain('Everything')
    const next = of(upgrade({ before: { id: ID(199), name: 'Spring ’27', takenAt: '2026-10-01T00:00:00.000Z', new: 1200, changed: 2, gone: 1, unknown: [] }, outdated: 4 }))
    expect(textOf(next)).toContain('New since Spring ’27 (1,200)')
    expect(textOf(next)).toContain('Needs another look (4)')
    // what is gone has no verdict, so there is no list to choose
    expect(of(upgrade(), { ...NO_FILTERS, show: 'gone' })).not.toContain('data-upgrade-list')
    expect(of(null)).not.toContain('data-upgrade-list')
    expect(of(null)).toContain('data-component-filter="api"')
    expect(of(null, NO_FILTERS, ['sap'])).not.toContain('data-component-filter="api"')
    // two platforms: which one first, then its ways
    expect(of(null, NO_FILTERS, ['salesforce', 'sap'])).not.toContain('data-component-filter="way"')
    expect(textOf(of(null, { ...NO_FILTERS, platform: 'sap' }, ['salesforce', 'sap']))).toContain('Changed code of SAP')
  })
})

describe('what is to be done again', () => {
  const notes = (state: 'read' | 'changed') => upgrade({ notes: [{ fileId: ID(300), name: 'Release notes.md', state, passages: 4 }] }).notes
  test('a new version of the notes asks for another comparison', () => {
    const text = textOf(render(<ToDoAgain upgrade={{ notes: notes('changed'), outdated: 0 }} />))
    expect(text).toContain('Compare again')
    expect(text).not.toContain('another look')
  })
  test('what somebody said of a component that changed asks for a look, which comparing again does not take away', () => {
    const text = textOf(render(<ToDoAgain upgrade={{ notes: notes('read'), outdated: 1 }} />))
    expect(text).toContain('1 component needs another look')
    expect(text).not.toContain('Compare again')
    expect(textOf(render(<ToDoAgain upgrade={{ notes: notes('read'), outdated: 1200 }} />))).toContain('1,200 components need another look')
  })
  test('nothing', () => expect(render(<ToDoAgain upgrade={{ notes: notes('read'), outdated: 0 }} />)).toBe(''))
})

describe('the page of the project', () => {
  test('a way: its number, its risk, and why the project says otherwise; readers have no button', () => {
    const ways = [way(), way({ way: 'flow', class: 'configured', count: 1, risk: 'high', usualRisk: 'low', changed: { reason: 'Our flows call the warehouse.', by: { id: ID(1), name: 'Ana Editor' }, at: '2026-12-01T10:00:00.000Z' } })]
    const editor = render(<Ways platform="salesforce" ways={ways} mayEdit onShow={noop} onRisk={noop} />)
    expect(textOf(editor)).toContain('Apex class Medium risk Custom')
    expect(textOf(editor)).toContain('3 components')
    expect(textOf(editor)).toContain('1 component')
    expect(textOf(editor)).toContain('Changed by Ana Editor on Dec 1, 2026: Our flows call the warehouse.')
    expect(editor).toContain('aria-label="Change the risk of: Flow"')
    expect(render(<Ways platform="salesforce" ways={ways} mayEdit={false} onShow={noop} onRisk={noop} />)).not.toContain('data-way-risk')
  })
  test('calls that stop and versions that code was only saved with are two things', () => {
    const count = (version: number, state: 'retired' | 'ending' | 'supported', since: string | null, n: number) => ({ version, state, since, count: n })
    const text = textOf(render(<ApiVersions versions={versions({ calls: [count(30, 'retired', 'Summer ’25', 1), count(60, 'supported', null, 4)], saved: [count(28, 'retired', 'Summer ’25', 2), count(66, 'supported', null, 3)] })} onShow={noop} />))
    expect(text).toContain('1 component with version 30.0: does not answer any more since Summer ’25')
    expect(text).toContain('go on running when the version they were saved with is retired')
    expect(text).toContain('2 components with version 28.0')
    expect(text).not.toContain('60.0')
    const fine = textOf(render(<ApiVersions versions={versions({ calls: [count(60, 'supported', null, 4)] })} onShow={noop} />))
    expect(fine).toContain('All calls in the Salesforce and SAP files have a version that Salesforce has not said an end for. Other code was not looked at.')
    expect(fine).not.toContain('Saved with an old version')
    // calls are read from the platforms' own files only: a script of the same repository is as unseen as a system outside
    expect(textOf(render(<ApiVersions versions={versions()} onShow={noop} />))).toContain('Other code, in these repositories or elsewhere, was not looked at and can still call one')
  })
  test('the upgrades: compared, at work, failed, closed', () => {
    const list = textOf(render(<UpgradeList at={AT} upgrades={[summary(), summary({ id: ID(2), name: 'Spring ’27', open: false, plannedOn: null }), summary({ id: ID(3), name: 'New', state: 'waiting', counts: null }), summary({ id: ID(4), name: 'Broken', state: 'failed', counts: null })]} />))
    expect(list).toContain('Summer ’27 Salesforce · Planned for Jun 12, 2027 3 touched, 1 may be touched, 5 not named')
    expect(list).toContain('Spring ’27 Salesforce · Closed')
    expect(list).toContain('The repositories are being read and compared with the notes.')
    expect(list).toContain('The comparison failed.')
    expect(render(<UpgradeList at={AT} upgrades={[]} />)).toContain('data-upgrades-empty')
  })
  test('repositories: how many files, and by name those that were not read or not whole', () => {
    expect(textOf(render(<RepositoryLine repositories={[repository(), repository({ repositoryId: ID(51), fullName: 'acme/erp', files: 1, others: 0 })]} />))).toBe('From 15 files in acme/crm and acme/erp. 2 other files belong to no component.')
    expect(textOf(render(<RepositoryLine repositories={[repository({ files: 1, others: 1 })]} />))).toBe('From 1 file in acme/crm. 1 other file belongs to no component.')
    const open = textOf(render(<UnreadRepositories repositories={[repository(), repository({ repositoryId: ID(51), fullName: 'acme/erp', note: 'not_read' }), repository({ repositoryId: ID(52), fullName: 'acme/big', note: 'too_many_files' })]} />))
    expect(open).toContain('acme/erp : could not be read')
    expect(open).toContain('acme/big : has more files than are read')
    expect(open).not.toContain('acme/crm')
    expect(render(<UnreadRepositories repositories={[repository()]} />)).toBe('')
  })
  test('a job at work is said to a screen reader, a failed one as a fault', () => {
    expect(render(<AtWork state="running" atWork="Reading" failed="No" />)).toMatch(/role="status"[^>]*data-platform-state="running"><p[^>]*>Reading/)
    expect(textOf(render(<AtWork state="failed" atWork="Reading" failed="No" />))).toBe('No')
    expect(textOf(render(<AtWork state="ready" atWork="Reading" failed="No" />))).toBe('')
  })
})

describe('the page of an upgrade', () => {
  test('its notes: a file the reader cannot open has no name and no link', () => {
    const html = render(<Notes at={AT} notes={[{ fileId: ID(300), name: 'Release notes.md', state: 'changed', passages: 4 }, { fileId: ID(301), name: null, state: 'not_read', passages: 0 }]} />)
    expect(textOf(html)).toContain('Release notes.md Has a newer version than was compared')
    expect(html).toContain(en('specs.demands.files.hidden'))
    expect(html).not.toContain(ID(301))
  })
  test('what is new since the upgrade before, and where nothing can be said', () => {
    const before = { id: ID(199), name: 'Spring ’27', takenAt: '2026-10-01T00:00:00.000Z', new: 2, changed: 1, gone: 1, unknown: ['acme/erp'] }
    const text = textOf(render(<SinceBefore before={before} />))
    expect(text).toContain('Since “Spring ’27” (Oct 1, 2026): 2 new, 1 changed, 1 gone.')
    expect(text).toContain('Nothing can be said of what is new or gone in acme/erp')
    expect(render(<SinceBefore before={{ ...before, unknown: [] }} />)).not.toContain('data-since-unknown')
  })
  test('the test plan: cases to run without the drafts, rules and features without a case, components no feature knows', () => {
    const html = render(<PlanView plan={plan()} at={AT} onRun={noop} />)
    const text = textOf(html)
    expect(text).toContain('Make a test run with 1 case')
    expect(html).toMatch(/href="[^"]*\/tests\/cases\/7"/)
    expect(text).toContain('PAY-TC-8 An order without a line (not active)')
    expect(text).toContain('BR-4 An order over 10,000 needs a second look. Feature: Orders')
    expect(text).toContain('Returns')
    expect(text).toContain('ApexTrigger CaseTrigger')
    expect(text).toContain('2 more are not shown.')
    expect(render(<PlanView plan={plan()} at={AT} />)).not.toContain('data-plan-run')
    expect(render(<PlanView plan={plan({ cases: [plan().cases[1]!], casesInAll: 1 })} at={AT} onRun={noop} />)).not.toContain('data-plan-run')
  })
  test('an empty plan does not say that nothing has to be tested', () => {
    const none = plan({ cases: [], casesInAll: 0, rulesWithoutCase: [], rulesWithoutCaseInAll: 0, featuresWithoutCase: [], featuresWithoutCaseInAll: 0, objectsWithoutFeature: [], objectsWithoutFeatureInAll: 0 })
    expect(textOf(render(<PlanView plan={none} at={AT} onRun={noop} />))).toContain('That does not say that nothing has to be tested.')
  })
})

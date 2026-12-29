/**
 * DBR-8 (#1019): the page of code that is probably never used with the English strings: its address, what an import asks for and
 * sends, the warning about a short period, every refusal in words, the lists, and the code with its reasons. The dialogs and the
 * presses need a page: `e2e/specs/specs-unused-code.e2e.ts` walks through them in Chromium.
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { CODE_USES_NO_GRAPH, ImportUsageListBody, PlatformApiError, UNUSED_CODE_REASONS, UNUSED_CODE_VIEWS, USAGE_LIST_KINDS, USAGE_LIST_REFUSALS, type UnusedCodeLooked } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { FileGone } from '../../config-tables/model'
import { matchSpecsRoute, unusedCodePath } from '../../paths'
import { CodeList, NamedElsewhere, type CodeListProps } from '../CodeList'
import { Sample } from '../ImportListDialog'
import { LookStore, type LookSnapshot } from '../look-store'
import { firstView, formOfFile, isShortPeriod, knownWords, LIST_KIND_KEYS, listBodyOf, listFaults, unusedProblem, unusedSearchOf, VIEW_KEYS, type ListForm } from '../model'
import { MACHINE_WORDS, Summary, type SummaryProps } from '../UnusedCodePage'
import { UsageLists, type UsageListsProps } from '../UsageLists'
import { checked, code, item, list, REPOSITORY } from './fixtures'

const noop = () => undefined
const EVIL = '<img src=x onerror=alert(1)>'
/** The words of a piece of the page; `textOf` puts a space after each element, also before a full stop or a comma. */
const wordsOf = (html: string) => textOf(html).replace(/ ([:,.])/g, '$1')
const refused = (status: number, code: string, details: Record<string, unknown> = {}) => new PlatformApiError({ status, code, message: 'for the log', details, requestId: 'r' } as never)
const said = (error: unknown) => {
  const { key, values } = unusedProblem(error)
  return en(key, values)
}

describe('the address', () => {
  test('of the page, of a repository and of a view', () => {
    expect([unusedCodePath('acme', 'PAY'), unusedCodePath('acme', 'PAY', { repository: REPOSITORY, view: 'kept' })]).toEqual(['/o/acme/specs/PAY/unused-code', `/o/acme/specs/PAY/unused-code?repository=${REPOSITORY}&view=kept`])
    expect(matchSpecsRoute('PAY/unused-code')).toEqual({ page: 'unusedCode', key: 'PAY' })
    expect(matchSpecsRoute('PAY/unused-code/x')).toEqual({ page: 'notFound' } as never)
  })

  test('says which repository and which view, and drops what it does not know', () => {
    expect(unusedSearchOf(`?repository=${REPOSITORY.toUpperCase()}&view=not_seen&q=old%20tax`)).toEqual({ repository: REPOSITORY, view: 'not_seen', words: 'old tax' })
    for (const bad of ['', '?repository=1&view=all', '?view=', '?repository=../x']) expect(unusedSearchOf(bad)).toEqual({ repository: null, view: null, words: '' })
  })

  test('without a view: what is probably unused, but before the first list what nothing confirms yet', () => {
    const none = { probably_unused: 0, candidate: 0, not_seen: 0, used: 0, kept: 0 }
    expect([firstView(none), firstView({ ...none, candidate: 3 }), firstView({ ...none, candidate: 3, probably_unused: 1 }), firstView({ ...none, used: 3 })]).toEqual(['probably_unused', 'candidate', 'probably_unused', 'probably_unused'])
  })
})

describe('an import', () => {
  const empty: ListForm = { name: '', kind: '', from: '', to: '' }
  const whole: ListForm = { name: 'Scheduler, production', kind: 'programs', from: '2025-01-01', to: '2026-06-30' }
  const faults = (over: Partial<ListForm>, today = '2026-07-01') => Object.fromEntries(Object.entries(listFaults({ ...whole, ...over }, today)).map(([field, words]) => [field, en(words!.key, words!.values)]))

  test('a period of less than 13 months is short: 30 days, a year, and one day too few', () => {
    expect([isShortPeriod('2026-06-01', '2026-06-30'), isShortPeriod('2025-07-01', '2026-06-30'), isShortPeriod('2025-06-01', '2026-06-29'), isShortPeriod('2025-06-01', '2026-06-30'), isShortPeriod('2025-01-31', '2026-02-27'), isShortPeriod('2025-01-31', '2026-02-26')]).toEqual([true, true, true, false, false, true])
  })

  test('takes what the file says itself, and keeps what the person wrote', () => {
    expect(formOfFile(checked({ from: '2025-01-01', to: '2025-12-31' }), empty)).toEqual({ name: '', kind: 'programs', from: '2025-01-01', to: '2025-12-31' })
    expect(formOfFile(checked({ kind: null, from: '2025-01-01', to: '2025-12-31' }), whole)).toEqual(whole)
    // a coverage file is that and nothing else; a list after it is not
    const coverage = formOfFile(checked({ format: 'lcov', kind: 'coverage' }), whole)
    expect(coverage.kind).toBe('coverage')
    expect(formOfFile(checked({ kind: null }), coverage).kind).toBe('')
  })

  test('another file does not get the period and the kind that the file before it had filled in', () => {
    const first = checked({ kind: 'routes', from: '2026-12-16', to: '2026-12-20' })
    const filled = formOfFile(first, { ...empty, name: 'Gateway' })
    expect(filled).toEqual({ name: 'Gateway', kind: 'routes', from: '2026-12-16', to: '2026-12-20' })
    // the next one names neither: the person has to say it, as for a first file
    expect(formOfFile(checked({ kind: null, from: null, to: null }), filled, first)).toEqual({ name: 'Gateway', kind: '', from: '', to: '' })
    expect(formOfFile(checked({ kind: 'programs', from: '2025-11-01', to: '2026-12-31' }), filled, first)).toEqual({ name: 'Gateway', kind: 'programs', from: '2025-11-01', to: '2026-12-31' })
    // a day that the person wrote over it is theirs
    expect(formOfFile(checked({ kind: null, from: null, to: null }), { ...filled, from: '2025-11-01' }, first)).toEqual({ name: 'Gateway', kind: '', from: '2025-11-01', to: '' })
  })

  test('says what is missing or wrong, field by field', () => {
    expect(faults({})).toEqual({})
    expect(faults(empty)).toEqual({ name: 'Enter where the list is from.', kind: 'Choose what the list names.', from: 'Enter the first day that the list counts.', to: 'Enter the last day that the list counts.' })
    expect(faults({ to: '2024-12-31' })).toEqual({ to: 'The last day is before the first one.' })
    expect(faults({ to: '2026-07-02' })).toEqual({ to: 'This day has not come yet.' })
    expect(faults({ to: '2026-07-01' })).toEqual({})
  })

  test('sends the sheet only of a workbook', () => {
    const file = { name: 'jobs.csv', content: 'QTtCCjE7Mgo=' }
    expect(ImportUsageListBody.parse(listBodyOf(file, checked(), { ...whole, name: ' Scheduler ' }))).toEqual({ file, name: 'Scheduler', kind: 'programs', from: '2025-01-01', to: '2026-06-30' })
    expect(listBodyOf(file, checked({ sheets: ['Jobs', 'Notes'], sheet: 'Jobs' }), whole)).toMatchObject({ sheet: 'Jobs' })
  })

  test('shows the names that were called most, as text', () => {
    const html = render(createElement(Sample, { checked: checked({ sample: [{ name: EVIL, file: 'src/a.c', calls: 5200 }, { name: 'YEAREND', file: null, calls: 1 }] }) }))
    expect(html).not.toContain('<img')
    expect(textOf(html)).toContain('src/a.c 5,200 calls YEAREND 1 call')
    expect(render(createElement(Sample, { checked: { sample: [] } }))).toBe('')
  })

  test('every refusal is a sentence of its own', () => {
    const words = USAGE_LIST_REFUSALS.map((reason) => said(refused(422, 'usage_list_refused', { reason, count: 60_000, max: 50_000, rows: [4, 1200] })))
    expect(new Set(words).size).toBe(USAGE_LIST_REFUSALS.length)
    for (const sentence of words) expect(sentence).not.toMatch(/\{\{|specs\./)
    expect(words[USAGE_LIST_REFUSALS.indexOf('calls_unread')]).toContain('rows of the file: 4, 1,200.')
    expect(words[USAGE_LIST_REFUSALS.indexOf('too_many_names')]).toContain('60,000 names, and 50,000 is the most')
    expect(said(refused(422, 'usage_list_refused', { reason: 'constructor' }))).toBe('This file cannot be used as a list of what was called.')
    expect(said(refused(413, 'payload_too_large'))).toContain('at most 10 MB')
    expect(said(new FileGone())).toContain('cannot be read any more')
    expect(said(refused(409, 'limit_reached', { limit: 'usage_lists_per_project', max: 100 }))).toContain('100 lists, which is the most')
    expect(said(refused(409, 'limit_reached', { limit: 'unused_code_kept', max: 2000 }))).toContain('At most 2,000 pieces of code')
    expect(said(refused(403, 'feature_disabled', { flag: 'specs.unused_code' }))).toContain('turned off for now')
    expect(said(refused(403, 'forbidden', { reason: 'repository_not_read', why: 'not_connected' }))).toContain('that you can open on the Git host')
  })
})

describe('the lists', () => {
  const lists = (over: Partial<UsageListsProps> = {}) => render(createElement(UsageLists, { lists: [list()], mayImport: true, said: null, onImport: noop, onRemove: noop, ...over }))

  test('say what they name, their period, and how much of them is in the repository', () => {
    const text = wordsOf(lists())
    for (const part of ['Scheduler, production', 'Programs, jobs or scripts from Jan 1, 2025 to Jun 30, 2026', '40 names, 31 of them called.', '12 are in this repository.', 'by Olivia Owner']) expect(text).toContain(part)
    expect(text).not.toContain('less than 13 months')
    for (const kind of USAGE_LIST_KINDS) expect(wordsOf(lists({ lists: [list({ kind })] }))).toContain(en(LIST_KIND_KEYS[kind]))
  })

  test('of a coverage file say how much is of unused code: what the code uses is not known here, so it is not called missing', () => {
    const some = wordsOf(lists({ lists: [list({ kind: 'coverage', matched: 5 })] }))
    expect(some).toContain('5 are of code that nothing here uses.')
    const none = wordsOf(lists({ lists: [list({ kind: 'coverage', matched: 0 })] }))
    expect(none).toContain('None is of code that nothing here uses.')
    for (const text of [some, none]) expect(text).not.toContain('in this repository')
  })

  test('warn of a short period, and say when a list is of another system', () => {
    const text = wordsOf(lists({ lists: [list({ from: '2026-06-01', short: true, matched: 0 })] }))
    expect(text).toContain('This is less than 13 months: what runs once a year may not be in it.')
    expect(text).toContain('None is in this repository, so the list says nothing about it.')
    // before the first look nobody knows
    expect(wordsOf(lists({ lists: [list({ matched: null })] }))).not.toContain('in this repository')
  })

  test('say which services of the repository they are about', () => {
    const text = (services: { known: string[]; knownTotal: number; others: number }) => wordsOf(lists({ lists: [list({ kind: 'routes', services })] }))
    expect(text({ known: ['gate/gate-web'], knownTotal: 1, others: 6 })).toContain('They are addresses of gate/gate-web. The list says nothing of the routes of the 6 other services in this repository.')
    expect(text({ known: ['', 'admin', 'gate'], knownTotal: 5, others: 1 })).toContain('They are addresses of the root folder, admin, gate, and 2 more. The list says nothing of the routes of 1 other service in this repository.')
    expect(text({ known: [], knownTotal: 0, others: 4 })).toContain('More than one service has them, so nobody can say which one the list is from.')
  })

  test('can be imported and removed only by who may', () => {
    expect(lists()).toContain('aria-label="Remove Scheduler, production"')
    const reader = lists({ mayImport: false })
    expect(reader).not.toContain('<button')
    expect(wordsOf(lists({ lists: [], mayImport: false }))).toContain('There is no list yet, so nothing is confirmed and nothing is left out.')
    expect(wordsOf(lists({ lists: [] }))).toContain('Import one.')
  })

  test('a name that tries to be markup is text', () => expect(lists({ lists: [list({ name: EVIL })], said: EVIL })).not.toContain('<img'))
})

describe('what is known of a piece of code', () => {
  const words = (over: Parameters<typeof item>[0]) => knownWords(item(over)).map(({ key, values }) => en(key, values))

  test('why nothing in the code uses it, in a sentence for each reason', () => {
    const all = UNUSED_CODE_REASONS.map((why) => words({ why, by: why === 'only_unused' ? 'OLDMAIN' : null, notSeen: null })[0]!)
    expect(new Set(all).size).toBe(UNUSED_CODE_REASONS.length)
    for (const sentence of all) expect(sentence).not.toMatch(/\{\{|specs\./)
    expect(all[UNUSED_CODE_REASONS.indexOf('only_unused')]).toBe('Only OLDMAIN uses it, and nothing uses that.')
    expect(words({ why: 'only_unused', by: null, notSeen: null })).toEqual(['Only code that nothing uses calls it.'])
  })

  test('what the lists say: the calls, or the days without one and whether they are few', () => {
    expect(words({})).toEqual(['Nothing in the code uses it.', 'Not seen from Jan 1, 2025 to Jun 30, 2026.'])
    expect(words({ notSeen: { from: '2026-06-01', to: '2026-06-30', short: true } })[1]).toBe('Not seen from Jun 1, 2026 to Jun 30, 2026, which is less than 13 months.')
    // it ran once in the year: that is enough
    expect(words({ class: 'used', why: null, notSeen: null, seen: { calls: 1, list: 'Mainframe 2025' } })).toEqual(['Called 1 time, first found in Mainframe 2025.'])
    expect(words({ class: 'used', why: null, notSeen: null, seen: { calls: 5200, list: 'Gateway' } })).toEqual(['Called 5,200 times, first found in Gateway.'])
  })
})

describe('the code', () => {
  const shown = (over: Partial<CodeListProps> = {}) => render(createElement(CodeList, { code: code(), view: 'probably_unused', words: '', offset: 0, busy: false, mayKeep: true, onView: noop, onSearch: noop, onOffset: noop, onKeep: async () => undefined, ...over }))

  test('stands by folder, with its file, its size, why, and what a run does with it', () => {
    const mixed = item({ name: 'round_old', in: 'pkg_tax', what: 'procedure', file: 'db/pkg_tax.pkb', line: 40, lines: 12, leftOut: false, url: null })
    const html = shown({ code: code({ items: [item(), mixed, item({ name: 'main', file: 'run.sh' })], total: 3 }) })
    const text = wordsOf(html)
    for (const part of ['cobol/old/ OLDTAX program cobol/old/OLDTAX.cbl:2 1,200 lines', 'Its file is left out of a run.', 'db/ pkg_tax.round_old procedure db/pkg_tax.pkb:40 12 lines', 'Its file stays in a run, since it also holds other code.', 'Top folder of the repository main', '1 to 3 of 3', 'Probably unused (1)']) expect(text).toContain(part)
    expect(html).toContain('href="https://github.com/octo-org/payroll/blob/c0ffee1/cobol/old/OLDTAX.cbl#L2"')
    expect(html).toContain('aria-label="Put back into runs: pkg_tax.round_old"')
  })

  test('is put back only by who may, and only what is probably unused', () => {
    expect(shown({ mayKeep: false })).not.toContain('data-unused-keep')
    for (const view of UNUSED_CODE_VIEWS) expect([view, shown({ view }).includes('data-unused-keep')]).toEqual([view, view === 'probably_unused' || view === 'kept'])
    const kept = shown({ view: 'kept', code: code({ items: [item({ leftOut: false, kept: { by: { id: REPOSITORY, name: 'Eddie Editor' }, at: '2026-07-02T10:00:00.000Z' } })] }) })
    expect(kept).toContain('aria-label="Leave out again: OLDTAX"')
    expect(wordsOf(kept)).toContain('Put back by Eddie Editor')
    expect(wordsOf(kept)).not.toContain('Its file is left out')
  })

  test('every view says what it holds, and that it holds nothing', () => {
    for (const view of UNUSED_CODE_VIEWS) {
      const text = wordsOf(shown({ view, code: code({ items: [], total: 0 }) }))
      expect(text).toContain(en(VIEW_KEYS[view].help))
      expect(text).toContain(en(VIEW_KEYS[view].none))
    }
    expect(wordsOf(shown({ words: 'tax', code: code({ items: [], total: 0 }) }))).toContain('Nothing here has tax in its name or its file.')
  })

  test('comes in pages when there is more', () => {
    expect(shown()).not.toContain('data-unused-pages')
    const second = shown({ offset: 50, code: code({ items: [item()], total: 51 }) })
    expect(wordsOf(second)).toContain('51 to 51 of 51')
    const button = (name: string) => second.match(new RegExp(`<button[^>]*data-unused-${name}[^>]*>`))![0]
    expect([button('previous').includes('disabled=""'), button('next').includes('disabled=""')]).toEqual([false, true])
  })

  test('the handler of a route is named with it', () => {
    const text = wordsOf(shown({ view: 'not_seen', code: code({ items: [item({ name: 'GET /old', what: 'route', lines: null, class: 'not_seen', why: 'started_outside', leftOut: false, runs: { name: 'oldReport', file: 'src/report.ts', line: 9, url: null } })] }) }))
    expect(text).toContain('Runs oldReport')
    expect(text).toContain('Nothing in the code calls it. It is something that a caller or a schedule outside can start.')
  })

  test('a name or a folder that tries to be markup is text', () => {
    const html = shown({ code: code({ items: [item({ name: EVIL, in: EVIL, file: `${EVIL}/x.c`, by: EVIL, why: 'only_unused' })] }) })
    expect(html).not.toContain('<img')
  })

  test('what is named somewhere is shown with the place, and is not claimed', () => {
    const named = { name: 'YEARLY', what: 'procedure', in: 'old_api', file: 'db/old.pkb', line: 3, url: null }
    const text = wordsOf(render(createElement(NamedElsewhere, { look: { named: [{ ...named, at: { file: 'db/jobs.sql', line: 7, url: null } }, { ...named, name: 'OTHER', at: null }], namedTotal: 5 } })))
    for (const part of ['old_api.YEARLY procedure', 'Its name stands in db/jobs.sql:7', 'Its name stands in a file that is not shown here.', '3 more are not listed.', 'They stay in a run.']) expect(text).toContain(part)
  })

  test('a file that is kept by the name of something in it says which name stands at the place (#1293)', () => {
    const file = { name: 'test-embed.mjs', what: 'file', in: null, file: 'runtime/test-embed.mjs', line: 1, url: null }
    const text = wordsOf(render(createElement(NamedElsewhere, { look: { named: [{ ...file, at: { file: 'deploy/role.yaml', line: 1, url: null, name: 'create' } }], namedTotal: 1 } })))
    expect(text).toContain('create, which is declared in it, stands in deploy/role.yaml:1')
    expect(text).not.toContain('Its name stands in')
  })
})

describe('the look', () => {
  const still: LookSnapshot = { answer: null, asking: false, starting: false, problem: null }
  const summary = (over: Partial<SummaryProps> = {}) => render(createElement(Summary, { code: code(), snapshot: still, mayLook: true, graphOn: true, onLook: noop, onStart: noop, ...over }))

  test('says what a run leaves out, and as of which code', () => {
    const text = wordsOf(summary())
    for (const part of ['1 file with 1,200 lines is left out of a run: everything in it is probably unused.', '80 files were looked at, as of commit c0ffee1', 'Look again']) expect(text).toContain(part)
    expect(text).not.toContain('less than 13 months')
    expect(wordsOf(summary({ code: code({ leftOut: { files: 0, lines: 0 } }) }))).toContain('each file with code that is probably unused also holds other code')
    expect(wordsOf(summary({ code: code({ leftOut: { files: 0, lines: 0 }, counts: { probably_unused: 0, candidate: 4, not_seen: 0, used: 0, kept: 0 } }) }))).toContain('Code counts as probably unused only when')
  })

  test('a short period and code that was not looked at are said aloud', () => {
    expect(wordsOf(summary({ code: code({ short: true }) }))).toContain('Some of this rests on a period of less than 13 months. What runs once a year, such as year-end work, may not be in it.')
    expect(wordsOf(summary({ code: code({ look: { ...code().look!, cut: true } }) }))).toContain('not all of its code was looked at')
  })

  test('before the first one: who may looks, the others read who can', () => {
    const none = code({ look: null })
    expect(wordsOf(summary({ code: none }))).toContain('Look at it to see what nothing uses.')
    const reader = summary({ code: none, mayLook: false })
    expect(reader).not.toContain('<button')
    expect(wordsOf(reader)).toContain('People who edit the documents of this project can do that.')
    expect(wordsOf(summary({ graphOn: false, mayLook: false }))).toContain('Code graphs are turned off here')
  })

  test('a machine that cannot answer says so in words of this page', () => {
    const state = (answer: UnusedCodeLooked) => wordsOf(summary({ snapshot: { ...still, answer } }))
    expect(state({ state: 'asleep' })).toContain('only it can look at the code. Start it to look.')
    expect(state({ state: 'starting' })).toContain('It looks at the code as soon as it can.')
    for (const reason of CODE_USES_NO_GRAPH) expect(state({ state: 'no_graph', reason })).not.toMatch(/\{\{|specs\.|uses of/)
    for (const key of Object.values(MACHINE_WORDS)) expect(en(key, { current: 1, total: 2 })).not.toMatch(/\{\{|specs\./)
    const problem = { key: 'specs.codeUses.errors.notRead' }
    expect(wordsOf(summary({ snapshot: { ...still, problem } }))).toContain('You can see unused code only of repositories that you can open')
  })

  test('asks nothing until a person presses, waits for the machine, and says when the code was looked at', async () => {
    const answers: UnusedCodeLooked[] = [{ state: 'asleep' }, { state: 'building', current: 1, total: 9 }, { state: 'answered', commit: null, found: 3 }]
    const asked: string[] = []
    const client = { call: async (id: string) => (asked.push(id), id === 'specs.codeUses.start' ? {} : answers.shift()) }
    const waiting: Array<() => void> = []
    let looked = 0
    const store = new LookStore(client as never, { orgId: 'o', projectId: 'p' }, REPOSITORY, () => looked++, { now: () => 0, after: (_ms, run) => (waiting.push(run), noop), hidden: () => false })
    expect([store.getSnapshot(), asked]).toEqual([still, []])
    await store.ask()
    expect(store.getSnapshot().answer).toEqual({ state: 'asleep' })
    await store.start()
    waiting.shift()!()
    await Bun.sleep(0)
    expect([store.getSnapshot().answer?.state, looked]).toEqual(['building', 0])
    waiting.shift()!()
    await Bun.sleep(0)
    expect([store.getSnapshot().answer?.state, looked, waiting.length]).toEqual(['answered', 1, 0])
    expect(asked).toEqual(['specs.unusedCode.look', 'specs.codeUses.start', 'specs.unusedCode.look', 'specs.unusedCode.look'])
  })

  test('at a large repository stays one question for the person until it is answered, also when the network fails for a moment', async () => {
    const answers: Array<UnusedCodeLooked | Error> = [{ state: 'building', current: 3, total: 9 }, { state: 'looking' }, new PlatformApiError({ status: 0, code: 'network', message: 'gone', routeId: 'r' }), { state: 'looking' }, { state: 'answered', commit: null, found: 3 }]
    const waiting: Array<() => void> = []
    let looked = 0
    const client = { call: async () => { const next = answers.shift()!; if (next instanceof Error) throw next; return next } }
    const store = new LookStore(client as never, { orgId: 'o', projectId: 'p' }, REPOSITORY, () => looked++, { now: () => 0, after: (_ms, run) => (waiting.push(run), noop), hidden: () => false })
    await store.ask()
    expect(store.getSnapshot()).toMatchObject({ answer: { state: 'building' }, asking: false })
    for (let round = 0; round < 3; round++) {
      waiting.shift()!()
      await Bun.sleep(0)
      expect([store.getSnapshot(), looked]).toEqual([{ answer: null, asking: true, starting: false, problem: null }, 0])
    }
    waiting.shift()!()
    await Bun.sleep(0)
    expect([store.getSnapshot().asking, looked, waiting.length]).toEqual([false, 1, 0])
  })
})

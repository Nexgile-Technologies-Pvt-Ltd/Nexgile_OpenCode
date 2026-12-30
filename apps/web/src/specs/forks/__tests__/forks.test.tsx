/** RPO-15: the page **Forks** (component tests; the presses are tried in `specs-forks.e2e.ts`). */
import { describe, expect, test } from 'bun:test'
import { AGENT_JOB_ERRORS, FORK_CAUSES, FORK_ERRORS, FORK_LIMITS, FORK_REFUSALS, FORK_SUGGEST_REFUSALS, FORK_VERDICTS, SUGGESTION_STATUSES, ForkCell, ForkCellDetail, ProductFork, ProductForks, type ForkRow } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { CellView } from '../CellDialog'
import { DisconnectWords } from '../../components/RepositoryPicker'
import { ForkFields, StartFields } from '../dialogs'
import { ForksView } from '../ForksPage'
import { bodyOf, codeWords, formOf, formProblems, forksProblem, isAtWork, lostBy, lostWithout, maySuggest, notesOf, rowsShown, runWords, startable, verdictOf, type ForkForm } from '../model'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const T0 = '2026-12-20T10:00:00.000Z'
const repository = (n: number, fullName = `acme/shop-${n}`) => ({ id: id(n), fullName, provider: 'github' })
const BASE = repository(1, 'acme/shop')
const files = { same: 8, changed: 1, missing: 0, only: 0 }
let made = 100
const cell = (over: Partial<ForkCell> = {}): ForkCell => ForkCell.parse({ id: id(++made), verdict: 'same', cause: null, reason: null, files, state: null, rewritten: false, findings: 0, titles: [], ...over })
const row = (title: string, cells: ForkRow['cells']): ForkRow => ({ feature: { id: id(++made), name: title.toLowerCase(), title }, area: null, cells })
const estimate = { lowUsd: 0.2, highUsd: 1, items: 3, files: 5 }
const compared = (over: object = {}) => ({ id: id(++made), at: T0, base: 'a'.repeat(40), fork: 'b'.repeat(40), history: 'common', ancestor: { commit: 'c'.repeat(40), at: '2024-03-01T10:00:00.000Z', url: 'https://github.com/acme/shop/commit/c' }, behind: 0, ahead: 4, files, estimate: null, spentUsd: 0, ...over })
const comparison = (over: object = {}) => ({ id: id(++made), state: 'ready', error: null, side: null, askedBy: null, startedBy: null, createdAt: T0, ...over })
const fork = (n: number, name: string, over: object = {}): ProductFork => ProductFork.parse({ repository: repository(n), name, comparison: comparison(), compared: compared(), allowed: ['compare'], ...over })
const data = (over: Partial<ProductForks> = {}): ProductForks => ProductForks.parse({ enabled: true, mayManage: true, mayCompare: true, base: BASE, forks: [], repositories: [BASE, repository(2), repository(3)], rows: [], withoutCode: 0, ...over })
const nothing = () => {}
const view = (d: ProductForks) => render(<ForksView data={d} place={{ orgSlug: 'acme-dev', projectKey: 'NEX' }} busy={false} onEdit={nothing} onStart={nothing} onCompare={nothing} onStop={nothing} onOpen={nothing} />)

describe('before the forks are named', () => {
  test('who manages is offered to choose, or first to connect repositories; who reads is told who can', () => {
    const none = { base: null }
    expect(view(data(none))).toContain('data-forks-edit')
    const few = view(data({ ...none, repositories: [BASE] }))
    expect([few.includes('data-forks-edit'), few.includes('/specs/NEX/settings/repositories')]).toEqual([false, true])
    const reader = view(data({ ...none, mayManage: false, mayCompare: false, repositories: [] }))
    expect(textOf(reader)).toContain(en('specs.forks.noneReader'))
    expect(reader).not.toMatch(/<button|<a /)
  })
})

describe('the forks', () => {
  test('one far behind says so, and that comparing costs nothing before the first time', () => {
    const html = view(data({ forks: [fork(2, 'Altstadt', { compared: compared({ behind: 2_000, ahead: 1 }) })] }))
    for (const words of ['2,000 commits behind the product.', '1 commit of its own.', 'Last in common, on Mar 1, 2024: ccccccc', 'Compared on Dec 20, 2026: 8 files are the same and 1 is different.']) expect(textOf(html)).toContain(words)
    const first = view(data({ forks: [fork(2, 'Altstadt', { comparison: null, compared: null })] }))
    expect(textOf(first)).toContain(en('specs.forks.free'))
    expect(textOf(first)).toContain(en('specs.forks.run.never'))
    expect(first).not.toContain('data-forks-table')
  })
  test('without a common commit nobody is said to be behind', () => {
    for (const [history, words] of [['none', 'specs.forks.history.none'], ['unknown', 'specs.forks.history.unknown']] as const) {
      const text = textOf(view(data({ forks: [fork(2, 'Copy', { compared: compared({ history, ancestor: null, behind: null, ahead: null }) })] })))
      expect(text).toContain(en(words))
      expect(text).not.toContain('behind')
    }
  })
  test('the cost stands at each fork; only what is allowed is offered', () => {
    const forks = [fork(2, 'Nordwind', { compared: compared({ estimate }), allowed: ['compare', 'start'] }), fork(3, 'Hafen', { comparison: comparison({ state: 'reading' }), allowed: ['stop'] })]
    const html = view(data({ forks }))
    expect(textOf(html)).toContain('The agent has not read 3 differences yet. About $0.20 to $1.00.')
    expect([html.includes('data-forks-start'), html.match(/data-fork-compare=/g)?.length, html.match(/data-fork-stop=/g)?.length]).toEqual([true, 1, 1])
    // who only reads, or while the switch is off
    const reader = view(data({ mayManage: false, mayCompare: false, forks: forks.map((f) => ({ ...f, allowed: [] })), rows: [row('Refunds', [cell(), cell()])] }))
    for (const what of ['data-forks-start', 'data-forks-compare', 'data-fork-compare', 'data-fork-stop', 'data-forks-edit']) expect(reader).not.toContain(what)
    expect(reader).toContain('data-fork-cell-open')
  })
  test('a failure names its repository; the last table stays', () => {
    const f = fork(2, 'Nordwind', { comparison: comparison({ state: 'failed', error: 'host_unavailable', side: 'fork' }) })
    expect(textOf(view(data({ forks: [f] })))).toContain('The Git host of acme/shop-2 did not answer.')
    expect(runWords({ ...f, comparison: { ...f.comparison!, side: 'base' } }, 'acme/shop', { done: 0, all: 0 })).toEqual({ key: 'specs.forks.error.hostSilent', values: { repository: 'acme/shop' } })
    expect(view(data({ forks: [f] }))).toContain('data-forks-table')
    for (const code of [...FORK_ERRORS, ...Object.keys(AGENT_JOB_ERRORS), 'jobs_limit', 'forbidden', 'no_person']) {
      const { key, values } = codeWords(code, 'acme/shop')
      expect([code, key === 'specs.forks.error.other', en(key, values).includes('{{')]).toEqual([code, false, false])
    }
    expect(codeWords('something_new')).toEqual({ key: 'specs.forks.error.other', values: { code: 'something_new' } })
    // the limit of one job is not the day's
    expect([codeWords('cost_limit').key, codeWords('cost_limit', '', true).key]).toEqual(['specs.forks.error.costLimit', AGENT_JOB_ERRORS.cost_limit])
  })
  test('the states of a press', () => {
    const at = (state: string, over: object = {}) => runWords(fork(2, 'N', { comparison: comparison({ state }), ...over }), 'acme/shop', { done: 1, all: 3 })
    expect([at('waiting'), at('looking'), at('reading'), at('ready'), at('done')].map((x) => x?.key ?? null)).toEqual(['specs.forks.run.waiting', 'specs.forks.run.looking', 'specs.forks.run.reading', null, null])
    expect([at('stopped')!.key, at('stopped', { compared: null })!.key]).toEqual(['specs.forks.run.stopped', 'specs.forks.run.lookStopped'])
    expect(['waiting', 'looking', 'reading', 'ready', 'stopped', 'done', 'failed'].filter((state) => isAtWork(fork(2, 'N', { comparison: comparison({ state }) })))).toEqual(['waiting', 'looking', 'reading'])
    expect(isAtWork(fork(2, 'N', { comparison: null }))).toBe(false)
  })
})

describe('the table', () => {
  const forks = [fork(2, 'Nordwind'), fork(3, 'Altstadt')]
  test('features down, customers across, each cell with its word and what was found', () => {
    const html = view(
      data({
        forks,
        rows: [
          row('Refunds', [cell({ verdict: 'different', cause: 'fork', state: 'done', findings: 5, titles: ['Lower limit', 'No mail', 'Other text'] }), cell()]),
          row('Card payments', [cell(), cell({ verdict: 'missing', cause: 'base' })]),
          { feature: null, area: 'src/session', cells: [cell({ verdict: 'only', cause: 'fork', state: 'waiting' }), null] },
          { feature: null, area: '', cells: [cell({ verdict: 'unknown', reason: 'too_many_files', files: { same: 0, changed: 301, missing: 0, only: 0 } }), cell()] },
        ],
        withoutCode: 2,
      }),
    )
    const text = textOf(html)
    for (const words of ['Nordwind', 'Altstadt', 'Lower limit', 'and 2 more', 'Missing', 'The product got it later; the fork never had it.', 'src/session', 'No feature describes this code', 'Only here', 'The agent has not read it yet.', 'Neither the product nor this fork had it', 'Other files', `More than ${FORK_LIMITS.filesPerItem} files are different`, '2 features are not in this table', 'All (4)', 'With a difference (4)']) expect(text).toContain(words)
    // what the fork never had is not called taken away
    expect(text).not.toContain(en('specs.forks.cause.missingFork'))
    expect(html).toContain('aria-label="Missing: Card payments, Altstadt. Show the code"')
    expect(html).toContain('/specs/NEX/features/refunds')
  })
  test('a folder that neither side had is not called not compared; a fork, or a feature, that was not compared yet is', () => {
    const [folder, feature] = [{ feature: null, area: 'src/session', cells: [cell({ verdict: 'only', cause: 'fork' }), null] }, row('Refunds', [cell(), null])]
    const [neither, not] = [en('specs.forks.table.neither'), en('specs.forks.table.notCompared')]
    const says = (forks: ProductFork[], one: ForkRow) => [neither, not].filter((words) => textOf(view(data({ forks, rows: [one] }))).includes(words))
    expect([says(forks, folder), says(forks, feature), says([forks[0]!, fork(3, 'Altstadt', { compared: null })], folder)]).toEqual([[neither], [not], [not]])
  })
  test('code that does the same for people is the same, and not among the differences', () => {
    const same = cell({ verdict: 'different', cause: 'fork', state: 'done', rewritten: true })
    expect([verdictOf(same), notesOf(same).map((n) => n.key)]).toEqual(['same', ['specs.forks.rewritten']])
    const rows = [row('A', [same, cell()]), row('B', [cell({ verdict: 'different' }), null]), row('C', [null, null])]
    expect([rowsShown(rows, 'all').length, rowsShown(rows, 'different').map((r) => r.feature!.title)]).toEqual([3, ['B']])
  })
  test('code that the fork never had is not called unchanged there, when some of its lines stand elsewhere in the fork', () => {
    const says = (files: Partial<ForkCell['files']>, cause: 'fork' | 'base' = 'base') => notesOf(cell({ verdict: 'different', cause, files: { same: 0, changed: 0, missing: 0, only: 0, ...files } })).map((n) => n.key.split('.').at(-1))
    expect([says({ missing: 1 }), says({ missing: 2 }, 'fork'), says({ only: 1 }, 'fork')]).toEqual([['missingBase'], ['missingFork'], ['onlyFork']])
    // one file of several: the code is there, and changed
    expect([says({ same: 3, missing: 1 }), says({ missing: 1, only: 1 }), says({ changed: 1 })]).toEqual([['differentBase'], ['differentBase'], ['differentBase']])
  })
  test('"too many files" says whether the feature has them, or the two repositories', () => {
    const says = (changed: number) => notesOf(cell({ verdict: 'unknown', reason: 'too_many_files', files: { same: 0, changed, missing: 0, only: 0 } }))
    expect(says(301)).toEqual([{ key: 'specs.forks.reason.tooManyFiles', values: { max: 300 } }])
    expect(says(12)).toEqual([{ key: 'specs.forks.reason.tooManyInAll', values: { max: 2000 } }])
  })
  test('every verdict and cause has words', () => {
    for (const verdict of FORK_VERDICTS) for (const cause of [...FORK_CAUSES, null]) for (const state of ['waiting', 'reading', 'done', 'failed', null] as const) for (const n of notesOf(cell({ verdict, cause, state }))) expect(en(n.key, n.values)).not.toMatch(/\{\{|^specs\./)
  })
  test('nothing to compare says so', () => {
    expect(textOf(view(data({ forks })))).toContain(en('specs.forks.table.empty'))
  })
})

describe('the evidence of a cell', () => {
  const side = (path: string, from: number | null, to: number | null) => ({ path, from, to, url: `https://github.com/acme/shop/blob/x/${path}` })
  const folder = { folder: 'src/invoices', url: 'https://github.com/acme/shop/tree/x/src/invoices' }
  const detail = (over: object = {}): ForkCellDetail =>
    ForkCellDetail.parse({ cell: cell({ verdict: 'different', cause: 'fork', state: 'done', findings: 1 }), feature: null, area: 'src', name: 'Südhafen', base: { fullName: 'acme/shop', commit: 'a'.repeat(40), url: null }, fork: { fullName: 'acme/hafen', commit: 'b'.repeat(40), url: null }, places: [], morePlaces: 0, findings: [], canSuggest: false, suggestion: null, suggest: 'no', variant: null, error: null, jobId: null, costUsd: 0, ...over })
  const shown = (d: ForkCellDetail) => render(<CellView detail={d} place={{ orgSlug: 'acme-dev', projectKey: 'NEX' }} busy={false} onSuggest={nothing} />)
  test('what each side does, with its lines on both hosts; the side without it shows where it would be', () => {
    const html = shown(detail({ findings: [{ kind: 'only', cause: 'fork', title: 'Export for DATEV', ref: 'REQ-1', base: { text: null, code: folder }, fork: { text: 'Exports invoices.', code: side('src/invoices/datev.ts', 3, 9) }, canSuggest: true, suggestion: null }], places: [{ kind: 'only', cause: 'fork', base: folder, fork: side('src/invoices/datev.ts', null, null) }], costUsd: 0.25 }))
    const text = textOf(html)
    for (const words of ['REQ-1 Export for DATEV', en('specs.forks.cell.baseNothing'), 'Not there. It would be in src/invoices', 'Exports invoices.', 'src/invoices/datev.ts:3-9', 'acme/shop aaaaaaa', 'acme/hafen bbbbbbb', 'Reading it cost $0.25.']) expect(text).toContain(words)
    expect(html).toContain('aria-label="Open acme/hafen src/invoices/datev.ts:3-9"')
    // the agent's answer comes first, the places are closed below it
    expect(html).toContain('<details')
  })
  test('where both changed something, each difference says who made it; elsewhere the first line says it for all', () => {
    const findings = [found({ title: 'Lower limit', cause: 'fork' }), found({ title: 'Blocked customers', kind: 'missing', cause: 'base', fork: { text: null, code: folder } }), found({ title: 'Retries', cause: 'both' }), found({ title: 'A mail', cause: null })]
    const both = shown(detail({ cell: cell({ verdict: 'different', cause: 'both', state: 'done', findings: 4 }), findings }))
    expect([...both.matchAll(/data-fork-cause="(\w+)">([^<]*)</g)].map((m) => [m[1], m[2]])).toEqual([
      ['fork', en('specs.forks.cause.differentFork')],
      ['base', en('specs.forks.cause.missingBase')],
      ['both', en('specs.forks.cause.differentBoth')],
    ])
    expect(shown(detail({ findings }))).not.toContain('data-fork-cause')
  })
  test('without an answer the places are open; more than fit are counted; the root of a repository is a place', () => {
    const html = shown(detail({ cell: cell({ verdict: 'missing', cause: 'base' }), places: [{ kind: 'missing', cause: 'base', base: side('src/cards/card.ts', null, null), fork: { folder: '', url: null } }], morePlaces: 12 }))
    expect(html).not.toContain('<details')
    expect(textOf(html)).toContain('and 12 more places')
    expect(textOf(html)).toContain('Not there. It would be in /')
    expect(html).toContain(en('specs.forks.cell.differentCode'))
    expect(shown(detail({ cell: cell(), places: [{ kind: 'same', cause: null, base: side('a.ts', null, null), fork: side('b.ts', null, null) }] }))).toContain(en('specs.forks.cell.sameCode'))
  })
  test('why the agent could not read it, or that it read a part', () => {
    expect(textOf(shown(detail({ error: 'no_verdict' })))).toContain(en('specs.forks.error.noAnswer'))
    const cut = shown(detail({ error: 'cut' }))
    expect(textOf(cut)).toContain(en('specs.forks.cell.cut'))
    expect(cut).not.toContain('text-destructive')
  })
  const code = side('src/a.ts', 1, 1)
  const found = (over: object = {}) => ({ kind: 'different', cause: 'fork', title: 'Lower limit', ref: null, base: { text: 'a', code }, fork: { text: 'b', code }, canSuggest: true, suggestion: null, ...over })
  const feature = { id: id(9), name: 'refunds', title: 'Refunds' }
  const suggestion = (status: string) => ({ id: id(77), status })
  test('a difference is suggested for the variant that the fork is; without one the page says what to do; who may not suggest sees neither', () => {
    const yes = { feature, area: null, suggest: 'yes', variant: { code: 'NORD', name: 'Nordwind GmbH' } }
    const html = shown(detail({ ...yes, findings: [found(), found({ canSuggest: false, title: 'A mail' })] }))
    expect(html.match(/data-fork-suggest="\d"/g)).toEqual(['data-fork-suggest="0"'])
    expect(html).toContain('aria-label="Suggest in the feature for Nordwind GmbH: Lower limit"')
    expect(textOf(html)).toContain(en('specs.forks.suggest.help', { name: 'Nordwind GmbH' }))
    const none = shown(detail({ ...yes, suggest: 'no_variant', variant: null, findings: [found()] }))
    expect(none).not.toContain('<button')
    expect(textOf(none)).toContain('first add Südhafen to the variants of the project.')
    expect(none).toContain('/specs/NEX/settings/variants')
    const reader = shown(detail({ ...yes, suggest: 'no', variant: null, findings: [found(), found({ suggestion: suggestion('pending') })] }))
    expect(reader).not.toMatch(/<button|data-fork-suggest-help/)
    // what became of a suggestion is for everybody
    expect(reader).toContain(`/specs/NEX/features/refunds?suggestion=${id(77)}`)
  })
  test('a feature that the fork does not have is suggested as a whole', () => {
    const over = { cell: cell({ verdict: 'missing', cause: 'fork' }), feature, area: null, canSuggest: true, suggest: 'yes', variant: { code: 'S', name: 'Südhafen' } }
    expect(textOf(shown(detail(over)))).toContain(en('specs.forks.suggest.whole', { name: 'Südhafen' }))
    const waits = shown(detail({ ...over, suggestion: suggestion('pending') }))
    expect(waits).not.toContain('data-fork-suggest="feature"')
    expect(waits).toContain('data-fork-suggestion="pending"')
  })
  test('what became of a suggestion has words, and only one that was taken back or no longer fits is made again', () => {
    for (const status of SUGGESTION_STATUSES) {
      const html = shown(detail({ feature, area: null, suggest: 'yes', variant: { code: 'S', name: 'Südhafen' }, findings: [found({ suggestion: suggestion(status) })] }))
      expect(textOf(html)).toContain(en(`specs.whatChanged.suggestion.${status}`))
      expect(html.includes('data-fork-suggest="0"')).toBe(status === 'withdrawn' || status === 'outdated')
      // nothing is left to do after a decision
      expect(html.includes('data-fork-suggest-help')).toBe(status !== 'accepted' && status !== 'rejected')
    }
    expect(maySuggest({ suggest: 'yes' }, true, null)).toBe(true)
    for (const [suggest, can] of [['no', true], ['no_variant', true], ['yes', false]] as const) expect(maySuggest({ suggest }, can, null)).toBe(false)
  })
})

describe('the form of the forks', () => {
  const named = data({ forks: [fork(3, 'Hafen')] })
  const form = (over: Partial<ForkForm> = {}): ForkForm => ({ ...formOf(named), ...over })
  test('starts with what is stored, the forks first, and sends what is chosen', () => {
    expect(formOf(named)).toEqual({ baseId: BASE.id, rows: [{ repositoryId: id(3), isFork: true, name: 'Hafen' }, { repositoryId: id(1), isFork: false, name: '' }, { repositoryId: id(2), isFork: false, name: '' }] })
    expect(bodyOf(form())).toEqual({ baseId: BASE.id, forks: [{ repositoryId: id(3), name: 'Hafen' }] })
    // the base is no fork of itself, and without a base there are none
    expect(bodyOf(form({ baseId: id(3) }))).toEqual({ baseId: id(3), forks: [] })
    expect(bodyOf(form({ baseId: '' }))).toEqual({ baseId: null, forks: [] })
  })
  test('says what is missing, and what a change deletes', () => {
    const rows = (names: Array<string | null>) => names.map((name, i) => ({ repositoryId: id(i + 2), isFork: name !== null, name: name ?? '' }))
    expect(formProblems(form({ rows: rows([null, null]) }))).toEqual(new Map([[null, { key: 'specs.forks.edit.noForks' }]]))
    expect(formProblems(form({ rows: rows(['Hafen', ' hafen ']) }))).toEqual(new Map([[id(3), { key: 'specs.forks.edit.nameTwice' }]]))
    expect(formProblems(form({ rows: rows(['  ', 'x']) }))).toEqual(new Map([[id(2), { key: 'specs.forks.edit.nameMissing' }]]))
    expect(formProblems(form({ rows: rows(Array.from({ length: FORK_LIMITS.forks + 1 }, (_, i) => `n${i}`)) })).get(null)).toEqual({ key: 'specs.forks.edit.tooMany', values: { max: FORK_LIMITS.forks } })
    expect(formProblems(form({ baseId: '' })).size).toBe(0)
    expect([lostBy(form(), named), lostBy(form({ baseId: id(2) }), named), lostBy(form({ rows: rows([null, null]) }), named), lostBy(form({ baseId: '' }), data({ forks: [fork(3, 'Hafen', { compared: null })] }))]).toEqual([[], ['Hafen'], ['Hafen'], []])
  })
  test('a repository that is taken out of the project names the forks whose comparisons go with it', () => {
    const both = data({ forks: [fork(3, 'Hafen'), fork(2, 'Süd 🏘️ <b>'), fork(4, 'Never compared', { compared: null })] })
    expect([lostWithout(id(3), both), lostWithout(id(1), both), lostWithout(id(4), both), lostWithout(id(9), both)]).toEqual([['Hafen'], ['Hafen', 'Süd 🏘️ <b>'], [], []])
    expect(textOf(render(<DisconnectWords forks={lostWithout(id(1), both)} />))).toContain('What was found for these forks is deleted too: Hafen and Süd 🏘️ <b>.')
    expect(render(<DisconnectWords forks={[]} />)).not.toContain('data-disconnect-forks')
  })
  test('shows a name only for a fork, and the problem at its field', () => {
    const html = render(<ForkFields form={form({ rows: [{ repositoryId: id(2), isFork: true, name: '' }, { repositoryId: id(3), isFork: false, name: '' }] })} data={named} busy={false} tried onChange={nothing} />)
    expect(html.match(/data-fork-name=""/g)).toHaveLength(1)
    expect(html).toContain('aria-invalid="true"')
    expect(textOf(html)).toContain(en('specs.forks.edit.nameMissing'))
    expect(textOf(html)).toContain('Saving this deletes what was found for: Hafen.')
  })
})

describe('the start of the agent', () => {
  const forks = [fork(2, 'Nordwind', { compared: compared({ estimate }), allowed: ['compare', 'start'] }), fork(3, 'Hafen', { compared: compared({ estimate: { lowUsd: 0.1, highUsd: 0.4, items: 1, files: 1 } }), allowed: ['compare', 'start'] }), fork(4, 'Altstadt')]
  test('each fork with its cost, and those that are chosen together', () => {
    expect(startable({ forks }).map((f) => f.name)).toEqual(['Nordwind', 'Hafen'])
    const fields = (chosen: string[]) => textOf(render(<StartFields data={{ forks }} chosen={new Set(chosen)} busy={false} onChange={nothing} />))
    const [a, b] = forks.map((f) => f.compared!.id) as [string, string]
    const both = fields([a, b])
    for (const words of ['3 features or folders, 5 files.', 'About $0.20 to $1.00.', '1 feature or folder, 1 file.', 'About $0.10 to $0.40.', '2 forks together: About $0.30 to $1.40.']) expect(both).toContain(words)
    expect(both).not.toContain('Altstadt')
    expect(fields([b])).toContain('1 fork: About $0.10 to $0.40.')
    expect(fields([])).toContain(en('specs.forks.start.nothing'))
  })
  test('a model without a price: the forks with what is read, and no amount', () => {
    const chosen = new Set(forks.map((f) => f.compared!.id))
    const text = textOf(render(<StartFields data={{ forks }} isUnpriced chosen={chosen} busy={false} onChange={nothing} />))
    for (const words of ['3 features or folders, 5 files.', '2 forks together: cost not known', "What this costs is not known: nobody entered a price for the agent's model."]) expect(text).toContain(words)
    expect(text).not.toContain('$')
    expect(textOf(render(<StartFields data={{ forks }} isUnpriced chosen={new Set()} busy={false} onChange={nothing} />))).not.toContain('nobody entered a price')
  })
})

describe('refusals', () => {
  const refused = (code: string, status = 409, details: object = {}) => Object.assign(new Error(code), { status, code, details })
  test('each has its words; what is older than the server is read again', () => {
    for (const reason of [...FORK_REFUSALS, ...FORK_SUGGEST_REFUSALS]) {
      const problem = forksProblem(refused('conflict', 409, { reason }))
      expect([en(problem.key).startsWith('specs.'), problem.stale]).toEqual([false, true])
    }
    expect(forksProblem(refused('feature_disabled', 403))).toEqual({ key: 'specs.forks.off', stale: true })
    expect(forksProblem(refused('feature_disabled', 403, { flag: 'specs.variants' }))).toEqual({ key: 'specs.variants.off', stale: true })
    expect(forksProblem(refused('not_found', 404))).toMatchObject({ gone: true, stale: true })
  })
})

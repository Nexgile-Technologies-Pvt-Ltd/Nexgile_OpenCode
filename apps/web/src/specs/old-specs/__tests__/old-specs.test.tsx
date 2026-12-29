/** RUL-9: the pages of old specs (component tests; the presses are tried in `specs-old-specs.e2e.ts`). */
import { describe, expect, test } from 'bun:test'
import { AGENT_JOB_ERRORS, OLD_SPEC_LEFT_OUT, OLD_SPEC_PAUSES, OLD_SPEC_PLAN_STATES, OLD_SPEC_REFUSALS, OLD_SPEC_VERDICTS, OldSpecFile, OldSpecFinding, OldSpecPlan, type OldSpecPlace } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { minutesAgo, REFUSED_PROJECT, refusals, renderRefused } from '../../agent/__tests__/refused'
import { FindingRow } from '../Findings'
import { budgetFault, budgetOffered, CODE_KEYS, doneOf, errorWords, filesOf, filesShown, oldSpecsProblem, oldSpecsSearch, placeGroups, planWords, readOldSpecsQuery } from '../model'
import { PlaceForm, PlanList } from '../OldSpecsPage'
import { FileRow, PlanSummary } from '../PlanView'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const T0 = '2026-12-20T10:00:00.000Z'
const at = { orgSlug: 'acme', projectKey: 'NEX' }
const NONE = Object.fromEntries(OLD_SPEC_VERDICTS.map((v) => [v, 0])) as OldSpecPlan['counts']

const file = (n: number, over: Partial<OldSpecFile> = {}): OldSpecFile =>
  OldSpecFile.parse({ id: id(n), file: { id: id(100 + n), name: `old-${n}.docx` }, verdict: 'waiting', leftOut: null, comparing: false, copyOf: null, differs: 0, onlyOld: 0, unproven: 0, part: null, error: null, comparedAt: null, replaced: false, mayMark: false, ...over })
const plan = (over: Partial<OldSpecPlan> = {}): OldSpecPlan =>
  OldSpecPlan.parse({
    id: id(1),
    name: 'Old specs',
    kind: 'folder',
    state: 'draft',
    pause: null,
    error: null,
    createdAt: T0,
    counts: { ...NONE, waiting: 58, left_out: 2 },
    budgetUsd: null,
    spentUsd: 0,
    runs: 0,
    estimate: { runs: 6, files: 58, rules: 0, lowUsd: 3, highUsd: 9.4, measured: true },
    createdBy: { id: id(7), name: 'Eddie Editor' },
    startedBy: null,
    startedAt: null,
    endedAt: null,
    files: [],
    newFiles: 0,
    tooMany: 0,
    onlyOld: { found: 0, otherwise: 0, notFound: 0, notLooked: 0 },
    withoutPoint: 0,
    rules: null,
    allowed: ['start', 'delete'],
    ...over,
  })
const finding = (over: Partial<OldSpecFinding> = {}): OldSpecFinding =>
  OldSpecFinding.parse({
    id: id(1),
    kind: 'differs',
    title: 'How many days before a booking starts can it be cancelled for free?',
    quote: 'A booking can be cancelled until 3 days before it starts.',
    files: [1, 2, 3].map((n) => ({ id: id(100 + n), name: `booking-v${n}.docx`, headingPath: ['4 Bookings', '4.2 Cancelling'] })),
    today: { document: { id: id(200), kind: 'feature', name: 'bookings', title: 'Bookings', specSlug: null, specTitle: null }, quote: 'Cancelling is free until 24 hours before.', heading: 'Rules' },
    point: { state: 'made', number: 12, status: 'proposed', error: null },
    code: null,
    ...over,
  })
const refusal = (code: string, details: Record<string, unknown> = {}, status = 409) => Object.assign(new Error(code), { code, status, details })
const summary = (p: OldSpecPlan) => render(<PlanSummary projectId="p" plan={p} busy={false} onStart={() => {}} onStop={() => {}} onDelete={() => {}} />)
const row = (f: OldSpecFile) => render(<ul><FileRow file={f} at={at} hrefOf={(q) => `/p${oldSpecsSearch(q)}`} busy={false} onReplaced={() => {}} /></ul>)
const shown = (f: OldSpecFinding) => render(<ul><FindingRow finding={f} at={at} /></ul>)
/** A key without a text shows itself. */
const RAW_KEY = /specs\.[a-z]+[A-Z]?[\w.]*\.[\w.]+/

describe('the address', () => {
  test('what it names is read and written again; what is not this page\'s stays', () => {
    const query = { show: 'only_old', verdict: null, file: id(5), code: 'found', kind: null, state: null, words: null, document: null } as const
    expect(readOldSpecsQuery(oldSpecsSearch(query))).toEqual(query)
    const differences = { show: 'differs', verdict: null, file: null, code: null, kind: 'only_code', state: 'decided', words: 'notice & 90 days?', document: id(8) } as const
    expect(readOldSpecsQuery(oldSpecsSearch(differences))).toEqual(differences)
    expect(oldSpecsSearch({ show: 'files', verdict: 'differs' }, '?chat=abc&show=only_old&code=found')).toBe('?chat=abc&verdict=differs')
    expect(oldSpecsSearch({ show: 'files' }, '')).toBe('')
  })
  test('nonsense, and a filter of another list, are left out', () => {
    expect(readOldSpecsQuery('?show=x&verdict=y&file=1&code=z')).toEqual({ show: 'files', verdict: null, file: null, code: null, kind: null, state: null, words: null, document: null })
    expect(readOldSpecsQuery(`?verdict=waiting&file=${id(5)}&code=found`)).toEqual({ show: 'files', verdict: 'waiting', file: null, code: null, kind: null, state: null, words: null, document: null })
    expect(readOldSpecsQuery(`?show=differs&verdict=waiting&file=${id(5).toUpperCase()}&code=found`)).toEqual({ show: 'differs', verdict: null, file: id(5), code: null, kind: null, state: null, words: null, document: null })
  })
})

describe('where the comparison stands', () => {
  test('a draft says what it costs before anything starts', () => {
    const html = summary(plan())
    expect(textOf(html)).toContain('58 files are left to compare. That takes about 6 runs and costs about $3.00 to $9.40.')
    expect(textOf(html)).toContain('this cost nothing')
    expect(html).toContain('data-old-specs-start')
    expect(html).toContain('data-old-specs-delete')
    expect(html).not.toContain('data-old-specs-stop')
    // nothing was spent and nothing is done: neither is said
    expect(html).not.toContain('data-old-specs-spent')
    expect(html).not.toContain('data-old-specs-done')
  })
  test('while it works: how far it is, what it cost of how much, and Stop', () => {
    const html = summary(plan({ state: 'running', counts: { ...NONE, waiting: 30, agrees: 20, differs: 8, left_out: 2 }, budgetUsd: 10, spentUsd: 1.25, runs: 3, allowed: ['stop'] }))
    expect(textOf(html)).toContain('30 of 60 files are done.')
    expect(textOf(html)).toContain('Cost so far: $1.25 of $10.00, in 3 runs.')
    expect(html).toContain('data-old-specs-stop')
    expect(html).not.toContain('data-old-specs-start')
  })
  test('what it costs is said to be a guess until runs were measured, and to grow once there are rules to look for', () => {
    const estimate = { runs: 6, files: 58, rules: 0, lowUsd: 3, highUsd: 9.4, measured: false }
    const [guess, more] = ['This is a first guess: after three runs it goes by what they cost.', 'There are no rules of the code yet.']
    const rules = (all: number) => ({ all, looked: 0, failed: 0 })
    const says = (over: Partial<OldSpecPlan>) => [guess, more].map((w) => textOf(summary(plan(over))).includes(w))
    // the switch of the rules is off: they are not looked for, whatever the code has
    expect(says({ estimate, rules: null })).toEqual([true, false])
    expect(says({ estimate, rules: rules(0) })).toEqual([true, true])
    expect(says({ estimate: { ...estimate, rules: 124 }, rules: rules(124) })).toEqual([true, false])
    expect(says({ estimate: { ...estimate, measured: true }, rules: rules(124) })).toEqual([false, false])
    // nothing is left to pay for
    expect(says({ state: 'done', estimate: null, rules: rules(0) })).toEqual([false, false])
  })
  test('the reader sees it without a button', () => {
    expect(summary(plan({ allowed: [] }))).not.toContain('<button')
  })
  test('new files, differences without a point and files past the limit are named, one and many', () => {
    const one = textOf(summary(plan({ state: 'done', estimate: null, newFiles: 1, withoutPoint: 1, tooMany: 1 })))
    expect(one).toContain('1 file is new or has changed since.')
    expect(one).toContain('For 1 difference no open point could be made.')
    expect(one).toContain('1 more file does not fit into one comparison')
    const many = textOf(summary(plan({ state: 'done', estimate: null, newFiles: 1200, withoutPoint: 2, tooMany: 3 })))
    expect(many).toContain('1,200 files are new or have changed since.')
    expect(many).toContain('For 2 differences no open point could be made.')
    expect(many).toContain('3 more files do not fit')
    // a draft takes them in when it starts
    expect(textOf(summary(plan({ newFiles: 4 })))).not.toContain('are new')
  })
  test('every state, pause and code has its words', () => {
    for (const state of OLD_SPEC_PLAN_STATES) for (const pause of [null, ...OLD_SPEC_PAUSES]) for (const words of planWords({ state, pause, error: 'job_unknown', counts: NONE, newFiles: 0 })) expect(en(words.key, words.values)).not.toBe(words.key)
    for (const code of ['agent_not_ready', 'no_ai_connection', 'feature_disabled', 'forbidden', 'no_person', 'place_gone', 'no_answer', 'quotes_missing', ...Object.keys(AGENT_JOB_ERRORS)]) expect(en(errorWords(code).key)).not.toMatch(RAW_KEY)
    expect(en(errorWords('job_unknown').key, errorWords('job_unknown').values)).toContain('job_unknown')
    // an own property of every object is no code
    expect(errorWords('constructor')).toEqual({ key: 'specs.oldSpecs.error.other', values: { code: 'constructor' } })
    expect(planWords({ state: 'done', pause: null, error: null, counts: { ...NONE, failed: 1 }, newFiles: 0 })[0]!.key).toBe('specs.oldSpecs.now.donePartly')
    expect(planWords({ state: 'paused', pause: 'agent_unavailable', error: 'forbidden', counts: NONE, newFiles: 0 })).toHaveLength(2)
  })
})

describe('the files', () => {
  test('the sum of the verdicts is all files; what waits is not done', () => {
    const counts = { differs: 14, agrees: 20, nothing_covered: 5, copy: 12, left_out: 3, failed: 1, waiting: 5 }
    expect(filesOf({ counts })).toBe(60)
    expect(doneOf({ counts })).toBe(55)
  })
  test('what says otherwise comes first, what waits last; one verdict alone keeps the order', () => {
    const files = [file(1), file(2, { verdict: 'agrees' }), file(3, { verdict: 'differs' }), file(4, { verdict: 'failed' }), file(5, { verdict: 'differs' })]
    expect(filesShown(files, null).map((f) => f.file.name)).toEqual(['old-3.docx', 'old-5.docx', 'old-2.docx', 'old-4.docx', 'old-1.docx'])
    expect(filesShown(files, 'differs').map((f) => f.id)).toEqual([id(3), id(5)])
  })
  test('a file leads to its own findings, and to its text', () => {
    const html = row(file(3, { verdict: 'differs', differs: 1, onlyOld: 2, comparedAt: T0 }))
    expect(html).toContain(`href="/p?show=differs&amp;file=${id(3)}"`)
    expect(html).toContain(`href="/p?show=only_old&amp;file=${id(3)}"`)
    expect(html).toContain(`href="/o/acme/specs/NEX/knowledge/${id(103)}"`)
    expect(textOf(html)).toContain('1 difference 2 statements that no document has')
  })
  test('a copy, a file left out, a long one and one that failed say why', () => {
    expect(textOf(row(file(1, { verdict: 'copy', copyOf: { id: id(9), name: 'old-9.docx' } })))).toContain('It says nearly the same as old-9.docx')
    expect(textOf(row(file(1, { verdict: 'copy' })))).toContain('another file that you cannot see here')
    for (const leftOut of OLD_SPEC_LEFT_OUT) expect(textOf(row(file(1, { verdict: 'left_out', leftOut })))).not.toMatch(RAW_KEY)
    expect(textOf(row(file(1, { comparing: true, part: 40 })))).toContain('The agent reads it now. It is long: 40% is compared')
    expect(textOf(row(file(1, { verdict: 'failed', error: 'timeout' })))).toContain(en(AGENT_JOB_ERRORS.timeout))
    // a try that failed before the one that waits is no result yet
    expect(textOf(row(file(1, { error: 'timeout' })))).not.toContain(en(AGENT_JOB_ERRORS.timeout))
  })
  test('a file with as many findings as one run takes says that there may be more', () => {
    const words = 'Of one file the agent names at most 60 differences and 60 statements that no document has in one run. This file may say more.'
    expect(textOf(row(file(1, { verdict: 'nothing_covered', onlyOld: 60 })))).toContain(words)
    expect(textOf(row(file(1, { verdict: 'differs', differs: 60, onlyOld: 2 })))).toContain(words)
    expect(textOf(row(file(1, { verdict: 'differs', differs: 59, onlyOld: 59 })))).not.toContain('may say more')
  })
  test('"Mark as replaced" is for who may say so, once the file was compared, and only while it is not marked', () => {
    const compared = { verdict: 'agrees', comparedAt: T0, mayMark: true } as const
    expect(row(file(1, compared))).toContain('data-old-specs-replace')
    expect(row(file(1, compared))).toContain('aria-label="Mark as replaced: old-1.docx"')
    expect(row(file(1, { ...compared, mayMark: false }))).not.toContain('data-old-specs-replace')
    expect(row(file(1, { ...compared, comparedAt: null, verdict: 'waiting' }))).not.toContain('data-old-specs-replace')
    const marked = row(file(1, { ...compared, replaced: true }))
    expect(marked).not.toContain('data-old-specs-replace')
    expect(textOf(marked)).toContain('Replaced')
  })
  test('a name is text, in its own direction', () => {
    const html = row(file(1, { file: { id: id(9), name: '<img src=x onerror=alert(1)>.docx' } }))
    expect(html).toContain('<bdi>&lt;img src=x onerror=alert(1)&gt;.docx</bdi>')
  })
})

describe('what was found', () => {
  test('a difference of three copies is one entry with three files, both words and one open point', () => {
    const html = shown(finding())
    const text = textOf(html)
    expect(html.match(/data-old-specs-finding-file/g)).toHaveLength(3)
    expect(text).toContain('A booking can be cancelled until 3 days before it starts.')
    expect(text).toContain('Cancelling is free until 24 hours before.')
    expect(text).toContain('booking-v2.docx · 4 Bookings › 4.2 Cancelling')
    expect(html).toContain('href="/o/acme/specs/NEX/open-points/OP-12"')
    expect(html).toContain('href="/o/acme/specs/NEX/features/bookings"')
    expect(text).toContain('OP-12 Proposed')
    expect(html).not.toContain('<details')
  })
  test('more than three files open on request', () => {
    const files = Array.from({ length: 5 }, (_, i) => ({ id: id(100 + i), name: `v${i}.docx`, headingPath: [] }))
    expect(textOf(shown(finding({ files })))).toContain('and 2 more files')
    expect(textOf(shown(finding({ files: files.slice(0, 4) })))).toContain('and 1 more file v3.docx')
  })
  test('a document that was deleted, and a point that waits, was refused or is gone', () => {
    const gone = textOf(shown(finding({ today: { document: null, quote: 'Free until 24 hours before.', heading: null }, point: { state: 'refused', number: null, status: null, error: 'limit_reached' } })))
    expect(gone).toContain('The document was deleted.')
    expect(gone).toContain('No open point could be made for it.')
    expect(textOf(shown(finding({ point: { state: 'waiting', number: null, status: null, error: null } })))).toContain('Its open point is being made.')
    expect(textOf(shown(finding({ point: { state: 'made', number: null, status: null, error: null } })))).toContain('Its open point was deleted.')
  })
  test('what only the old files say: whether the code does it, with its lines on the host', () => {
    const only = (state: 'found' | 'otherwise' | 'not_found' | 'not_looked', url: string | null = null) =>
      shown(finding({ kind: 'only_old', title: null, today: null, point: null, code: { state, places: state === 'found' || state === 'otherwise' ? [{ repository: 'acme/shop', path: 'src/lockers.ts', from: 2, to: 3, commit: 'a'.repeat(40), url }] : [] } }))
    const linked = only('found', 'https://github.com/acme/shop/blob/x/src/lockers.ts#L2-L3')
    expect(linked).toContain('href="https://github.com/acme/shop/blob/x/src/lockers.ts#L2-L3"')
    expect(textOf(linked)).toContain('The code does it acme/shop : src/lockers.ts , lines 2 to 3')
    expect(textOf(only('otherwise'))).toContain('The code does otherwise acme/shop : src/lockers.ts , lines 2 to 3')
    for (const url of [null, 'javascript:alert(1)']) expect(only('found', url)).not.toContain('target="_blank"')
    for (const state of ['not_found', 'not_looked'] as const) expect(textOf(only(state))).toContain(en(CODE_KEYS[state]))
  })
})

describe('where the old specs are', () => {
  const places: OldSpecPlace[] = [
    { kind: 'folder', id: id(1), path: ['Old specs', '2019'], organisation: false, files: 1 },
    { kind: 'source', id: id(2), path: ['Old library'], organisation: false, files: 1200 },
    { kind: 'folder', id: id(3), path: ['Shared'], organisation: true, files: 2 },
    { kind: 'source', id: id(4), path: ['Everything'], organisation: true, files: 4 },
  ]
  const form = (problem: Parameters<typeof PlaceForm>[0]['problem'] = null) => render(<PlaceForm places={places} busy={false} problem={problem} planHref={(p) => `/there/${p}`} onChoose={() => {}} />)
  test('by whose they are, with how many files', () => {
    expect(placeGroups(places).map((g) => g.places.length)).toEqual([1, 1, 2])
    const html = form()
    expect(textOf(html)).toContain('Old specs / 2019 (1 file)')
    expect(textOf(html)).toContain('Old library (1,200 files)')
    expect(html.match(/<optgroup/g)).toHaveLength(3)
    expect(html).toContain(`value="source:${id(2)}"`)
  })
  test('a place that was compared already leads there', () => {
    const problem = oldSpecsProblem(refusal('conflict', { reason: 'plan_exists', planId: id(9) }))
    expect(problem).toEqual({ key: 'specs.oldSpecs.refused.exists', stale: true, planId: id(9) })
    expect(form(problem)).toContain(`href="/there/${id(9)}"`)
    expect(form()).not.toContain('data-old-specs-there')
  })
  test('the list says how far each is', () => {
    const html = render(<PlanList plans={[plan({ state: 'done', counts: { ...NONE, agrees: 1, differs: 1 } }), plan({ name: 'Other', counts: { ...NONE, waiting: 1 } })]} hrefOf={(p) => `/p/${p}`} />)
    expect(textOf(html)).toContain('2 of 2 files are done. 1 file says otherwise.')
    expect(textOf(html)).toContain('0 of 1 file is done.')
  })
})

describe('what it may cost', () => {
  test('the dialog offers enough for what is left, in whole dollars, with what was spent', () => {
    expect(budgetOffered(plan())).toBe(10)
    expect(budgetOffered(plan({ estimate: { runs: 1, files: 1, rules: 0, lowUsd: 0.1, highUsd: 0.4, measured: true } }))).toBe(1)
    expect(budgetOffered(plan({ budgetUsd: 40, spentUsd: 12 }))).toBe(40)
    // too little for what is left, or spent: more is offered
    expect(budgetOffered(plan({ budgetUsd: 15, spentUsd: 12 }))).toBe(22)
    expect(budgetOffered(plan({ budgetUsd: 12, spentUsd: 12.3, estimate: null }))).toBe(13)
    expect(budgetOffered(plan({ spentUsd: 12, estimate: null }))).toBe(13)
    expect(budgetOffered(plan({ estimate: { runs: 1, files: 1, rules: 0, lowUsd: 9_000, highUsd: 90_000, measured: true } }))).toBe(10_000)
  })
  test('an amount that is none, too small or not more than what was spent', () => {
    for (const typed of ['', ' ', 'ten', '-5', '0', '0.99', '10000.01', '1e3', '5.123']) expect(budgetFault(typed, 0)).toBe('wrong')
    for (const typed of ['1', '12,5', '$ 20', '10000']) expect(budgetFault(typed, 0)).toBeNull()
    expect(budgetFault('12', 12)).toBe('below_spent')
    expect(budgetFault('12.01', 12)).toBeNull()
  })
})

test('every refusal of the server has its sentence', () => {
  for (const reason of OLD_SPEC_REFUSALS) {
    const problem = oldSpecsProblem(refusal('conflict', { reason }))
    expect(problem.key).toStartWith('specs.oldSpecs.refused.')
    expect(en(problem.key, problem.values)).not.toContain('{{')
  }
  expect(oldSpecsProblem(refusal('not_found', {}, 404))).toEqual({ key: 'specs.oldSpecs.refused.gone', stale: true })
  expect(oldSpecsProblem(refusal('feature_disabled', {}, 403)).stale).toBe(true)
  expect(en(oldSpecsProblem(refusal('agent_not_ready')).key)).not.toMatch(RAW_KEY)
})

describe('the AI provider refuses', () => {
  const shown = (over: Partial<OldSpecPlan>) => renderRefused(<PlanSummary projectId={REFUSED_PROJECT} plan={plan({ state: 'paused', pause: 'failures', startedAt: minutesAgo(3), ...over })} busy={false} onStart={() => {}} onStop={() => {}} onDelete={() => {}} />)
  test('a comparison that stopped at errors says why to an owner; one that a limit stopped does not', async () => {
    expect(refusals(await shown({ error: 'turn_failed' }))).toBe(1)
    expect(refusals(await shown({ error: 'cost_limit' }))).toBe(0)
    expect(refusals(await shown({ pause: 'budget', error: null }))).toBe(0)
    // it goes on: its last error is over
    expect(refusals(await shown({ state: 'running', pause: null, error: 'turn_failed' }))).toBe(0)
  })
})

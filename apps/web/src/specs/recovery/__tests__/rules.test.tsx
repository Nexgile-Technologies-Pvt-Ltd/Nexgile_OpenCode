/** OLD-3 in the web app: the rules that a run read beside their code: words, numbers, rows with their buttons, reading page by page, and a run that only checks rules. */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { CODE_VERDICTS, PlatformApiError, RULE_VERDICT_REASONS, RULE_VERDICT_STATES, type RecoveryRun, type RuleCodeError, type RuleVerdictCode, type RuleVerdictCounts, type RuleVerdictView } from '@nexgile/platform-client'
import { en, i18n, render, textOf } from '../../__tests__/fixtures'
import { EDDIE, OLIVIA, uid } from '../../parity/__tests__/fixtures'
import { isCheckingRules, isComparing, readRecoveryQuery, recoverySearch, RULE_SHOWN, withoutPrice } from '../model'
import { Runs } from '../RecoveryPage'
import { RuleNumbers, RuleRow } from '../RulesChecked'
import { RuleLinesView } from '../RuleLines'
import { chosenKey, countOf, firstShown, isWrittenAgain, mayChoose, RULE_SHOWN_KEYS, ruleReasonKey, ruleStateKey, rulesChecked, rulesProblem, shownKey, stateQuery, verdictKey } from '../rules-model'
import { RunFacts, useStateText } from '../RunView'
import { readRules } from '../useRuleList'
import { AT, run } from './fixtures'

const nothing = () => {}
const EVIL = '<img src=x onerror=alert(1)>'
const NONE = { waiting: 0, running: 0, done: 0, failed: 0, left_out: 0 }
const counts = (over: Partial<RuleVerdictCounts> = {}): RuleVerdictCounts => ({ all: 8_420, open: 0, agree: 8_102, writtenAgain: 318, toAccept: 0, person: 12, decided: 6, skipped: 300, ...over })
const checkRun = (over: Partial<RecoveryRun> = {}): RecoveryRun => run({ kind: 'check', areas: NONE, repositories: [], files: 0, filesDone: 0, documents: 0, created: 0, questions: 0, toReview: { areas: 0, documents: 0 }, rules: counts({ open: 100 }), ...over })

type Version = RuleVerdictView['versions'][number]
const version = (text: string, verdict: Version['verdict'], over: Partial<Version> = {}): Version => ({ text, verdict, says: '', why: '', needs: null, at: AT, ...over })
const OLD = 'The reminder fee is 4.00 euros.'
const NEW = 'The reminder fee is 5.00 euros.'
const rule = (over: Partial<RuleVerdictView> = {}): RuleVerdictView => ({
  id: uid(900),
  ref: 'REQ-REM-002',
  text: OLD,
  under: 'Reminders, Requirements',
  documentId: uid(700),
  feature: 'reminders',
  state: 'person',
  reason: 'rounds',
  versions: [version(OLD, 'wrong', { says: 'It adds 5.00.', why: 'The amount is another one.' }), version(NEW, 'cannot_tell', { needs: 'The table FEES.' })],
  code: [{ repository: 'acme/policy', path: 'cobol/PRMDUE01.cbl', lineFrom: 40, lineTo: 44, url: 'https://github.com/acme/policy/blob/aaaa/cobol/PRMDUE01.cbl#L40-L44' }, { repository: 'acme/policy', path: 'jcl/NIGHT.jcl', lineFrom: 7, lineTo: 7, url: null }],
  checkedAt: AT,
  commit: 'a'.repeat(40),
  point: null,
  suggested: false,
  turnedDown: false,
  changedSince: false,
  decidedBy: null,
  decidedAt: null,
  ...over,
})
const PLACE = { orgSlug: 'acme-dev', projectKey: 'POL' }
const row = (over: Partial<RuleVerdictView> = {}, props: Partial<Parameters<typeof RuleRow>[0]> = {}) => render(<RuleRow rule={rule(over)} place={PLACE} mayDecide busy={false} onChoose={nothing} readLines={() => new Promise(() => {})} {...props} />)
const presses = (html: string) => [...html.matchAll(/data-rule-choose="(\d+)"/g)].map((m) => Number(m[1]))
const links = (html: string) => [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1])
const refused = (code: string, status = 409, details: Record<string, unknown> = {}) => new PlatformApiError({ code, status, message: 'for the log', details, requestId: 'r' } as never)

describe('which rules the page shows', () => {
  test('is in the address, and those that wait for a person come first', () => {
    for (const rules of RULE_SHOWN) expect(readRecoveryQuery(recoverySearch({ rules })).rules).toBe(rules)
    expect(readRecoveryQuery('?rules=everything').rules).toBeNull()
    expect(recoverySearch({ rules: null }, '?rules=all&chat=c1')).toBe('?chat=c1')
    expect(recoverySearch({ run: uid(1), rules: 'person' })).toBe(`?run=${uid(1)}&rules=person`)
    expect(RULE_SHOWN[0]).toBe('person')
  })
  test('opens with what needs somebody: a decision before new words that wait to be accepted, and never an empty list while there are such words', () => {
    expect(firstShown(counts({ person: 2, toAccept: 3 }))).toBe('person')
    expect(firstShown(counts({ person: 0, toAccept: 3 }))).toBe('to_accept')
    expect(firstShown(counts({ person: 0, toAccept: 0 }))).toBe('person')
  })
  test('has a name, a number and a question to the API for each', () => {
    // every state of the API is one that a person can look at
    expect(RULE_SHOWN.filter((s) => s !== 'all').toSorted()).toEqual([...RULE_VERDICT_STATES].toSorted())
    expect(RULE_SHOWN.map((s) => en(RULE_SHOWN_KEYS[s]))).toEqual(['Waiting for a person', 'New words to accept', 'Agree with the code', 'Being checked', 'Decided by a person', 'Not checked', 'All rules'])
    expect(RULE_SHOWN.map((s) => countOf(counts({ open: 1, toAccept: 4 }), s))).toEqual([12, 4, 8_102, 1, 6, 300, 8_420])
    expect(RULE_SHOWN.map(stateQuery)).toEqual([{ state: 'person' }, { state: 'to_accept' }, { state: 'agrees' }, { state: 'open' }, { state: 'decided' }, { state: 'skipped' }, {}])
    expect(rulesChecked(counts({ open: 420 }))).toBe(8_000)
  })
})

describe('a run that ended before every rule was read', () => {
  test('says of the rest that nobody reached them, and nowhere that they are being checked', () => {
    expect(RULE_SHOWN.map((s) => shownKey(s, false))).toEqual(RULE_SHOWN.map((s) => RULE_SHOWN_KEYS[s]))
    expect(RULE_SHOWN.map((s) => en(shownKey(s, true)))).toEqual(['Waiting for a person', 'New words to accept', 'Agree with the code', 'Not checked before the end', 'Decided by a person', 'Not checked', 'All rules'])
    const open: Partial<RuleVerdictView> = { state: 'open', versions: [version(OLD, null)], reason: null }
    expect(textOf(row(open, { hasEnded: true }))).toContain('Not checked before the end')
    expect(textOf(row(open, { hasEnded: true }))).not.toContain('Being checked')
    expect(textOf(row(open))).toContain('Being checked')
    // what was read keeps its words
    expect(textOf(row({ state: 'agrees', versions: [version(OLD, 'agrees')], text: OLD }, { hasEnded: true }))).toContain('Agrees with the code')
  })
})

describe('the words of a rule', () => {
  const state = (over: Partial<RuleVerdictView>) => en(ruleStateKey(rule(over)))
  test('say where it is; one that an agent wrote again says so', () => {
    expect(RULE_VERDICT_STATES.map((s) => state({ state: s, versions: [version(OLD, null)] }))).toEqual(['Being checked', 'Agrees with the code', 'New words wait to be accepted', 'Waits for a person', 'Decided by a person', 'Not checked'])
    expect(state({ state: 'agrees', text: NEW })).toBe('Written again, agrees now')
    // written again, but the first text is the one that agreed in the end
    expect(state({ state: 'agrees', text: OLD })).toBe('Agrees with the code')
    // while the document has the old words, and after somebody did not want the new ones, nothing agrees
    expect(state({ state: 'to_accept', text: NEW, suggested: true })).toBe('New words wait to be accepted')
    expect(state({ state: 'decided', text: OLD, turnedDown: true })).toBe('New words turned down')
    expect(state({ state: 'decided', text: 'Something else.', changedSince: true })).toBe('Changed since the check')
    expect(isWrittenAgain(rule({ versions: [version(OLD, 'agrees')] }))).toBe(false)
  })
  test('there is a sentence for every reason, and none once it was decided', () => {
    const said = RULE_VERDICT_REASONS.map((reason) => en(ruleReasonKey({ state: 'person', reason })!))
    for (const words of said) expect(words).toMatch(/^[A-Z].*\.$/)
    expect(new Set(said).size).toBe(RULE_VERDICT_REASONS.length)
    expect(ruleReasonKey({ state: 'skipped', reason: 'hidden' })).not.toBeNull()
    for (const s of ['open', 'agrees', 'decided'] as const) expect(ruleReasonKey({ state: s, reason: 'rounds' })).toBeNull()
    expect(ruleReasonKey({ state: 'person', reason: null })).toBeNull()
  })
  test('of a reader: each verdict, and a text that nobody read', () => {
    expect([...CODE_VERDICTS, null].map((verdict) => en(verdictKey({ verdict })))).toEqual(['Agrees with the code', 'Wrong', 'Something is missing', 'The code does not say', 'Not read'])
  })
  test('after a choice say what became of the text', () => {
    const said = (over: Partial<RuleVerdictView>, version = 1) => en(chosenKey(rule(over), version), { rule: 'REQ-REM-002' })
    expect(said({ suggested: true }, 0)).toStartWith('REQ-REM-002 stays as it was.')
    expect(said({ suggested: true })).toBe('The new text of REQ-REM-002 waits in its document as a suggestion.')
    expect(said({ documentId: null, feature: null })).toBe('The proposed document has the new text of REQ-REM-002.')
    expect(said({})).toBe('REQ-REM-002 keeps the text that you chose.')
  })
  test('there is a sentence for what the API refuses, and the page reads again what is out of date', () => {
    expect(rulesProblem(refused('conflict', 409, { reason: 'rule_verdict_state' }))).toEqual({ key: 'specs.recovery.rules.error.state', stale: true })
    expect(rulesProblem(refused('conflict', 409, { reason: 'rule_verdict_point' }))).toEqual({ key: 'specs.recovery.rules.error.point', stale: true })
    expect(rulesProblem(refused('conflict', 409, { reason: 'rule_verdict_waits_in_document' }))).toEqual({ key: 'specs.recovery.rules.error.waitsInDocument', stale: true })
    const placed = (error?: string) => rulesProblem(refused('conflict', 409, { reason: 'rule_verdict_not_placed', ...(error ? { error } : {}) }))
    expect([placed('document_approved'), placed('in_the_way'), placed('something_new'), placed('toString'), placed()].map((p) => p.key)).toEqual(['approved', 'inTheWay', 'notPlaced', 'notPlaced', 'notPlaced'].map((k) => `specs.recovery.rules.error.${k}`))
    for (const p of [placed('document_approved'), placed('in_the_way'), placed()]) expect([i18n.exists(p.key), p.stale]).toEqual([true, undefined])
    expect(rulesProblem(refused('conflict', 409, { reason: 'toString' })).key).toBe('specs.project.errors.conflict')
    expect(rulesProblem(refused('forbidden', 403)).key).not.toContain('rules.error')
    expect(rulesProblem(refused('conflict', 409, { reason: 'recovery_no_rules' }))).toMatchObject({ key: 'specs.recovery.errors.noRules' })
  })
})

describe('a rule', () => {
  test('that waits for a person is open, with each text, what was said of it, its code, and a button at each', () => {
    const html = row()
    const text = textOf(html)
    for (const words of ['REQ-REM-002 The reminder fee is 4.00 euros.', 'Reminders, Requirements', 'Waits for a person', 'It was written again three times', 'The rule as it was Wrong', 'The code: It adds 5.00.', 'Why: The amount is another one.', 'Written again (1) The code does not say', 'What would help: The table FEES.', 'cobol/PRMDUE01.cbl, lines 40 to 44', 'jcl/NIGHT.jcl, line 7', 'Keep the rule as it was', 'Take this text', 'at commit aaaaaaa']) expect(text).toContain(words)
    expect(presses(html)).toEqual([0, 1])
    expect(html).toContain('aria-expanded="true"')
    expect(html).toContain(`aria-label="Take this text: ${NEW}"`)
    // a line without an address is text
    expect(links(html)).toEqual(['/o/acme-dev/specs/POL/features/reminders?place=REQ-REM-002', 'https://github.com/acme/policy/blob/aaaa/cobol/PRMDUE01.cbl#L40-L44'])
    expect(html).toContain('rel="noopener noreferrer nofollow"')
  })
  test('shows the lines of code themselves, and says why it cannot show some', () => {
    const at = (path: string, lineFrom: number, lineTo: number) => ({ repository: 'acme/policy', path, lineFrom, lineTo, url: `https://github.com/acme/policy/blob/aaaa/${path}` })
    const code = [at('a.cbl', 40, 42), at('b.cbl', 1, 100), at('c.cbl', 5, 5), at('d.cbl', 5, 5), at('e.cbl', 5, 5), at('f.cbl', 5, 5)]
    const place = (lineFrom: number, text: string | null, error: RuleCodeError | null = null, more = 0) => ({ lineFrom, text, more, error })
    const show = (lines: RuleVerdictCode['places'] | null, problem: string | null = null) => render(<RuleLinesView rule={{ code }} lines={lines} problem={problem} label="Lines" />)
    const html = show([place(40, '           IF DAYS > 28\n             ADD 5.00\n           END-IF'), place(1, EVIL, null, 20), place(5, null, 'hidden'), place(5, null, 'not_yours'), place(5, null, 'host'), place(5, null, 'gone')])
    // the depth that all lines have is left out; the rest stays as it is written
    expect(html).toContain('>IF DAYS &gt; 28\n  ADD 5.00\nEND-IF</pre>')
    expect(html).toContain('aria-label="The code at a.cbl, lines 40 to 42"')
    expect(html).not.toContain('<img')
    const text = textOf(html)
    for (const words of ['20 more lines follow in the file.', 'The file .nexgileignore keeps this code out of Nexgile', 'You may not read the code of this repository', 'the Git host did not answer', 'These lines cannot be found in the repository any more.']) expect(text).toContain(words)
    // the way to the host stays at each, also at those that cannot be shown
    expect(links(html)).toHaveLength(6)
    expect(html).not.toContain('Loading the code')

    // while they are read, each place keeps the room that its lines will need, and a failed read takes it away
    const waits = show(null)
    expect(waits.match(/data-rule-lines="loading"/g)).toHaveLength(6)
    expect([...waits.matchAll(/calc\((\d+) \* 1lh/g)].map((m) => Number(m[1]))).toEqual([3, 80, 1, 1, 1, 1])
    expect(show(null, 'It did not work.')).not.toContain('Loading the code')
    expect(show(null, 'It did not work.')).toContain('It did not work.')
    // more places than are read keep their link and say nothing
    expect(show(code.slice(1).map((c) => place(c.lineFrom, 'X'))).match(/data-rule-lines=/g)).toHaveLength(5)
  })
  test('has no button for who may only read, and none while its open point asks', () => {
    expect(presses(row({}, { mayDecide: false }))).toEqual([])
    const asked = row({ reason: 'confirmed', point: 3 })
    expect(presses(asked)).toEqual([])
    expect(textOf(asked)).toContain('OP-3 asks whether the rule or the code is right')
    expect(textOf(asked)).toContain('People confirmed this rule')
    expect(links(asked)).toContain('/o/acme-dev/specs/POL/open-points/OP-3')
    expect(mayChoose(rule({ point: 3 }))).toBe(false)
  })
  test('of any other state is closed, and nobody chooses there', () => {
    for (const state of ['open', 'to_accept', 'agrees', 'decided', 'skipped'] as const) {
      const html = row({ state, reason: state === 'skipped' ? 'hidden' : null })
      expect([state, presses(html), html.includes('aria-expanded="false"'), html.includes('data-rule-version')]).toEqual([state, [], true, false])
    }
    expect(textOf(row({ state: 'skipped', reason: 'hidden' }))).toContain('.nexgileignore')
    const waits = row({ state: 'to_accept', reason: null, text: NEW, suggested: true })
    expect(textOf(waits)).toContain('Accept or reject it in its document')
    expect(textOf(waits)).not.toContain('agrees')
    // who may only read finds them there too, and is not told to press anything
    expect(textOf(row({ state: 'to_accept', reason: null, text: NEW, suggested: true }, { mayDecide: false }))).toContain('Open its document')
    expect(textOf(row({ state: 'to_accept', reason: 'rounds', text: NEW, suggested: true, decidedBy: OLIVIA, decidedAt: AT }))).toMatch(/Olivia Owner decided on .* Accept or reject it in its document/)
    // whoever did not want the new words, or that they are gone without anybody
    expect(textOf(row({ state: 'decided', reason: null, turnedDown: true, decidedBy: OLIVIA, decidedAt: AT }))).toMatch(/New words turned down.* Olivia Owner turned the new words down on .* The rule stays as it was\. .*Open its document/)
    expect(textOf(row({ state: 'decided', reason: null, changedSince: true }))).toMatch(/Changed since the check.*Somebody changed this rule in its document before the new words were accepted\./)
    expect(textOf(row({ state: 'decided', reason: null, turnedDown: true }))).toContain('The new words are no longer in the document. The rule stays as it was.')
    expect(textOf(row({ state: 'decided', decidedBy: OLIVIA, decidedAt: AT, point: 4 }))).toMatch(/Olivia Owner decided on .* Decided in OP-4/)
    expect(textOf(row({ state: 'decided', decidedBy: { ...OLIVIA, name: null }, decidedAt: AT }))).toContain('Unnamed member decided on')
    expect(textOf(row({ state: 'decided', decidedBy: null, decidedAt: AT }))).toContain('Former member decided on')
  })
  test('of a document that is only proposed leads nowhere and says that the proposal has the new text', () => {
    const html = row({ documentId: null, feature: null, ref: null, state: 'agrees', reason: null, text: NEW })
    expect(links(html)).toEqual([])
    expect(textOf(html)).toContain('The proposed document has the new text.')
    // nothing was written again, so there is nothing to say of a new text
    expect(textOf(row({ documentId: null, feature: null, state: 'agrees', reason: null, versions: [version(OLD, 'agrees')] }))).not.toContain('proposed document')
    // without a number it leads to its document, not to a place there
    expect(links(row({ ref: null, state: 'agrees', reason: null }))).toEqual(['/o/acme-dev/specs/POL/features/reminders'])
  })
  test('shows what stands in the code and what an agent wrote as text', () => {
    const html = row({ ref: null, text: EVIL, under: EVIL, versions: [version(EVIL, 'wrong', { says: EVIL, why: EVIL, needs: EVIL })], code: [{ repository: EVIL, path: EVIL, lineFrom: 1, lineTo: 1, url: null }] })
    expect(html).not.toContain('<img')
    expect(html.match(/&lt;img/g)!.length).toBeGreaterThan(5)
  })
})

describe('the numbers', () => {
  const numbers = (over: Partial<RuleVerdictCounts>, state: RecoveryRun['state'] = 'running') => textOf(render(<RuleNumbers run={{ state, rules: counts(over) }} />))
  test('say how many agree, how many of these were written again, and how many wait', () => {
    expect(numbers({})).toBe('8,102 rules agree with the code. 318 of them were written again before. 12 rules wait for a person.')
    expect(numbers({ agree: 1, writtenAgain: 1, person: 1 })).toBe('1 rule agrees with the code. 1 of them was written again before. 1 rule waits for a person.')
    expect(numbers({ toAccept: 1 })).toBe('8,102 rules agree with the code. 318 of them were written again before. 1 rule has new words that wait to be accepted. 12 rules wait for a person.')
    expect(numbers({ writtenAgain: 0, person: 0, toAccept: 4 })).toBe('8,102 rules agree with the code. 4 rules have new words that wait to be accepted.')
    // a zero that says nothing is left out
    expect(numbers({ writtenAgain: 0, person: 0 })).toBe('8,102 rules agree with the code.')
  })
  test('of a run at work say how far it is, and of one that is over what is left', () => {
    expect(numbers({ all: 100, open: 40, agree: 60, writtenAgain: 0, person: 0 })).toStartWith('60 rules agree with the code. 60 of 100 rules checked.')
    expect(numbers({ all: 100, open: 40, agree: 60, writtenAgain: 0, person: 0 }, 'stopped')).toBe('60 rules agree with the code. 40 rules were not checked before the run ended.')
    expect(render(<RuleNumbers run={{ state: 'stopped', rules: counts({ open: 1 }) }} />)).not.toContain('progressbar')
  })
})

describe('the list', () => {
  type Page = { items: RuleVerdictView[]; next: string | null }
  const params = { orgId: uid(1), projectId: uid(2), runId: uid(3) }
  const api = (pages: Page[]) => {
    const asked: unknown[] = []
    const client = { call: async (_: string, input: { query: unknown }) => (asked.push(input.query), { ...pages[asked.length - 1]!, mayDecide: true, counts: counts() }) } as unknown as Parameters<typeof readRules>[0]
    return { asked, client }
  }
  const one = (n: number) => rule({ id: uid(n) })
  test('is read one page at a time; read again, as many as the page shows', async () => {
    const pages = [{ items: [one(1), one(2)], next: uid(2) }, { items: [one(3), one(4)], next: uid(4) }, { items: [one(5)], next: null }]
    const first = api(pages)
    expect(await readRules(first.client, params, 'person', { cursor: null, wanted: 0, going: () => true })).toEqual({ items: [one(1), one(2)], next: uid(2), mayDecide: true })
    expect(first.asked).toEqual([{ state: 'person' }])
    const again = api(pages)
    expect((await readRules(again.client, params, 'all', { cursor: null, wanted: 3, going: () => true }))!.items).toHaveLength(4)
    expect(again.asked).toEqual([{}, { after: uid(2) }])
    const more = api(pages.slice(1))
    expect(await readRules(more.client, params, 'agrees', { cursor: uid(2), wanted: 0, going: () => true })).toMatchObject({ next: uid(4) })
    expect(more.asked).toEqual([{ state: 'agrees', after: uid(2) }])
    // fewer than before are there: it ends
    const fewer = api([{ items: [one(1)], next: null }])
    expect((await readRules(fewer.client, params, 'person', { cursor: null, wanted: 100, going: () => true }))!.items).toHaveLength(1)
  })
  test('an answer that nobody waits for any more is none', async () => {
    const { asked, client } = api([{ items: [one(1)], next: uid(1) }, { items: [one(2)], next: null }])
    expect(await readRules(client, params, 'person', { cursor: null, wanted: 5, going: () => false })).toBeNull()
    expect(asked).toHaveLength(1)
  })
})

describe('a run that only checks rules', () => {
  function State({ of, to = OLIVIA.id }: { of: RecoveryRun; to?: string }) {
    return createElement('p', null, useStateText(to)(of))
  }
  const said = (over: Partial<RecoveryRun>, to?: string) => textOf(render(createElement(State, { of: checkRun(over), ...(to ? { to } : {}) })))
  test('says where it is, and speaks of no area and no document', () => {
    const planned = { state: 'planned' as const, startedAt: null, rules: counts({ all: 60, open: 60, agree: 0, writtenAgain: 0, person: 0, decided: 0, skipped: 0 }) }
    expect(said({ ...planned, allowed: ['start', 'stop'] })).toBe('60 rules wait to be checked. Start the run when you are ready.')
    expect(said({ ...planned, allowed: [] })).toBe('60 rules wait to be checked. Nobody started the run yet.')
    expect(said({ ...planned, budgetUsd: null, allowed: ['budget'] })).toBe('60 rules wait to be checked. Say what the run may cost, then somebody who edits the project can start it.')
    expect(said({ ...planned, budgetUsd: null, allowed: [] })).toBe('60 rules wait to be checked. An owner or admin of the project says first what the run may cost.')
    expect(said({})).toBe('Agents check 100 more rules against their code.')
    expect(said({ rules: counts({ open: 1 }) }, EDDIE.id)).toBe('Agents check 1 more rule against its code. You can close this page: the run goes on, and you get a notification when it is over.')
    expect(said({ state: 'done', rules: counts() })).toBe('Every rule of this run is checked. 12 rules wait for a person.')
    expect(said({ state: 'done', rules: counts({ person: 0 }) })).toBe('Every rule of this run is checked.')
    expect(said({ state: 'paused', pause: 'budget' })).toContain('its budget has no room for more')
    expect(said({ state: 'paused', pause: 'daily_limit' })).toBe(en('specs.recovery.pause.dailyLimit'))
    expect(said({ state: 'stopped' })).toContain('another run checks the rules that are left')
    expect(said({ state: 'stopped', startedAt: null })).toBe('This run was discarded before it started. No rule was checked.')
    expect(said({ state: 'failed', error: 'internal' })).toContain('Something went wrong')
    for (const over of [planned, {}, { state: 'done' as const }, { state: 'stopped' as const }, { state: 'paused' as const, pause: 'budget' as const }]) expect(said(over)).not.toMatch(/\barea|documents|features/)
  })
  test('has facts without areas and documents, and says what its estimate is worked out from', () => {
    const facts = (over: Partial<RecoveryRun>) => textOf(render(createElement(RunFacts, { run: checkRun(over), areas: [], onReview: nothing })))
    expect(facts({ estimate: { lowUsd: 1, highUsd: 2, basis: 'assumed', areas: 0 }, timeLeft: null })).toContain('A guess from the number of rules.')
    expect(facts({ estimate: { lowUsd: 1, highUsd: 2, basis: 'measured', areas: 0 }, timeLeft: null })).toContain('Worked out from the rules that were checked.')
    expect(facts({ timeLeft: null })).not.toMatch(/\barea|proposed|Questions/)
    // rules were read, and it cost nothing: the price is not known
    expect(facts({ spentUsd: 0, timeLeft: null })).toContain('Cost so far Not known')
    expect(withoutPrice(checkRun({ spentUsd: 0, rules: counts({ agree: 0, person: 0, decided: 0 }) }))).toBe(false)
  })
  test('never compares features; a run that writes checks its rules before it does', () => {
    const over = { ...NONE, done: 6 }
    expect([isComparing(checkRun()), isComparing(checkRun({ rules: counts() }))]).toEqual([false, false])
    expect([isCheckingRules(run({ areas: over, rules: counts({ open: 3 }) })), isComparing(run({ areas: over, rules: counts({ open: 3 }) }))]).toEqual([true, false])
    expect([isCheckingRules(run({ areas: over, rules: counts() })), isComparing(run({ areas: over, rules: counts() }))]).toEqual([false, true])
    expect(isCheckingRules(run({ areas: { ...over, running: 1 }, rules: counts({ open: 3 }) }))).toBe(false)
    expect(textOf(render(createElement(State, { of: run({ areas: over, rules: counts({ open: 1_200 }) }) })))).toBe('Every area is finished. Agents check 1,200 more rules against their code.')
  })
  test('is named and counted by its rules among the runs', () => {
    const { estimate: _e, ...summary } = checkRun({ state: 'done', rules: counts({ all: 60, open: 0 }), spentUsd: 0.4 })
    const text = textOf(render(createElement(Runs, { runs: [summary as never, { ...summary, id: uid(9), rules: undefined } as never], hrefOf: (id: string) => `?run=${id}` })))
    expect(text).toContain('Check of the rules, ')
    expect(text).toContain('60 of 60 rules checked, $0.40')
    expect(text).toContain('0 of 0 rules checked')
    expect(text).not.toContain('areas')
  })
})

/**
 * REG-4 in the web app, without a browser: an assumption's page for each role and state, the form's two kinds, what rests
 * on one and what the agent's job came to, the strip that keeps a chat's questions, the work item that rests on one, and
 * the Approve dialog's count. The clicks are checked in a browser (`e2e/specs/specs-assumptions.e2e.ts`).
 */
import { describe, expect, test } from 'bun:test'
import { CreateOpenPointBody, OPEN_POINT_LIMITS, OpenPoint, RestsOnPoint, type AgentChatQuestion, type OpenPointEvent, type RequirementSource } from '@nexgile/platform-client'
import { ALLOWED, en, render, textOf } from '../../__tests__/fixtures'
import { PointsToDecide } from '../../approvals/PointsToDecide'
import { approvalProblem } from '../../approvals/model'
import { ItemAssumptions } from '../../items/ItemAssumptions'
import { ASSUMPTION_KEYS, assumptionOf, toCheck } from '../../sources/model'
import { dismissIntroKey } from '../dialogs'
import { KeepQuestionsView, passedOver, questionsLeft, type KeepQuestionsViewProps } from '../KeepQuestions'
import { ASSUMPTION_FIELDS, ASSUMPTION_LABELS, checkPoint, emptyPoint, isQuestion, isSound, KIND_CHOICE_KEYS, pointBody, pointRights, stateKey, statesOf } from '../model'
import { PointView, type PointViewProps } from '../OpenPointPage'
import { PointKindBadge, PointProblemNotice, PointStateBadge } from '../parts'
import { jobWords, RestsView, type RestsViewProps } from '../RestsOnIt'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const [ME, EDDIE, SPEC, DOC, DESIGN] = [id(1), id(2), id(4), id(5), id(6)] as const
const NOW = new Date(2026, 11, 23, 12).getTime()
const T0 = '2026-12-20T10:00:00.000Z'
const AT = { orgId: id(9), orgSlug: 'acme-dev', projectKey: 'NEX' }
const noop = () => {}

const point = (over: Partial<OpenPoint> = {}): OpenPoint =>
  OpenPoint.parse({
    id: id(30), projectId: id(3), number: 12, key: 'OP-12', kind: 'assumption', state: 'open', title: 'How long may a fridge come back?', note: null, assumed: '14 days, as in the old shop', howToCheck: 'Ask sales', ifWrong: null, rule: null, verdict: null, fix: null, reliedOnBy: null, code: [], test: null,
    ownerId: null, ownerName: null, dueOn: null, decision: null, sides: [], links: [], source: 'person', createdBy: ME, createdByName: 'Mia Member', createdAt: T0, updatedAt: T0, ...over,
  })
const decision = { sideId: null, decision: '30 days hold.', reason: 'Sales said so.', by: EDDIE, byName: 'Eddie Editor', at: T0 }
const show = (p: OpenPoint, props: Partial<PointViewProps> = {}) =>
  render(<PointView at={AT} detail={{ point: p, history: [], log: null, tests: [], oldDifference: null }} me={ME} rights={pointRights(ALLOWED.editor)} members={[]} now={NOW} busy={false} problem={null} commentProblem={null} said="" agentOn onAccept={noop} onLog={noop} onAskAgent={noop} onOpen={noop} onChange={noop} onUnlink={noop} onComment={async () => true} {...props} />)
const actions = (markup: string) => [...markup.matchAll(/data-point-action="([a-z]+)"/g)].map((m) => m[1])

describe('the page of an assumption', () => {
  test('what is assumed, how to check it, and what nobody wrote; no sides', () => {
    const markup = show(point())
    const text = textOf(markup)
    for (const words of ['Assumption', 'What we assume', '14 days, as in the old shop', 'How it can be checked', 'Ask sales']) expect(text).toContain(words)
    // only what is assumed is asked for
    expect(text).not.toContain('What changes if it is wrong')
    expect(text).not.toContain('What each side says')
  })

  test('while nobody wrote what is assumed it is a question: it is answered, and nothing in it was confirmed or wrong', () => {
    const open = point({ assumed: null, howToCheck: null })
    const text = textOf(show(open))
    expect(text).toContain('Question')
    for (const words of ['Assumption', 'What we assume', 'Confirm', 'It was wrong']) expect(text).not.toContain(words)
    expect(actions(show(open))).toEqual(['confirm', 'dismiss', 'edit', 'link'])
    expect(show(open)).toMatch(/data-point-action="confirm"[^>]*>Answer</)
    // who can tell is worth reading all the same
    expect(textOf(show(point({ assumed: null })))).toContain('How it can be checked Ask sales')

    const events = [{ id: id(41), event: 'confirmed', at: T0, source: 'person', byName: 'Eddie Editor', body: '30 days hold.', reason: null, sideId: null, personId: null, personName: null, dueOn: null } as unknown as OpenPointEvent]
    const answered = textOf(show(point({ assumed: null, state: 'confirmed', decision }), { detail: { point: point({ assumed: null, state: 'confirmed', decision }), history: events, log: null, tests: [], oldDifference: null } }))
    for (const words of ['Answered', 'The answer 30 days hold.', 'Eddie Editor answered the question.']) expect(answered).toContain(words)
    expect(answered).not.toMatch(/confirmed/i)
    // as soon as somebody writes what the team goes on with, it is an assumption like every other
    expect([isQuestion(open), isQuestion(point()), isQuestion(point({ kind: 'contradiction', assumed: null }))]).toEqual([true, false, false])
  })

  test('in the list a question says what it is, and an answered one that it is answered', () => {
    const row = (over: Partial<OpenPoint>) => textOf(render(<><PointKindBadge point={point(over)} /> <PointStateBadge state={point(over).state} label={stateKey(point(over))} /></>))
    expect([row({ assumed: null }), row({ assumed: null, state: 'confirmed' }), row({}), row({ state: 'confirmed' })]).toEqual(['Question Open', 'Question Answered', 'Assumption Open', 'Assumption Confirmed'])
  })

  test('confirm or wrong, never decide; a commenter and a viewer do neither; once it is known, no request to the agent from here', () => {
    expect(actions(show(point()))).toEqual(['confirm', 'wrong', 'dismiss', 'edit', 'link'])
    // it is answered at once: to keep it in the list answers nothing (QAL-1)
    expect(actions(show(point({ state: 'proposed', source: 'agent' })))).toEqual(['confirm', 'wrong', 'accept', 'dismiss', 'edit', 'link'])
    for (const role of [ALLOWED.commenter, ALLOWED.viewer]) expect(actions(show(point({ createdBy: EDDIE }), { rights: pointRights(role) })).filter((a) => a === 'confirm' || a === 'wrong')).toEqual([])
    for (const state of ['confirmed', 'wrong'] as const) expect(actions(show(point({ state, decision })))).not.toContain('changes')
    expect(textOf(show(point({ state: 'confirmed', decision })))).toContain('Confirmed: this is what holds')
    expect(textOf(show(point({ state: 'wrong', decision })))).toContain('It was wrong: this holds instead')
  })

  test('an owner whose role cannot settle it is told to write a comment; nobody else is', () => {
    const says = (over: Partial<OpenPoint>, role: string[]) => textOf(show(point({ createdBy: EDDIE, ...over }), { rights: pointRights(role) })).includes('Write what you know as a comment')
    expect(says({ ownerId: ME }, ALLOWED.commenter)).toBe(true)
    expect([says({ ownerId: ME }, ALLOWED.editor), says({ ownerId: EDDIE }, ALLOWED.commenter), says({ ownerId: ME }, ALLOWED.viewer), says({ ownerId: ME, state: 'confirmed', decision }, ALLOWED.commenter)]).toEqual([false, false, false, false])
  })

  test('the list of what rests on it has its place on the page', () => {
    expect(show(point(), { resting: <p data-here="" /> })).toContain('data-here')
  })
})

test('the dialog that dismisses one says that the question no longer matters, and speaks of no sides', () => {
  expect(en(dismissIntroKey('assumption'))).toContain('the question no longer matters')
  expect(en(dismissIntroKey('assumption'))).not.toMatch(/\bsides?\b/)
  expect(dismissIntroKey('contradiction')).toBe('specs.openPoints.dismiss.intro')
})

describe('the form', () => {
  test('an assumption needs the question and what is assumed; its body has no sides', () => {
    const empty = checkPoint(emptyPoint('', 'assumption'), NOW)
    expect([empty.title?.key, empty.assumed?.key, Object.keys(empty.sides)]).toEqual(['specs.openPoints.add.titleMissing', 'specs.openPoints.assumption.assumedMissing', []])
    const values = { ...emptyPoint(SPEC, 'assumption'), title: 'How long?', assumed: ' 14 days ', howToCheck: '', ifWrong: 'The check' }
    expect(isSound(checkPoint(values, NOW))).toBe(true)
    const body = pointBody(values)
    expect(body).toMatchObject({ kind: 'assumption', title: 'How long?', assumed: '14 days', ifWrong: 'The check', links: [{ specId: SPEC }] })
    expect([body.sides ?? [], body.howToCheck ?? null]).toEqual([[], null])
    expect(CreateOpenPointBody.safeParse(body).success).toBe(true)
    const long = checkPoint({ ...values, assumed: '😀'.repeat(OPEN_POINT_LIMITS.assumptionChars), ifWrong: '😀'.repeat(OPEN_POINT_LIMITS.assumptionChars + 1) }, NOW)
    expect([long.assumed, long.ifWrong?.key]).toEqual([undefined, 'specs.sources.add.tooLong'])
  })

  test('the same question twice: the one that is there is named by its question, two sources by their passages', () => {
    const problem = { key: 'specs.openPoints.errors.exists', exists: 4 } as never
    const said = (about?: 'assumption') => textOf(render(<PointProblemNotice {...(about ? { about } : {})} problem={problem} at={AT} onAddAnyway={noop} />))
    expect(said('assumption')).toContain('The project already has an assumption about the same question: OP-4.')
    expect(said('assumption')).not.toContain('passages')
    expect(said()).toContain('The project already has a point about the same passages: OP-4.')
  })

  test('every word of the form is there; the tabs of one kind leave out the states it never has', () => {
    for (const key of [...Object.values(KIND_CHOICE_KEYS), ...ASSUMPTION_FIELDS.flatMap((f) => [ASSUMPTION_LABELS[f].label, ASSUMPTION_LABELS[f].hint]), ...Object.values(ASSUMPTION_KEYS)]) expect(en(key)).not.toBe(key)
    expect([statesOf('assumption').includes('decided'), statesOf('contradiction').includes('wrong'), statesOf(null).includes('wrong')]).toEqual([false, false, true])
  })
})

const spot = (documentId: string, kind: string, anchor: string, text: string, over: Record<string, unknown> = {}) => ({ document: { id: documentId, kind, name: null, title: kind === 'design' ? 'Design' : 'Requirements', specSlug: 'returns', specTitle: 'Returns' }, anchor, text, approved: false, changed: false, ...over })
const NONE = { requirements: [], designs: [], items: [], job: null }
const RESTS = RestsOnPoint.parse({
  requirements: [spot(DOC, 'requirements', '1.1', 'WHEN a fridge comes back…'), spot(DOC, 'requirements', '2.1', 'IF 14 days are over…', { approved: true })],
  designs: [spot(DESIGN, 'design', '#the-date-check', 'The date check')],
  items: [{ id: id(70), key: 'NEX-7', title: 'Check the date', status: null, category: 'done', specId: SPEC, requirements: ['1.1'] }],
  job: null,
})
const JOB = { id: id(80), status: 'succeeded', errorCode: null, suggestions: 2, skipped: 0, documents: [{ document: RESTS.requirements[0]!.document, suggestions: 2 }], followUps: [{ itemId: id(70), itemKey: 'NEX-7', title: 'Accept 30 days', purpose: 'The check has 14.', createdKey: null }], by: ME, byName: 'Mia Member', at: T0 }
const rests = (over: Partial<RestsViewProps> = {}) => render(<RestsView at={AT} rests={RESTS} wrong mayEdit mayMakeItems agentOn busy={false} problem={null} onRetry={null} onChanges={noop} onFollowUp={noop} {...over} />)

describe('what rests on it', () => {
  test('requirements, designs and work items, each a link, with its state', () => {
    const markup = rests({ wrong: false })
    const text = textOf(markup)
    for (const words of ['Returns: Requirements, Criterion 1.1', 'WHEN a fridge comes back…', 'Its document is approved', 'Returns: Design, “The date check”', 'NEX-7 Check the date', 'Done', 'builds 1.1']) expect(text).toContain(words)
    expect(markup).toContain('href="/o/acme-dev/specs/NEX/s/returns/requirements"')
    expect(markup).toContain('href="/o/acme-dev/specs/NEX/items/NEX-7"')
    // not wrong yet: nothing to change
    expect(markup).not.toContain('data-rests-changes')
    expect(textOf(rests({ rests: NONE }))).toContain('Nothing names this assumption as its source yet.')
    expect(textOf(rests({ rests: NONE, question: true }))).toContain('Nothing names this question as its source yet.')
    expect(rests({ rests: null })).toContain('aria-busy="true"')
  })

  test('once it was wrong, the changes can be asked for, by who may edit and while the agent is on', () => {
    expect(rests()).toContain('data-rests-action="changes"')
    expect(rests({ mayEdit: false })).not.toContain('data-rests-action="changes"')
    const off = rests({ agentOn: false })
    expect([off.includes('data-rests-action="changes"'), textOf(off).includes('The agent is turned off')]).toEqual([false, true])
    // every one of them says what holds already
    expect(rests({ rests: { ...RESTS, requirements: RESTS.requirements.map((p) => ({ ...p, changed: true })) } })).not.toContain('data-rests-changes')
  })

  test('the job: at work, done, nothing to change, failed and asked again', () => {
    const at = (job: Partial<typeof JOB>) => rests({ rests: { ...RESTS, job: { ...JOB, ...job } } })
    const running = at({ status: 'running', suggestions: 0, documents: [], followUps: [] })
    expect([textOf(running).includes('The agent is writing the changes…'), running.includes('data-rests-action="changes"')]).toEqual([true, false])
    const done = textOf(at({}))
    for (const words of ['The agent suggests 2 changes. Accept or reject them in the documents.', 'Returns: Requirements: 2 changes', 'Accept 30 days', 'After NEX-7, which is finished', 'Add as a work item', 'Suggest the changes again']) expect(done).toContain(words)
    expect(textOf(at({ suggestions: 0, documents: [] }))).toContain('The agent found nothing to change')
    // once every requirement of the list has changed, nothing is left to accept, and the words no longer ask for it
    const changed = textOf(rests({ rests: { ...RESTS, requirements: RESTS.requirements.map((p) => ({ ...p, changed: true })), job: JOB } }))
    expect([changed.includes('The agent suggested 2 changes. Every requirement above has changed since'), changed.includes('Accept or reject'), changed.includes('Suggest the changes again')]).toEqual([true, false, false])
    // it wrote something, and none of it could be put into the text
    expect(textOf(at({ suggestions: 0, skipped: 1, documents: [] }))).toContain('The agent wrote changes, but could not suggest them')
    const failed = { ...JOB, status: 'failed', errorCode: 'no_verdict' }
    expect(jobWords(failed)).toEqual({ key: 'specs.openPoints.rests.noAnswer', failed: true })
    for (const errorCode of ['no_verdict', 'budget_exceeded', null, 'something_new']) expect(en(jobWords({ ...failed, errorCode })!.key)).not.toMatch(/^specs\./)
  })

  test('a follow-up is made by who may write work items; once made it leads there', () => {
    const job = { ...JOB, followUps: [{ ...JOB.followUps[0]!, createdKey: 'NEX-31' }] }
    expect(rests({ rests: { ...RESTS, job: JOB }, mayMakeItems: false })).not.toContain('data-rests-action="follow-up"')
    const made = rests({ rests: { ...RESTS, job } })
    expect([made.includes('data-rests-action="follow-up"'), made.includes('href="/o/acme-dev/specs/NEX/items/NEX-31"')]).toEqual([false, true])
  })

  test('words are text, whatever they look like', () => {
    const evil = '<img src=x onerror=alert(1)>'
    expect(rests({ rests: { ...RESTS, requirements: [{ ...RESTS.requirements[0]!, text: evil }], items: [{ ...RESTS.items[0]!, title: evil }] } })).not.toContain('<img')
  })
})

describe('the questions of a chat', () => {
  const q = (n: string, text: string) => ({ id: n, kind: 'text', text }) as unknown as AgentChatQuestion
  const asked = [{ id: id(90), questions: [q('a', 'How long?'), q('b', 'Who pays?'), q('c', 'how  long')] }, { id: id(91), questions: [q('a', 'Still waiting?')] }]
  const strip = (over: Partial<KeepQuestionsViewProps> = {}) => render(<KeepQuestionsView count={5} busy={false} problem={null} kept={null} href="/o/acme-dev/specs/NEX/open-points?kind=assumption" onKeep={noop} {...over} />)

  test('those that were passed over, each once; none of a card that still waits', () => {
    expect(passedOver(asked)).toEqual([])
    expect(passedOver([...asked, { id: id(92), answers: { messageId: id(90), skipped: false, answers: [{ questionId: 'b', text: 'We do' }] } }])).toEqual(['How long?'])
    // two that get the same title are one
    const long = 'x'.repeat(OPEN_POINT_LIMITS.titleChars)
    expect(passedOver([{ id: id(90), questions: [q('a', `${long} one`), q('b', `${long} two`)] }, { id: id(92), answers: { messageId: id(90), skipped: true, answers: [] } }])).toHaveLength(1)
  })

  test('those with an assumption are not offered, also one that the agent proposed in this chat in fewer words; one that waits is', () => {
    const [tabs, panels, pays] = ['Tab macro: it inserts a tab only when two blanks follow a block. Is that threshold intended?', 'Tab macro: where are the panels defined that the macro shows?', 'Who pays?']
    const titled = (title: string, state = 'open') => ({ title, state })
    const short = titled('Should the macro insert a tab only when two blanks follow a block?')
    expect(questionsLeft([tabs, panels, pays], [], [])).toEqual([tabs, panels, pays])
    expect(questionsLeft([tabs, panels, pays], [short, titled('who  pays')], [short])).toEqual([panels])
    expect(questionsLeft([tabs, panels, pays], [{ ...short, state: 'proposed' }, titled('Who pays?', 'proposed')], [{ ...short, state: 'proposed' }])).toEqual([tabs, panels, pays])
    // of another chat it may be another question
    expect(questionsLeft([tabs], [short], [])).toEqual([tabs])
  })

  test('the strip offers them, says what it made and leads there; without any it is not there', () => {
    expect(textOf(strip())).toContain('5 questions of this chat have no answer.')
    expect(textOf(strip({ count: 1 }))).toContain('1 question of this chat has no answer.')
    expect(strip({ count: 0 })).toBe('')
    const kept = strip({ count: 0, kept: { created: [1, 2].map((number) => ({ number, title: 'x' })), existing: [] } })
    expect([textOf(kept).includes('2 assumptions added.'), kept.includes('href="/o/acme-dev/specs/NEX/open-points?kind=assumption"'), kept.includes('role="status"')]).toEqual([true, true, true])
  })
})

describe('elsewhere', () => {
  test('a work item lists them with their state; without any there is no heading', () => {
    const list = [{ number: 12, key: 'OP-12', title: '<b>How long?</b>', state: 'open' as const }, { number: 13, key: 'OP-13', title: 'Who pays?', state: 'wrong' as const }]
    const markup = render(<ItemAssumptions orgSlug="acme-dev" projectKey="NEX" assumptions={list} />)
    expect(textOf(markup)).toContain('Rests on an assumption')
    expect(markup).toContain('href="/o/acme-dev/specs/NEX/open-points/OP-12"')
    expect(markup).not.toContain('<b>How')
    expect([...markup.matchAll(/data-assumption-state="([a-z]+)"/g)].map((m) => m[1])).toEqual(['open', 'wrong'])
    expect(render(<ItemAssumptions orgSlug="acme-dev" projectKey="NEX" assumptions={[]} />)).toBe('')
  })

  test('the Approve dialog says what the agent proposed and nobody looked at, and that keeps nobody from approving', () => {
    const at = { orgSlug: 'acme-dev', projectKey: 'NEX', specId: SPEC }
    const markup = render(<PointsToDecide kind="proposed" at={at} blocks={false} points={{ count: 21, items: [{ number: 12, title: 'How <b>long?' }] }} />)
    expect(textOf(markup)).toContain('The agent proposed 21 open points about this spec, and nobody has looked at them yet. Press one to decide it.')
    expect(markup).toContain('href="/o/acme-dev/specs/NEX/open-points/OP-12"')
    expect(markup).toContain(`open-points?state=proposed&amp;spec=${SPEC}`)
    expect(markup).not.toContain('<b>long')
  })

  test('the Approve dialog counts them and links the list; a refusal for nothing else says so', () => {
    const at = { orgSlug: 'acme-dev', projectKey: 'NEX', specId: SPEC }
    const markup = render(<PointsToDecide kind="assumption" at={at} blocks={false} points={{ count: 21, items: [{ number: 12, title: 'How long?' }] }} />)
    expect(textOf(markup)).toContain('This spec rests on 21 assumptions nobody confirmed')
    expect(markup).toContain(`open-points?kind=assumption&amp;spec=${SPEC}`)
    expect(textOf(markup)).not.toContain('before approving')
    const refusal = (details: Record<string, unknown>) => approvalProblem({ status: 409, code: 'open_points', details })
    expect(refusal({ count: 2, assumptions: 2 })).toEqual({ key: 'specs.approvals.errors.assumptions', values: { count: 2 } })
    expect(refusal({ count: 2, assumptions: 1 }).key).toBe('specs.approvals.errors.openPoints')
  })

  test('a source: open or proposed is an assumption, wrong is to be looked at, confirmed is an ordinary one', () => {
    const source = (state: string | null) => ({ kind: state === 'confirmed' ? 'statement' : 'open_point', code: null, change: null, point: state === null ? null : { number: 12, kind: 'assumption', state } }) as unknown as RequirementSource
    expect(['open', 'proposed', 'wrong', 'confirmed', 'dismissed', null].map((s) => assumptionOf(source(s)))).toEqual(['open', 'open', 'wrong', null, null, null])
    expect(['open', 'wrong'].map((s) => toCheck(source(s)))).toEqual([false, true])
  })
})

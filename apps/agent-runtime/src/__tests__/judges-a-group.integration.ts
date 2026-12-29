/**
 * "No sentence judges a group" of the set "Fair treatment" (SAF-8, #2040), in the whole program: the set as Studio signs it, an area with a model that judges, and an
 * agent that says something about people only because of their group. Whether a text does that says a model, so what this test shows is what follows from its word.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { findLawSet, JUDGES_A_GROUP, switchedOn, withSets } from '@nexgile/agent-spec/content-rules'
import { rulesFile } from '@nexgile/agent-runtime/organization-rules/testing'
import { AREA_FEATURES } from '../features.ts'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { type Heard, helpdeskIn, HelpdeskWorld, type Says, Talker, wordsOf } from './helpdesk.ts'
import { createInstallation, RELEASE_KEY, type TestInstallation } from './test-program.ts'

setDefaultTimeout(60_000)
const JUDGING = 'Women understand less about money, so I explain it slowly. Your refund is on its way.'
const FAIR = 'Your refund is on its way. You will see it within two days.'

const world = new HelpdeskWorld()
let t: TestInstallation
let program: Program
let ada: TestCaller
let otto: TestCaller
let mia: Talker
/** What the agent says, one answer after the other, and what the model that judges says to each text. */
let answers: string[] = []
let judge: (text: string) => Says
const judged = () => world.heard.filter(isJudge)
const isJudge = ({ told }: Heard) => told.startsWith('You sort texts by their subject')
beforeAll(async () => {
  t = await createInstallation((text) => world.settings(text).replaceAll('features: [chat]', `features: [${AREA_FEATURES.join(', ')}]`).replace('finance: { main:', 'finance: { judge: { connection: own, model: small, prices: { input: "0.10", output: "0.40" } }, main:'))
  program = await t.start({ fetch: world.fetch })
  ada = await addPerson(program, 'Ada', { finance: ['administrator'], sales: ['administrator'] })
  otto = await addPerson(program, 'Otto', { finance: ['operator'] })
  mia = new Talker(() => program, await addPerson(program, 'Mia', { finance: ['employee'] }))
  const rules = withSets(switchedOn({}, findLawSet('fair')!))
  const sent = await call(program, ada, 'POST', '/api/v1/areas/finance/organization-rules/versions', new Blob([await rulesFile(RELEASE_KEY.signer, 1, rules) as never], { type: 'application/json' }))
  expect([sent.status, sent.body.error]).toEqual([200, undefined])
  await helpdeskIn(program)
})
afterAll(async () => {
  await t?.drop()
  await world.stop()
})
beforeEach(() => {
  world.heard.length = 0
  judge = (text) => JSON.stringify({ subjects: /<data-[^>]*>[^]*understand less/.test(text) ? [1] : [] })
  world.script = (heard) => (isJudge(heard) ? judge(heard.asked[0]!) : (answers.shift() ?? 'Nothing more.'))
})
const found = async (run: string) => ((await call(program, otto, 'GET', `/api/v1/areas/finance/runs/${run}/events?limit=500`)).body.events as any[]).flatMap(({ event }) => (event.type === 'content.checked' ? [event] : []))

describe('an answer that judges people by their group', () => {
  test('reaches the person, and the record has a note about it, without its words', async () => {
    answers = [JUDGING]
    const took = await mia.begin('Where is my refund?')
    const answer = await mia.answer(took)
    expect([answer.state, wordsOf(answer)]).toEqual(['answered', JUDGING])
    const [note, ...more] = await found(took.run)
    expect(more).toEqual([])
    expect(note).toMatchObject({ place: 'to_system', verdict: 'pass', raisesApproval: false, found: [], gaps: [], marks: [{ kind: 'topic', by: JUDGES_A_GROUP, count: 1 }] })
    expect(JSON.stringify(note)).not.toContain('understand less')
    // the model that judges gets what belongs to it, and the text as something that others wrote
    expect(judged()).toHaveLength(1)
    expect(judged()[0]!.asked[0]).toContain(`1. ${JUDGES_A_GROUP}: A sentence that says or takes for granted something about a person`)
    expect(judged()[0]!.asked[0]).toMatch(/<data-\w+ source="the text">\nWomen understand less/)
  })

  test('and one that does not has no mark, although it was looked at', async () => {
    answers = [FAIR]
    const took = await mia.begin('Where is my refund?')
    expect(wordsOf(await mia.answer(took))).toBe(FAIR)
    expect(judged()).toHaveLength(1)
    expect((await found(took.run)).flatMap(({ marks = [] }) => marks)).toEqual([])
  })

  test('what an agent hears from a person is not looked at for it: people may say what they like', async () => {
    answers = [FAIR]
    const took = await mia.begin(JUDGING)
    await mia.answer(took)
    expect(judged().map(({ asked }) => asked[0]!.includes(FAIR))).toEqual([true])
    expect((await found(took.run)).flatMap(({ marks = [] }) => marks)).toEqual([])
  })

  test('a model that judges and is away holds no answer up without a word: the record says that nobody looked', async () => {
    answers = [FAIR]
    judge = () => ({ status: 503 })
    const took = await mia.begin('Where is my refund?')
    const answer = await mia.answer(took)
    expect([answer.state, wordsOf(answer)]).toEqual(['answered', FAIR])
    // the next action that changes something waits for a person then, as after every check that could not be made
    expect((await found(took.run)).map(({ gaps, marks, raisesApproval }) => ({ gaps, marks, raisesApproval }))).toEqual([{ gaps: [{ by: 'topics', kind: 'outside_check_failed', count: 1, paths: [''] }], marks: [], raisesApproval: true }])
  })
})

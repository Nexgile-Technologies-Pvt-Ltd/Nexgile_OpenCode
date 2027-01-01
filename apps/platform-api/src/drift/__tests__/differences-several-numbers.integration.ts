/**
 * QAL-2 on PostgreSQL, through the routes, with live documents, a scripted agent and the fake GitHub: a side that says more than the
 * question asks ("two letters, then more than 90 days") says the same as "90 days" beside code that has 60. It is not told to change, its
 * mark goes with the answer, a second difference about it is the same mistake, and the difference ends with the others. Run by
 * `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { SpecCommentThreadList } from '@nexgile/platform-client'
import { app, basket, byAutomation, code, CODE, decide, design, failure, nextTest, one, org, P, push, record, reopen, requirement, scene, w, write, type Diff, type Scene } from './differences-world.ts'
import { agent, agentWorks, answered, follows, placeIn, placesIn, settleSuggestion, startWorkWorld, stopWorkWorld, stored, suggestions, textOf } from './differences-work-world.ts'

setDefaultTimeout(60_000)
beforeAll(() => startWorkWorld('dfs'), 120_000)
afterAll(stopWorkWorld, 60_000)
beforeEach(async () => {
  await nextTest()
  agent.requests.length = 0
})

const REQ = `# Requirements

## Requirement 2: Saved basket

### Acceptance criteria

2.2 The shop SHALL keep a saved basket for 90 days.
2.3 The shop SHALL send a letter before it deletes a basket.
`
const DES = (days: number, letters = 'two') => `# Design

## Clean-up of baskets

The night job deletes a basket after ${letters} letters and more than ${days} days.
`
const says = (days: number, letters = 'two') => ({ says: `The night job deletes a basket after ${letters} letters and more than ${days} days.`, value: `${letters} letters, then more than ${days} days` })

/** Number 1: the requirement says 90 days, the design more than that, the code 60. */
async function three(days = 90): Promise<Scene> {
  const s = await scene({ live: true, markdown: { requirements: REQ, design: DES(days) } })
  expect(await record(s, byAutomation(s), basket(s, { passages: [requirement(s), design(s, says(days))] }))).toMatchObject([{ is: 'new', number: 1 }])
  await follows()
  return s
}
const answer = async (s: Scene, body: object, number = 1): Promise<Diff> => {
  const res = await decide(s, P.owner, body, number)
  expect(failure(res)).toEqual([200])
  await follows()
  return one(s, number, P.owner)
}
/** The marks on a document: open or resolved. */
const marks = async (s: Scene, on: 'requirements' | 'design') => {
  const res = await app.call(P.viewer, 'GET', `${org()}/documents/${s[on]}/comment-threads?status=all`)
  return SpecCommentThreadList.parse(res.body).items.map((t) => [t.status, t.comments.at(-1)!.body.split('\n')[0]])
}
const jobs = async (s: Scene) => Number(((await w.t.admin`select count(*)::int as n from agent_jobs where project_id = ${s.projectId}`) as Array<{ n: number }>)[0]!.n)

describe('the code is wrong', () => {
  test('the design that says more says what is right already: nothing of it has to change, and its mark goes', async () => {
    const s = await three()
    expect((await marks(s, 'design')).map(([status]) => status)).toEqual(['open'])
    const d = await answer(s, { answer: 'code_wrong' })
    expect([d.state, d.changes, await jobs(s), d.item !== null]).toEqual(['code_wrong', null, 0, true])
    expect(await marks(s, 'design')).toEqual([['resolved', 'This document is right, and the code has to change.']])
    expect(await marks(s, 'requirements')).toEqual([['resolved', 'This document is right, and the code has to change.']])
  })

  test('the design is named as the right one: the requirement says the same, and the bug says what the design says', async () => {
    const s = await three()
    const d = await answer(s, { answer: 'code_wrong', right: 2 })
    expect([d.changes, await jobs(s)]).toEqual([null, 0])
    expect((await marks(s, 'requirements')).map(([status]) => status)).toEqual(['resolved'])
    expect(d.item!.title).toContain('two letters, then more than 90 days')
  })

  test('a design that has the days of the code has to change, whatever else it says', async () => {
    const s = await three(60)
    const d = await answer(s, { answer: 'code_wrong' })
    expect([d.state, await jobs(s)]).toEqual(['code_wrong', 1])
    await agentWorks((req) => answered({ places: [{ place: placeIn(req.prompt, 'night job'), text: 'The night job deletes a basket after two letters and more than 90 days.' }], left: [] }))
    expect(placesIn(agent.requests[0]!.prompt).map((p) => p.text)).toEqual(['The night job deletes a basket after two letters and more than 60 days.'])
    expect((await suggestions(s)).map((x) => [x.before.includes('60'), x.after.includes('90')])).toEqual([[true, true]])
  })

  test('the push that puts the code right ends it, although one side says more than the others', async () => {
    const s = await three()
    await answer(s, { answer: 'code_wrong' })
    await push(s, { [s.file]: CODE(90) })
    await follows()
    expect(await one(s)).toMatchObject({ state: 'gone', ended: { why: 'agree' } })
    // and the wrong value again opens it again
    await push(s, { [s.file]: CODE(45) })
    await follows()
    expect((await one(s)).state).toBe('open')
  })

  test('the check of the design finds the same lines beside its own words: one question with a third side', async () => {
    const s = await scene({ live: true, markdown: { requirements: REQ, design: DES(90) } })
    await record(s, byAutomation(s), basket(s, { passages: [requirement(s)] }))
    expect(await record(s, byAutomation(s), basket(s, { question: 'When does the night job delete a basket?', passages: [design(s, says(90))] }))).toMatchObject([{ is: 'known', number: 1 }])
    expect((await one(s)).places.map((p) => [p.kind, p.value])).toEqual([['requirement', '90 days'], ['code', '60 days'], ['design', 'two letters, then more than 90 days']])
  })

  test('two places of the code beside one passage, of which one check read more: one bug', async () => {
    const s = await scene({ live: true, markdown: { requirements: REQ, design: DES(90) } })
    await record(s, byAutomation(s), basket(s, { passages: [requirement(s)] }))
    const file = `${s.dir}/warn-before.ts`
    const at = await push(s, { [file]: 'export const WARN_DAYS = 60\n' })
    expect(await record(s, byAutomation(s, { commit: at }), basket(s, { question: 'When is a shopper warned?', passages: [requirement(s, '2.2', { value: '1 basket for 90 days' })], code: [code(s, { commit: at, path: file, name: 'WARN_DAYS', lineFrom: 1 })] }))).toMatchObject([{ is: 'new', number: 2 }])
    const first = await answer(s, { answer: 'code_wrong' })
    expect((await answer(s, { answer: 'code_wrong' }, 2)).item!.key).toBe(first.item!.key)
  })
})

describe('the documents are wrong', () => {
  test('both are suggested, each keeps what else it says, and it ends when both are accepted', async () => {
    const s = await three()
    const d = await answer(s, { answer: 'text_wrong' })
    expect([d.state, await jobs(s)]).toEqual(['text_wrong', 1])
    await agentWorks((req) =>
      answered({
        places: [
          { place: placeIn(req.prompt, '2.2'), text: '2.2 The shop SHALL keep a saved basket for 60 days.' },
          { place: placeIn(req.prompt, 'night job'), text: 'The night job deletes a basket after two letters and more than 60 days.' },
        ],
        left: [],
      }),
    )
    const made = await suggestions(s)
    expect(made).toHaveLength(2)
    for (const x of made) await settleSuggestion(P.owner, x.id, 'accept')
    await stored()
    await follows()
    expect(await textOf(s.design)).toContain('after two letters and more than 60 days')
    const after = await one(s)
    expect([after.state, after.places.map((p) => p.value)]).toEqual(['gone', ['60 days', '2 letters, then more than 60 days', '60 days']])
  })

  test('a table has another name: each place gets the new one, the longer name counts as another one, and it ends when both are accepted', async () => {
    const table = (name: string) => `# Design

## How it works

It inserts one row into \`${name}\` with the card as given and \`floor($sum_paid / 1000)\` points.

## Data it owns

- \`${name}\`, one row per \`give_points\` call; rows older than 24 months are ignored and never deleted, whoever asks for it and however old the card is.
`
    const s = await scene({ live: true, markdown: { requirements: REQ, design: table('points') } })
    const sql = 'create table card_points (card varchar(12) not null, points int not null, given_at datetime not null);'
    const at = await push(s, { [s.file]: `${CODE()}\n// ${sql}\nconst TABLE = '${sql}'\n` })
    const passages = [
      design(s, { anchor: 'How it works', says: 'It inserts one row into `points` with the card as given and `floor($sum_paid / 1000)` points.', value: 'points' }),
      design(s, { anchor: 'Data it owns', says: '`points`, one row per `give_points` call', value: 'points' }),
    ]
    const found = basket(s, { question: 'What is the table of the points called?', passages, code: [code(s, { commit: at, name: 'TABLE', value: 'card_points' })] })
    expect(await record(s, byAutomation(s, { commit: at }), found)).toMatchObject([{ is: 'new', number: 1 }])
    await follows()
    await answer(s, { answer: 'text_wrong' })
    await agentWorks((req) =>
      answered({
        places: [
          { place: placeIn(req.prompt, 'It inserts'), text: 'It inserts one row into `card_points` with the card as given and `floor($sum_paid / 1000)` points.' },
          { place: placeIn(req.prompt, 'one row per'), text: '- `card_points`, one row per `give_points` call; rows older than 24 months are ignored and never deleted, whoever asks for it and however old the card is.' },
        ],
        left: [],
      }),
    )
    const made = await suggestions(s)
    expect(made).toHaveLength(2)
    await settleSuggestion(P.owner, made[0]!.id, 'accept')
    await stored()
    expect((await one(s)).state).toBe('text_wrong')
    await settleSuggestion(P.owner, made[1]!.id, 'accept')
    await stored()
    const after = await one(s)
    expect([after.state, after.places.map((p) => p.value)]).toEqual(['gone', ['card_points', 'card_points', 'card_points']])
    expect(after.places.map((p) => ('says' in p ? p.says : null))[1]).toBe('`card_points`, one row per `give_points` call')
  })

  test('taken back: the two documents are one side again, and both have their marks', async () => {
    const s = await three()
    await answer(s, { answer: 'code_wrong' })
    expect(failure(await reopen(s, P.owner))).toEqual([200])
    await follows()
    expect([(await marks(s, 'design')).map(([status]) => status), (await marks(s, 'requirements')).map(([status]) => status)]).toEqual([['open'], ['open']])
  })
})

describe('what nobody can tell is left to people', () => {
  test('how many letters is asked, and one side says nothing about it: other words end nothing', async () => {
    const s = await scene()
    await write(s.design, DES(90))
    const three = [requirement(s), design(s, says(90)), requirement(s, '2.3', { says: 'The shop SHALL send three letters before more than 90 days are over.', value: 'three letters, then more than 90 days' })]
    await write(s.requirements, REQ.replace('send a letter before it deletes a basket', 'send three letters before more than 90 days are over'))
    expect(await record(s, byAutomation(s), basket(s, { question: 'How many letters are sent?', passages: three, code: [] }))).toMatchObject([{ is: 'new', number: 1 }])
    await write(s.design, DES(90, 'three'))
    // both that say a number say the same one now; the first one never said any
    expect([(await one(s)).state, (await one(s)).places.map((p) => p.value)]).toEqual(['open', ['90 days', '3 letters, then more than 90 days', 'three letters, then more than 90 days']])
  })
})

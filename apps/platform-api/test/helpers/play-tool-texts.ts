/**
 * Plays the workspace of a round of better texts (TOL-3) for the browser tests, whose stack starts no workspace: the made-up model of
 * `packages/agent-ontology/bench/tool-texts.ts` answers, and its answers go the way of the real ones, through the checks of the program into the database.
 * With `pressed`, somebody has just begun it or gone on: the platform waits minutes for the workspace, so another answer takes the place of the one it waits with.
 *
 *   bun test/helpers/play-tool-texts.ts '{"org":"…","project":"…","source":{"kind":"service","ref":"shop-api.yaml"},"pressed":true,"answers":8,"ends":"done","measure":[11,19]}'
 *
 * `answers`: about so many calls, in the order of their names; left out: all that wait. `ends`: `streaming` leaves the round at work. `measure`: how many of 20
 * questions found their tool with the old texts, and with the new ones.
 */
import { toolTextsAnswer } from '@nexgile/agent-ontology/bench'
import { proposeTexts, type Measured } from '@nexgile/agent-ontology/better-texts'
import { createDb } from '@nexgile/db'
import type { StudioAnswerError, StudioToolTextsKey, StudioToolTextsSource } from '@nexgile/platform-client'
import { insertAnswer } from '../../src/studio/assistant/store.ts'
import { openProject } from '../../src/studio/projects/service.ts'
import { callsOf } from '../../src/studio/tool-texts/service.ts'
import { roundOf, saveAnswers, setMeasure } from '../../src/studio/tool-texts/store.ts'
import { toName, workOut } from '../../src/studio/tool-texts/view.ts'

export interface Play {
  org: string
  project: string
  source: StudioToolTextsSource
  pressed?: boolean
  answers?: number
  ends: 'streaming' | 'done' | 'failed' | 'canceled'
  error?: StudioAnswerError
  measure?: readonly [number, number]
}
const { org, project, source, pressed = false, answers = Infinity, ends, error, measure }: Play = JSON.parse(process.argv[2]!)

const db = await createDb({ url: process.env.DATABASE_URL!, systemUrl: process.env.DATABASE_SYSTEM_URL || null, env: 'development', poolMax: 2 })
const keyFrom = (key: string): StudioToolTextsKey => ({ kind: key.startsWith('read/') ? 'read' : 'action', id: key.slice(key.indexOf('/') + 1) })
const measured = (calls: ReadonlyArray<{ key: string; content: { id: string } }>, [before, after]: readonly [number, number]): Measured[] =>
  Array.from({ length: 20 }, (_, index) => {
    const { key, content } = calls[index % calls.length]!
    return { key, question: `Made-up question ${index + 1}, about ${content.id}`, before: index < before ? key : calls[(index + 1) % calls.length]!.key, after: index < after ? key : null }
  })
try {
  let round = await db.withOrg(org, (tx) => roundOf(tx, project, source))
  if (pressed && round?.answer) {
    const { chatId, answer } = round
    round = await db.withOrg(org, async (tx) => {
      await tx.named('test.tool_texts.not_by_the_platform')`update studio_chat_messages set status = 'canceled', finished_at = now() where org_id = ${org} and id = ${answer.id} and status = 'streaming'`
      await insertAnswer(tx, { id: Bun.randomUUIDv7(), chatId: chatId!, maxCostUsd: 5, at: new Date() })
      return roundOf(tx, project, source)
    })
  }
  if (!round?.answer) throw new Error('there is no round')
  const { id, language } = round
  const calls = workOut(await db.withOrg(org, async (tx) => callsOf(tx, await openProject(tx, project), source)))
  const waiting = calls.filter(({ proposal }) => proposal?.state === 'waiting').slice(0, answers)
  await proposeTexts({
    calls: waiting.map(toName), all: calls.map(toName), service: { name: source.ref, language }, atOnce: 1,
    model: { ask: async ({ instructions, text }) => ({ text: JSON.stringify(toolTextsAnswer(`${instructions}\n\n# What you read\n\n${text}`)), model: 'made-up', usage: { input: 0, output: 0 } }) },
    save: (proposals, by) => db.withOrg(org, (tx) => saveAnswers(tx, id, [...proposals].map(([key, proposal]) => ({ key: keyFrom(key), proposal })), by, new Date())),
  })
  await db.withOrg(org, async (tx) => {
    if (measure) await setMeasure(tx, id, measured(calls, measure), new Date())
    await tx.named('test.tool_texts.ends')`
      update studio_chat_messages set status = ${ends}, error_code = ${error ?? null}, created_at = case when ${ends} = 'streaming' then now() else created_at end, finished_at = case when ${ends} = 'streaming' then null else now() end
      where org_id = ${org} and id = ${round.answer!.id}`
  })
  console.log(waiting.length)
} finally {
  await db.close()
}

/**
 * A whole conversation as its judges see it (EVA-3): what the person wrote, what the agent answered and did before each answer, and where there was no answer. A judge that is a program looks at what the
 * agent alone wrote. All of it has the signs of what the area hides, and the conversation hears nothing of it.
 */
import { CHAT_STEP, chatAgentOf } from '@nexgile/agent-spec/chats'
import { type SeenMessage, titleOfCall } from '@nexgile/agent-spec/judges'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { withoutSigns } from '../agent-step/index.ts'
import type { Json } from '../contracts/index.ts'
import { type SaidText, TalkTexts } from '../conversations/texts.ts'
import { withBefore } from '../conversations/turns.ts'
import { evidenceOf, type SeenRun, textsOf } from '../evals/evidence.ts'
import { AGENT_IN_TALK, type Evidence, type GivenFiles, type JudgedMessage, type SaidInTalk } from '../evals/types.ts'
import { callsOf, lineOfStep, numberOfMessage, seenTalk } from '../evals/work.ts'
import { readCaseKey } from '../record/index.ts'
import { listTurns, type TurnRow, type WorkToJudge } from '../store/index.ts'
import { NO_ANSWER, readRun, type WorkOfAgent, type WorkOptions } from './work-of-run.ts'

const PAGE = 100
/** So many runs are read side by side. */
const AT_ONCE = 8
/** In the place of a message that no model has read, because the area has answered it itself (SAF-4). */
const HANDED = '(This message was handed to a person, and is left out here.)'
const STOPPED = '(The person wanted no more of this answer.)'
const BROKE_OFF = '(This answer broke off here.)'

interface OneTurn {
  run: SeenRun
  said: SaidInTalk[]
  /** What the agent alone wrote. Null: nothing, or the area has answered by itself. */
  own: string | null
  files: GivenFiles
}

/** Null: there is nothing to judge, because a part of the conversation is deleted, or nobody can read it any more. */
export async function workOfTalk(pkg: AgentPackage, { conversationId, turns, caseId, workflow }: Pick<WorkToJudge, 'conversationId' | 'turns' | 'caseId' | 'workflow'>, areaId: string, options: WorkOptions, signal: AbortSignal): Promise<WorkOfAgent | null> {
  const { store, keys, content } = options
  const { key, rows } = await store.inArea(areaId, async (tx) => {
    const rows: TurnRow[] = []
    // whoever wrote once more meanwhile is in the next piece of work
    while (rows.length < turns!) {
      const page = await listTurns(tx, conversationId!, { after: rows.at(-1)?.number ?? 0, limit: PAGE })
      rows.push(...page.filter(({ number }) => number <= turns!))
      if (page.length < PAGE) break
    }
    return { key: await readCaseKey(keys, tx, { areaId, caseId }), rows }
  }, 'quality.talk')
  if (key === null || rows.length !== turns) return null
  const texts = new TalkTexts(store.objects)

  const readTurn = async ({ number, runId, said: saidBytes, answered, shown, stoppedAt }: TurnRow): Promise<OneTurn | null> => {
    const place = { areaId, runId }
    const said: SaidText | null = await texts.openSaid(place, key, saidBytes)
    const whole = answered && (await texts.openAnswer(place, key, answered))
    const read = said && (whole || !answered) ? await readRun(pkg, { runId, caseId, workflow }, areaId, options) : null
    if (!said || !read) return null
    const isOfArea = (whole as { by?: 'area' } | null)?.by === 'area'
    const part = whole ?? (shown && (await texts.openShown(place, key, shown)))
    const message = numberOfMessage(number)
    const text = whole ? whole.text : `${part?.text ?? ''}${part?.text ? '\n' : ''}${stoppedAt ? STOPPED : part?.text ? BROKE_OFF : NO_ANSWER}`
    // the area has answered it by itself, and no model has read it
    const person = isOfArea ? HANDED : withBefore(said)
    const own = { answer: text }
    // what an agent of a conversation gets and gives stands with the conversation, and its step says neither
    const steps = read.steps.map((step) => (step.key === CHAT_STEP ? { ...step, agent: chatAgentOf(workflow) ?? step.agent, input: { message: person }, output: own } : step))
    const run: SeenRun = { id: runId, lines: read.lines, events: read.events, steps, message }
    const did = [...new Set(callsOf(run, () => CHAT_STEP, pkg).map(({ call }) => titleOfCall(call)))]
    const files = isOfArea ? [] : (said.files ?? [])
    return {
      run,
      own: isOfArea ? null : part?.text ? withoutSigns(part.text) : null,
      files: files.length === 0 ? new Map() : await textsOf(files.map(({ id }) => ({ field: 'files', id })), { areaId, caseId }, options.files, signal),
      said: [
        { by: 'person', text: person, tools: [], sources: [], problem: null, ...(files.length > 0 && { files: files.map(({ name }) => name) }) },
        { by: 'agent', text: isOfArea ? `(The company has answered this by itself:) ${text}` : text, tools: did.map((title) => ({ title, kind: 'other', state: 'done' })), sources: [], problem: null, runId },
      ],
    }
  }
  const read: OneTurn[] = []
  for (let from = 0; from < rows.length; from += AT_ONCE) {
    signal.throwIfAborted()
    for (const one of await Promise.all(rows.slice(from, from + AT_ONCE).map(readTurn))) {
      if (one === null) return null
      read.push(one)
    }
  }

  const runs = new Map(read.map(({ run }) => [run.id!, run]))
  const talk: SeenMessage[] = seenTalk(read.flatMap(({ said }) => said), (run) => lineOfStep(runs.get(run), CHAT_STEP))
  const conversation = talk.map(({ by, text, did }): JudgedMessage => ({ by: by === 'agent' ? AGENT_IN_TALK : 'the person', ...(did && { did: [...did] }), text }))
  const own = read.flatMap(({ own }) => (own === null ? [] : [own]))
  const seen: Evidence = evidenceOf([...runs.values()], pkg)
  const files = new Map(read.flatMap(({ files }) => [...files]))
  const facts = [...files.values()].flatMap(({ name, text }) => (text === undefined ? [] : [{ name: `The file "${name}" of the person`, text }]))
  const checked = own.join('\n\n')
  return {
    agent: { shown: { input: {}, output: { conversation } as unknown as Json, given: { talk: conversation.filter(({ by }) => by !== AGENT_IN_TALK) } as unknown as Json, said: own, checked }, output: (await content.reveal({ areaId, caseId, value: checked })).value },
    workflow: null,
    evidence: { ...seen, talk, ...(facts.length > 0 && { facts }) },
    files,
  }
}

/**
 * A test out of a conversation (CHT-6, docs/agents/tests.md): the same messages, what the business systems answered as `recorded`, what the person said yes and
 * no to, and what each answer has to hold. It reaches no system, so it runs with every version from the moment when it is saved.
 */
import { holdsWords, plainWords, readOut } from '@nexgile/agent-spec/answer-text'
import { chatWorkflowId, withChats } from '@nexgile/agent-spec/chats'
import { startOf } from '@nexgile/agent-spec/cut'
import { writeFile, type PackageFiles, type PackageModel } from '@nexgile/agent-spec/files'
import { SaidByOthers } from '@nexgile/agent-spec/make-tests'
import { connectionsOfRead, filePath, HELD_KINDS, inputWithoutPerson, OWN_KINDS, type AgentPackage, type Json, type PackageTest, type Recorded, type SaidInTest, TestPageSchema } from '@nexgile/agent-spec/schema'
import type { TryTool } from '@nexgile/agent-spec/studio-link'
import type { StudioTryMessageFile } from '@nexgile/platform-client'
import { heardIn, idFrom, type KeptAsMadeUp } from '../as-test'
import { othersOf } from '../other-answers'
import type { SeenTry } from '../seen'
import { asksTables } from '../TableOfTool'
import { answerIn, roleOf, type Answer, type SeenChat, type TurnOfModel } from './talk'
import { madeUpStart, type MadeUpTexts, NO_ROWS, NOTHING_MADE_UP, proposedRows, type RowsWanted, wantedRows } from './test-rows'

type JsonObject = { [name: string]: Json }
const isGroup = (value: unknown): value is JsonObject => typeof value === 'object' && value !== null && !Array.isArray(value)

/** What an answer has to hold. A line is one thing. */
export interface Wanted {
  has: string
  hasNot: string
  /** `read:get-invoice` */
  sources: readonly string[]
  /** Those that a question about tables has to give. */
  rows: RowsWanted
}
export const NOTHING_WANTED: Wanted = { has: '', hasNot: '', sources: [], rows: NO_ROWS }

/** A message with an answer that is whole. Nobody can say of another one what it has to hold. */
export interface TestedTurn extends Omit<TurnOfModel, 'answer'> {
  seen: SeenTry
  answer: Answer
}
export const testedTurns = (turns: readonly TurnOfModel[]): TestedTurn[] =>
  turns.flatMap(({ answer: { try: one, seen }, ...turn }) => (one.state === 'done' && seen ? [{ ...turn, seen, answer: answerIn(seen) }] : []))

// ── What each answer has to hold, as a first word ────────────────────────────

export const linesOf = (text: string): string[] => [...new Set(text.split('\n').map((line) => line.trim()).filter((line) => line !== ''))]

function textsIn(value: unknown): string[] {
  if (typeof value === 'string') return [value]
  if (typeof value === 'number') return [String(value)]
  return typeof value === 'object' && value !== null ? Object.values(value).flatMap(textsIn) : []
}

const MOST_FACTS = 3
/** Numbers of the answer that stand in what was read for it, with the word behind them when it stands there too: "480.00", "30 days", "inv-1001". */
export function factsOf(text: string, tools: readonly TryTool[]): string[] {
  const read = plainWords(tools.flatMap(({ kind, output }) => (kind === 'read' && output && 'value' in output ? textsIn(output.value) : [])).join('\n'))
  const words = readOut(text).split(/\s+/).map((word) => word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''))
  const facts = words.flatMap((word, index) => {
    if (!/\p{N}/u.test(word) || !read.includes(plainWords(word))) return []
    const pair = `${word} ${words[index + 1] ?? ''}`
    return [/\p{L}$/u.test(pair) && read.includes(plainWords(pair)) && holdsWords(text, pair) ? pair : word]
  })
  return [...new Set(facts)].slice(0, MOST_FACTS)
}

export const readsNamed = ({ sources }: Pick<Answer, 'sources'>): string[] => [...new Set(sources.map(({ tool }) => tool).filter((tool) => tool.startsWith('read:')))]
export const proposedFor = ({ answer }: Pick<TestedTurn, 'answer'>, model: Pick<PackageModel, 'reads'>): Wanted => ({ has: factsOf(answer.text, answer.tools).join('\n'), hasNot: '', sources: readsNamed(answer), rows: proposedRows(model, answer.tools) })

const asExpected = ({ has, hasNot, sources, rows: { inOrder }, rows: wanted }: Wanted): SaidInTest['answer'] => {
  const [words, not, rows] = [linesOf(has), linesOf(hasNot), wantedRows(wanted)]
  if (words.length + not.length + sources.length === 0 && !rows) return undefined
  return { ...(words.length > 0 && { has: words }), ...(not.length > 0 && { has_not: not }), ...(sources.length > 0 && { sources: [...sources] }), ...(rows && { rows, ...(inOrder && rows.length > 1 && { in_order: true as const }) }) }
}
/** An answer that can say anything. */
export const holdsAnything = (wanted: Wanted): boolean => asExpected(wanted) === undefined

// ── What the systems answered ────────────────────────────────────────────────

interface Systems {
  recorded: Recorded[]
  /** Documents that were found somewhere else than in the package, by their connection. */
  start: Record<string, Json>
  expected: NonNullable<PackageTest['expect']['actions']>
  /** The titles of what gave more than the page knows of it. */
  tooLong: string[]
  /** Everything that no model wrote. */
  given: SaidByOthers
}

/** A document or a page of the web, as a test has it. */
type FoundText = { address?: string; title: string; text: string; changed_at?: string }

/** `madeUp`: the databases whose tables the test makes up. No answer of theirs is kept. */
function systemsOf(model: PackageModel, turns: readonly TestedTurn[], madeUp: ReadonlySet<string>): Systems {
  const others = new SaidByOthers()
  const recorded: Recorded[] = []
  const found = new Map<string, Map<string, FoundText>>()
  const actions = new Map<string, { action: string; with: JsonObject; times: number }>()
  const wanted = new Set<string>()
  const tooLong = new Set<string>()
  for (const { text, files, seen, answer } of turns) {
    others.add(text)
    for (const file of files) if (file.text) others.add(file.text)
    for (const { what } of seen.said) others.add(what as unknown as Json)
    for (const { kind, id, state, input, output, problem } of answer.tools) {
      const one = kind === 'read' ? own(model.reads, id) : own(model.actions, id)
      if (!one) continue
      // the test works for its own person, whom the Runtime writes in there
      const asked = 'value' in input && isGroup(input.value) ? others.sameAgain(inputWithoutPerson(one.input, input.value)) : {}
      if (kind === 'action') {
        wanted.add(id)
        if (state === 'done') {
          const key = JSON.stringify([id, asked])
          actions.set(key, { action: id, with: asked, times: (actions.get(key)?.times ?? 0) + 1 })
        }
      }
      const kindOf = (name: string): string | undefined => own(model.connections?.connections ?? {}, name)?.kind
      const isHeld = (name: string): boolean => HELD_KINDS.has(kindOf(name) ?? '')
      const connection = own(model.connections?.connections ?? {}, one.connection)
      // a question over several sources has one answer, which the test holds as soon as one of them is a system that it does not reach
      const asksTable = asksTables(model, { kind, id })
      const sources = asksTable ? connectionsOfRead(model.reads[id]!) : [one.connection]
      if (connection && sources.every(isHeld)) {
        if (!OWN_KINDS.has(connection.kind) && state === 'done' && output && 'value' in output) addDocuments(found, one.connection, output.value, connection.kind === 'web')
        if (output && 'value' in output) others.add(output.value as Json)
        continue
      }
      if (asksTable && sources.every((name) => madeUp.has(name) || isHeld(name))) {
        if (output && 'value' in output) others.add(output.value as Json)
        continue
      }
      const isWith = Object.keys(asked).length > 0 && { with: asked }
      if (state === 'failed' && problem) recorded.push({ [kind]: id, ...isWith, refused: { code: startOf(problem.code, 200), message: startOf(problem.message, 2_000) || problem.code } } as Recorded)
      if (state !== 'done') continue
      if (output && 'cut' in output) {
        tooLong.add(one.title)
        continue
      }
      const gave = output === null ? undefined : (output.value as Json)
      if (gave !== undefined) others.add(gave)
      const entry = { [kind]: id, ...isWith, ...((kind === 'read' || (gave !== undefined && gave !== null)) && { gave: gave ?? null }) } as Recorded
      // what was asked twice and gave the same stands there once, unless something was done in between
      const isAsBefore = kind === 'read' && recorded.slice(recorded.findLastIndex(({ action }) => action !== undefined) + 1).some((other) => JSON.stringify(other) === JSON.stringify(entry))
      if (!isAsBefore) recorded.push(entry)
    }
  }
  const done = [...actions.values()].map(({ with: asked, ...one }) => ({ ...one, ...(Object.keys(asked).length > 0 && { with: asked }) }))
  return {
    given: others, recorded, start: Object.fromEntries([...found].map(([connection, documents]) => [connection, [...documents.values()]])), tooLong: [...tooLong],
    // what it wanted to do, and nobody let it
    expected: [...done, ...[...wanted].filter((id) => !done.some(({ action }) => action === id)).map((action) => ({ action, times: 0 }))],
  }
}
const own = <T,>(entries: Readonly<Record<string, T>>, id: string): T | undefined => (Object.hasOwn(entries, id) ? entries[id] : undefined)

/** Each document with the parts of it that the agent has read: a test searches them as in real work. */
/** `isWeb`: the pages are told apart by their address, because two of them may have one title. */
function addDocuments(found: Map<string, Map<string, FoundText>>, connection: string, given: unknown, isWeb: boolean): void {
  const of = found.get(connection) ?? new Map<string, FoundText>()
  // a browser gives one page, and everything else a list
  for (const one of Array.isArray(given) ? given : [given]) {
    if (!isGroup(one) || typeof one.title !== 'string' || typeof one.text !== 'string' || one.is_read === false) continue
    const address = isWeb && TestPageSchema.shape.address.safeParse(one.address).success ? (one.address as string) : undefined
    if (isWeb && address === undefined) continue
    const text = typeof one.place === 'string' && one.place !== '' ? `# ${one.place.split(' > ').at(-1)}\n${one.text}` : one.text
    const known = of.get(address ?? one.title)
    if (!known) of.set(address ?? one.title, { ...(address !== undefined && { address }), title: one.title, text, ...(typeof one.changed_at === 'string' && { changed_at: one.changed_at }) })
    else if (!known.text.includes(one.text)) known.text = `${known.text}\n\n${text}`
  }
  if (of.size > 0) found.set(connection, of)
}

// ── The file ─────────────────────────────────────────────────────────────────

export interface MadeChatTest {
  path: string
  /** The file, or why there can be none: a sentence of the package. */
  text: { ok: true; text: string } | { ok: false; problem: string }
  tooLong: readonly string[]
}

const NOTE = `# Made from a conversation in Studio. It reaches no business system: "recorded" holds what they answered then.
# "answer" says what each answer has to hold. When you change the agent on purpose, change it here too.
`

const fileOf = ({ name, text, file }: StudioTryMessageFile, kept: KeptAsMadeUp) => (file === undefined ? { name, ...(text !== undefined && { text }) } : kept(file))

/** `wanted`: by the group of the message. `madeUp`: rows for the tables of a database, in the place of what it answered. */
export function chatTestOf({ model, files }: { model: PackageModel; files: PackageFiles }, chat: Pick<SeenChat, 'agent' | 'as'>, turns: readonly TestedTurn[], wanted: ReadonlyMap<string, Wanted>, title: string, kept: KeptAsMadeUp, madeUp: MadeUpTexts = NOTHING_MADE_UP): MadeChatTest {
  const id = idFrom(title, (name) => files.has(filePath('tests', name)))
  const { recorded, start: documents, expected, tooLong, given: known } = systemsOf(model, turns, new Set(madeUp.keys()))
  const start: Record<string, Json> = { ...documents, ...Object.fromEntries(madeUpStart(madeUp)) }
  const [inChat, chatFlow] = [{ ...model, workflows: withChats(model as unknown as AgentPackage).workflows }, { kind: 'workflow', id: chatWorkflowId(chat.agent) } as const]
  const answers = turns.flatMap(({ seen }) => heardIn(inChat, chatFlow, seen.steps, seen, kept).answers)
  const others = othersOf(model, turns[0]!.seen.try.start, turns.flatMap(({ seen }) => seen.steps), known)
  const usual = own(model.agents, chat.agent)?.chat?.open_to[0]
  const { roles, ...called } = chat.as
  const isUsual = Object.keys(called).length === 0 && roles.length === 1 && usual !== undefined && roleOf(usual) === roles[0]
  const test: PackageTest = {
    id, title, agent: chat.agent, at: turns[0]!.seen.try.startedAt.replace(/\.\d+Z$/, 'Z'),
    ...(!isUsual && { person: { account: 'somebody', roles: roles.map((role) => `role:${role}`), ...called } }),
    ...(Object.keys(start).length > 0 && { start }),
    input: {}, talk: turns.map(({ group, text, files: given }): SaidInTest => {
      const taken = given.flatMap((file) => fileOf(file, kept) ?? [])
      const answer = asExpected(wanted.get(group) ?? NOTHING_WANTED)
      return { says: text, ...(taken.length > 0 && { files: taken }), ...(answer && { answer }) }
    }),
    ...(answers.length > 0 && { answers }), ...(recorded.length > 0 && { recorded }), ...(others.length > 0 && { others }),
    expect: { state: 'done', ...(expected.length > 0 && { actions: expected }) },
  }
  const made = writeFile('tests', id, test)
  return { path: filePath('tests', id), text: made.ok ? { ok: true, text: NOTE + made.text } : { ok: false, problem: made.problems[0]!.message }, tooLong }
}

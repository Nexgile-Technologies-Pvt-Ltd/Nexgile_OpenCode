/**
 * What a look back keeps (WIS-6), in two files: beside a chat its words and proposals, and beside the workspace what people decided about proposals, how to take
 * it back, and whether every chat is looked back at. The words are of the chat, so they go with it when it is deleted.
 */
import { existsSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { SIDE_SERVICE_KINDS } from '@nexgile/protocol/side-services'
import { z } from 'zod'
import { readKeptFile } from '../memory/store.ts'
import { noteBrokenFile } from '../utils/broken-files.ts'
import { atomicWriteFileSync } from '../utils/files.ts'
import { PROPOSAL_KINDS, type Proposal } from './proposal.ts'
import { LOOK_BACK_LIMITS as L, WORDS_STATES, WORDS_TROUBLES } from './types.ts'

export const LOOK_BACK_FILE = 'look-back.json'
export const chatLookPath = (sessionFolder: string): string => join(sessionFolder, LOOK_BACK_FILE)
export const workspaceLookPath = (workspaceRoot: string): string => join(workspaceRoot, LOOK_BACK_FILE)

const service = z.enum(SIDE_SERVICE_KINDS)
const proposalSchema = z.object({
  id: z.string(),
  kind: z.enum(PROPOSAL_KINDS),
  at: z.object({ step: z.number(), id: z.string(), call: z.string().optional() }),
  text: z.string(),
  line: z.discriminatedUnion('says', [
    z.object({ says: z.literal('run_first'), command: z.string(), first: z.string() }),
    z.object({ says: z.literal('needs_service'), command: z.string(), service }),
  ]).optional(),
  files: z.string().optional(),
  skill: z.object({ name: z.string(), steps: z.array(z.string()) }).optional(),
  service: service.optional(),
  packages: z.array(z.string()).optional(),
  part: z.enum(['repository', 'problem', 'result', 'place', 'check']).optional(),
  by: z.enum(['record', 'model']),
}) satisfies z.ZodType<Proposal>

const madeSchema = z.object({
  at: z.string(),
  /** The last message that was looked at: with more after it, the look is an old one. */
  last: z.string(),
  /** What it was asked about: the same is not paid for twice. */
  about: z.string(),
  state: z.enum(WORDS_STATES),
  trouble: z.enum(WORDS_TROUBLES).optional(),
  good: z.string(),
  detour: z.string(),
  proposals: z.array(proposalSchema),
})
export type MadeLook = z.infer<typeof madeSchema>
const chatSchema = z.object({
  version: z.literal(1),
  made: madeSchema.optional(),
  /** What all looks at this chat have cost together. */
  usd: z.number(),
})
export type ChatLook = z.infer<typeof chatSchema>

/** What was written, and how it stood before, so that it can be taken back. `had`: it was there already, so taking it back leaves it. */
const changeSchema = z.discriminatedUnion('to', [
  z.object({ to: z.literal('workstream'), slug: z.string(), line: z.string(), had: z.boolean() }),
  z.object({ to: z.literal('folder'), folder: z.string(), line: z.string(), had: z.boolean(), isNew: z.boolean() }),
  z.object({ to: z.literal('memory'), slug: z.string().optional(), raw: z.string(), at: z.number(), had: z.boolean() }),
  z.object({ to: z.literal('file'), path: z.string(), content: z.string() }),
  z.object({ to: z.literal('service'), service, had: z.boolean() }),
  z.object({ to: z.literal('packages'), folder: z.string(), names: z.array(z.string()), isNew: z.boolean() }),
  z.object({ to: z.literal('ask'), person: z.string(), id: z.string() }),
])
export type LookBackChange = z.infer<typeof changeSchema>

const decisionSchema = z.object({
  id: z.string(),
  at: z.string(),
  /** Where it holds: a workstream, a folder, or everywhere. */
  where: z.string(),
  proposal: proposalSchema,
  /** The chat that it came from. */
  sessionId: z.string(),
  answer: z.enum(['taken', 'no']),
  /** `doing` and `undoing`: what is written may not follow yet; whoever reads this next brings it to its end. */
  state: z.enum(['doing', 'done', 'undoing', 'undone']),
  change: changeSchema.optional(),
  /** Who took it over, for the audit log of a change that is only finished later. It is shown nowhere. */
  by: z.string().optional(),
})
export type LookBackDecision = z.infer<typeof decisionSchema>

const askSchema = z.object({ id: z.string(), text: z.string(), part: z.enum(['repository', 'problem', 'result', 'place', 'check']).optional() })
export type KeptAsk = z.infer<typeof askSchema>

const workspaceSchema = z.object({
  version: z.literal(1),
  /** Every chat is looked back at when it ends; `for`: who turned it on. */
  forAll: z.object({ at: z.string(), for: z.string().optional() }).optional(),
  decisions: z.array(decisionSchema),
  /** Better ways to ask, by the person who took them over ('me' in the desktop app). */
  asks: z.record(z.string(), z.array(askSchema)),
})
export type WorkspaceLook = z.infer<typeof workspaceSchema>

export class LookBackFileError extends Error {}

function read<T extends { version: 1 }>(path: string, schema: z.ZodType<T>, empty: () => T): T {
  let data: unknown
  try {
    const text = readKeptFile(path)
    if (!text.trim()) return empty()
    data = JSON.parse(text)
  } catch (error) {
    if (error instanceof SyntaxError) noteBrokenFile(path)
    throw new LookBackFileError('What was kept of the look back cannot be read.')
  }
  if (typeof (data as { version?: unknown } | null)?.version === 'number' && (data as { version: number }).version > 1) throw new LookBackFileError('A newer version of the app looked back at this chat.')
  const parsed = schema.safeParse(data)
  if (!parsed.success) {
    noteBrokenFile(path)
    throw new LookBackFileError('What was kept of the look back cannot be read.')
  }
  return parsed.data
}

/** Whole or not at all. */
function write(path: string, data: unknown): void {
  mkdirSync(dirname(path), { recursive: true })
  atomicWriteFileSync(path, `${JSON.stringify(data)}\n`)
}

export const readChatLook = (sessionFolder: string): ChatLook => read(chatLookPath(sessionFolder), chatSchema, () => ({ version: 1, usd: 0 }))
/** A chat that was deleted meanwhile stays deleted. */
export function writeChatLook(sessionFolder: string, look: ChatLook): void {
  if (existsSync(sessionFolder)) write(chatLookPath(sessionFolder), look)
}
/** As it stands. One that cannot be read is refused and never written over: it holds what can be taken back. */
export const readWorkspaceLook = (workspaceRoot: string): WorkspaceLook => read(workspaceLookPath(workspaceRoot), workspaceSchema, () => ({ version: 1, decisions: [], asks: {} }))

/** The oldest decisions go first when there are too many. How to take one back goes after its days, with the text that stood in a file. */
export function writeWorkspaceLook(workspaceRoot: string, look: WorkspaceLook, now: number): WorkspaceLook {
  const decisions = look.decisions.slice(-L.decisions).map(({ change, ...decision }) =>
    change && (decision.state === 'doing' || decision.state === 'undoing' || canUndo(decision, now)) ? { ...decision, change } : decision)
  const kept = { ...look, decisions }
  write(workspaceLookPath(workspaceRoot), kept)
  return kept
}

export const undoUntil = (at: string): number => Date.parse(at) + L.undoDays * 86_400_000
export const canUndo = ({ at }: Pick<LookBackDecision, 'at'>, now: number): boolean => now < undoUntil(at)

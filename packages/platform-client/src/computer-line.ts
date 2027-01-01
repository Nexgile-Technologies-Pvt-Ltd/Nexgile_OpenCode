/**
 * What the platform and a person's computer say to each other (CLI-7, docs/desktop/share-a-folder.md). The desktop app opens a WebSocket to
 * `COMPUTER_LINE_PATH` and sends `hello` with the secret of its share (`computers.share`), never in the address. From then on the platform sends calls of the
 * person's own chats, and the computer answers each of them, or says why not.
 *
 * - A call has a number from whoever asks. The same number again is the same call: what was written or run once is not done once more.
 * - What is in a file goes in parts of base64, both ways, after the message that says how large it is.
 * - `busy` comes while the computer works or waits for its person, so that nobody takes silence for an answer that got lost.
 * - The computer closes the line when its person presses Stop. The platform closes it with one of `COMPUTER_LINE_CLOSED`.
 *
 * The operations (`ComputerDo`, `ComputerSaid`, `ComputerNo`) are the same between the runner and the platform (`internal/computers.ts`): the platform looks at
 * whose call it is and passes it on. Browser-safe: zod only, no Node imports.
 */
import { z } from 'zod'
import { COMPUTER_LIMITS, COMPUTER_LINE_SILENT_MS, COMPUTER_SYSTEMS } from './schemas/computers.ts'

export const COMPUTER_LINE_PATH = '/api/v1/computers/line'
export const COMPUTER_LINE_VERSION = 1

export const COMPUTER_LINE = {
  /** What one message may weigh; a part of a file stays well below it. */
  messageBytes: 1024 * 1024,
  partBytes: 384 * 1024,
  helloMs: 5_000,
  pingMs: 15_000,
  /** After so long without a word the other side is gone. */
  silentMs: COMPUTER_LINE_SILENT_MS,
  /** So often `busy` comes. */
  busyMs: 5_000,
  /** Calls at the same time. */
  calls: 8,
} as const

/** Why the platform closed the line, or did not open it. `over` and `not_allowed` end the share; for the others the app tries again, after `moving` at once. */
export const COMPUTER_LINE_CLOSED = {
  /** This copy of the platform stops, or was too busy. */
  moving: 4000,
  protocol: 4001,
  /** The share is over: stopped from another device, or its time is up. */
  over: 4002,
  /** The person may not do this any more: they left, are signed out, or the organisation does not allow it. */
  not_allowed: 4003,
  /** The same share has a newer line. */
  newer: 4004,
  /** The organisation lets nobody in from the address of this network (CTL-4). In another one it goes on. */
  outside: 4005,
} as const

const Text = (max: number) => z.string().min(1).max(max)
const Path = Text(COMPUTER_LIMITS.pathChars)
const Count = z.number().int().min(0)
/** Which content a file had: another one whenever it holds something else. */
export const ComputerFileVersion = z.string().regex(/^[0-9a-f]{64}$/)

/** One thing that a chat asks of the computer. */
export const ComputerDo = z.discriminatedUnion('do', [
  /** Which folders there are. */
  z.strictObject({ do: z.literal('folders') }),
  z.strictObject({ do: z.literal('list'), path: Path }),
  /** The whole file, or `lines` lines of a text from line `from` on. */
  z.strictObject({ do: z.literal('read'), path: Path, from: z.number().int().min(1).optional(), lines: z.number().int().min(1).max(10_000).optional() }),
  /** Words in names and in texts, below `path` or in every folder. */
  z.strictObject({ do: z.literal('search'), path: Path.optional(), words: Text(500), where: z.enum(['names', 'both']) }),
  /**
   * The whole content of a file, which comes in parts. `expects`: the content that the chat knows; null: there is no such file. With another content there
   * nothing is written.
   */
  z.strictObject({ do: z.literal('write'), path: Path, expects: ComputerFileVersion.nullable(), bytes: Count.max(COMPUTER_LIMITS.writeBytes), sha256: ComputerFileVersion }),
  z.strictObject({ do: z.literal('run'), command: Text(COMPUTER_LIMITS.commandChars), folder: Path.optional(), seconds: z.number().int().min(1).max(COMPUTER_LIMITS.runSeconds) }),
])
export type ComputerDo = z.infer<typeof ComputerDo>

export const ComputerFolder = z.object({ path: Path, write: z.boolean(), /** It was moved, or its drive is not connected. */ isGone: z.boolean().optional() })
export type ComputerFolder = z.infer<typeof ComputerFolder>
export const COMPUTER_ENTRY_KINDS = ['file', 'folder', 'link', 'other'] as const

/** What came of it. */
export const ComputerSaid = z.discriminatedUnion('did', [
  z.object({ did: z.literal('folders'), folders: z.array(ComputerFolder).max(COMPUTER_LIMITS.folders), mayRun: z.boolean(), system: z.enum(COMPUTER_SYSTEMS), until: z.string().max(40) }),
  z.object({
    did: z.literal('list'), path: Path, isMore: z.boolean(),
    entries: z.array(z.object({ name: z.string().max(COMPUTER_LIMITS.pathChars), kind: z.enum(COMPUTER_ENTRY_KINDS), bytes: Count.optional(), changedAt: z.string().max(40).optional() })).max(1_000),
  }),
  /** The content came before it, in parts. `lines`: which ones; without it the whole file. */
  z.object({
    did: z.literal('read'), path: Path, bytes: Count, isText: z.boolean(), changedAt: z.string().max(40), version: ComputerFileVersion.nullable(),
    lines: z.object({ from: Count, count: Count, isMore: z.boolean() }).optional(),
  }),
  z.object({
    did: z.literal('search'), isMore: z.boolean(), looked: Count,
    matches: z.array(z.object({ path: Path, line: Count.optional(), text: z.string().max(400).optional() })).max(500),
  }),
  z.object({ did: z.literal('write'), path: Path, bytes: Count, version: ComputerFileVersion, isNew: z.boolean() }),
  z.object({ did: z.literal('run'), exitCode: z.number().int().nullable(), output: z.string().max(200_000), isCut: z.boolean(), ms: Count, isSandboxed: z.boolean(), isTimedOut: z.boolean() }),
])
export type ComputerSaid = z.infer<typeof ComputerSaid>

/**
 * Why the computer did not do it.
 *
 * - `outside`: not in a folder that its person picked, or a way out of one; `linked`: a file with a second name somewhere else;
 * - `read_only`, `no_commands`: the person did not allow it; `rule`: a rule of the app there forbids it (`words` says which);
 * - `refused`: the person said no at the computer; `no_answer`: nobody answered there in time;
 * - `changed`, `exists`: there is another content than the chat knows, or a file where it knows none;
 * - `stopped`: the person pressed Stop, or the time is over, while it was under way;
 * - `unknown`: it was begun before the app ended, and nobody knows whether it was done.
 */
export const COMPUTER_NOS = [
  'outside', 'linked', 'not_there', 'not_a_file', 'not_a_folder', 'not_text', 'too_large', 'read_only', 'no_commands', 'rule', 'refused', 'no_answer', 'changed', 'exists', 'locked', 'no_room',
  'no_sandbox', 'too_many', 'stopped', 'unknown', 'failed',
] as const
export type ComputerNo = (typeof COMPUTER_NOS)[number]
export const ComputerNoSaid = z.object({ why: z.enum(COMPUTER_NOS).catch('failed'), /** For the agent, in English: which rule, how large. */ words: z.string().max(1_000).optional() })
export type ComputerNoSaid = z.infer<typeof ComputerNoSaid>

/** Which chat asks. The computer shows it to its person. */
export const ComputerCaller = z.strictObject({ sessionId: Text(200), chat: z.string().max(300), workspace: z.string().max(300) })
export type ComputerCaller = z.infer<typeof ComputerCaller>

// ---- the line ----

export const ToComputer = z.discriminatedUnion('t', [
  z.object({ t: z.literal('welcome'), until: z.string().max(40), organisation: z.string().max(300), workspaces: z.string().max(500).optional() }),
  /** What a `write` holds comes after it as `part`s with the same number. */
  z.object({ t: z.literal('call'), id: z.uuid(), what: ComputerDo, from: ComputerCaller }),
  z.object({ t: z.literal('part'), id: z.uuid(), data: z.base64() }),
  /** Nobody waits for it any more. */
  z.object({ t: z.literal('cancel'), id: z.uuid() }),
  z.object({ t: z.literal('ping') }),
])
export type ToComputer = z.infer<typeof ToComputer>

export const FromComputer = z.discriminatedUnion('t', [
  z.strictObject({ t: z.literal('hello'), version: z.number().int().min(1), computerId: z.uuid(), secret: Text(100) }),
  /** `asks`: it waits for its person. */
  z.strictObject({ t: z.literal('busy'), id: z.uuid(), asks: z.boolean() }),
  z.strictObject({ t: z.literal('part'), id: z.uuid(), data: z.base64() }),
  z.strictObject({ t: z.literal('said'), id: z.uuid(), said: ComputerSaid }),
  z.strictObject({ t: z.literal('no'), id: z.uuid(), no: ComputerNoSaid }),
  z.strictObject({ t: z.literal('pong') }),
])
export type FromComputer = z.infer<typeof FromComputer>

export function readLine<S extends z.ZodType>(schema: S, text: string): z.infer<S> | null {
  try {
    const read = schema.safeParse(JSON.parse(text))
    return read.success ? read.data : null
  } catch {
    return null
  }
}

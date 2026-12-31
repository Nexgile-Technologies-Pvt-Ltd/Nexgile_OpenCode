/**
 * CLI-7: the folders of people's own computers, for the chats of a workspace (under PLT-15's rules for runner routes; docs/desktop/share-a-folder.md):
 *
 * POST /internal/v1/runner/computers       runner.computers     which computers of a person let the cloud use a folder now
 * POST /internal/v1/runner/computers/call  runner.computerCall  one thing that a chat asks of one of them
 *
 * `personId` names whom the turn works for, and `chatOwnerId` who began the chat. Only when both are the owner of the computer is anything passed on, and the
 * platform looks at each call again whether that person works in this workspace, is signed in on the computer, and whether the organisation allows it.
 *
 * A call can wait for a person at the computer, so the answer comes as lines of JSON: `wait` every few seconds, `part` with what is in a file, and one last line.
 * A line that breaks before that gave nothing. The same `id` again is the same call: the computer does nothing twice.
 *
 * Answers accept extra fields, as every runner answer does. Browser-safe: zod only, no Node imports.
 */
import { z } from 'zod'
import { ComputerDo, ComputerNoSaid, ComputerSaid } from '../computer-line.ts'
import { COMPUTER_LIMITS, COMPUTER_REACHES, COMPUTER_SYSTEMS } from '../schemas/computers.ts'

/** The parts of the routes after `/internal/v1/runner/`. */
export const COMPUTERS_ROUTE = 'computers'
export const COMPUTER_CALL_ROUTE = 'computers/call'
export const COMPUTER_LINES_TYPE = 'application/x-ndjson'
/** So often a line comes while a call is under way. */
export const COMPUTER_WAIT_MS = 5_000
/** After so long without a line there is nobody at the other end. */
export const COMPUTER_SILENCE_MS = 30_000
/** A call with the content of a file, as base64 in JSON. */
export const COMPUTER_CALL_BYTES = Math.ceil((COMPUTER_LIMITS.writeBytes * 4) / 3) + 128 * 1024

export const RunnerComputersRequest = z.strictObject({ personId: z.uuid() })
export type RunnerComputersRequest = z.infer<typeof RunnerComputersRequest>

export const RunnerComputer = z.object({
  id: z.uuid(),
  name: z.string().max(COMPUTER_LIMITS.nameChars),
  system: z.enum(COMPUTER_SYSTEMS),
  isThere: z.boolean(),
  mayWrite: z.boolean(),
  mayRun: z.boolean(),
  until: z.string().max(40),
})
export type RunnerComputer = z.infer<typeof RunnerComputer>
export const RunnerComputers = z.object({ computers: z.array(RunnerComputer).max(50), reach: z.enum(COMPUTER_REACHES) })
export type RunnerComputers = z.infer<typeof RunnerComputers>

export const RunnerComputerCall = z.strictObject({
  /** Made by the runner, so that a call that is sent twice is done once. */
  id: z.uuid(),
  personId: z.uuid(),
  chatOwnerId: z.uuid(),
  computerId: z.uuid(),
  sessionId: z.string().min(1).max(200),
  /** What the chat is called: the computer shows it to its person. */
  chat: z.string().max(300),
  what: ComputerDo,
  /** For a `write`. */
  content: z.base64().optional(),
})
export type RunnerComputerCall = z.infer<typeof RunnerComputerCall>

/**
 * Why the platform passed nothing on. `none`: no such computer of this person. `not_yours`: the chat or the message is somebody else's. `off`: switched off, or
 * the organisation does not allow it. `over`: stopped, or its time is up. `away`: the computer sleeps, or its app is closed. `lost`: the line broke while it was
 * under way.
 */
export const COMPUTER_CALL_NOS = ['none', 'not_yours', 'off', 'over', 'away', 'lost', 'too_many', 'failed'] as const
export type ComputerCallNo = (typeof COMPUTER_CALL_NOS)[number]

export const RunnerComputerLine = z.discriminatedUnion('line', [
  /** `asks`: the computer waits for its person. */
  z.object({ line: z.literal('wait'), asks: z.boolean().default(false) }),
  z.object({ line: z.literal('part'), data: z.base64() }),
  z.object({ line: z.literal('said'), said: ComputerSaid }),
  /** The computer said no. */
  z.object({ line: z.literal('no'), no: ComputerNoSaid }),
  /** It never reached the computer, or nobody knows. */
  z.object({ line: z.literal('not_asked'), why: z.enum(COMPUTER_CALL_NOS) }),
])
export type RunnerComputerLine = z.infer<typeof RunnerComputerLine>

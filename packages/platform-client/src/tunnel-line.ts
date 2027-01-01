/**
 * What a program on a person's computer and a workspace say to each other through the platform (CLI-4, docs/cloud/ssh.md). One WebSocket carries one connection:
 * one SSH session, or one connection to a forwarded port.
 *
 * - The program opens `TUNNEL_LINE_PATH` and sends `hello` with the ticket of `tunnels.open`, never in the address. While the workspace starts it hears `waking`.
 *   `open` says that the other end is there. When there is none, `no` says why, and the line closes.
 * - From then on a binary message is what the connection carries, in both directions, and a text one of `LineSays`.
 * - **Nobody sends more than `windowBytes` that the other end has not taken yet** (`took`). The platform in the middle cannot slow a sender down, so without this
 *   it would have to keep everything that a slow reader has not read.
 * - `end`: this side has no more to say, and still listens. When both have said it, the workspace closes the line with 1000.
 *
 * The same messages go between the platform and the workspace (`internal/tunnel-calls.ts`). Browser-safe: zod only, no Node imports.
 */
import { z } from 'zod'
import { TUNNEL_LIMITS } from './schemas/tunnels.ts'

export const TUNNEL_LINE_PATH = '/api/v1/tunnels/line'
export const TUNNEL_LINE_VERSION = 1

export const TUNNEL_LINE = {
  /** What one side sends before the other one took any of it. */
  windowBytes: 2 * 1024 * 1024,
  /** The largest message of bytes, and of text. */
  frameBytes: 256 * 1024,
  textChars: 8 * 1024,
  helloMs: 5_000,
  /** So long a workspace that sleeps may take to start. */
  wakeMs: 180_000,
} as const

/**
 * Why there is no connection, or no more.
 *
 * - `protocol`: the two do not understand each other: another version;
 * - `ticket`: it is over, was used, or is none;
 * - `not_allowed`: the person may not do this there any more, or is signed out; `off`: switched off for the organisation; `outside`: not from this network;
 * - `workspace_gone`, `workspace_failed`: it was deleted, or cannot run; `workspace_busy`: it waits until another one stops; `workspace_slow`: it did not start in
 *   time; `workspace_stopped`: it was stopped while the line was open; `asleep`: it does not run, and the program did not want it started for this line;
 *   `workspace_outdated`: it runs a version from before this;
 * - `nothing_there`: nobody listens on this port; `too_many`: more connections at once than one may have;
 * - `moving`: this copy of the platform stops, another one is there; `lost`: the workspace is gone without a word; `failed`: a mistake of ours.
 */
export const TUNNEL_NOS = [
  'protocol', 'ticket', 'not_allowed', 'off', 'outside', 'workspace_gone', 'workspace_failed', 'workspace_busy', 'workspace_slow', 'workspace_stopped', 'asleep', 'workspace_outdated', 'nothing_there', 'too_many',
  'moving', 'lost', 'failed',
] as const
export type TunnelNo = (typeof TUNNEL_NOS)[number]
/** What the line is closed with after a `no`. The reason of the close is the same word. */
export const TUNNEL_CLOSED_WITH_NO = 4_000

/** What answers on a port: a database beside the workspace, a container, or a program that somebody started there. */
export const TUNNEL_WHATS = ['postgres', 'mysql', 'redis', 'container', 'program'] as const
export type TunnelWhat = (typeof TUNNEL_WHATS)[number]

export const TunnelHello = z.strictObject({
  t: z.literal('hello'),
  version: z.number().int().min(1),
  ticket: z.string().min(1).max(6_000),
  /** Only whether something is there. It is answered with `open` or `no`, and the line closes. */
  look: z.boolean().optional(),
  /** False: a workspace that sleeps is not started for this line. Whoever connects again by themselves, as an editor does, would keep it from ever sleeping. */
  wake: z.boolean().optional(),
})
export type TunnelHello = z.infer<typeof TunnelHello>

/** What both sides say while bytes go to and fro. */
export const LineSays = z.discriminatedUnion('t', [
  /** So many bytes more were taken. */
  z.strictObject({ t: z.literal('took'), bytes: z.number().int().min(1).max(TUNNEL_LINE.windowBytes) }),
  z.strictObject({ t: z.literal('end') }),
])
export type LineSays = z.infer<typeof LineSays>

export const TunnelOpen = z.object({
  t: z.literal('open'),
  /** For SSH: the key by which one knows the workspace again, as in a file of known hosts, and who one is there. */
  hostKey: z.string().max(TUNNEL_LIMITS.keyChars).optional(),
  user: z.string().max(100).optional(),
  /** For a port. */
  what: z.enum(TUNNEL_WHATS).nullable().catch(null).optional(),
})
export type TunnelOpen = z.infer<typeof TunnelOpen>

export const ToProgram = z.discriminatedUnion('t', [
  /** The workspace starts. It comes again as long as that takes. */
  z.object({ t: z.literal('waking') }),
  TunnelOpen,
  z.object({ t: z.literal('no'), why: z.enum(TUNNEL_NOS).catch('failed') }),
  z.object({ t: z.literal('took'), bytes: z.number().int().min(1) }),
  z.object({ t: z.literal('end') }),
])
export type ToProgram = z.infer<typeof ToProgram>

export function readTunnelText<S extends z.ZodType>(schema: S, text: string): z.infer<S> | null {
  if (text.length > TUNNEL_LINE.textChars) return null
  try {
    const read = schema.safeParse(JSON.parse(text))
    return read.success ? read.data : null
  } catch {
    return null
  }
}

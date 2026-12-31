/**
 * MCH-12 (#2337): the systems of the company's network that programs in a workspace reach, the runner's side (under PLT-15's rules for
 * runner routes):
 *
 * GET /internal/v1/runner/systems         runner.systems   which names go to the platform, and what a program hears about the others
 * GET /internal/v1/runner/systems/tunnel  a WebSocket: one connection of a program to one of them (`../tunnel.ts`)
 *
 * The workspace and its organisation come from the credential, at the WebSocket too (`Authorization: Bearer <session token>`). Its first
 * message is `SystemOpen`, and from the answer `ready` on it carries the bytes. Whether the system is open for the workspace is decided
 * there, for each connection: the list only saves the way for names that nobody offers.
 *
 * Answers accept extra fields, as every runner answer does. Browser-safe: zod only, no Node imports.
 */
import { z } from 'zod'
import { RELAY_LIMITS, RELAY_SYSTEM_KINDS, RelaySystemHost } from '../schemas/relay.ts'

/** The parts of the routes after `/internal/v1/runner/`. */
export const SYSTEMS_ROUTE = 'systems'
export const SYSTEMS_TUNNEL_ROUTE = 'systems/tunnel'
export const SYSTEMS_TUNNEL_PATH = `/internal/v1/runner/${SYSTEMS_TUNNEL_ROUTE}`

const Port = z.number().int().min(1).max(65_535)
const Hosts = z.array(RelaySystemHost).min(1).max(RELAY_LIMITS.systemNames)

export const RunnerSystem = z.object({ hosts: Hosts, port: Port, kind: z.enum(RELAY_SYSTEM_KINDS) })
export type RunnerSystem = z.infer<typeof RunnerSystem>

export const RunnerSystems = z.object({
  /** Another one whenever something else is in here; the same word as `systemsVersion` of the heartbeat. */
  version: z.string().min(1).max(64),
  /** Open for this workspace. */
  open: z.array(RunnerSystem).max(10_000),
  /** Offered by a relay, and not open for it: a program that asks for one hears who can open it. */
  closed: z.array(RunnerSystem).max(10_000),
  /** The certificates (PEM) of the relays' own authorities, each good for the names of its systems alone. */
  authorities: z.array(z.string().max(200_000)).max(1000),
  /** The names of people who can open a system; null: the person's own space, where they do it themselves. */
  openers: z.array(z.string().max(200)).max(10).nullable(),
})
export type RunnerSystems = z.infer<typeof RunnerSystems>

/** The first message of the WebSocket: which system a program asked for, and for whom it works. */
export const SystemOpen = z.object({
  t: z.literal('open'),
  host: z.string().min(1).max(260),
  port: Port,
  /** Whose work it is: the person of the session's turn, or of the terminal. Null: nobody's, such as a task on a schedule. */
  person: z.uuid().nullable(),
})
export type SystemOpen = z.infer<typeof SystemOpen>

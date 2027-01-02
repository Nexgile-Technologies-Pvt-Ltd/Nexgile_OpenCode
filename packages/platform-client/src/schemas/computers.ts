/**
 * A folder of a person's own computer that a chat in the cloud may work with (CLI-7, docs/desktop/share-a-folder.md). The desktop app says here that its
 * person allows it, for how long and how far, and then holds one line open to the platform (`computer-line.ts`), over which the calls of that person's own
 * chats come. The computer decides about each call by itself: what is written here can only narrow it.
 *
 * GET    /api/v1/orgs/:orgId/computers              computers.list       the person's own computers that let the cloud use a folder, and how far the organisation lets them
 * POST   /api/v1/orgs/:orgId/computers              computers.share      this computer does from now on; asked again for the same computer it is the newest that counts
 * DELETE /api/v1/orgs/:orgId/computers/:computerId  computers.stop       it does not any more, at once
 * GET    /api/v1/orgs/:orgId/computer-rules         computers.rules      how far people of the organisation may go
 * PUT    /api/v1/orgs/:orgId/computer-rules         computers.saveRules  for administrators
 *
 * The names of the folders are not kept on the platform. Whoever may hear them asks the computer.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Timestamp } from './common.ts'

const HOUR_MS = 3_600_000

export const COMPUTER_LIMITS = {
  nameChars: 100,
  /** Of one share. */
  folders: 10,
  /** For so long a share holds at most. */
  hours: 30 * 24,
  /** Computers of one person that let the cloud use a folder at the same time, in one organisation. */
  perPerson: 5,
  pathChars: 4_096,
  commandChars: 8_000,
  /** What of one file comes from a computer, and goes to it. */
  readBytes: 25 * 1024 * 1024,
  writeBytes: 10 * 1024 * 1024,
  /** So long a command may run, and so long a question at the computer waits for its person. */
  runSeconds: 600,
  askSeconds: 300,
} as const

/** Whoever said nothing on the line for so long is not there. */
export const COMPUTER_LINE_SILENT_MS = 40_000

export const COMPUTER_SYSTEMS = ['windows', 'macos', 'linux'] as const
export type ComputerSystem = (typeof COMPUTER_SYSTEMS)[number]

/** Why a computer lets the cloud use nothing any more: its person, the time, the rules of the organisation or the operator, or the person left or is signed out. */
export const COMPUTER_ENDS = ['person', 'time', 'rules', 'left'] as const
/** How far an organisation lets the chats of its people go on their own computers. Each one holds the ones before it. */
export const COMPUTER_REACHES = ['off', 'read', 'write', 'commands'] as const
export type ComputerReach = (typeof COMPUTER_REACHES)[number]
/** Without a word of an administrator nobody shares a folder. */
export const COMPUTER_REACH: ComputerReach = 'off'
export const reachHolds = (reach: ComputerReach, wanted: ComputerReach): boolean => COMPUTER_REACHES.indexOf(reach) >= COMPUTER_REACHES.indexOf(wanted)

/** What a computer is called: one line, as its person knows it. */
export const ComputerName = z
  .string()
  .trim()
  .min(1)
  .max(COMPUTER_LIMITS.nameChars)
  .regex(/^[^\u0000-\u001f\u007f]*$/, { message: 'must be one line' })
  .refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })

export const Computer = z.strictObject({
  id: Id,
  name: z.string(),
  system: z.enum(COMPUTER_SYSTEMS),
  /** The computer is on, and its app holds the line. */
  isThere: z.boolean(),
  mayWrite: z.boolean(),
  mayRun: z.boolean(),
  until: Timestamp,
  sharedAt: Timestamp,
  /** When a chat used it last. */
  usedAt: Timestamp.nullable(),
})
export type Computer = z.infer<typeof Computer>

export const ComputerList = z.strictObject({ computers: z.array(Computer), reach: z.enum(COMPUTER_REACHES), /** Whether this person may change the rules. */ mayChangeRules: z.boolean() })
export type ComputerList = z.infer<typeof ComputerList>

export const ShareComputerRequest = z.strictObject({
  /** Made on the computer once, so that the same computer is one entry. */
  deviceId: Id,
  name: ComputerName,
  system: z.enum(COMPUTER_SYSTEMS),
  mayWrite: z.boolean(),
  mayRun: z.boolean(),
  /** For so many hours from now on. */
  hours: z.number().positive().max(COMPUTER_LIMITS.hours),
})
export type ShareComputerRequest = z.infer<typeof ShareComputerRequest>

export const ShareComputerResponse = z.strictObject({
  computer: Computer,
  /** Opens the line of this share, and nothing else. It is shown here once. */
  secret: z.string().min(40).max(100),
})
export type ShareComputerResponse = z.infer<typeof ShareComputerResponse>

export const ComputerRules = z.strictObject({ reach: z.enum(COMPUTER_REACHES) })
export type ComputerRules = z.infer<typeof ComputerRules>
export const SaveComputerRulesRequest = ComputerRules.extend({ /** The one that was read; with another one there nothing is saved. */ revision: z.number().int().min(0).optional() })
export type SaveComputerRulesRequest = z.infer<typeof SaveComputerRulesRequest>
export const ComputerRulesResponse = z.strictObject({
  rules: ComputerRules,
  revision: z.number().int(),
  /** Computers that let the cloud use a folder now. */
  sharing: z.number().int().min(0),
})
export type ComputerRulesResponse = z.infer<typeof ComputerRulesResponse>

const OrgParams = z.strictObject({ orgId: Id })
const ComputerParams = z.strictObject({ orgId: Id, computerId: Id })
const RULES = { auth: 'session', scope: 'org' } as const

export const COMPUTER_ROUTES = {
  'computers.list': defineRoute({
    id: 'computers.list', method: 'GET', path: '/api/v1/orgs/:orgId/computers', params: OrgParams, response: ComputerList, auth: 'session_or_token', scope: 'org', scopes: ['workspaces:read', 'workspaces:connect'],
  }),
  /** For a program on the computer: a page of the browser has no folder to give. */
  'computers.share': defineRoute({
    id: 'computers.share', method: 'POST', path: '/api/v1/orgs/:orgId/computers', params: OrgParams, body: ShareComputerRequest, response: ShareComputerResponse, auth: 'session_or_token', scope: 'org', scopes: ['workspaces:write', 'workspaces:connect'],
  }),
  /** Asked again it answers the same. */
  'computers.stop': defineRoute({
    id: 'computers.stop', method: 'DELETE', path: '/api/v1/orgs/:orgId/computers/:computerId', params: ComputerParams, response: z.strictObject({ stopped: z.literal(true) }),
    auth: 'session_or_token', scope: 'org', scopes: ['workspaces:write', 'workspaces:connect'],
    idempotency: 'supported',
  }),
  'computers.rules': defineRoute({ id: 'computers.rules', method: 'GET', path: '/api/v1/orgs/:orgId/computer-rules', params: OrgParams, response: ComputerRulesResponse, ...RULES }),
  'computers.saveRules': defineRoute({
    id: 'computers.saveRules', method: 'PUT', path: '/api/v1/orgs/:orgId/computer-rules', params: OrgParams, body: SaveComputerRulesRequest, response: ComputerRulesResponse, ...RULES,
    idempotency: 'supported',
  }),
} as const

export const shareEnds = (at: Date, hours: number): Date => new Date(at.getTime() + hours * HOUR_MS)

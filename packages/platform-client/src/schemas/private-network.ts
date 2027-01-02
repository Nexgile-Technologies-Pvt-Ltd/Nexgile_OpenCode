/**
 * MCH-12 (#2337): the systems inside an organisation's own network that programs in its workspaces reach through a relay
 * (docs/cloud/inner-systems.md). What there is says the relay's own file (`RelaySystem` in relay.ts); which workspaces and
 * repositories each one is open for says an administrator here, and until then it is closed for all.
 *
 * GET /api/v1/orgs/:orgId/network/systems                    network.systems.list   what the relays offer, a page at a time
 * PUT /api/v1/orgs/:orgId/network/systems/:systemId/access   network.systems.setAccess   for whom one of them is open
 * GET /api/v1/orgs/:orgId/network/systems/:systemId/uses     network.systems.uses   who used it, how much and when
 *
 * All three are for Owners and Admins, signed in: as the list of allowed hosts beside them, no API token reaches them. The addresses of the
 * systems, and that there are any, are nothing that others see here.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, NAME_CURSOR_CHARS, Timestamp } from './common.ts'
import { RELAY_LIMITS, RELAY_SYSTEM_KINDS } from './relay.ts'

export const NETWORK_LIMITS = {
  /** Workspaces, repositories, and sets of rules, that one system is open for. */
  openings: 200,
  searchChars: 200,
  /** The use of so many days is summed up in the list. */
  usedDays: 7,
  /** The record of who used what is kept for so many days. */
  usesKeptDays: 90,
} as const

/**
 * `connected`: it asked for work a moment ago. `away`: it did before. `unpaired`: no program was ever paired, or a new code is waiting for
 * one. `outdated`: its version is not served any more. `old`: it works, and is of a version that knows no systems.
 */
export const NETWORK_RELAY_STATES = ['connected', 'away', 'unpaired', 'outdated', 'old'] as const
export const NetworkRelay = z.strictObject({
  /** The id of its connection. */
  id: Id,
  name: z.string().max(200),
  state: z.enum(NETWORK_RELAY_STATES),
  lastSeenAt: Timestamp.nullable(),
  /** How many systems its file names. */
  systems: z.number().int().min(0),
})
export type NetworkRelay = z.infer<typeof NetworkRelay>

const Named = z.strictObject({ id: Id, name: z.string().max(200) })
const Person = Named

export const OPEN_FOR = ['nobody', 'all', 'some'] as const
export type OpenFor = (typeof OPEN_FOR)[number]
export const NetworkSystemAccess = z.strictObject({
  openFor: z.enum(OPEN_FOR),
  workspaces: z.array(z.strictObject({ id: Id, name: z.string().max(200) })).max(NETWORK_LIMITS.openings),
  /** Open for each workspace that has one of these. */
  repositories: z.array(z.strictObject({ id: Id, name: z.string().max(600) })).max(NETWORK_LIMITS.openings),
  /** Open for each workspace that has one of these sets of rules (rule-sets.ts), itself or through a repository. A set of a group, a task, an automation or a door opens nothing. */
  ruleSets: z.array(Named).max(NETWORK_LIMITS.openings),
  /** The relay's file changed its address, its names or its port after it was opened: it is closed until somebody opens it again. */
  changed: z.boolean(),
  by: Person.nullable(),
  at: Timestamp.nullable(),
})
export type NetworkSystemAccess = z.infer<typeof NetworkSystemAccess>

export const NetworkSystem = z.strictObject({
  id: Id,
  /** The relay that offers it: one of `relays`. */
  relayId: Id,
  kind: z.enum(RELAY_SYSTEM_KINDS),
  name: z.string().max(200),
  address: z.string().max(500),
  /** The names that programs use. */
  hosts: z.array(z.string().max(253)).max(RELAY_LIMITS.systemNames),
  port: z.number().int(),
  readsOnly: z.boolean(),
  limited: z.boolean(),
  signsIn: z.boolean(),
  /** What the relay found when it looked at it last (relay.ts), or `gone`: its file does not name it any more, or `name_taken`: a name of it is one that a workspace needs for Nexgile itself or for its AI model. */
  problem: z.string().max(60).nullable(),
  access: NetworkSystemAccess,
  /** Connections to a database that chats ask through it (data-connections.ts). Whoever connected one opened the system for it, whatever `access` says. */
  databases: z.array(Named).max(1000),
  /** In the last `NETWORK_LIMITS.usedDays` days. */
  used: z.strictObject({ connections: z.number().int(), requests: z.number().int(), bytes: z.number().int() }),
  /** Goes up with each change, here and in the relay's file. */
  version: z.number().int().min(1),
})
export type NetworkSystem = z.infer<typeof NetworkSystem>

export const NetworkSystemList = z.strictObject({
  relays: z.array(NetworkRelay).max(1000),
  items: z.array(NetworkSystem).max(100),
  nextCursor: z.string().max(NAME_CURSOR_CHARS).nullable(),
  /** How many match in all. */
  total: z.number().int().min(0),
})
export type NetworkSystemList = z.infer<typeof NetworkSystemList>

const OrgParams = z.strictObject({ orgId: Id })
const SystemParams = OrgParams.extend({ systemId: Id })
const Ids = z.array(Id).max(NETWORK_LIMITS.openings).default([])

export const SetSystemAccessBody = z
  .strictObject({
    openFor: z.enum(OPEN_FOR),
    /** With `some`: at least one workspace, repository or set of rules. */
    workspaceIds: Ids,
    repositoryIds: Ids,
    ruleSetIds: Ids,
    /** The `version` of the system that the person looked at; another one by now: 409 `conflict` with the system of now. */
    version: z.number().int().min(1),
  })
  .superRefine((body, ctx) => {
    const named = body.workspaceIds.length + body.repositoryIds.length + body.ruleSetIds.length
    if (body.openFor === 'some' && named === 0) ctx.addIssue({ code: 'custom', path: ['workspaceIds'], message: 'name at least one workspace, repository or set of rules' })
    if (body.openFor !== 'some' && named > 0) ctx.addIssue({ code: 'custom', path: ['openFor'], message: 'must be "some" when workspaces, repositories or sets of rules are named' })
  })
export type SetSystemAccessBody = z.infer<typeof SetSystemAccessBody>

/** What one person, a workspace by itself, or a database that chats ask, did with a system in one hour. */
export const NetworkSystemUse = z.strictObject({
  /** The begin of the hour. */
  hour: Timestamp,
  firstAt: Timestamp,
  lastAt: Timestamp,
  /** One of the two: a program in this workspace, or Nexgile itself, which asked this database for the chats. */
  workspace: Named.nullable(),
  database: Named.nullable(),
  /** Null: nobody, such as a task on a schedule; or a person whose account is gone. */
  person: Person.nullable(),
  connections: z.number().int(),
  requests: z.number().int(),
  /** Connections that were turned down: it was not open for the workspace, or there were too many at once. */
  refused: z.number().int(),
  bytesUp: z.number().int(),
  bytesDown: z.number().int(),
})
export type NetworkSystemUse = z.infer<typeof NetworkSystemUse>

const PageOf = z.strictObject({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().min(1).max(NAME_CURSOR_CHARS).optional(),
})

export const NETWORK_ROUTES = {
  'network.systems.list': defineRoute({
    id: 'network.systems.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/network/systems',
    params: OrgParams,
    /** `q`: a part of a name, a host or an address. */
    query: PageOf.extend({ q: z.string().trim().max(NETWORK_LIMITS.searchChars).optional() }),
    response: NetworkSystemList,
    auth: 'session',
    scope: 'org',
  }),
  'network.systems.setAccess': defineRoute({
    id: 'network.systems.setAccess',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/network/systems/:systemId/access',
    params: SystemParams,
    body: SetSystemAccessBody,
    response: z.strictObject({ system: NetworkSystem }),
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  'network.systems.uses': defineRoute({
    id: 'network.systems.uses',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/network/systems/:systemId/uses',
    params: SystemParams,
    query: PageOf,
    response: z.strictObject({ items: z.array(NetworkSystemUse).max(100), nextCursor: z.string().max(NAME_CURSOR_CHARS).nullable() }),
    auth: 'session',
    scope: 'org',
  }),
} as const

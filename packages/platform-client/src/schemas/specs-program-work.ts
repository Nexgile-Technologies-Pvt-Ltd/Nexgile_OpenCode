/**
 * What a program changed in a project without a person's press, and taking it back in one step (#1865, "an agent changed forty things, and
 * the team wants yesterday back"; apps/platform-api/src/specs/work-items/program-work.ts, docs/specs/work-items.md).
 *
 * A coding agent (`mcp`), an automation, a script with an API token (`api`) or an agent (`agent`) writes work items for a person. What it
 * wrote without a longer pause is one piece of work. It is named by any line of the project's history that is about one of its changes:
 *
 * GET  /api/v1/orgs/:orgId/spec-projects/:projectId/program-work/:entryId              specs.programWork.get        specs.workItem.write
 * POST /api/v1/orgs/:orgId/spec-projects/:projectId/program-work/:entryId/take-back    specs.programWork.takeBack   specs.workItem.write
 *
 * `get` says beforehand what would go back and what would stay; `takeBack` does it and says the same of what it did. What somebody or
 * something else changed or used since is never taken back with it.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { WORK_ITEM_FIELDS } from './specs-work-items.ts'

/** The programs whose work can be taken back. */
export const PROGRAM_WORK_SOURCES = ['agent', 'automation', 'mcp', 'api'] as const
export type ProgramWorkSource = (typeof PROGRAM_WORK_SOURCES)[number]

export const PROGRAM_WORK_LIMITS = {
  /** Work items of one press, the newest changes first; the next press has the ones before. */
  items: 200,
  /** A longer pause than this ends a piece of work. */
  pauseMinutes: 30,
  /** The most that is looked at before and after the line. */
  hours: 24,
  /** How long a piece of work can be taken back. */
  days: 30,
} as const

/** Why something stays: somebody changed or used it since, what it was is gone or was not kept, or another place sets it (tasks.md, a ticket). */
export const PROGRAM_WORK_REASONS = ['used', 'gone', 'elsewhere'] as const
export type ProgramWorkReason = (typeof PROGRAM_WORK_REASONS)[number]

export const ProgramWorkItem = z.strictObject({
  id: Id,
  key: z.string().max(40),
  title: z.string().max(500),
  /** The program made it: it is deleted, or canceled where its spec's tasks document or another person's work needs it to stay readable. Absent: it was there before. */
  made: z.enum(['deleted', 'canceled', 'stays']).optional(),
  /** The fields that have again what they had. */
  back: z.array(z.enum(WORK_ITEM_FIELDS)).max(WORK_ITEM_FIELDS.length),
  /** The fields that stay as they are. */
  stays: z.array(z.enum(WORK_ITEM_FIELDS)).max(WORK_ITEM_FIELDS.length),
  /** Why something of it stays; absent when nothing does. */
  reason: z.enum(PROGRAM_WORK_REASONS).optional(),
})
export type ProgramWorkItem = z.infer<typeof ProgramWorkItem>

export const ProgramWork = z.strictObject({
  source: z.enum(PROGRAM_WORK_SOURCES),
  /** How the coding agent, the token or the automation calls itself. */
  programName: z.string().max(300).nullable(),
  /** Whom it worked for; null once their account is gone. */
  userId: Id.nullable(),
  userName: z.string().max(200).nullable(),
  /** When its first and its last change was made. */
  from: Timestamp,
  until: Timestamp,
  /** What goes back and what stays, by key. What has already what it had is not here. */
  items: z.array(ProgramWorkItem).max(PROGRAM_WORK_LIMITS.items),
  /** It changed more items than one press takes. */
  more: z.boolean(),
})
export type ProgramWork = z.infer<typeof ProgramWork>

export const TakeBackProgramWorkBody = z.strictObject({
  /** `until` of what the person saw: what the program did later is not taken back with it. */
  until: Timestamp,
})
export type TakeBackProgramWorkBody = z.infer<typeof TakeBackProgramWorkBody>

const EntryParams = z.strictObject({ orgId: Id, projectId: Id, entryId: z.string().regex(/^[1-9][0-9]{0,17}$/) })

const BASE = '/api/v1/orgs/:orgId/spec-projects/:projectId/program-work/:entryId'

export const SPECS_PROGRAM_WORK_ROUTES = {
  'specs.programWork.get': defineRoute({
    id: 'specs.programWork.get',
    method: 'GET',
    path: BASE,
    params: EntryParams,
    response: ProgramWork,
    auth: 'session',
    scope: 'org',
    errors: ['not_found', 'conflict'],
  }),
  'specs.programWork.takeBack': defineRoute({
    id: 'specs.programWork.takeBack',
    method: 'POST',
    path: `${BASE}/take-back`,
    params: EntryParams,
    body: TakeBackProgramWorkBody,
    response: ProgramWork,
    auth: 'session',
    scope: 'org',
    idempotent: true,
    errors: ['not_found', 'conflict'],
  }),
}

/**
 * Environments and the workspaces that start from them (MCH-4, docs/cloud/environments.md). Behind `cloud.environments`.
 *
 * GET  /api/v1/orgs/:orgId/environment-choice                              environments.choice           environment.read
 * GET  /api/v1/orgs/:orgId/environments/:environmentId/workspaces          environments.workspaces.list  environment.read, each workspace by its access
 * GET  /api/v1/orgs/:orgId/workspaces/:workspaceId/environment             environments.ofWorkspace      environment.read and access to the workspace
 * POST /api/v1/orgs/:orgId/workspaces/:workspaceId/start-fresh             environments.startFresh       workspace.create, the workspace's owner
 *
 * A workspace never changes to another build. "Start fresh" makes a second one beside it, with the same settings, and leaves the old one as it is.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, PageQuery, Timestamp } from './common.ts'
import { ENVIRONMENTS_LIMITS, EnvironmentBuildView, EnvironmentPerson, EnvironmentRepository } from './environments.ts'
import { WORKSPACE_REPOSITORIES_MAX, WORKSPACE_STATES, WorkspaceAnswer, WorkspaceName } from './workspaces.ts'

/** What a workspace starts from, or could. */
const EnvironmentInShort = z.strictObject({
  id: Id,
  name: z.string().max(ENVIRONMENTS_LIMITS.nameChars).nullable(),
  repositories: z.array(EnvironmentRepository).max(ENVIRONMENTS_LIMITS.repositories),
  folder: z.string().max(ENVIRONMENTS_LIMITS.folderChars),
})
export type EnvironmentInShort = z.infer<typeof EnvironmentInShort>
const EnvironmentVersion = EnvironmentInShort.extend({
  build: EnvironmentBuildView,
  /** Somebody chose this version for new workspaces, so it may not be the newest. */
  pinned: z.boolean(),
})
export type EnvironmentVersion = z.infer<typeof EnvironmentVersion>

/** From what a new workspace of these repositories would start now. It is decided when the workspace gets its disk, so another version can come in between. */
export const EnvironmentChoice = z.strictObject({
  /** Null: it starts from our image, and clones. */
  environment: EnvironmentVersion.nullable(),
  /** The chosen repositories that the version does not have: they are cloned at the start. */
  cloned: z.array(Id).max(WORKSPACE_REPOSITORIES_MAX),
  /** An environment of these repositories from which nothing can start yet. `building`: a build of it runs. */
  coming: EnvironmentInShort.extend({ building: z.boolean() }).nullable(),
})
export type EnvironmentChoice = z.infer<typeof EnvironmentChoice>

const Count = z.number().int().min(0)
export const WorkspaceEnvironment = z.strictObject({
  /** Null: it began without one. `gone`: the environment was deleted since. */
  began: EnvironmentVersion.extend({ gone: z.boolean() }).nullable(),
  /** From what a new workspace of the same repositories would start now, when that is newer. */
  newer: EnvironmentVersion.nullable(),
  /** The person may make a new workspace of it: its owner, who may make workspaces. */
  mayStartFresh: z.boolean(),
  /** What the new one takes along besides the repositories and the settings, and what it cannot; null for who may not start fresh. */
  fresh: z
    .strictObject({
      people: Count,
      secrets: Count,
      skills: Count,
      ruleSets: Count,
      /** AI connections that an administrator opened for the old workspace and not for all: the new one has to be named there too. */
      connections: Count,
      /** Repositories that are not connected any more. */
      removed: Count,
    })
    .nullable(),
})
export type WorkspaceEnvironment = z.infer<typeof WorkspaceEnvironment>

export const StartFreshBody = z.strictObject({ name: WorkspaceName })
export type StartFreshBody = z.input<typeof StartFreshBody>

export const EnvironmentWorkspaces = z.strictObject({
  items: z
    .array(
      z.strictObject({
        id: Id,
        name: z.string().max(400),
        state: z.enum(WORKSPACE_STATES),
        owner: EnvironmentPerson.nullable(),
        /** The version that it began with. */
        number: z.number().int(),
        createdAt: Timestamp,
        lastActiveAt: Timestamp.nullable(),
        /** The person has a place in it, so there is something to open. */
        mayOpen: z.boolean(),
      }),
    )
    .max(100),
  nextCursor: z.string().min(1).max(512).nullable(),
  /** Workspaces of other people, which the person does not see. */
  others: Count,
})
export type EnvironmentWorkspaces = z.infer<typeof EnvironmentWorkspaces>

const ChoiceQuery = z.strictObject({
  /** Ids with commas between them. */
  repositoryIds: z
    .string()
    .max(WORKSPACE_REPOSITORIES_MAX * 37)
    .transform((ids) => (ids === '' ? [] : ids.split(',')))
    .pipe(z.array(Id).max(WORKSPACE_REPOSITORIES_MAX)),
})

const WorkspaceParams = z.strictObject({ orgId: Id, workspaceId: Id })
const base = { auth: 'session_or_token', scope: 'org' } as const
const OF_WORKSPACE = '/api/v1/orgs/:orgId/workspaces/:workspaceId'

export const ENVIRONMENT_WORKSPACE_ROUTES = {
  'environments.choice': defineRoute({
    id: 'environments.choice', method: 'GET', path: '/api/v1/orgs/:orgId/environment-choice', params: z.strictObject({ orgId: Id }), query: ChoiceQuery, response: EnvironmentChoice, scopes: ['workspaces:read'], ...base,
  }),
  'environments.workspaces.list': defineRoute({
    id: 'environments.workspaces.list', method: 'GET', path: '/api/v1/orgs/:orgId/environments/:environmentId/workspaces', params: z.strictObject({ orgId: Id, environmentId: Id }), query: PageQuery,
    response: EnvironmentWorkspaces, scopes: ['workspaces:read'], ...base,
  }),
  'environments.ofWorkspace': defineRoute({
    id: 'environments.ofWorkspace', method: 'GET', path: `${OF_WORKSPACE}/environment`, params: WorkspaceParams, response: WorkspaceEnvironment, scopes: ['workspaces:read'], ...base,
  }),
  'environments.startFresh': defineRoute({
    id: 'environments.startFresh', method: 'POST', path: `${OF_WORKSPACE}/start-fresh`, params: WorkspaceParams, body: StartFreshBody, response: WorkspaceAnswer, status: 201, idempotency: 'supported',
    scopes: ['workspaces:write'], ...base,
  }),
} as const

/**
 * Docker and system packages in the workspaces of an organisation (MCH-5, docs/cloud/docker-in-a-workspace.md). Behind `cloud.containers`.
 *
 * GET /api/v1/orgs/:orgId/settings/containers              orgs.containers.get  org.read
 * PUT /api/v1/orgs/:orgId/settings/containers              orgs.containers.set  org.update (owner, admin); audited `org.containers_changed`
 * GET /api/v1/orgs/:orgId/usage/containers?period          usage.containers     usage.read; what each workspace used
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id } from './common.ts'

export const CONTAINERS_FLAG = 'cloud.containers'

/** What an organisation can choose, held equal to `CONTAINERS_LIMITS` of `@nexgile/shared/protocol` by a test of platform-api. */
export const ORG_CONTAINERS_LIMITS = {
  memoryMb: { least: 512, usual: 2048, most: 16_384 },
  diskGb: { least: 2, usual: 8, most: 200 },
} as const

const MemoryMb = z.number().int().min(ORG_CONTAINERS_LIMITS.memoryMb.least).max(ORG_CONTAINERS_LIMITS.memoryMb.most)
const DiskGb = z.number().int().min(ORG_CONTAINERS_LIMITS.diskGb.least).max(ORG_CONTAINERS_LIMITS.diskGb.most)

/** What the workspaces said of the machines they run on, in the last 30 days. */
export const ContainersPlaces = z.strictObject({
  works: z.number().int().min(0),
  cannot: z.number().int().min(0),
  /** Why not, as the workspace said last; null: none said that it cannot. */
  reason: z.string().max(500).nullable(),
})
export type ContainersPlaces = z.infer<typeof ContainersPlaces>

export const OrgContainers = z.strictObject({
  isOn: z.boolean(),
  memoryMb: MemoryMb,
  diskGb: DiskGb,
  /** For `orgs.containers.set`; 0 until somebody changes it. */
  version: z.number().int().min(0),
  places: ContainersPlaces,
})
export type OrgContainers = z.infer<typeof OrgContainers>

export const SetOrgContainersBody = z.strictObject({ isOn: z.boolean(), memoryMb: MemoryMb, diskGb: DiskGb, version: z.number().int().min(0) })
export type SetOrgContainersBody = z.infer<typeof SetOrgContainersBody>

/** The most workspaces that an answer names; `more` says how many there are beside them. */
export const USAGE_CONTAINERS_MAX = 100

const Bytes = z.number().int().min(0)
const Day = z.iso.date()

/** What Docker and the system packages of each workspace used in the period, the one whose Docker ran longest first. The machines of its threads count to a workspace. */
export const UsageContainers = z.strictObject({
  period: z.strictObject({ start: Day, end: Day }),
  items: z
    .array(
      z.strictObject({
        workspaceId: Id,
        workspaceName: z.string().max(200),
        isGone: z.boolean(),
        /** How long Docker ran. */
        seconds: z.number().int().min(0),
        /** The most that Docker with its containers used of the memory at once. */
        memoryBytes: Bytes,
        /** The most that images, containers and volumes took of the disk. */
        diskBytes: Bytes,
        packages: z.number().int().min(0),
        packagesBytes: Bytes,
      }),
    )
    .max(USAGE_CONTAINERS_MAX),
  more: z.number().int().min(0),
  /** Of all, those that are not named too. */
  total: z.strictObject({ workspaces: z.number().int().min(0), seconds: z.number().int().min(0) }),
})
export type UsageContainers = z.infer<typeof UsageContainers>

const OrgParams = z.strictObject({ orgId: Id })
const SETTINGS = '/api/v1/orgs/:orgId/settings/containers'

export const CONTAINERS_ROUTES = {
  'orgs.containers.get': defineRoute({ id: 'orgs.containers.get', method: 'GET', path: SETTINGS, params: OrgParams, response: OrgContainers, auth: 'session', scope: 'org' }),
  'orgs.containers.set': defineRoute({ id: 'orgs.containers.set', method: 'PUT', path: SETTINGS, params: OrgParams, body: SetOrgContainersBody, response: OrgContainers, auth: 'session', scope: 'org', idempotency: 'supported' }),
  'usage.containers': defineRoute({
    id: 'usage.containers', method: 'GET', path: '/api/v1/orgs/:orgId/usage/containers', params: OrgParams, query: z.strictObject({ period: z.enum(['current', 'previous']).optional() }), response: UsageContainers,
    auth: 'session_or_token', scope: 'org', scopes: ['usage:read'],
  }),
} as const

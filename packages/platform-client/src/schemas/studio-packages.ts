/**
 * Which flows and agents the projects of an organisation offer to each other (FLW-5, docs/agents/other-packages.md), behind the switch
 * `studio.gaps.flw`: what somebody can choose in a step that calls another project. It comes from the signed releases of Studio, as they were when they
 * were signed. A project that is shut to the person is not there, and nothing says so.
 *
 * Under /api/v1/orgs/:orgId/studio/packages, both with the right studio.project.view:
 *
 * GET    /          studio.packages.list   the packages with a release, and what the newest one offers to `caller`
 * GET    /:name     studio.packages.get    the releases of one package, with what each of them offers to `caller`
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { studioRead } from './studio-rights.ts'

export const STUDIO_PACKAGES_LIMITS = {
  /** Packages in one answer. */
  packages: 1_000,
  /** Releases of one package, the newest first. */
  releases: 50,
  /** Characters of everything that is offered in one answer. The first package, and the newest release of a package, are always there. */
  answer: 2_000_000,
} as const
const L = STUDIO_PACKAGES_LIMITS

/** The name of a package, as `agent-package.yaml` says it. */
const PackageName = z.string().regex(/^[a-z0-9][a-z0-9-]*$/).max(64)

export const StudioOffer = z.strictObject({
  kind: z.enum(['workflow', 'agent']),
  /** The name of the flow or of the agent in its package. */
  id: z.string(),
  title: z.string(),
  description: z.string().optional(),
  /** What goes into `expects` of the step or of the helper: read it with `ExpectsSchema` of `@nexgile/agent-spec/schema`. */
  expects: z.record(z.string(), z.unknown()),
})
export type StudioOffer = z.infer<typeof StudioOffer>

export const StudioOtherPackage = z.strictObject({
  name: z.string(),
  /** Of its project. */
  title: z.string(),
  projectId: Id,
  /** The unit that answers for the project (ORG-3). Null: the whole organisation, or a unit that the person does not see. */
  unit: z.string().nullable(),
  /** Of the newest release that offers something to `caller`, or else of the newest one. */
  version: z.string(),
  /** What that release offers. Empty: nothing. */
  offers: z.array(StudioOffer),
})
export type StudioOtherPackage = z.infer<typeof StudioOtherPackage>

export const StudioPackageList = z.strictObject({
  packages: z.array(StudioOtherPackage).max(L.packages),
  /** There are more, or more than fits into one answer. Those that offer something to `caller` come first. */
  more: z.boolean(),
})
export type StudioPackageList = z.infer<typeof StudioPackageList>

export const StudioPackageReleases = z.strictObject({
  name: z.string(),
  title: z.string(),
  projectId: Id,
  releases: z.array(z.strictObject({ version: z.string(), publishedAt: Timestamp, offers: z.array(StudioOffer) })).max(L.releases),
})
export type StudioPackageReleases = z.infer<typeof StudioPackageReleases>

const PACKAGES = '/api/v1/orgs/:orgId/studio/packages'
/** `caller`: the package that wants to use another one. */
const query = z.strictObject({ caller: PackageName })

export const STUDIO_PACKAGES_ROUTES = {
  'studio.packages.list': defineRoute({ ...studioRead, id: 'studio.packages.list', method: 'GET', path: PACKAGES, params: z.strictObject({ orgId: Id }), query, response: StudioPackageList }),
  'studio.packages.get': defineRoute({ ...studioRead, id: 'studio.packages.get', method: 'GET', path: `${PACKAGES}/:name`, params: z.strictObject({ orgId: Id, name: PackageName }), query, response: StudioPackageReleases }),
} as const

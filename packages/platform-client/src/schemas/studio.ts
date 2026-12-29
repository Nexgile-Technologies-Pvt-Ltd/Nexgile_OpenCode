/**
 * Studio (STU-1): the place where teams of business agents are built (docs/adr/0033-studio-runtime-and-adk.md). Every
 * route id starts with `studio.`, so the flag `studio.enabled` gates all of them: 403 `feature_disabled` while it is off.
 *
 * GET /api/v1/orgs/:orgId/studio    studio.home.get    studio.project.view (session)
 *
 * What a role may do is in `ROLE_ACTIONS` (schemas/roles.ts). One rule depends on the person and not on the role: who
 * edited a version does not approve its release, so a release needs a second person. `releaseApproval` says whether the
 * organisation has one.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id } from './common.ts'
import { studioRead } from './studio-rights.ts'

/** What a person may do in Studio, sorted. Owners and Admins all of it; Editors create, view and edit; Viewers view. */
export const STUDIO_ACTIONS = [
  'studio.entry.approve',
  'studio.git.manage',
  'studio.package.edit',
  'studio.project.create',
  'studio.project.view',
  'studio.release.approve',
  'studio.runtime.manage',
  'studio.skill.approve',
  'studio.store.approve',
] as const
export type StudioAction = (typeof STUDIO_ACTIONS)[number]

/**
 * Whether a release can get the approval of a second person here:
 * - `possible`: at least two people may approve one, so whoever edited a version, somebody else can;
 * - `one_approver`: one person may, and what this person edits nobody can approve;
 * - `personal_space`: nobody but its owner is there, so nothing can be released.
 */
export const STUDIO_RELEASE_APPROVALS = ['possible', 'one_approver', 'personal_space'] as const
export type StudioReleaseApproval = (typeof STUDIO_RELEASE_APPROVALS)[number]

export const StudioHome = z.strictObject({
  /** What the caller may do here, in the order of `STUDIO_ACTIONS`. */
  actions: z.array(z.enum(STUDIO_ACTIONS)).max(STUDIO_ACTIONS.length),
  releaseApproval: z.enum(STUDIO_RELEASE_APPROVALS),
})
export type StudioHome = z.infer<typeof StudioHome>

/** Who edited a version does not approve its release, whatever their role. The ids are compared without case. */
export function mayApproveReleaseOf(editors: Iterable<string>, userId: string): boolean {
  const me = userId.toLowerCase()
  for (const editor of editors) if (editor.toLowerCase() === me) return false
  return true
}

export const STUDIO_ROUTES = {
  'studio.home.get': defineRoute({
    id: 'studio.home.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/studio',
    params: z.strictObject({ orgId: Id }),
    response: StudioHome,
    ...studioRead,
  }),
} as const

/**
 * The organisations that have the signed-in person as a guest (SGN-2). A file of its own, because the shell of the web app
 * asks this before a page shows, and everything else about guests (`guests.ts`) brings the schemas of approvals and
 * signatures with it: together they were a good part of the first JavaScript of every page (WEB-12's budget).
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id } from './common.ts'

/** What a guest may do in a whole project (SGN-10), highest first. Its Owners and Admins are members, always. */
export const GUEST_PROJECT_ROLES = ['editor', 'commenter', 'viewer'] as const
export type GuestProjectRole = (typeof GUEST_PROJECT_ROLES)[number]

export const GuestOrgs = z.strictObject({ items: z.array(z.strictObject({ orgId: Id, slug: z.string().max(100), name: z.string().max(200), /** As `formerSlugs` of a membership. */ formerSlugs: z.array(z.string().max(100)).max(20).optional(), /** SGN-10: the projects they have a role on, by name. */ projects: z.array(z.strictObject({ id: Id, key: z.string().max(20), name: z.string().max(200), role: z.enum(GUEST_PROJECT_ROLES), endsOn: z.iso.date(), /** RPL-9: the day on which its system was switched off; absent for every other project. */ switchedOffOn: z.iso.date().optional() })).max(100).optional() })).max(100) })
export type GuestOrgs = z.infer<typeof GuestOrgs>

/** Among `GUEST_ROUTES` too. */
export const GUEST_ORGS_ROUTES = {
  'guest.orgs': defineRoute({ id: 'guest.orgs', method: 'GET', path: '/api/v1/me/guest-orgs', response: GuestOrgs, auth: 'session', scope: 'user' }),
} as const

/**
 * PRQ-6: how people sign in at the Git servers of an organisation that are not GitHub, so that commits and pull requests carry
 * their name there (docs/security/person-git-tokens.md). GitHub's App does that by itself; at a GitLab, an Azure DevOps organisation
 * or a Bitbucket an Owner or Admin registers an application once and enters it here.
 *
 * GET    /api/v1/orgs/:orgId/git/sign-ins             git.signIns.list     git.installation.manage (owners, admins)
 * PUT    /api/v1/orgs/:orgId/git/sign-ins             git.signIns.save     git.installation.manage
 * DELETE /api/v1/orgs/:orgId/git/sign-ins/:signInId   git.signIns.remove   git.installation.manage
 * GET    /api/v1/git/people/callback                  git.peopleCallback   the person who started it
 *
 * The secret of an application goes in and never comes out. Before it is kept, the server is asked whether it knows the application.
 * With another application the accounts that people linked through the one before are unlinked: they work with that one only.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { EntraTenant } from './entra.ts'

export const GIT_SIGN_IN_PROVIDERS = ['gitlab', 'azure_devops', 'bitbucket'] as const
export type GitSignInProvider = (typeof GIT_SIGN_IN_PROVIDERS)[number]

/** Why an application is not kept, at `details[].reason` of 400 `validation_failed`: the server does not know it, or did not answer. */
export const GIT_SIGN_IN_PROBLEMS = ['app_refused', 'unreachable'] as const
export type GitSignInProblem = (typeof GIT_SIGN_IN_PROBLEMS)[number]

export const GitSignInServer = z.strictObject({
  provider: z.enum(GIT_SIGN_IN_PROVIDERS),
  baseUrl: z.url().max(500),
  /** Its name as people know it: `gitlab.com`, `dev.azure.com/contoso`. */
  host: z.string().max(500),
  /** Bitbucket has two products, which register an application in different ways. */
  product: z.enum(['cloud', 'data_center']).nullable(),
  /** Azure DevOps: the Microsoft Entra tenant that our own connection signs in at. */
  suggestedTenant: z.string().max(200).nullable(),
  /** The application, without its secret; null: nobody can sign in there yet. */
  app: z
    .strictObject({
      id: Id,
      clientId: z.string().max(300),
      tenant: z.string().max(200).nullable(),
      updatedAt: Timestamp,
      /** How many people have linked their account through it. */
      people: z.number().int().min(0),
    })
    .nullable(),
})
export type GitSignInServer = z.infer<typeof GitSignInServer>

export const GitSignIns = z.strictObject({
  /** The address that an application must know: the server sends people back to it. */
  callbackUrl: z.url().max(2048),
  servers: z.array(GitSignInServer).max(100),
})
export type GitSignIns = z.infer<typeof GitSignIns>

/** Printable characters without spaces, as each of the servers makes them. */
const Printable = z.string().trim().min(1).regex(/^[\x21-\x7e]+$/, 'printable characters without spaces')

export const SaveGitSignInBody = z.strictObject({
  baseUrl: z.url().max(500),
  clientId: Printable.max(300),
  /** Left out: the one that is kept stays, with the same application only. */
  clientSecret: Printable.max(1000).optional(),
  /** Azure DevOps only, and needed there. */
  tenant: EntraTenant.optional(),
})
export type SaveGitSignInBody = z.input<typeof SaveGitSignInBody>

/** Whatever a server puts beside these is not read: some name the scopes, the session or their issuer. */
export const GitPeopleCallbackQuery = z.object({
  code: z.string().min(1).max(8192).optional(),
  state: z.string().max(512).optional(),
  error: z.string().max(256).optional(),
})

export const GIT_SIGN_IN_ROUTES = {
  'git.signIns.list': defineRoute({
    id: 'git.signIns.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/git/sign-ins',
    params: z.strictObject({ orgId: Id }),
    response: GitSignIns,
    auth: 'session',
    scope: 'org',
  }),
  'git.signIns.save': defineRoute({
    id: 'git.signIns.save',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/git/sign-ins',
    params: z.strictObject({ orgId: Id }),
    body: SaveGitSignInBody,
    response: GitSignInServer,
    auth: 'session',
    scope: 'org',
  }),
  'git.signIns.remove': defineRoute({
    id: 'git.signIns.remove',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/git/sign-ins/:signInId',
    params: z.strictObject({ orgId: Id, signInId: Id }),
    response: z.undefined(),
    status: 204,
    auth: 'session',
    scope: 'org',
  }),
  'git.peopleCallback': defineRoute({
    id: 'git.peopleCallback',
    method: 'GET',
    path: '/api/v1/git/people/callback',
    query: GitPeopleCallbackQuery,
    response: { kind: 'redirect' },
    status: 302,
    auth: 'session',
    scope: 'user',
  }),
} as const

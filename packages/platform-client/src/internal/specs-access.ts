/**
 * CWK-1: what a Cowork workspace knows of Specs by itself, the runner's side (under PLT-15's rules for runner routes):
 *
 * POST /internal/v1/runner/specs-access   runner.specsAccess   the session token
 *
 * The workspace and its organisation come from the credential; the body names the person who works there. The answer
 * holds the projects that a repository of the workspace is connected to and that this person can open (in the workspace of
 * their own chats, which has no repository, all that they can open), and, when it is asked for (`call: true`), an access for the calls of the person's sessions: a token of at most 15 minutes for the
 * Specs MCP server, which the runner keeps in its own memory and never gives to a program of the workspace.
 *
 * `state` is `none` both for a workspace without a connected project and for one whose projects the person cannot open,
 * so that nobody learns of a project here. `off` says that it is switched off, by the operator or by the organisation.
 *
 * Answers accept extra fields, as every runner answer does. Browser-safe: zod only, no Node imports.
 */
import { z } from 'zod'

/** The part of the route after `/internal/v1/runner/`. */
export const SPECS_ACCESS_ROUTE = 'specs-access'

/** The most projects an answer names. */
export const SPECS_ACCESS_PROJECTS_MAX = 50

/** The longest life of the access, in seconds. */
export const SPECS_ACCESS_TTL_SECONDS = 15 * 60

export const RunnerSpecsAccessRequest = z.strictObject({
  /** Who works in the session: a member on the workspace's access list. */
  userId: z.uuid(),
  /** With an access for a call. Without it, only the projects (what the screen shows). */
  call: z.boolean().default(false),
})
export type RunnerSpecsAccessRequest = z.input<typeof RunnerSpecsAccessRequest>

export const RunnerSpecsProject = z.object({
  id: z.uuid(),
  key: z.string().min(1).max(20),
  name: z.string().min(1).max(200),
  /** The project's page as a path of the web app. A path, not an address: no answer to a runner holds an `http` URL but the access's own. */
  path: z.string().regex(/^\/o\/[^/?#\s]{1,100}\/specs\/[^/?#\s]{1,40}$/),
  /** The full names of the workspace's repositories that are connected to it. None in the workspace of a person's own chats. */
  repositories: z.array(z.string().max(300)).max(20),
})
export type RunnerSpecsProject = z.infer<typeof RunnerSpecsProject>

export const RunnerSpecsAccess = z.object({
  state: z.enum(['on', 'off', 'none']),
  /** Who switched it off: the operator's switch, or the organisation's own setting. Null unless `state` is `off`. */
  offBy: z.enum(['operator', 'organisation']).nullable(),
  projects: z.array(RunnerSpecsProject).max(SPECS_ACCESS_PROJECTS_MAX),
  /** The access for calls, when it was asked for and `state` is `on`. */
  access: z
    .object({
      /** Where the Specs MCP server answers. */
      url: z.url().max(2048),
      token: z.string().min(20).max(200),
      expiresAt: z.iso.datetime(),
    })
    .nullable(),
})
export type RunnerSpecsAccess = z.infer<typeof RunnerSpecsAccess>

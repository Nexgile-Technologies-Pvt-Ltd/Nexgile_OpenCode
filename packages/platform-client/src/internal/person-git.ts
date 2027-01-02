/**
 * PRQ-6: commits and pull requests in the name of the person who works in a session, the runner's side (under PLT-15's rules for
 * runner routes):
 *
 * POST /internal/v1/runner/person-git          runner.personGit          whose name counts here, and what is missing for it
 * POST /internal/v1/runner/person-git/push     runner.personGitPush      a short access for pushing to one repository
 * POST /internal/v1/runner/person-git/pull     runner.personGitPull      opens one pull request as the person
 * POST /internal/v1/runner/person-git/read     runner.personGitRead      a short access for fetching from one repository
 * POST /internal/v1/runner/person-git/bot      runner.personGitBot       the same for a push in our bot's name, once the people whose work it is were asked about (CTL-5)
 *
 * The workspace and its organisation come from the credential; the body names the person who works there, whom the platform
 * believes only while they are there. No answer holds what a person allowed at a Git server: the runner pushes through the
 * platform (`pushBase`), with an access that opens one repository there for some minutes, and asks it to open the pull request.
 * Of our bot's own access GitHub makes one that only reads; the other servers do not, so what they have is fetched through the
 * platform too (`readsHere`): a session that acts for a person then holds nothing that could push in the bot's name.
 *
 * Answers accept extra fields, as every runner answer does. Browser-safe: zod only, no Node imports.
 */
import { z } from 'zod'
import { BIDI_CONTROLS_MESSAGE, noBidiControls } from '../schemas/common.ts'
import { COMMIT_IDENTITIES } from '../schemas/git-identities.ts'
import { PULL_REQUEST_HOSTS } from '../schemas/git.ts'

/** The part of the routes after `/internal/v1/runner/`. */
export const PERSON_GIT_ROUTE = 'person-git'

/** The longest life of an access for pushing, in seconds. */
export const PERSON_PUSH_SECONDS = 10 * 60
/** What Git sends as the user name with it; it names nobody. */
export const PERSON_PUSH_USER = 'nexgile-person'

/**
 * Why nothing is done in the person's name at a server: they linked no account there; the server takes their access no more; its
 * organisation wants its own sign-in first; or people cannot sign in there from this organisation.
 */
export const PERSON_GIT_NEEDS = ['not_linked', 'ended', 'sso', 'no_sign_in'] as const
export type PersonGitNeed = (typeof PERSON_GIT_NEEDS)[number]

export const RunnerPersonGitRequest = z.strictObject({
  /** Who works in the session; null asks only what the organisation chose. */
  userId: z.uuid().nullable(),
})
export type RunnerPersonGitRequest = z.infer<typeof RunnerPersonGitRequest>

export const RunnerPersonGitServer = z.object({
  provider: z.enum(PULL_REQUEST_HOSTS),
  /** As a Git credential of this workspace names it (`GitCredential.host`). */
  host: z.string().min(1).max(261),
  /** The server as the runner reaches it, without a slash at its end; its repositories' addresses are below it. */
  baseUrl: z.url({ protocol: /^https?$/ }).max(2048).optional(),
  /** The workspace's repositories there. `cloneUrl`: as the runner reaches it. */
  repositories: z.array(z.object({ id: z.uuid(), fullName: z.string().min(1).max(512), cloneUrl: z.url({ protocol: /^https?$/ }).max(2048).optional() })).max(100),
  /** A session that acts for a person fetches from `<pushBase>/read/<id>.git`. */
  readsHere: z.boolean().optional(),
  /** CTL-5: our bot pushes there only what everybody whose work it is may push themselves, so its pushes go to `<pushBase>/<id>.git` too. */
  checksPushes: z.boolean().optional(),
  /** The name and address that this server shows for the person; null: none is known, or nobody was asked for. */
  person: z.object({ login: z.string().min(1).max(255), name: z.string().min(1).max(200), email: z.string().min(3).max(320) }).nullable(),
  /** Null: nothing is missing for what the organisation chose. */
  needs: z.enum(PERSON_GIT_NEEDS).nullable(),
})
export type RunnerPersonGitServer = z.infer<typeof RunnerPersonGitServer>

export const RunnerPersonGit = z.object({
  identity: z.enum(COMMIT_IDENTITIES),
  /** No pull request in another name than the person's (only with `person`). */
  required: z.boolean(),
  /** False: the person is not in this workspace now, so nothing is done in their name. */
  isHere: z.boolean(),
  /** Below it is each repository as `<id>.git` for pushes, and `read/<id>.git` for fetches, as the runner reaches it. */
  pushBase: z.url({ protocol: /^https?$/ }).max(2048),
  /** Where the person links their accounts, for a link in the chat. */
  accountsPage: z.url({ protocol: /^https?$/ }).max(2048),
  servers: z.array(RunnerPersonGitServer).max(20),
  /** `RunnerPersonPullRequest` may say `isByChat`. Left out by a platform that does not take it. */
  takesByChat: z.boolean().optional(),
})
export type RunnerPersonGit = z.infer<typeof RunnerPersonGit>

export const RunnerPersonPushRequest = z.strictObject({ userId: z.uuid(), repositoryId: z.uuid() })
export type RunnerPersonPushRequest = z.infer<typeof RunnerPersonPushRequest>

/** The most people whom one push is for. */
export const BOT_PUSH_PEOPLE_MAX = 20
/** `for`: everybody who wrote what the session works on; none: nobody known asked, and the owner of the workspace counts. */
export const RunnerBotPushRequest = z.strictObject({ repositoryId: z.uuid(), for: z.array(z.uuid()).max(BOT_PUSH_PEOPLE_MAX) })
export type RunnerBotPushRequest = z.infer<typeof RunnerBotPushRequest>

export const RunnerPersonReadRequest = z.strictObject({ repositoryId: z.uuid() })
export type RunnerPersonReadRequest = z.infer<typeof RunnerPersonReadRequest>

/** The access for a push, and in the same form the one for fetching. */
export const RunnerPersonPush = z.object({ username: z.string().min(1).max(100), token: z.string().min(20).max(2048), expiresAt: z.iso.datetime() })
export type RunnerPersonPush = z.infer<typeof RunnerPersonPush>

/** A name of a branch as Git takes one, and no option of a command. */
const Branch = z.string().min(1).max(255).regex(/^(?!-)[^\s~^:?*\\\u0000-\u001f\u007f]+$/)

export const RunnerPersonPullRequest = z.strictObject({
  userId: z.uuid(),
  repositoryId: z.uuid(),
  title: z.string().trim().min(1).max(256).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE }),
  body: z.string().max(65_536),
  head: Branch,
  base: Branch,
  draft: z.boolean().default(false),
  /** The agent of a chat opens it, and not the person with a button or in a shell of their own. */
  isByChat: z.boolean().optional(),
})
export type RunnerPersonPullRequest = z.input<typeof RunnerPersonPullRequest>

export const RunnerPersonPull = z.object({
  number: z.number().int().positive(),
  url: z.url().max(2048),
  /** GitHub's id of it for its GraphQL API, for a client that asked there. */
  nodeId: z.string().max(200).nullable(),
  draft: z.boolean(),
  /** The login that the server shows as its author. */
  author: z.string().min(1).max(255),
})
export type RunnerPersonPull = z.infer<typeof RunnerPersonPull>

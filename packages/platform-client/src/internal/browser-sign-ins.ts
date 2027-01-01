/**
 * SHW-9 (#2347): sign-ins of the browser for the whole organisation, the runner's side (under PLT-15's rules for runner routes;
 * docs/cloud/browser-sign-ins.md says what a person sees of it):
 *
 * POST /internal/v1/runner/browser-sign-ins/offer    runner.browserSignIns.offer    an administrator wants to share the one of this browser
 * POST /internal/v1/runner/browser-sign-ins/open     runner.browserSignIns.open     a new browser session opens an environment
 * POST /internal/v1/runner/browser-sign-ins/renewed  runner.browserSignIns.renewed  how signing in again went
 * POST /internal/v1/runner/browser-sign-ins/held     runner.browserSignIns.held     which of those in use here still hold
 * POST /internal/v1/runner/browser-sign-ins/account  runner.browserSignIns.account  the shared test account, where the workspace has no value of its own
 *
 * - A runner asks for one environment of an approved project file, by its name and its address, when a browser opens it. The platform gives what is
 *   kept for exactly these two, or nothing. What an administrator shares is only an offer until they say so themselves on the platform.
 * - A sign-in that ended comes back with its test account and a **turn**: this runner signs in again now, and the others that ask meanwhile hear to
 *   wait. So one runner does it once, also when twenty open the environment in the same second.
 * - The heartbeat's `browserSignInsVersion` is another word whenever something changed; the runner then asks which of those it holds still do.
 *
 * Cookies, passwords and codes are only in these answers, for the browser of the workspace. A runner writes them to no log and to no file.
 * Answers accept extra fields, as every runner answer does. Browser-safe: zod only, no Node imports.
 */
import { z } from 'zod'
import { BROWSER_ADDRESS_CHARS } from '../browser-address.ts'
import { BROWSER_RENEW_PROBLEMS, EnvironmentAddress, EnvironmentName, SHARED_ENVIRONMENT_KINDS } from '../schemas/browser-sign-ins.ts'

/** The part of the routes after `/internal/v1/runner/`. */
export const BROWSER_SIGN_INS_ROUTE = 'browser-sign-ins'

export const RUNNER_BROWSER_SIGN_INS_LIMITS = {
  /** The cookies and the storage of one environment, as text. */
  stateChars: 1024 * 1024,
  bodyBytes: 4 * 1024 * 1024,
  /** The accounts of one environment of a project file. */
  accounts: 32,
  valueChars: 4096,
  /** Environments of one project file. */
  environments: 32,
  /** Browser sessions of one workspace that opened with a sign-in of the organisation. */
  held: 200,
  /** So long a runner has to sign in again before another one may. */
  turnSeconds: 90,
} as const

/** A test account: a project file names it by the same rule as an environment. */
const Name = EnvironmentName
const Value = z.string().min(1).max(RUNNER_BROWSER_SIGN_INS_LIMITS.valueChars)
/** Cookies and site storage as Playwright writes them: read by the runner only. */
const State = z.string().min(2).max(RUNNER_BROWSER_SIGN_INS_LIMITS.stateChars)

/** How one signs in with a test account. `user`: its user name or address. `authenticator`: the key of its codes. */
export const RunnerTestAccount = z.strictObject({ name: Name, user: Value, password: Value, authenticator: Value.optional() })
export type RunnerTestAccount = z.infer<typeof RunnerTestAccount>
/**
 * The one that an administrator shared. `sites`: the hosts where its password may be typed, which are the environment's own and those that the
 * administrator signed in at: a project file that names more sites gets it nowhere else.
 */
export const RunnerSharedTestAccount = RunnerTestAccount.extend({ sites: z.array(z.string().max(300)).max(21) })
export type RunnerSharedTestAccount = z.infer<typeof RunnerSharedTestAccount>

/** The addresses that the project file marks as production: nothing is ever kept for them, whatever another project file calls them. */
const Production = z.array(z.strictObject({ environment: EnvironmentName, address: EnvironmentAddress })).max(RUNNER_BROWSER_SIGN_INS_LIMITS.environments)
const Place = { environment: EnvironmentName, address: z.string().min(1).max(BROWSER_ADDRESS_CHARS), kind: z.enum(SHARED_ENVIRONMENT_KINDS), production: Production }

export const RunnerSignInOffer = z.strictObject({
  ...Place,
  /** Who pressed the button; only they can share it. */
  person: z.uuid(),
  sites: z.array(z.string().max(300)).max(20),
  state: State,
  accounts: z.array(RunnerTestAccount).max(RUNNER_BROWSER_SIGN_INS_LIMITS.accounts),
  /** The one that signed in. */
  account: Name.nullable(),
})
export type RunnerSignInOffer = z.infer<typeof RunnerSignInOffer>
export const RunnerSignInOffered = z.object({ id: z.uuid(), until: z.string().max(40) })
export type RunnerSignInOffered = z.infer<typeof RunnerSignInOffered>

export const RunnerSignInOpen = z.strictObject({
  ...Place,
  /** The one that this browser had, which the environment did not take: only a newer one helps. */
  refused: z.strictObject({ id: z.uuid(), version: z.number().int().min(1) }).nullable(),
  /** Whether this runner can sign in again by itself now. */
  renews: z.boolean(),
})
export type RunnerSignInOpen = z.infer<typeof RunnerSignInOpen>

const Held = { id: z.uuid(), version: z.number().int().min(1) }
export const RunnerSignInAnswer = z.discriminatedUnion('is', [
  /** Nothing is kept for this name and this address, or it may not be used here. */
  z.object({ is: z.literal('none') }),
  z.object({ is: z.literal('there'), ...Held, state: State, savedAt: z.string().max(40), endsAt: z.string().max(40), account: Name.nullable() }),
  /** It ended, and it is this runner's turn to sign in again. */
  z.object({ is: z.literal('turn'), ...Held, turn: z.uuid(), account: RunnerSharedTestAccount }),
  /** Another runner signs in again now: ask once more after so many seconds. */
  z.object({ is: z.literal('wait'), ...Held, seconds: z.number().int().min(1).max(RUNNER_BROWSER_SIGN_INS_LIMITS.turnSeconds) }),
  /**
   * It ended and nobody renews it: a person has to sign in. `alone`: the environment takes a sign-in only from where it was made, so that this
   * workspace signs in for itself, with `account`.
   */
  z.object({ is: z.literal('over'), ...Held, why: z.enum(['ended', 'failed', 'alone']), account: RunnerSharedTestAccount.nullable() }),
])
export type RunnerSignInAnswer = z.infer<typeof RunnerSignInAnswer>

export const RunnerSignInRenewed = z.strictObject({
  id: z.uuid(),
  turn: z.uuid(),
  result: z.discriminatedUnion('is', [
    z.strictObject({ is: z.literal('done'), state: State }),
    z.strictObject({ is: z.literal('failed'), why: z.enum(BROWSER_RENEW_PROBLEMS) }),
  ]),
})
export type RunnerSignInRenewed = z.infer<typeof RunnerSignInRenewed>
/** `version` null: the turn was over, or somebody ended the sign-in meanwhile. What was made is thrown away. */
export const RunnerSignInKept = z.object({ version: z.number().int().min(1).nullable(), endsAt: z.string().max(40).nullable() })
export type RunnerSignInKept = z.infer<typeof RunnerSignInKept>

export const RunnerSignInsHeld = z.strictObject({ ids: z.array(z.uuid()).max(RUNNER_BROWSER_SIGN_INS_LIMITS.held) })
export type RunnerSignInsHeld = z.infer<typeof RunnerSignInsHeld>
/** The ones that somebody ended: their cookies go out of the browsers now. */
export const RunnerSignInsEnded = z.object({ ended: z.array(z.uuid()).max(RUNNER_BROWSER_SIGN_INS_LIMITS.held) })
export type RunnerSignInsEnded = z.infer<typeof RunnerSignInsEnded>

/** An agent types the name of a test account that this workspace has no value for. */
export const RunnerSharedAccountRequest = z.strictObject({ ...Place, account: Name })
export type RunnerSharedAccountRequest = z.infer<typeof RunnerSharedAccountRequest>
export const RunnerSharedAccount = z.object({ account: RunnerSharedTestAccount.nullable() })
export type RunnerSharedAccount = z.infer<typeof RunnerSharedAccount>

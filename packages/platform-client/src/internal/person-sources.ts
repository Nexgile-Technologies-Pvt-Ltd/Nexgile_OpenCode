/**
 * CTL-7 (#2387): sources that each person signs in to with their own account, the runner's side (under PLT-15's rules for runner
 * routes; docs/security/person-source-sign-ins.md says why it is made so):
 *
 * POST /internal/v1/runner/person-sources         runner.personSources        which sources the workspace has, and what holds for each
 * POST /internal/v1/runner/person-sources/states  runner.personSourceStates   whether the person of a turn is signed in there
 * POST /internal/v1/runner/person-sources/call    raw                         one call to such a source, made by the platform
 *
 * The runner never gets a person's sign-in. It says what it wants to ask of the source and for whom, and the platform makes the call: it
 * looks at each one again whether the choice still holds, whether the person is in the workspace and signed in, and adds what they are
 * known by there. Only the address of the source itself can be called so, or what is below the base address of an API.
 *
 * A call is a POST of the type `PERSON_SOURCE_CALL_TYPE`: its first line is `PersonSourceCall` as JSON, and what follows it goes to the
 * source as it is. (Not in a header: those have to be short, and a path or a header of a call may be long.) The answer is the source's
 * own, status and body as they come, with `PERSON_SOURCE_ANSWER_HEADER`. What the platform itself refuses has `PERSON_SOURCE_NO_HEADER`
 * with one of `PERSON_SOURCE_NOS`, and a sentence for the agent in the usual form of an error. An answer with neither is not the source's
 * either: too many calls, or something between the two programs.
 *
 * Answers accept extra fields, as every runner answer does. Browser-safe: zod only, no Node imports.
 */
import { z } from 'zod'
import { BIDI_CONTROLS_MESSAGE, noBidiControls } from '../schemas/common.ts'
import { PERSON_SOURCE_KINDS } from '../schemas/person-sources.ts'
import { SOURCE_NAME_MAX, SourceSlug } from '../schemas/source-sign-ins.ts'

/** The part of the routes after `/internal/v1/runner/`. */
export const PERSON_SOURCES_ROUTE = 'person-sources'
export const PERSON_SOURCE_CALL_PATH = `/internal/v1/runner/${PERSON_SOURCES_ROUTE}/call`
export const PERSON_SOURCE_CALL_TYPE = 'application/x-nexgile-call'
/** The first line of a call. */
export const PERSON_SOURCE_LINE_BYTES = 128 * 1024
export const PERSON_SOURCE_NO_HEADER = 'x-nexgile-no'
export const PERSON_SOURCE_ANSWER_HEADER = 'x-nexgile-answer'

export const RUNNER_PERSON_SOURCES_MAX = 200
/** What one call may send to a source. */
export const PERSON_SOURCE_BODY_BYTES = 32 * 1024 * 1024
/** For so long a source may take before it begins to answer. */
export const PERSON_SOURCE_ANSWER_SECONDS = 240

const HeaderName = z.string().min(1).max(200).regex(/^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/)
const Url = z.string().min(1).max(2000)
const Scopes = z.array(z.string().min(1).max(300)).max(100)

/** How the source's own settings in the workspace say that one signs in. No secret is in it. */
export const SourceWay = z.discriminatedUnion('by', [
  z.strictObject({
    by: z.literal('oauth'),
    /** A service whose pages the platform knows. */
    service: z.enum(['google', 'microsoft', 'slack']).optional(),
    scopes: Scopes.optional(),
    clientId: z.string().min(1).max(500).optional(),
    /** Microsoft: the directory. */
    tenant: z.string().min(1).max(200).optional(),
    /** Written down for this source; without them the service itself is asked where its people sign in. */
    pages: z.strictObject({ authorize: Url, token: Url, revoke: Url.optional() }).optional(),
    /** What else the address of the page has to say. */
    asks: z.record(z.string().min(1).max(100), z.string().max(1000)).optional(),
    resource: Url.optional(),
  }),
  /** One key, as `Authorization: <scheme> <key>`; an empty scheme: the key alone. */
  z.strictObject({ by: z.literal('bearer'), scheme: z.string().max(50) }),
  z.strictObject({ by: z.literal('headers'), names: z.array(HeaderName).min(1).max(5) }),
  z.strictObject({ by: z.literal('query'), name: z.string().max(100).regex(/^[\w.~[\]-]+$/) }),
  z.strictObject({ by: z.literal('basic') }),
])
export type SourceWay = z.infer<typeof SourceWay>

export const ReportedSource = z.strictObject({
  slug: SourceSlug,
  /** A runner takes the controls that turn a name around out before it says it (SEC-013). */
  name: z.string().min(1).max(SOURCE_NAME_MAX).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE }),
  kind: z.enum(PERSON_SOURCE_KINDS),
  address: Url,
  way: SourceWay,
  /** For a key: a path below the address that answers whoever has a good one. */
  test: z.string().startsWith('/').max(1000).optional(),
})
export type ReportedSource = z.infer<typeof ReportedSource>

/** All that people can sign in to in the workspace, each time. */
export const RunnerPersonSourcesRequest = z.strictObject({ sources: z.array(ReportedSource).max(RUNNER_PERSON_SOURCES_MAX) })
export type RunnerPersonSourcesRequest = z.infer<typeof RunnerPersonSourcesRequest>

/** What holds for a source of the workspace. One that is not named is as ever: one sign-in for all. */
export const RunnerPersonSource = z.object({
  slug: SourceSlug,
  id: z.uuid(),
  kind: z.enum(PERSON_SOURCE_KINDS),
  /** The address that it holds for: one that the source has no more is not this source. */
  address: z.string().max(2000),
  name: z.string().max(SOURCE_NAME_MAX),
  mode: z.enum(['own', 'both']),
  unattended: z.boolean(),
  /** Whether a person types a key; else they sign in on a page. */
  isKey: z.boolean(),
})
export type RunnerPersonSource = z.infer<typeof RunnerPersonSource>

export const RunnerPersonSources = z.object({
  /** Another one whenever something else is in here; the same word as `personSourcesVersion` of the heartbeat. */
  version: z.string().min(1).max(64),
  sources: z.array(RunnerPersonSource).max(RUNNER_PERSON_SOURCES_MAX),
  /** Where a person signs in, in the web app. */
  page: Url,
})
export type RunnerPersonSources = z.infer<typeof RunnerPersonSources>

/** For whom a call is: the person whose message it serves, or work that nobody waits for, by its name (`automation:<id>`, `run:<id>`). */
export const PersonSourceFor = z.union([z.strictObject({ person: z.uuid() }), z.strictObject({ work: z.string().min(1).max(200) })])
export type PersonSourceFor = z.infer<typeof PersonSourceFor>

export const RunnerPersonSourceStatesRequest = z.strictObject({ for: PersonSourceFor, ids: z.array(z.uuid()).max(RUNNER_PERSON_SOURCES_MAX) })
export type RunnerPersonSourceStatesRequest = z.infer<typeof RunnerPersonSourceStatesRequest>

export const RunnerPersonSourceStates = z.object({
  /** Whose sign-in counts; null: nobody's, because nobody who is here asked for it. */
  person: z.uuid().nullable(),
  /** How the owner of work that nobody waits for is called: nobody in its chat says it. */
  name: z.string().max(320).optional(),
  states: z
    .array(
      z.object({
        id: z.uuid(),
        /** `needed`: they never signed in, or signed out. `ended`: the source does not take it any more. */
        state: z.enum(['signed_in', 'needed', 'ended']),
        /** Another one for each sign-in, so that nothing that began with one goes on with the next. */
        signIn: z.uuid().nullable(),
      }),
    )
    .max(RUNNER_PERSON_SOURCES_MAX),
})
export type RunnerPersonSourceStates = z.infer<typeof RunnerPersonSourceStates>

export const PersonSourceCall = z.strictObject({
  source: z.uuid(),
  for: PersonSourceFor,
  method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD']),
  /** Below the base address of an API, with its query; empty for an MCP server. */
  path: z.string().max(8000),
  headers: z.record(HeaderName, z.string().max(8000)),
})
export type PersonSourceCall = z.infer<typeof PersonSourceCall>

/**
 * Why the platform did not make a call, or what came of it:
 * - `sign_in_needed`, `sign_in_ended`: the person signs in (again);
 * - `nobody`: nobody who is in the workspace asked for it, or work that nobody waits for may not use its owner's sign-in here;
 * - `changed`: the choice for this source is another one by now, or it is switched off;
 * - `not_below`: the path leads away from the source;
 * - `unreachable`: the source did not answer, or its address may not be called;
 * - `away`: the platform could not look, and nothing was sent: the same call may be asked for again.
 */
export const PERSON_SOURCE_NOS = ['sign_in_needed', 'sign_in_ended', 'nobody', 'changed', 'not_below', 'unreachable', 'away'] as const
export type PersonSourceNo = (typeof PERSON_SOURCE_NOS)[number]

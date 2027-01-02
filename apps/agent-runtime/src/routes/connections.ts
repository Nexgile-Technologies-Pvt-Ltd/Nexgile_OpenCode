/**
 * The connections of an area to its business systems. The settings of the installation make them; for one with `secret: stored`, an
 * administrator of the area gives the value here. No answer, no event and no line of the log ever holds it. (docs/agents/secrets.md)
 */
import type { RepairState, Standing } from '@nexgile/agent-runtime/connectors/area'
import { formsOfArea } from '@nexgile/agent-runtime/connectors'
import { type ConnectionTest, type JsonObject, TEST_QUESTIONS, type TestAsked } from '@nexgile/agent-runtime/contracts'
import { MAP_KINDS, mapOnConnection, usersOfConnections, usesOfConnection } from '@nexgile/agent-runtime/identity'
import { SECRET_NAME, type ShownSecret } from '@nexgile/agent-runtime/secrets'
import { type ConnectionEventRow, countPersonAccess, listConnectionEvents, listConnections, listConnectionWaits, listIdentities } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import { isInsteadOfFile } from '../area-settings/connections.ts'
import { CONNECTION_NAME } from '../connectors-part.ts'
import { type AreaFeature, hasFeature } from '../features.ts'
import { actorOf } from '../http/caller.ts'
import { HttpError } from '../http/errors.ts'
import { GivenTime, Id, reason, Right, Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import type { Runtime } from '../runtime.ts'
import { seesAllRuns } from '../runs/may-see.ts'
import { packagesForTitles, titlesIn } from '../runs/workflow-titles.ts'
import type { ConnectionToSave } from '../saved-connections.ts'
import { settingRefusal } from './area-settings.ts'
import { ChangedBy, namesIn, personOf } from './people.ts'

const Kept = z.object({
  changedBy: ChangedBy,
  changedAt: Time,
  /** It is encrypted with an older key of `encryptionKeys`, which has to stay in the settings until `keys renew` has encrypted it anew. */
  hasOldKey: z.boolean(),
  /** When it ends, as an administrator or its certificate says. Null: nobody has said so. */
  endsAt: Time.nullable(),
  /** Until then the one before goes on beside it. Null: there is none. */
  oldUntil: Time.nullable(),
})
const Secret = z.object({
  source: z.enum(['stored', 'file', 'environment', 'vault', 'aws', 'azure', 'google', 'named']),
  /** The secret of the area that it uses, by its name, and whether somebody has given its value. Null: it has one of its own. */
  named: z.object({ name: z.string(), isGiven: z.boolean() }).nullable(),
  kept: Kept.nullable(),
})
const params = z.object({ area: z.string(), connection: Id })

const zoneOf = ({ settings }: Runtime, area: string): string => settings.areas.find(({ id }) => id === area)!.timeZone

/** How a ready connection of the catalogue stands. */
const Ready = z.object({
  /** Its id in the catalogue, and its name for people. */
  app: z.string(),
  system: z.string(),
  /**
   * How it signs in: `none`, because the system tells everybody the same; with a key, as the bot of a channel, as a program, with the account of the area to which an administrator agreed, with the account of each person, or with
   * a service account that works in the name of the people on a list.
   */
  way: z.enum(['none', 'key', 'channel', 'program', 'certificate', 'area', 'person', 'service_account']),
  /** It signs in as an app that somebody has installed over there. Its `way` is a certificate, because it signs a statement of its own too. */
  isInstalled: z.boolean(),
  /** Null: nobody agrees for the area here. `none`: nobody has yet. `over`: it has ended, and somebody has to connect it again. */
  account: z.object({ state: z.enum(['none', 'ready', 'over', 'taken_back']), agreedBy: ChangedBy.nullable(), connectedAt: Time.nullable() }).nullable(),
  /** What the system said the last time it was asked. Null: nobody has asked since the connection is as it is now. */
  look: z.object({ at: Time, account: z.object({ id: z.string(), name: z.string() }).nullable(), problem: z.object({ code: z.string(), message: z.string() }).nullable() }).nullable(),
  /** What the connection allows and its account may not do, with the page where an administrator of the system gives it. Null: nothing is missing, or the system does not say. */
  lacks: z.object({ rights: z.array(Right), page: z.string() }).nullable(),
  /** What the settings of the area allow, by the ids of the catalogue. Null: everything that the system has. `only`: which values a field may have. */
  allows: z.object({ actions: z.array(z.string()).nullable(), starts: z.array(z.string()).nullable(), only: z.record(z.string(), z.record(z.string(), z.array(z.string()).readonly())) }),
  /** The people and mailboxes in whose name a service account may work, and nobody else. Null: it is none. */
  actsFor: z.array(z.string()).nullable(),
  /** How many people have connected an account of their own. Null: nobody does here. */
  people: z.number().nullable(),
  /** When an agent or a workflow worked with it the last time, to the minute. Null: nobody has yet. */
  usedAt: Time.nullable(),
  /** What the settings say about the place of the system, such as the name of the site. */
  fields: z.record(z.string(), z.string()),
  /** It leads to a made-up copy of the system, for tests. */
  isMadeUp: z.boolean(),
})
const readyOf = ({ account, connection: _, ...one }: Standing, names: ReadonlyMap<string, string>): z.input<typeof Ready> => ({
  ...one,
  account: account && { ...account, agreedBy: account.agreedBy === null ? null : { id: account.agreedBy, name: names.get(account.agreedBy) ?? null } },
})
const agreedBy = (standing: readonly Standing[]): string[] => standing.flatMap(({ account }) => account?.agreedBy ?? [])

const Named = z.object({ id: z.string(), title: z.string() })
/** What the record of the area says about a connection: `connection.<one of these>`. */
const CONNECTION_CHANGES = ['account_connected', 'account_taken_back', 'secret_stored', 'secret_removed', 'secret_end_set', 'old_secret_ended', 'check_started'] as const
/** What the changes of its settings say, as somebody reads them. `given_back`: from then on the settings file has it again. */
const SETTING_CHANGES = ['added', 'changed', 'removed', 'taken_over', 'given_back'] as const
const CHANGES = 50
const WAITING = 20
export const notThere = (): HttpError => new HttpError('not_found', 'The area has no such connection.')

/** An agent of another platform has a page of its own (other-agents.ts). */
const KINDS = ['app', 'document_system', 'git', 'http', 'mcp', 'servicenow', 'sftp', 'sharepoint', 'sql', 'web', 'worker'] as const
const FIELD_TYPES = ['text', 'number', 'choice', 'long_text', 'yes', 'list', 'words', 'group', 'entries'] as const
/**
 * What a page asks for. `list`: several texts. `words`: names with a value each. `group`: fields of its own, which are there together or not at all.
 * `entries`: names that a person gives, with the same fields for each.
 */
const FormField = z.object({
  name: z.string(),
  type: z.enum(FIELD_TYPES),
  isRequired: z.boolean(),
  choices: z.array(z.string()).optional(),
  /** Of a number its bounds, and of a list how many there may be. */
  least: z.number().optional(),
  most: z.number().optional(),
  longest: z.number().optional(),
  /** What holds when nothing is chosen. */
  usual: z.union([z.string(), z.number()]).optional(),
})
const holding = <Inner extends z.ZodType>(inner: Inner) => FormField.extend({ fields: z.array(inner).optional() })
/** As deep as the settings go: `packages.pypi.login.name`. What lies deeper would be left out of the answer, and a test looks for that. */
export const Fields = z.array(holding(holding(holding(FormField))))
/** One part of a secret. `isLong`: several lines, such as a certificate with its key. */
export const Part = z.object({ name: z.string(), isRequired: z.boolean(), isLong: z.boolean() })
export const Settings = z.record(z.string(), z.unknown())
/** By the names of its parts. */
export const GivenParts = z.record(z.string().max(100), z.string().max(200_000))
/** Secrets of the area by their names (`secrets.list`), for the parts of a connection that use one. `""`: the one with which it signs in. */
export const NamedParts = z.record(z.string().max(100), z.string().regex(SECRET_NAME, 'is not the name of a secret: small letters, digits and "-", at most 63').nullable())

/** What a page asks for each kind of connection. */
export const ConnectionForms = z.object({
  forms: z.array(
    z.object({
      kind: z.enum([...KINDS, 'a2a']),
      /** Of a database or a document system: which one it is, with the port when nobody writes one. Null: a document system has no such port. */
      system: z.object({ id: z.string(), title: z.string(), port: z.number().nullable() }).nullable(),
      /** Where it is and how it is asked. */
      fields: Fields,
      /** What says who signs in, whatever the way. */
      account: Fields,
      /** `way`: its name in `sign_in`. `isOne`: what stands behind the name is the value of the one field. `isUsual`: the settings need not name it. None at all: nothing signs in there. */
      signIn: z.array(
        z.object({
          way: z.string(),
          isOne: z.boolean(),
          isUsual: z.boolean(),
          /** The fields stand beside `sign_in` in the settings, and not in it. */
          isBeside: z.boolean().optional(),
          fields: Fields,
        }),
      ),
    }),
  ),
  /** Microsoft Entra is the way `oauth` with these settings: `{tenant}` stands for what a person writes, and `signed` is for a certificate in place of a secret. */
  entra: z.object({ token_url: z.string(), signed: z.object({ as: z.string(), algorithm: z.string(), certificate_as: z.string() }) }),
})
/** What a test found, line by line. */
const Test = {
  /** The system answers, and no question has the wrong answer. */
  ok: z.boolean(),
  /** Such as `Oracle 19.24`. Null when nobody got so far, or the system does not say it. */
  version: z.string().nullable(),
  steps: z.array(
    z.object({
      question: z.enum(TEST_QUESTIONS),
      /** `not_tested`: a question before it has the wrong answer, it does not apply, or nobody can know. */
      state: z.enum(['yes', 'no', 'not_tested']),
      /** Why not, as the read of an agent would say it. Of what was not tested: only when somebody can do something about it. */
      code: z.string().optional(),
      message: z.string(),
      /** After so many milliseconds the system answered. */
      ms: z.number().optional(),
      /** So many tables, tools, sites or functions there are to read. */
      count: z.number().optional(),
    }),
  ),
  warnings: z.array(z.string()),
  /** Why it is not `ok`: what the first question with the wrong answer says. Without `steps`: why nothing was asked, such as settings that are not right. */
  code: z.string().optional(),
  message: z.string().optional(),
  /** The system refused the new secret, and another one goes on beside it: whether agents can still work with that one, and until when. */
  old: z.object({ works: z.boolean(), until: Time.nullable() }).optional(),
}
/** The last test that somebody made, or the Runtime itself after a run was refused (`by` null). */
const LastTest = {
  at: Time,
  by: z.object({ id: Id, name: z.string().nullable() }).nullable(),
  /** The last one that was good. */
  goodAt: Time.nullable(),
  /** The system does not take the connection any more, so runs that need it wait. */
  refusedSince: Time.nullable(),
}

/** What the settings say about one connection, for its page. */
export const ShownSettings = z.object({
  kind: z.string(),
  /** Whether the settings file names it, or somebody has saved it on a page. */
  from: z.enum(['file', 'page']),
  /** Of a page: the number of its newest change. The next one names it. */
  change: z.number().nullable(),
  /** As the settings file writes them. */
  settings: Settings,
  /** Tests of packages and drafts may reach it. */
  test: z.boolean(),
  /** What a person gives as its secret. Of a worker, each is a secret of its own. */
  parts: z.array(Part),
  /** `elsewhere`: the settings file names its place, and nobody gives it here. */
  secret: z.enum(['kept', 'missing', 'none', 'elsewhere']),
  /** The parts that nobody has given yet. */
  missing: z.array(z.string()),
  /** The secrets of the area that it uses in place of its own, by the names of its parts, and `""` for the one with which it signs in. */
  named: z.record(z.string(), z.string()),
  /** With which one it signs in. Null: with none, or `certificateProblem` says why nobody knows. */
  certificate: z.object({ name: z.string().nullable(), issuer: z.string().nullable(), from: Time, until: Time }).nullable(),
  certificateProblem: z.string().nullable(),
  /** When its secret ends, as an administrator or the certificate says. Of a worker, the first one. */
  endsAt: Time.nullable(),
  /** Until then the secret of before goes on beside it. */
  oldUntil: Time.nullable(),
  /** Whether the secret of before may go on beside a new one for a while: the system can take two. */
  mayGoOn: z.boolean(),
  /** Of a ready connection: the secret with which its system signs events or that they bring, under the name `events` among the parts. Null: it needs none of its own. `isMadeHere`: the Runtime gives it to the system, so it is made up here. */
  eventSecret: z.object({ state: z.enum(['kept', 'missing', 'elsewhere']), isMadeHere: z.boolean(), endsAt: Time.nullable(), oldUntil: Time.nullable() }).nullable(),
  /** The settings file names this connection. Of one that a page has: what stands there does not count. */
  isInFile: z.boolean(),
  /** Of the settings file: whether an administrator can take it over into the Console, and else why not. Null: it is there already, or the area is only set up in the file. */
  takeOver: z.object({ problem: z.string().nullable() }).nullable(),
  /** The last test. Null: nobody has made one since the connection is there. */
  lastTest: z.object({ ...Test, ...LastTest }).nullable(),
  /** So many runs wait until it works again. */
  waiting: z.number(),
  timeZone: z.string(),
})
export const NameToSave = z.object({ area: z.string(), connection: z.string().regex(CONNECTION_NAME, 'is not the name of a connection: small letters, digits and "-", at most 63, beginning with a letter') })
export const ToSave = z.strictObject({
  /** As the settings file writes them. */
  settings: Settings,
  /** By the names of its parts. Null: what is kept stays, as long as the connection leads to the same place in the same way. */
  secret: GivenParts.nullable(),
  /** The secrets of the area that it uses in place of its own (`secrets.list`), by the names of its parts, and `""` for the one with which it signs in. Null: its own again, which stands in `secret`. What is not here stays. */
  named: NamedParts.optional(),
  /** When this secret ends, as the page of the system says. The operators hear of it 14 days before. */
  secretEndsAt: GivenTime.nullable().optional(),
  /** Tests of packages and drafts may reach it. */
  test: z.boolean(),
  /** The number of its newest change. Null: there is no connection with this name. */
  replaces: z.int().min(1).max(2_147_483_647).nullable(),
  reason: reason('says nothing: write why, for the record'),
})
export const WasSaved = z.object({
  /** `waits`: another administrator has to agree first. */
  state: z.enum(['changed', 'waits']),
  number: z.number().nullable(),
  proposal: Id.nullable(),
  /** `missing`: the Runtime needs one and has none. After a change that waited, it is given when somebody has agreed. */
  secret: z.enum(['kept', 'missing', 'none']),
})

/** Of a database, whose account must be able to read and to do nothing else. */
const notRight = ({ code, message }: ConnectionTest): HttpError =>
  new HttpError('conflict', `Nothing was kept, because the test of this database went wrong. ${message ?? ''}`.trimEnd(), { reason: code === 'too_many_rights' ? 'too_many_rights' : 'test_failed', fields: [{ field: 'settings', message: message ?? 'does not work' }] })
export const onlyInFile = (): HttpError => new HttpError('conflict', 'In this area only the settings file of the installation names connections: the part "settings" is off.', { reason: 'only_in_file' })

/** The schedules that call a web address, each with the connection over which it does. */
const callsOver = async ({ schedules, settings }: Runtime, area: string): Promise<Array<{ id: string; title: string; connection: string }>> =>
  hasFeature(settings, area, 'schedules') ? (await schedules.list(area)).flatMap(({ id, title, call }) => (call ? [{ id, title: title ?? id, connection: call.calls.connection }] : [])) : []

/** The knowledge base of each connection to an index of the company, or to a Neo4j in which facts lie. */
const basesOfConnections = async ({ indexDesk, graphDesk }: Runtime, area: string): Promise<Map<string, { id: string; title: string }>> => new Map([...(await indexDesk.bases(area)), ...(await graphDesk.bases(area))])

/** Saves a connection and its secret, for each kind that a page saves with its settings as a whole. */
export async function saveConnection(runtime: Runtime, area: string, connection: ConnectionToSave): Promise<z.infer<typeof WasSaved>> {
  if (!hasFeature(runtime.settings, area, 'settings')) throw onlyInFile()
  const answer = await runtime.savedConnections.save(area, connection)
  if (answer.kind === 'wrong_secret') throw wrongSecret(answer.field, answer.message)
  if (answer.kind === 'not_right') throw notRight(answer.test)
  if (answer.kind === 'refused') throw asInTheRequest(settingRefusal(answer))
  const { name, kind, by } = connection
  const { number, proposal, secret } = answer.saved
  // it was asked a moment ago, so its test stands there from the beginning
  const { test } = answer
  if (test) await runtime.repairs.tested({ areaId: area, connection: name }, by, () => Promise.resolve(test))
  runtime.log.info('connection_saved', { area, connection: name, kind, by, waits: proposal !== null, secret })
  return { state: proposal === null ? 'changed' : 'waits', number, proposal, secret }
}

export const connectionRoutes = [
  route({
    id: 'connections.list',
    method: 'GET',
    path: '/api/v1/areas/:area/connections',
    who: { kind: 'roles', roles: ['builder', 'operator', 'auditor', 'administrator'] },
    summary: 'The connections of the area to its business systems, where the secret of each lies, and which one still waits for its value. No secret is in the answer.',
    answer: z.object({
      connections: z.array(
        z.object({
          name: z.string(),
          /** `http`, `mcp`, `sql`, `servicenow`, `sftp`, `sharepoint`, `web`, `worker`, or `app` for one of the catalogue. */
          kind: z.string(),
          pausedAt: Time.nullable(),
          /** Each person uses an account of their own, as `my-connections` shows. */
          isOfPeople: z.boolean(),
          /** Null: it signs in with nothing. `stored` without `kept`: no administrator has given the value yet, so calls do not leave. */
          secret: Secret.nullable(),
          /** Of a worker: the secrets that its functions get, by the names that they have for them. */
          functionSecrets: z.array(Secret.extend({ name: z.string() })),
          /** Only for a ready connection whose system signs events with a secret that is only for them. */
          eventSecret: Secret.optional(),
          /** Only for a connection of the kind `app`, and where the area has them switched on. */
          ready: Ready.optional(),
          /** The last test. Null: nobody has made one. Only where the area has its connections on pages, as the next one. */
          lastTest: z.object({
            ok: z.boolean(),
            code: z.string().optional(),
            /** The first question with the wrong answer. Without one, nothing could be asked. */
            question: z.enum(TEST_QUESTIONS).optional(),
            ...LastTest,
          }).nullable().optional(),
          /** So many runs wait until it works again. */
          waiting: z.number().optional(),
          /** Whether the settings file names it, or somebody has saved it on a page. */
          from: z.enum(['file', 'page']).optional(),
          /** Tests of packages and drafts may reach it. */
          test: z.boolean().optional(),
          /** Of a database, a document system or an index of the company, what people call it: `Oracle`. */
          system: z.string().nullable().optional(),
          /** When a check tried everything with the account of a ready connection, or with a database or an index, as the connection is now (`connections.check.look`, `proofs.look`). Null: none has. */
          checkedAt: Time.nullable().optional(),
          /** The titles of the packages that new runs take and that work with it, and of the knowledge bases that read something with it. Of an index of the company and of a Neo4j with facts, the title of its knowledge base. And the titles of the schedules that call an address over it. */
          usedBy: z.array(z.string()).optional(),
        }),
      ),
      /** Values that the Runtime keeps and no connection needs any more. They can be deleted. */
      unused: z.array(Kept.extend({ name: z.string() })),
      /** Of the area: the times on its pages are in it. */
      timeZone: z.string(),
      /** The area is for tests: an action of a ready connection that is for tests can be tried on its page (`connections.tries.start`). */
      isForTests: z.boolean(),
      /** The address of Studio, whose app store has ready projects for some of these systems. Null: the settings file names none. */
      studio: z.string().nullable(),
    }),
    async handle({ runtime, area }) {
      const { connections, unused } = await runtime.keptSecrets.list(area)
      const isForTests = runtime.settings.areas.some(({ id, forTests }) => id === area && forTests)
      const isOn = hasFeature(runtime.settings, area, 'connections')
      const [standing, states, indexes, packages, identities, bases, checked, proofs, schedules] = isOn
        ? await Promise.all([runtime.readyConnections.list(area), runtime.repairs.list(area), basesOfConnections(runtime, area), runtime.releases.inUseWithState(area, { active: true }), runtime.store.inArea(area, (tx) => listIdentities(tx), 'connections.list'), hasFeature(runtime.settings, area, 'knowledge') ? runtime.sourcesOfBases.basesByConnection(area) : new Map<string, string[]>(), runtime.readyConnections.checked(area), runtime.connectionProofs.all(area), callsOver(runtime, area)])
        : [[], new Map<string, RepairState>(), new Map<string, { title: string }>(), [], [], new Map<string, string[]>(), new Map<string, Date>(), [], []]
      // a database and an index are checked in their own way, each with the name of its connection
      const proved = new Map(proofs.flatMap(({ kind, name, checkedAt }) => (kind === 'database' || kind === 'index' ? [[name, checkedAt] as const] : [])))
      const [users, all] = [usersOfConnections(packages, identities), await runtime.savedConnections.overview(area)]
      const given = connections.flatMap(({ secret, functionSecrets, eventSecret }) => [secret, eventSecret, ...functionSecrets].flatMap((one) => one?.kept ?? []))
      const names = await namesIn(runtime, area, [...[...unused, ...given].map(({ changedBy }) => changedBy), ...agreedBy(standing), ...testedBy([...states.values()])])
      const stateOf = (name: string) => {
        const { last = null, waiting = 0 } = states.get(name) ?? {}
        if (!last) return { lastTest: null, waiting }
        const { ok, code, steps } = last.test
        const question = steps.find(({ state }) => state === 'no')?.question
        return { lastTest: { ok, ...(code !== undefined && { code }), ...(question && { question }), ...lastOf(last, names) }, waiting }
      }
      const ready = new Map(standing.map((one) => [one.connection, readyOf(one, names)]))
      const kept = <T extends { changedBy: string }>(one: T) => ({ ...one, changedBy: { id: one.changedBy, name: names.get(one.changedBy) ?? null } })
      const secretOf = <T extends ShownSecret>(one: T) => ({ ...one, kept: one.kept && kept(one.kept) })
      return { connections: connections.map(({ eventSecret, ...one }) => ({ ...one, secret: one.secret && secretOf(one.secret), ...(eventSecret && { eventSecret: secretOf(eventSecret) }), functionSecrets: one.functionSecrets.map(secretOf), ready: ready.get(one.name), ...((ready.has(one.name) || proved.has(one.name)) && { checkedAt: checked.get(one.name) ?? proved.get(one.name) ?? null }), ...(isOn && { ...stateOf(one.name), ...all.get(one.name), usedBy: indexes.has(one.name) ? [indexes.get(one.name)!.title] : [...(users.get(one.name) ?? []), ...(bases.get(one.name) ?? []), ...schedules.flatMap(({ connection, title }) => (connection === one.name ? [title] : []))] }) })), unused: unused.map(kept), timeZone: zoneOf(runtime, area), isForTests, studio: runtime.settings.studio?.address ?? null }
    },
  }),
  route({
    id: 'connections.forms',
    method: 'GET',
    path: '/api/v1/areas/:area/connection-forms',
    who: { kind: 'roles', roles: ['administrator'] },
    feature: 'connections',
    summary: 'What a page asks for each kind of connection that it can save: the fields of its settings, and of each way to sign in.',
    answer: ConnectionForms,
    handle: async ({ runtime, area }) => {
      const has = (feature: AreaFeature): boolean => hasFeature(runtime.settings, area, feature)
      // the browser of an agent can also run in an account outside, and the area needs no browser of its own for it
      const [isHere, isOutside] = [(await runtime.hasBrowser?.()) === true, has('computers') && runtime.outsidePlaces.browserOf(area) !== null]
      const hasBrowser = isHere || isOutside
      return formsOfArea({ hasFiles: has('files'), hasBrowser, hasKnowledge: has('knowledge'), hasApps: has('app_sources'), hasComputers: hasBrowser && has('computers'), hasWorkbench: has('workbench') })
    },
  }),
  route({
    id: 'connections.get',
    method: 'GET',
    path: '/api/v1/areas/:area/connections/:connection',
    who: { kind: 'roles', roles: ['operator', 'auditor', 'administrator'] },
    feature: 'connections',
    summary: 'What the settings say about a connection: where it leads, how it signs in, which parts its secret has, and until when its certificate holds. No secret is in the answer.',
    params,
    answer: ShownSettings,
    async handle({ runtime, area, params: { connection } }) {
      const shown = await shownSettings(runtime, area, connection)
      if (!shown) throw notThere()
      return shown
    },
  }),
  route({
    id: 'connections.save',
    method: 'PUT',
    path: '/api/v1/areas/:area/connections/:connection',
    who: { kind: 'roles', roles: ['administrator'], people: true },
    feature: 'connections',
    summary: 'Saves a connection, a new one or another version of one that a page has saved, and its secret. It is a change of the setting `connections.<name>` with its rules: another address or another way to sign in of an existing one needs a second administrator. The secret is held to the settings first: a key that does not fit, or a certificate that has ended, is not taken.',
    params: NameToSave,
    body: ToSave.extend({ kind: z.enum(KINDS) }),
    errors: ['conflict', 'too_large'],
    answer: WasSaved,
    handle: ({ runtime, area, caller, params: { connection }, body: { settings, ...body } }) => saveConnection(runtime, area, { ...body, settings: settings as JsonObject, name: connection, by: personOf(caller).id }),
  }),
  route({
    id: 'connections.take_over',
    method: 'POST',
    path: '/api/v1/areas/:area/connections/:connection/take-over',
    who: { kind: 'roles', roles: ['administrator'], people: true },
    feature: ['connections', 'a2a'],
    summary: 'Takes a connection of the settings file over into the Console, as it is, with a copy of its secret that nobody sees. From then on pages change it, and what the file says of it does not count. The way back is `settings.back` of `connections.<name>` with 0.',
    params,
    body: z.strictObject({
      /** The number of its newest change, as `connections.get` says. Null: there is none. */
      replaces: z.int().min(1).max(2_147_483_647).nullable(),
      reason: reason('says nothing: write why, for the record'),
    }),
    errors: ['conflict'],
    answer: WasSaved,
    async handle({ runtime, area, caller, params: { connection }, body }) {
      const { id: by } = personOf(caller)
      if (!hasFeature(runtime.settings, area, 'settings')) throw onlyInFile()
      const answer = await runtime.savedConnections.takeOver(area, connection, { ...body, by })
      if (!answer) throw notThere()
      if (answer.kind === 'refused') throw asInTheRequest(settingRefusal(answer))
      const { number, proposal, secret } = answer.saved
      runtime.log.info('connection_taken_over', { area, connection, by, waits: proposal !== null, secret })
      return { state: proposal === null ? 'changed' as const : 'waits' as const, number, proposal, secret }
    },
  }),
  route({
    id: 'connections.test',
    method: 'POST',
    path: '/api/v1/areas/:area/connections/:connection/test',
    who: { kind: 'roles', roles: ['operator', 'administrator'] },
    feature: 'connections',
    summary: 'Tests a connection, question by question: does the system answer, is its certificate right, does it take the account, can the account read, and can it only read. The secret that the connection has now is tried alone; when it is refused, so is the one that goes on beside it. It changes nothing: of a database it asks for a new table, which the database has to refuse. Where each person has an account of their own, the one of whoever asks is tried.',
    params,
    answer: z.object({
      ...Test,
      /** Of a system of the catalogue: how it stands now. */
      ready: Ready.optional(),
    }),
    async handle({ runtime, area, caller, params: { connection } }) {
      const row = (await runtime.keptSecrets.list(area)).connections.find(({ name }) => name === connection)
      if (!row) throw notThere()
      // where each person has an account of their own, the one of whoever tests it is tried
      const asked = { areaId: area, connection, forPerson: caller.kind === 'person' ? caller.id : null, signal: AbortSignal.timeout(TEST_MS) }
      let more: Omit<Awaited<ReturnType<typeof testReady>>, 'test'> = {}
      const test = await runtime.repairs.tested(asked, actorOf(caller).id, async () => {
        if (row.kind !== 'app') return runtime.connectors.test(asked)
        const { test: found, ...rest } = await testReady(runtime, asked)
        more = rest
        return found
      })
      if (!test) throw notThere()
      runtime.log.info('connection_tested', { area, connection, by: actorOf(caller).id, ok: test.ok, ...(test.code !== undefined && { code: test.code }) })
      return { ...test, ...more }
    },
  }),
  route({
    id: 'connections.try',
    method: 'POST',
    path: '/api/v1/areas/:area/connections/:connection/try',
    who: { kind: 'roles', roles: ['administrator'], people: true },
    feature: 'connections',
    summary: 'Tests a database with settings and a secret that are not saved yet, question by question. The last question asks for a new table, which the database has to refuse; a business system that is asked like a database is asked for the rights of its account instead. Nothing of it is kept. Without a secret, the one that is kept is tried, when it was given for the same place and the same account.',
    params: NameToSave,
    body: ToSave.pick({ settings: true, secret: true, named: true, test: true, replaces: true }).extend({ kind: z.enum(['sql']) }),
    errors: ['conflict', 'too_large'],
    answer: z.object(Test),
    async handle({ runtime, area, caller, params: { connection }, body: { settings, secret, named, test, replaces } }) {
      if (!hasFeature(runtime.settings, area, 'settings')) throw onlyInFile()
      const by = personOf(caller).id
      const answer = await runtime.savedConnections.tryOut(area, { name: connection, settings: settings as JsonObject, secret, named, test, replaces, by })
      if (answer.kind === 'wrong_secret') throw wrongSecret(answer.field, answer.message)
      if (answer.kind === 'refused') throw asInTheRequest(settingRefusal(answer))
      const { ok, code } = answer.test
      runtime.log.info('connection_tried', { area, connection, by, ok, ...(code !== undefined && { code }) })
      return answer.test
    },
  }),
  route({
    id: 'connections.uses',
    method: 'GET',
    path: '/api/v1/areas/:area/connections/:connection/uses',
    who: { kind: 'roles', roles: ['builder', 'operator', 'auditor', 'administrator'] },
    feature: ['connections', 'a2a', 'mcp'],
    summary: 'What works with a connection: the agents and workflows of every package in use, the reads and actions with which they do it, whether a person is asked before, what begins when something happens there, and the runs that wait until it works again.',
    params,
    answer: z.object({
      packages: z.array(
        Named.omit({ id: true }).extend({
          package: z.string(),
          version: z.string(),
          /** False: only runs that began before another version was activated. */
          isActive: z.boolean(),
          /** `hasAccess: false`: they need the connection, and nobody has given it to them yet. */
          who: z.array(Named.extend({ kind: z.enum(['agent', 'workflow']), hasAccess: z.boolean() })),
          /** `calls`: what it is in the catalogue. `asks`: whether a person has to say yes before. `undoes`: nobody calls it by itself, it takes back the action with this title. `isAllowed: false`: the settings of the connection do not allow it, so each of these calls fails. */
          calls: z.array(Named.extend({ part: z.enum(['reads', 'actions']), calls: z.object({ action: z.string(), version: z.string() }).nullable(), asks: z.enum(['never', 'sometimes', 'always']), undoes: z.string().nullable(), isAllowed: z.boolean() })),
          starts: z.array(Named.extend({ workflow: z.string(), start: z.string(), version: z.string(), isAllowed: z.boolean() })),
        }),
      ),
      /** Those that wait longest, for whoever sees all runs. `connections.list` says how many there are. */
      runs: z.array(z.object({ id: Id, workflow: z.string(), workflowTitle: z.string().nullable(), since: Time })),
      /** The schedules of the area that call a web address over it. */
      schedules: z.array(z.object({ id: Id, title: z.string() })),
      /** The knowledge bases that read something with it. */
      bases: z.array(Named),
      /** The knowledge base that is searched in this index of the company, or keeps its vectors there, or whose facts lie in this Neo4j or are asked together with it. Null: it is no such connection. */
      index: Named.nullable(),
      /** So many people have connected an account of their own, with which agents work for them. It ends when the connection is removed. */
      people: z.int(),
      /** What the packages in use know of the company that lies here: things, numbers, links and single tables. `others`: the connections that each of them needs beside this one. `goesOn: false`: no question about it has an answer without this connection. Only where agents ask several sources (`across`). */
      map: z.array(Named.extend({ kind: z.enum(MAP_KINDS), package: z.string(), others: z.array(z.string()), goesOn: z.boolean() })),
    }),
    async handle({ runtime, area, caller, params: { connection } }) {
      const { settings, store, releases } = runtime
      const mayRead = seesAllRuns(caller, area)
      const found = await store.inArea(area, async (tx) => {
        if (!(await listConnections(tx)).some(({ name }) => name === connection)) return null
        return { identities: await listIdentities(tx), waiting: mayRead ? await listConnectionWaits(tx, connection, WAITING) : [], people: (await countPersonAccess(tx)).get(connection) ?? 0 }
      }, 'connections.uses')
      if (!found) throw notThere()
      const open = settings.areas.some(({ id, forTests }) => id === area && forTests)
      const titleOf = titlesIn(await packagesForTitles(runtime, area))
      const allows = (await runtime.readyConnections.list(area)).find((one) => one.connection === connection)?.allows
      const inUse = await releases.inUseWithState(area)
      return {
        packages: usesOfConnection(inUse, found.identities, { connection, open }).map((one) => ({
          ...one,
          calls: one.calls.map((call) => ({ ...call, isAllowed: call.calls === null || (allows?.actions?.includes(call.calls.action) ?? true) })),
          starts: one.starts.map((start) => ({ ...start, isAllowed: allows?.starts?.includes(start.start) ?? true })),
        })),
        runs: found.waiting.map(({ id, package: name, workflow, since }) => ({ id, workflow, workflowTitle: titleOf.workflow(name, workflow), since })),
        schedules: (await callsOver(runtime, area)).flatMap(({ connection: over, ...one }) => (over === connection ? [one] : [])),
        bases: hasFeature(settings, area, 'knowledge') ? await runtime.sourcesOfBases.basesOf(area, connection) : [],
        index: (await basesOfConnections(runtime, area)).get(connection) ?? null,
        people: found.people,
        map: hasFeature(settings, area, 'across') ? mapOnConnection(inUse, found.identities, connection) : [],
      }
    },
  }),
  route({
    id: 'connections.changes',
    method: 'GET',
    path: '/api/v1/areas/:area/connections/:connection/changes',
    who: { kind: 'roles', roles: ['builder', 'operator', 'auditor', 'administrator'] },
    feature: ['connections', 'a2a'],
    summary: 'Who added, changed or removed a connection, connected or took back its account, and gave it another secret or took it away, the newest first. It is what the record of the area says.',
    params,
    query: z.object({ before: z.coerce.number().int().min(1).optional() }),
    answer: z.object({
      changes: z.array(z.object({ number: z.number(), what: z.enum([...CONNECTION_CHANGES, ...SETTING_CHANGES]), by: ChangedBy.nullable(), at: Time })),
      /** There are older ones: ask with `before` and the number of the last one here. */
      more: z.boolean(),
    }),
    async handle({ runtime, area, params: { connection }, query: { before } }) {
      const rows = await runtime.store.inArea(area, async (tx) => ((await listConnections(tx)).some(({ name }) => name === connection) ? listConnectionEvents(tx, connection, { before, limit: CHANGES + 1 }) : null), 'connections.changes')
      if (!rows) throw notThere()
      const names = await namesIn(runtime, area, rows.flatMap(({ actor }) => (actor.kind === 'person' ? [actor.id] : [])))
      const shown = rows.slice(0, CHANGES).flatMap(({ number, type, actor, at, settings }) => {
        const what = settings ? changeOf(settings) : CONNECTION_CHANGES.find((one) => type === `connection.${one}`)
        return what ? [{ number, what, at, by: actor.kind === 'person' ? { id: actor.id, name: names.get(actor.id) ?? null } : null }] : []
      })
      return { changes: shown, more: rows.length > CHANGES }
    },
  }),
  route({
    id: 'connections.put_secret',
    method: 'PUT',
    path: '/api/v1/areas/:area/connections/:connection/secret',
    who: { kind: 'roles', roles: ['administrator'], people: true },
    summary: 'Gives the Runtime the secret of a connection with `secret: stored`, or another one in its place. The next call signs in with it. Nobody can read it back.',
    params,
    /** The whole secret, or its parts by their names. Of a worker, a part that is not here stays as it is, and so does `events` of a ready connection: the secret with which its system signs events. */
    body: z.strictObject({
      value: z.string().optional(),
      parts: GivenParts.optional(),
      /** When it ends, as the page of the system says. The operators hear of it 14 days before. */
      endsAt: GivenTime.nullable().optional(),
      /** So long the one before goes on: it is tried when the system refuses the new one. At most 90 days. Without it, the one before is forgotten at once. */
      oldUntil: GivenTime.nullable().optional(),
    }).superRefine(({ value, parts }, ctx) => {
      if ((value === undefined) === (parts === undefined)) ctx.addIssue({ code: 'custom', path: ['value'], message: value === undefined ? 'is missing' : 'stands beside "parts": write one of the two' })
    }),
    /** `wasCut`: it ended with a line break, which was cut. */
    errors: ['conflict'],
    answer: z.object({ wasCut: z.boolean() }),
    async handle({ runtime, area, caller, params: { connection }, body }) {
      const actor = personOf(caller)
      const times = { endsAt: body.endsAt ?? null, oldUntil: body.oldUntil ?? null }
      for (const [field, time] of Object.entries(times)) if (time !== null && !hasFeature(runtime.settings, area, 'connections')) throw new HttpError('bad_request', 'The time of a secret needs the part "connections", which is off in this area.', { fields: [{ field, message: 'needs the part "connections"' }] })
      const given = body.value !== undefined ? { value: body.value } : await runtime.savedConnections.textOf(area, connection, body.parts!)
      if (!given) throw notThere()
      if ('part' in given) throw wrongSecret(`parts.${given.part}`, given.message)
      const { value } = given
      const test = typeof value === 'string' ? await runtime.savedConnections.testOf(area, connection, value) : null
      if (test?.ok === false) throw notRight(test)
      const result = await runtime.keptSecrets.put(area, connection, value, actor, times)
      if (result.kind === 'refused') {
        const field = result.time ?? (result.part === undefined ? 'value' : `parts.${result.part}`)
        if (result.code === 'no_connection') throw new HttpError('not_found', result.message)
        if (result.code === 'not_right') throw wrongSecret(field, result.message)
        if (result.code === 'wrong_time') throw wrongTime(field, result.message)
        if (result.code === 'not_stored') throw new HttpError('conflict', result.message, { reason: result.code })
        throw new HttpError('bad_request', `The value ${result.message}.`, { fields: [{ field, message: result.message }] })
      }
      if (test) await runtime.repairs.tested({ areaId: area, connection }, actor.id, () => Promise.resolve(test))
      // what waited for the secret goes on now: an account that works again, a system that is to be told the secret of its events, or an index
      await runtime.appAsker.hurryConnection(area, connection)
      await runtime.indexDesk.hurryConnection(area, connection)
      await runtime.graphDesk.hurryConnection(area, connection)
      runtime.log.info('secret_stored', { area, connection, by: actor.id })
      return { wasCut: result.wasCut }
    },
  }),
  route({
    id: 'connections.set_secret_end',
    method: 'PUT',
    path: '/api/v1/areas/:area/connections/:connection/secret/end',
    who: { kind: 'roles', roles: ['administrator'], people: true },
    feature: 'connections',
    summary: 'Says when the secret of a connection ends, or that nobody knows it. The operators hear of it 14 days before. A certificate says its last day itself, and no later one counts.',
    params,
    /** `part`: of a worker, the name of the secret. Of a ready connection `events`, for the one with which its system signs events. */
    body: z.strictObject({
      endsAt: GivenTime.nullable(),
      part: z.string().max(100).optional(),
      /** The end that somebody has seen before. When somebody else has set another one since, nothing happens and the answer is 409 with the reason `changed`. */
      was: GivenTime.nullable().optional(),
    }),
    errors: ['conflict'],
    answer: null,
    async handle({ runtime, area, caller, params: { connection }, body: { endsAt, part = null, was } }) {
      const actor = personOf(caller)
      const result = await runtime.keptSecrets.setEnd(area, connection, endsAt, actor, part, was)
      if (result.kind === 'refused' && result.code === 'changed') throw new HttpError('conflict', result.message, { reason: 'changed' })
      if (result.kind === 'refused') throw result.code === 'wrong_time' ? wrongTime('endsAt', result.message) : new HttpError('not_found', result.message)
      runtime.log.info('secret_end_set', { area, connection, by: actor.id })
    },
  }),
  route({
    id: 'connections.end_old_secret',
    method: 'DELETE',
    path: '/api/v1/areas/:area/connections/:connection/secret/old',
    who: { kind: 'roles', roles: ['administrator'], people: true },
    feature: 'connections',
    summary: 'The secret of before does not go on beside the new one any more. The Runtime forgets it, and the next call uses the new one alone.',
    params,
    /** Of a ready connection `events`, for the secret with which its system signs events. */
    query: z.object({ part: z.string().max(100).optional() }),
    answer: null,
    async handle({ runtime, area, caller, params: { connection }, query: { part = null } }) {
      const actor = personOf(caller)
      if (!(await runtime.keptSecrets.endOld(area, connection, actor, part))) throw new HttpError('not_found', 'No secret of before goes on for this connection.')
      runtime.log.info('old_secret_ended', { area, connection, by: actor.id })
    },
  }),
  route({
    id: 'connections.remove_secret',
    method: 'DELETE',
    path: '/api/v1/areas/:area/connections/:connection/secret',
    who: { kind: 'roles', roles: ['administrator'], people: true },
    summary: 'The Runtime forgets the secret that an administrator gave it. Calls that need it do not leave until there is another one.',
    params,
    /** Of a worker: only the secret with this name. Of a ready connection `events`. Without it, all of them. */
    query: z.object({ part: z.string().max(100).optional() }),
    answer: null,
    async handle({ runtime, area, caller, params: { connection }, query: { part = null } }) {
      const actor = personOf(caller)
      if (!(await runtime.keptSecrets.remove(area, connection, actor, part))) throw new HttpError('not_found', 'The Runtime keeps no secret for this connection.')
      runtime.log.info('secret_removed', { area, connection, by: actor.id })
    },
  }),
]

function changeOf({ before, after }: NonNullable<ConnectionEventRow['settings']>): (typeof SETTING_CHANGES)[number] {
  if (after === null) return isInsteadOfFile(before) ? 'given_back' : 'removed'
  if (isInsteadOfFile(after) && !isInsteadOfFile(before)) return 'taken_over'
  return before === null ? 'added' : 'changed'
}

const wrongTime = (field: string, message: string): HttpError => new HttpError('bad_request', `"${field}" ${message}.`, { fields: [{ field, message }] })
/** `message`: what is wrong with a part, or a whole sentence about all of it. None of them holds what was given. */
export const wrongSecret = (field: string, message: string): HttpError => new HttpError('bad_request', /^[A-Z]/.test(message) ? message : `The field "${field}" ${message}.`, { reason: 'wrong_secret', fields: [{ field, message }] })

/** A setting calls the whole of a connection "value". */
export const asInTheRequest = ({ code, message, more }: HttpError): HttpError =>
  new HttpError(code, message, { ...more, ...(more.fields && { fields: more.fields.map((one) => ({ ...one, field: one.field.replace(/^value\./, '') })) }) })

async function testReady(runtime: Runtime, asked: TestAsked): Promise<{ test: ConnectionTest | null; ready?: z.input<typeof Ready> }> {
  const { areaId: area, connection, signal } = asked
  let test: ConnectionTest | null = null
  // what the system says about the account is kept, so it is asked once
  const standing = await runtime.readyConnections.look(area, connection, signal, async () => {
    const tested = await runtime.connectors.testAccount(asked)
    test = tested.test
    return tested.account
  })
  // of an account of their own, nothing is kept for the area
  test ??= await runtime.connectors.test(asked)
  if (!test || !standing) return { test }
  const ready = readyOf(standing, await namesIn(runtime, area, agreedBy([standing])))
  if (test.ok && !standing.look) return { test: { ...test, ok: false, code: 'changed_meanwhile', message: 'The connection was changed while it was tested. Test it again.' }, ready }
  // it may have been repaired just now
  if (test.ok) await runtime.appAsker.hurryConnection(area, connection)
  return { test, ready }
}
/** Somebody waits in front of the page. */
const TEST_MS = 40_000

/** What the settings, the last test and the runs that wait say about one connection. Null: there is none. */
export async function shownSettings(runtime: Runtime, area: string, connection: string) {
  const found = await runtime.savedConnections.get(area, connection)
  if (!found) return null
  const { last = null, waiting = 0 } = (await runtime.repairs.list(area)).get(connection) ?? {}
  const names = last ? await namesIn(runtime, area, testedBy([{ last }])) : new Map<string, string>()
  const takeOver = hasFeature(runtime.settings, area, 'settings') ? found.takeOver : null
  return { ...found, takeOver, lastTest: last && { ...last.test, ...lastOf(last, names) }, waiting, timeZone: zoneOf(runtime, area) }
}

const testedBy = (states: ReadonlyArray<Pick<RepairState, 'last'>>): string[] => states.flatMap(({ last }) => last?.by ?? [])
const lastOf = ({ at, by, goodAt, refusedSince }: NonNullable<RepairState['last']>, names: ReadonlyMap<string, string>) => ({ at, by: by === null ? null : { id: by, name: names.get(by) ?? null }, goodAt, refusedSince })

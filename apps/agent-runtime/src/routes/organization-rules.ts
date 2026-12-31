/**
 * The rules of the whole organisation in this Runtime (SAF-1, #2033): which version holds, where it comes from, and what of it does not hold. They
 * hold in every area, so only who administers all of them brings a version in by hand, or decides whether those of Studio come in.
 * docs/agents/content-rules.md is the page.
 */
import { KNOWN_CLOUD_CHECKS, RULES_FILE_MOST_BYTES, RULES_REFUSALS, RULES_TYPE } from '@nexgile/agent-spec/content-rules'
import { DATA_PLACES, MAKERS_OF_RULES } from '@nexgile/agent-spec/model-makers'
import type { RulesNow } from '@nexgile/agent-runtime/organization-rules'
import { memoryServiceKind } from '@nexgile/agent-runtime/agent-memory'
import { isPlaceName, OUTSIDE_PLACES } from '@nexgile/agent-runtime/outside-places'
import { getStudioLink, ROLES } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import type { Caller } from '../http/caller.ts'
import { HttpError } from '../http/errors.ts'
import { reason, Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import type { Runtime } from '../runtime.ts'
import { namesIn, personOf } from './people.ts'

/** Through whom something came: Studio, a person, or a command on the server with the name that was given there. */
const Through = z.object({ kind: z.enum(['studio', 'person', 'server']), name: z.string().nullable() })

const Rules = z.object({
  /** The version that holds in every area. Null: none does. */
  version: z.object({
    number: z.int(),
    organization: z.string(),
    /** When it was approved, by the clock of whoever signed it. */
    approvedAt: Time,
    reason: z.string(),
    /** `person:<email>`, as the signed file says them. */
    writtenBy: z.array(z.string()),
    approvedBy: z.string(),
    digest: z.string(),
    takenAt: Time,
    through: Through,
    /** The models that the organisation allows, by their names (`*` stands for any characters), the labels that a connection needs, and the makers and places to which no text goes. Null: it says nothing about models. */
    models: z.object({ names: z.array(z.string()).nullable(), labels: z.array(z.string()), notFrom: z.array(z.enum(MAKERS_OF_RULES)), notIn: z.array(z.enum(DATA_PLACES)) }).nullable(),
    /** The memory services that it allows, by their ids. An empty list: what agents remember stays in the network. Null: it says nothing about them. */
    memory: z.object({ services: z.array(z.object({ id: z.string(), title: z.string() })) }).nullable(),
    /** The places outside in which code and browsers of agents may run, by their ids. An empty list: they run in the own boxes alone. Null: it says nothing about them. */
    outside: z.object({ places: z.array(z.object({ id: z.string(), title: z.string() })) }).nullable(),
    /** The services of clouds that may check texts, by the ids of the settings file or by their kinds. An empty list: none may. Null: it says nothing about them. */
    clouds: z.object({ services: z.array(z.object({ id: z.string(), title: z.string() })) }).nullable(),
  }).nullable(),
  /** What of the version does not hold: everywhere, or in this area. `not_known`: this program is too old for it. `no_server`, `no_places`: the server that has to check is not set up. `not_allowed`: the same rules let no text go to it. `no_judge`: no model of the area looks for topics. */
  notHeld: z.array(z.object({ what: z.string(), why: z.enum(['not_known', 'no_server', 'no_places', 'not_allowed', 'no_judge', 'no_part']) })),
  /** Whether versions of Studio come in by themselves. Null: nobody has decided. */
  takes: z.boolean().nullable(),
  /** The settings file decides that (`studio.contentRules`), and no page. */
  isLocked: z.boolean(),
  choice: z.object({ by: Through, at: Time, reason: z.string() }).nullable(),
  /** The organisation in Studio with which this Runtime is connected. Null: with none, and versions come as a file. */
  studio: z.object({ organization: z.string() }).nullable(),
  /** The newest version in Studio, when it does not hold here. `problem`: `undecided`, `not_wanted`, `away`, `not_found`, or why it was refused. */
  offered: z.object({ number: z.int(), problem: z.string() }).nullable(),
  /** Whoever asks is an administrator of every area, and may bring in a version and decide. */
  mayDecide: z.boolean(),
})

/** The rules hold in every area, so a role in one of them is not enough. */
export function administersAll({ settings }: Runtime, caller: Caller): boolean {
  return caller.kind === 'person' && settings.areas.every(({ id }) => caller.areas.get(id)?.has('administrator') ?? false)
}
function assertAdministersAll(runtime: Runtime, caller: Caller): void {
  if (!administersAll(runtime, caller)) throw new HttpError('forbidden', 'These rules hold in every area of this Runtime, so this needs the role administrator in all of them.', { reason: 'not_every_area' })
}

const throughOf = (by: string, names: ReadonlyMap<string, string>): z.input<typeof Through> =>
  by === 'studio' ? { kind: 'studio', name: null } : by.startsWith('server:') ? { kind: 'server', name: by.slice('server:'.length) } : { kind: 'person', name: names.get(by) ?? null }

async function rulesIn(runtime: Runtime, area: string, caller: Caller): Promise<z.input<typeof Rules>> {
  const { organizationRules, store } = runtime
  const now: RulesNow = organizationRules.now
  const { held, taken, choice } = now
  const link = runtime.studio && (await store.asAdministrator(getStudioLink, 'studio.link'))
  const names = await namesIn(runtime, area, [taken?.by, choice?.by].filter((by) => by !== undefined))
  return {
    version: held && taken && {
      number: held.version.number, organization: held.version.organization.name, approvedAt: new Date(held.version.time), reason: held.version.reason, writtenBy: held.version.written_by, approvedBy: held.version.approved_by,
      digest: held.version.digest, takenAt: taken.at, through: throughOf(taken.by, names), models: held.models ? { names: held.models.names ?? null, labels: held.models.labels ?? [], notFrom: held.models.notFrom ?? [], notIn: held.models.notIn ?? [] } : null,
      memory: held.memory ? { services: held.memory.services.map((id) => ({ id, title: memoryServiceKind(id)?.title ?? id })) } : null,
      outside: held.outside ? { places: held.outside.places.map((id) => ({ id, title: isPlaceName(id) ? OUTSIDE_PLACES[id].title : id })) } : null,
      clouds: held.clouds ? { services: held.clouds.services.map((id) => ({ id, title: KNOWN_CLOUD_CHECKS[id] ?? runtime.settings.checks.find((server) => server.id === id)?.name ?? id })) } : null,
    },
    notHeld: organizationRules.notHeldIn(area).map(({ what, why }) => ({ what, why })),
    takes: now.takes, isLocked: now.isLocked, choice: choice && { by: throughOf(choice.by, names), at: choice.at, reason: choice.reason },
    studio: link ? { organization: link.organization } : null, offered: link ? now.offered : null, mayDecide: administersAll(runtime, caller),
  }
}

const FEATURE = 'organization_rules'
const DECIDES = { kind: 'roles', roles: ['administrator'], people: true } as const

export const organizationRulesRoutes = [
  route({
    id: 'organization_rules.get',
    method: 'GET',
    path: '/api/v1/areas/:area/organization-rules',
    who: { kind: 'roles', roles: ROLES },
    feature: FEATURE,
    summary: 'The rules of the whole organisation: which version holds in every area of this Runtime, what of it does not hold here, and whether newer ones come in from Studio by themselves.',
    answer: Rules,
    async handle({ runtime, area, caller }) {
      // another copy of the Runtime may have taken a version a moment ago
      await runtime.organizationRules.look()
      return rulesIn(runtime, area, caller)
    },
  }),
  route({
    id: 'organization_rules.take',
    method: 'POST',
    path: '/api/v1/areas/:area/organization-rules/versions',
    who: DECIDES,
    feature: FEATURE,
    summary: `Takes a version from its signed file, for every area of this Runtime: only for an administrator of all of them. Its signature has to be of a key that the settings trust ("releases.keys"). \`error.reason\` says why one is refused: ${RULES_REFUSALS.join(', ')}.`,
    file: { type: ['application/json', RULES_TYPE], max: RULES_FILE_MOST_BYTES },
    errors: ['bad_request', 'conflict'],
    answer: Rules,
    handle: async ({ runtime, area, caller, file }) => {
      assertAdministersAll(runtime, caller)
      const result = await runtime.organizationRules.take(file, personOf(caller))
      if (result.kind === 'refused') throw new HttpError(result.reason === 'older_number' || result.reason === 'other_organization' ? 'conflict' : 'bad_request', result.message, { reason: result.reason })
      return rulesIn(runtime, area, caller)
    },
  }),
  route({
    id: 'organization_rules.choose',
    method: 'PUT',
    path: '/api/v1/areas/:area/organization-rules/from-studio',
    who: DECIDES,
    feature: FEATURE,
    summary: 'Decides whether new versions of Studio come in by themselves, for every area of this Runtime: only for an administrator of all of them. The version that holds goes on holding after a no.',
    body: z.strictObject({ takes: z.boolean(), reason: reason('Say why.') }),
    errors: ['conflict'],
    answer: Rules,
    handle: async ({ runtime, area, caller, body }) => {
      assertAdministersAll(runtime, caller)
      if (!(await runtime.organizationRules.choose(body.takes, personOf(caller), body.reason))) throw new HttpError('conflict', 'The settings file of the installation decides this ("studio.contentRules").', { reason: 'locked' })
      return rulesIn(runtime, area, caller)
    },
  }),
]

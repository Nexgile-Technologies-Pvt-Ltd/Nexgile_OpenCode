/**
 * Who may use the tools for the company map at `/mcp` (USE-8), and where (docs/cloud/company-map-from-other-tools.md).
 *
 * - They are there in those organisations of the caller in which `cloud.company_map` is on and no administrator keeps other AI tools out of the map. Asking a source takes
 *   `cloud.data_agent` as well.
 * - Each call is decided as one of the REST API: membership, suspension, single sign-on, addresses, the role, and the scope (`decide`). What is in the map for this person, which
 *   source they may ask and which rows they get is said where everybody asks (company-map/, data-connections/).
 * - The token of a service looks at the map as a program without a person. It gets no value.
 */
import { SPECS_MCP_LIMITS } from '@nexgile/platform-client/mcp-tools'
import { type Db, type OrgTx } from '@nexgile/db'
import type { Action } from '../../authz/actions.ts'
import { type Allowed, decide, defaultResourceGrants, isServiceToken } from '../../authz/authorize.ts'
import type { Viewer } from '../../company-map/access.ts'
import { COMPANY_MAP_FLAG } from '../../company-map/flag.ts'
import { readHead } from '../../company-map/store.ts'
import { DATA_FLAG } from '../../data-connections/env.ts'
import type { AppDeps } from '../../http/deps.ts'
import { addressRefusedWords, McpToolFailure } from '../errors.ts'
import { OrganisationRefuses, refused as refusedWords } from '../cowork/access.ts'
import type { McpOrganisation, McpStore } from '../store.ts'
import type { McpToolContext, McpToolDeps } from '../tools/define.ts'
import { noteScope } from '../tools/lookup.ts'
import { MAP_CLOSED, MAP_OFF, NO_ORGANISATION } from './scopes.ts'

export interface MapOrganisation extends McpOrganisation {
  /** Its sources can be asked from here. */
  asks: boolean
}
/** What the endpoint knows of a caller of these tools, once for a request. */
export interface MapCaller {
  /** Empty: the tools are not listed, and a call says `without`. */
  organisations: readonly MapOrganisation[]
  without: string
  /** The question of this request (questions.ts). Absent: the answer is no stream, so a question has less time. */
  asks?: {
    /** Ends when the caller goes away, gives up, or may not ask any more. */
    signal: AbortSignal
    /** A place among the questions that this caller asks at once. `waits` is told while there is none. */
    place(waits: () => void): Promise<() => void>
    /** Tells the caller how far it is. */
    tell(message: string): void
  }
}

type Flags = Pick<AppDeps['flags'], 'isEnabled' | 'isOpenForAnybody'>

export interface MapPerson {
  userId: string
  /** The one of an API token. */
  onlyOrgId?: string | null
  /** The token of a service: whoever made it can be gone. */
  isService?: boolean
  /** Our own program asks (USE-2 #2466): what an administrator says about other AI tools is not about it. */
  isOurs?: boolean
}

/** The organisations whose map other AI tools may read for this caller, and why there is none. */
export async function organisationsWithMap({ flags, db }: { flags: Flags; db: Pick<Db, 'withOrg'> }, store: Pick<McpStore, 'organisations'>, { userId, onlyOrgId = null, isService = false, isOurs = false }: MapPerson): Promise<Pick<MapCaller, 'organisations' | 'without'>> {
  // nobody has them while the switch is on for nobody, so nothing is read then
  if (!flags.isOpenForAnybody(COMPANY_MAP_FLAG)) return { organisations: [], without: MAP_OFF }
  const all = isService ? await ofService(db, onlyOrgId) : await store.organisations(userId, SPECS_MCP_LIMITS.organisations, onlyOrgId)
  const person = isService ? {} : { userId }
  const on = all.filter(({ id }) => flags.isEnabled(COMPANY_MAP_FLAG, { orgId: id, ...person }))
  const organisations: MapOrganisation[] = []
  for (const org of on) if (isOurs || (await db.withOrg(org.id, letsIn, { ...person, name: 'mcp.company_map.lets_in' }))) organisations.push({ ...org, asks: flags.isEnabled(DATA_FLAG, { orgId: org.id, ...person }) })
  return { organisations, without: all.length === 0 ? NO_ORGANISATION : on.length === 0 ? MAP_OFF : MAP_CLOSED }
}
const letsIn = async (tx: OrgTx): Promise<boolean> => (await readHead(tx)).otherTools
async function ofService(db: Pick<Db, 'withOrg'>, orgId: string | null): Promise<McpOrganisation[]> {
  if (orgId === null) return []
  const rows = await db.withOrg(orgId, (tx) => tx.named('mcp.company_map.organisation')<{ id: string; slug: string; name: string }>`select id, slug, name from organizations where id = ${orgId} and deleted_at is null`, { name: 'mcp.company_map.organisation' })
  return rows.map(({ id, slug, name }) => ({ id, slug, name, standing: { role: 'viewer' } }))
}

/** The one organisation that a call is about. With several it has to say which. */
export function named(ctx: McpToolContext, slug: string | undefined, needs: 'map' | 'sources' = 'map'): MapOrganisation {
  const all = ctx.companyMap?.organisations ?? []
  const slugs = all.map((org) => org.slug)
  const [one, ...others] = slug === undefined ? all : all.filter((org) => org.slug === slug)
  if (!one) throw new McpToolFailure('not_found', `There is no company map for other AI tools in an organisation "${slug}". There is one in: ${slugs.join(', ')}.`)
  if (others.length > 0) throw new McpToolFailure('invalid_input', `The person is in several organisations that have a company map: ${slugs.join(', ')}. Say which one in organisation. Ask them when you do not know it.`, { organisations: slugs })
  noteScope(ctx, one)
  if (needs === 'sources' && !one.asks) throw new McpToolFailure('feature_disabled', `The systems of ${one.slug} cannot be asked from other AI tools for now. Its company map can be read. Tell the person, and give no number.`)
  return one
}

const MAY_NOT: Readonly<Partial<Record<Action, string>>> = {
  'data.ask': 'may look at the company map and not ask the systems behind it',
  'company_map.write': 'may look at the company map and not propose anything for it',
}
/** The organisation's own say in the transaction of the work, and the caller as the map knows one. */
export async function enter(deps: McpToolDeps, tx: OrgTx, ctx: McpToolContext, org: Pick<McpOrganisation, 'id' | 'slug'>, action: Extract<Action, 'company_map.read' | 'company_map.write' | 'data.ask'>): Promise<Viewer> {
  const decision = await decideFor(deps, tx, ctx, org.id, action)
  if (decision.allow) return viewerFor(ctx, decision)
  if (decision.address) throw new OrganisationRefuses(...addressRefusedWords(org.slug, decision.address))
  if (decision.reason === 'role' && MAY_NOT[action]) throw new OrganisationRefuses('forbidden', `The person ${MAY_NOT[action]}, because of their role in ${org.slug}. An owner or admin can change it. Tell them, and do not try again.`)
  throw refusedWords(decision.reason, org.slug)
}
const decideFor = (deps: McpToolDeps, tx: OrgTx, { principal }: Pick<McpToolContext, 'principal'>, orgId: string, action: Action) =>
  decide(tx, principal, action, { orgId }, defaultResourceGrants, { ssoEnforcementOff: deps.app.config.sso.enforcementOff, addresses: deps.app.addressLists })
/** Never `isPerson`: a program gets what counts, and no draft, whoever it works for. */
const viewerFor = ({ principal }: Pick<McpToolContext, 'principal'>, { standing }: Allowed): Viewer => ({ userId: isServiceToken(principal) ? null : principal.userId, standing, isPerson: false })

/** Whether the same question would be let in now: the switches, the organisation's word on other AI tools, and all that `enter` looks at. */
export async function stillLetIn(deps: McpToolDeps, tx: OrgTx, ctx: Pick<McpToolContext, 'principal'>, orgId: string): Promise<boolean> {
  const { flags } = deps.app
  const who = { orgId, userId: ctx.principal.userId }
  if (!flags.isEnabled(COMPANY_MAP_FLAG, who) || !flags.isEnabled(DATA_FLAG, who)) return false
  return (await letsIn(tx)) && (await decideFor(deps, tx, ctx, orgId, 'data.ask')).allow
}

/**
 * SWI-2 (#2272): a connection to another system is tried with a real account, step by step, and then switched on (docs/specs/connection-tries.md).
 *
 * - **A try** goes on in one organisation where the person is an Owner or Admin, one at a time for each system. As long as it goes on, the
 *   system is open there alone (`FlagRules.places`, `isTry`), and closed again when it ends. What it brought stays.
 * - **A step** is checked in any order and as often as somebody likes; what was seen once stays seen. After the last one the try is over and
 *   what the steps counted is the **proof** (proofs.ts).
 * - **On** for one organisation or for all needs a proof of the code that runs (`TRY_CODE`). **Off** needs nothing and is there at any time.
 *
 * All of a change is one transaction under a lock of the system: the try, its proof, the rules of the switch with their own record
 * (`changeFlagIn`), and a line in the record of the organisation. The looks at the other system run before it, outside of any transaction.
 */
import { CONNECTION_TRY_LIMITS as L, TRY_PLACES, TRY_SWITCHES, type ConnectionNumbers, type ConnectionTries, type ConnectionTry, type ConnectionTryDetail, type ConnectionTryState, type ConnectionTryStep, type FlagKey, type TryPlace, type TrySwitchBody } from '@nexgile/platform-client'
import type { Tx } from '@nexgile/db'
import type { AuditAction } from '../../audit.ts'
import { orgIdForSlug } from '../../beta/allowlist.ts'
import { FlagRulesSchema, type FlagRules, type PlaceRule } from '../../flags/flags.ts'
import { flagDefinition } from '../../flags/registry.ts'
import { changeFlagIn, FlagChangeError } from '../../flags/store.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { ConnectionCaller } from '../../knowledge/connections/service.ts'
import { TRY_CODE } from './code.ts'
import { failed, passed, type Look, type TryAt } from './plan.ts'
import { planOf } from './plans.ts'
import { insertProof, newestProofs, type ProofRow } from './proofs.ts'
import { endTry, goingTries, insertTry, keepStep, livingOf, lockPlace, nameOf, organizationsOf, organizationsToTryIn, stepsOf, type Going, type StepRow } from './store.ts'

export type TriesEnv = Pick<AppDeps, 'auditSink' | 'config' | 'db' | 'flags' | 'knowledgeConnections' | 'knowledgeTranscriber' | 'logger' | 'now'>

/** Who runs the product and asks (operators.ts). */
export interface Operator {
  userId: string
  email: string
  meta: NonNullable<ConnectionCaller['meta']>
  /** Whether they are an Owner or Admin there, as the routes of that organisation would say; it throws when they are not. */
  requireAdmin(orgId: string): Promise<void>
}

const DAY = 86_400_000
const SWITCHES = [...new Set(Object.values(TRY_SWITCHES))]
type Rules = ReadonlyMap<string, FlagRules>

const conflict = (reason: string, message: string) => new ApiError('conflict', message, { details: { reason } })
const offByHand = () => conflict('off_by_hand', 'This switch was turned off with the command line. Turn it on there first.')
const notTrying = () => conflict('not_trying', 'Nobody tries this connection now. Begin a try first.')

// ── reading ──────────────────────────────────────────────────────────────────

async function rulesOf(tx: Tx): Promise<Rules> {
  const rows = await tx.named('specs.connection_tries.rules')<{ key: string; rules: unknown }>`select key, rules from feature_flags where key = any(${SWITCHES}::text[])`
  return new Map(rows.map((row) => [row.key, FlagRulesSchema.parse(row.rules)]))
}

const isOffByHand = (env: TriesEnv, rules: FlagRules | undefined): boolean => rules !== undefined && (!rules.enabled || (rules.environments !== undefined && !rules.environments.includes(env.config.env)))
/** On for all without this page: a share of 100 percent, or by default. */
const isOpenByHand = (key: FlagKey, rules: FlagRules | undefined): boolean => (rules?.percent ?? 0) >= 100 || flagDefinition(key)?.defaultOn === true
const openedOrgs = (rule: PlaceRule | undefined): Array<{ id: string; since: string; isTry: boolean }> => Object.entries(rule?.orgs ?? {}).map(([id, o]) => ({ id, since: o.since, isTry: o.isTry === true }))

interface Stand {
  rules: FlagRules | undefined
  proof: ProofRow | undefined
  going: Going | undefined
  steps: readonly StepRow[]
}

function stateOf(env: TriesEnv, place: TryPlace, { rules, proof, going }: Stand): ConnectionTryState {
  if (!isOffByHand(env, rules)) {
    const rule = rules?.places?.[place]
    if (rule?.everybody || isOpenByHand(TRY_SWITCHES[place], rules)) return 'on_for_all'
    if (openedOrgs(rule).some((o) => !o.isTry) || (rules?.allowOrgs?.length ?? 0) > 0 || (rules?.percent ?? 0) > 0) return 'on_for_some'
  }
  return going ? 'trying' : proof ? 'tried' : 'not_tried'
}

async function tryJson(tx: Tx, env: TriesEnv, place: TryPlace, stand: Stand): Promise<ConnectionTry> {
  const plan = planOf(place)
  const { rules, proof, going, steps } = stand
  const rule = rules?.places?.[place]
  const ids = plan.steps.map((s) => s.id)
  return {
    place,
    switch: TRY_SWITCHES[place],
    state: stateOf(env, place, stand),
    steps: ids.length,
    done: steps.filter((s) => s.state === 'passed' && ids.includes(s.step)).length,
    minutes: plan.minutes,
    cost: plan.cost,
    needs: [...plan.needs],
    proof: proof ? { at: proof.at.toISOString(), by: await nameOf(tx, proof.triedBy), version: proof.version, isOld: proof.codeVersion !== TRY_CODE[place].version } : null,
    trying: going ? { organization: going.organization, since: going.since.toISOString(), by: going.by } : null,
    organizations: new Set([...openedOrgs(rule).flatMap((o) => (o.isTry ? [] : [o.id])), ...(rules?.allowOrgs ?? [])]).size,
    everybodySince: rule?.everybody ?? null,
    isOffByHand: isOffByHand(env, rules),
  }
}

/** The rules as the page shows them: an organisation that was deleted is no organisation that has it. */
async function livingRules(tx: Tx): Promise<Rules> {
  const all = await rulesOf(tx)
  const placesOf = (rules: FlagRules) => Object.entries(rules.places ?? {})
  const named = [...all.values()].flatMap((rules) => [...(rules.allowOrgs ?? []), ...placesOf(rules).flatMap(([, rule]) => Object.keys(rule.orgs ?? {}))])
  const there = await livingOf(tx, [...new Set(named)])
  return new Map(
    [...all].map(([key, rules]) => [
      key,
      {
        ...rules,
        ...(rules.allowOrgs && { allowOrgs: rules.allowOrgs.filter((id) => there.has(id)) }),
        ...(rules.places && { places: Object.fromEntries(placesOf(rules).map(([place, rule]) => [place, { ...rule, ...(rule.orgs && { orgs: Object.fromEntries(Object.entries(rule.orgs).filter(([id]) => there.has(id))) }) }])) }),
      },
    ]),
  )
}

/** All that is read once for every system. */
async function stands(tx: Tx): Promise<(place: TryPlace) => Stand> {
  const [rules, proofs, going] = [await livingRules(tx), await newestProofs(tx), (await goingTries(tx)).filter((g) => !g.isGone)]
  const steps = await stepsOf(tx, going)
  return (place) => {
    const mine = going.find((g) => g.place === place)
    return { rules: rules.get(TRY_SWITCHES[place]), proof: proofs.get(place), going: mine, steps: mine ? steps.filter((s) => s.tryId === mine.id) : [] }
  }
}

export const listTries = (env: TriesEnv): Promise<ConnectionTries> =>
  env.db.system(
    'connection_tries',
    async (tx) => {
      const standOf = await stands(tx)
      const items: ConnectionTry[] = []
      for (const place of TRY_PLACES) items.push(await tryJson(tx, env, place, standOf(place)))
      return { items }
    },
    { name: 'specs.connection_tries.list' },
  )

/** The steps of the try that goes on; without one, what the last proof saw. */
function stepsJson(place: TryPlace, { going, steps, proof }: Stand): ConnectionTryStep[] {
  const proved = going ? undefined : proof
  return planOf(place).steps.map(({ id, check }) => {
    const base = { id, isQuestion: check === undefined }
    const row = steps.find((s) => s.step === id)
    if (row) return { ...base, state: row.state, seen: row.seen, wrong: row.wrong, times: row.times, at: row.at.toISOString(), version: row.version }
    const was = proved?.steps.find((s) => s.id === id)
    if (was) return { ...base, state: 'passed', seen: was.seen, wrong: null, times: 1, at: was.at, version: proved!.version }
    return { ...base, state: 'open', seen: [], wrong: null, times: 0, at: null, version: null }
  })
}

async function detailIn(tx: Tx, env: TriesEnv, place: TryPlace, userId: string): Promise<ConnectionTryDetail> {
  const stand = (await stands(tx))(place)
  const plan = planOf(place)
  const now = env.now()
  const numbers = async (orgId: string | null, since: string | null): Promise<ConnectionNumbers> => {
    const from = new Date(Math.max(since ? Date.parse(since) : 0, now - L.numbersDays * DAY))
    return { since: from.toISOString(), ...(await plan.numbers(tx, orgId, from)) }
  }
  const base = await tryJson(tx, env, place, stand)
  const { rules } = stand
  const opened = base.isOffByHand ? [] : openedOrgs(rules?.places?.[place])
  const byHand = base.isOffByHand ? [] : (rules?.allowOrgs ?? []).filter((id) => !opened.some((o) => o.id === id && !o.isTry))
  const on: ConnectionTryDetail['on'] = []
  for (const organization of await organizationsOf(tx, [...opened.map((o) => o.id), ...byHand], L.shown)) {
    const rule = opened.find((o) => o.id === organization.id)
    const isByHand = byHand.includes(organization.id)
    on.push({ organization, since: isByHand ? null : rule!.since, isTry: !isByHand && rule!.isTry, isByHand, numbers: await numbers(organization.id, isByHand ? null : rule!.since) })
  }
  return {
    ...base,
    list: stepsJson(place, stand),
    mine: await organizationsToTryIn(tx, userId, L.shown),
    on,
    everybody: base.state === 'on_for_all' ? await numbers(null, base.everybodySince) : null,
  }
}

export const getTry = (env: TriesEnv, who: Operator, place: TryPlace): Promise<ConnectionTryDetail> => env.db.system('connection_tries', (tx) => detailIn(tx, env, place, who.userId), { name: 'specs.connection_tries.get' })

// ── changing ─────────────────────────────────────────────────────────────────

/** One change of a system, in one transaction under its lock; the answer is how it stands afterwards. */
async function change(env: TriesEnv, who: Operator, place: TryPlace, work: (c: Change) => Promise<void>): Promise<ConnectionTryDetail> {
  const at = new Date(env.now())
  const detail = await env.db.system(
    'connection_tries',
    async (tx) => {
      await lockPlace(tx, place)
      await work(new Change(tx, env, who, place, at))
      return detailIn(tx, env, place, who.userId)
    },
    { name: 'specs.connection_tries.change' },
  )
  // the others hear of it over the database; the next request of this person may come here
  await env.flags.reread()
  return detail
}

class Change {
  constructor(
    readonly tx: Tx,
    private readonly env: TriesEnv,
    private readonly who: Operator,
    private readonly place: TryPlace,
    readonly at: Date,
  ) {}

  async going(): Promise<Going | undefined> {
    return (await goingTries(this.tx)).find((g) => g.place === this.place)
  }

  async rules(): Promise<FlagRules | undefined> {
    return (await rulesOf(this.tx)).get(TRY_SWITCHES[this.place])
  }

  async requireNotOff(): Promise<void> {
    if (isOffByHand(this.env, await this.rules())) throw offByHand()
  }

  /** Changes for whom the system is open, in the rules of its switch: their history and their record are written with it. */
  async open(reason: string, update: (rule: PlaceRule) => PlaceRule): Promise<void> {
    await changeFlagIn(
      this.tx,
      TRY_SWITCHES[this.place],
      (before) => {
        const { places: _, ...rest } = before ?? { enabled: true }
        const rule = update(before?.places?.[this.place] ?? {})
        const orgs = Object.keys(rule.orgs ?? {}).length > 0 ? rule.orgs : undefined
        const others = Object.entries(before?.places ?? {}).filter(([place]) => place !== this.place)
        const places = Object.fromEntries([...others, ...(rule.everybody || orgs ? [[this.place, { ...(rule.everybody && { everybody: rule.everybody }), ...(orgs && { orgs }) }] as const] : [])])
        return { ...rest, ...(Object.keys(places).length > 0 && { places }) }
      },
      { audit: this.env.auditSink, operator: this.who.email, reason, now: () => this.at },
    ).catch((err: unknown) => {
      if (err instanceof FlagChangeError) throw conflict('switch_refused', 'The switch did not take this change. It can be on for 1,000 organisations by themselves, and then for all.')
      throw err
    })
  }

  /** In the record of the organisation it is about. */
  async record(action: Extract<AuditAction, `admin.connection_${string}`>, orgId: string, details: Record<string, unknown>): Promise<void> {
    await this.env.auditSink.record({ action, orgId, actor: { type: 'user', id: this.who.userId }, target: { type: 'organization', id: orgId }, outcome: 'success', ...this.who.meta, details: { place: this.place, ...details } }, this.tx)
  }

  /** The try is over, and what was open only for it is closed. */
  async end(going: Going, how: 'passed' | 'given_up'): Promise<void> {
    await endTry(this.tx, going.id, how, this.at)
    const id = going.organization.id
    await this.open(how === 'passed' ? 'A try with a real account is over: every step was seen' : 'A try with a real account was given up', (rule) => (rule.orgs?.[id]?.isTry ? { ...rule, orgs: without(rule.orgs, id) } : rule))
    if (!going.isGone) await this.record('admin.connection_try_ended', id, { how })
  }
}

const without = <V>(record: Readonly<Record<string, V>> | undefined, key: string): Record<string, V> => Object.fromEntries(Object.entries(record ?? {}).filter(([k]) => k !== key))

/** Begins a try in the organisation, or goes on with the one that is there. */
export async function startTry(env: TriesEnv, who: Operator, place: TryPlace, orgId: string): Promise<ConnectionTryDetail> {
  await who.requireAdmin(orgId)
  return change(env, who, place, async (c) => {
    const going = await c.going()
    if (going?.organization.id === orgId) return
    if (going && !going.isGone) throw conflict('tried_elsewhere', 'Somebody tries this connection in another organisation. End that try first.')
    await c.requireNotOff()
    if (going) await c.end(going, 'given_up')
    await insertTry(c.tx, { id: Bun.randomUUIDv7(), orgId, place, by: who.userId, at: c.at })
    await c.open('A try with a real account', (rule) => ({ ...rule, orgs: { ...rule.orgs, [orgId]: rule.orgs?.[orgId] ?? { since: c.at.toISOString(), isTry: true } } }))
    await c.record('admin.connection_try_started', orgId, {})
  })
}

/** Gives the try up. What it brought stays, and so does what its steps saw. */
export const giveUp = (env: TriesEnv, who: Operator, place: TryPlace): Promise<ConnectionTryDetail> =>
  change(env, who, place, async (c) => {
    const going = await c.going()
    if (going) await c.end(going, 'given_up')
  })

/** Looks at one step, or takes the answer to a question. After the last one the try is over and proved. */
export async function checkStep(env: TriesEnv, who: Operator, place: TryPlace, id: string, answer: 'yes' | 'no' | undefined): Promise<ConnectionTryDetail> {
  const { steps } = planOf(place)
  const step = steps.find((s) => s.id === id)
  if (!step) throw new ApiError('not_found', 'This connection has no such step.')
  if (step.check ? answer !== undefined : answer === undefined) throw new ApiError('validation_failed', undefined, { details: [{ path: 'answer', message: step.check ? 'is for a question only: this step checks itself' : 'is needed: this step is a question' }] })
  const going = await env.db.system('connection_tries', async (tx) => (await goingTries(tx)).find((g) => g.place === place && !g.isGone), { name: 'specs.connection_tries.going' })
  if (!going) throw notTrying()
  const orgId = going.organization.id
  await who.requireAdmin(orgId)
  const code = TRY_CODE[place].version
  const look: Look = step.check
    ? await step.check({
        orgId, began: going.since, now: new Date(env.now()), deps: env,
        caller: { orgId, userId: who.userId, meta: who.meta },
        // counted for the platform: what a person chose for themselves alone, and what only some may read, is a number here too
        read: (name, work) => env.db.withOrg(orgId, work, { name: `specs.connection_tries.${name}`, files: 'platform' }),
      } satisfies TryAt)
    : answer === 'yes'
      ? passed()
      : failed('answered_no')
  // words of ours and numbers: never what the other system said
  env.logger.info('A step of a try was looked at', { event: 'connection_try.step', org_id: orgId, place, step: id, result: look.state, ...(look.state !== 'passed' && { wrong: look.wrong }) })
  return change(env, who, place, async (c) => {
    const now = await c.going()
    // somebody ended it meanwhile: the page shows that
    if (now?.id !== going.id) return
    await keepStep(c.tx, { orgId, tryId: going.id, step: id, look, isQuestion: !step.check, at: c.at, codeVersion: code, version: env.config.version })
    const seen = await stepsOf(c.tx, [going])
    const done = steps.flatMap((s) => seen.find((row) => row.step === s.id && row.state === 'passed') ?? [])
    if (done.length < steps.length) return
    await insertProof(c.tx, {
      id: Bun.randomUUIDv7(), place, codeVersion: code, version: env.config.version, at: c.at, triedBy: who.userId,
      steps: done.map((row) => ({ id: row.step, seen: row.seen, at: row.at.toISOString() })),
    })
    await c.end(now, 'passed')
  })
}

/** On or off, for one organisation or for all. On needs a proof of the code that runs. */
export const switchPlace = (env: TriesEnv, who: Operator, place: TryPlace, { on, orgSlug }: TrySwitchBody): Promise<ConnectionTryDetail> =>
  change(env, who, place, async (c) => {
    const { tx, at } = c
    if (on) {
      await c.requireNotOff()
      const proof = (await newestProofs(tx)).get(place)
      if (!proof) throw conflict('no_proof', 'Nobody tried this connection with a real account yet. Try it first.')
      if (proof.codeVersion !== TRY_CODE[place].version) throw conflict('old_proof', 'This connection was tried with an older version of the product. Try it once more.')
    }
    if (orgSlug === undefined) return c.open(on ? 'On for all organisations' : 'Off again for all organisations', ({ everybody, ...rule }) => (on ? { ...rule, everybody: everybody ?? at.toISOString() } : rule))
    const orgId = await orgIdForSlug(tx, orgSlug)
    if (!orgId) throw new ApiError('not_found', 'No organisation has this address.', { details: { reason: 'no_organization' } })
    const isTried = (await c.going())?.organization.id === orgId
    let isChanged = false
    await c.open(on ? 'On for one organisation' : 'Off again for one organisation', (rule) => {
      const was = rule.orgs?.[orgId]
      const next = on ? (was && !was.isTry ? was : { since: at.toISOString() }) : isTried ? { since: was?.since ?? at.toISOString(), isTry: true as const } : undefined
      isChanged = on ? next !== was : was !== undefined && !was.isTry
      return { ...rule, orgs: next ? { ...rule.orgs, [orgId]: next } : without(rule.orgs, orgId) }
    })
    if (isChanged) await c.record('admin.connection_switched', orgId, { on })
  })

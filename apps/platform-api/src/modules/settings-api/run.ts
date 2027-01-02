/**
 * Reading, making, changing, deleting and checking a setting (CLI-10), the same way for every kind. What a kind does is in `kinds/`.
 *
 * A change reads what is there, compares it with the tag that the caller saw, and writes, in one transaction wherever the page's own route works in the
 * transaction of its request. Where that route asks somebody else first (a Git host, a warehouse), it opens its own, and the version that the page sends along
 * keeps two changes apart.
 */
import { randomUUID } from 'node:crypto'
import type { OrgTx } from '@nexgile/db'
import { ROUTES, SETTINGS_KIND_NAMES, SETTINGS_ONE, settingsScopes, type CheckedAnswer, type ManagedSetting, type RouteId, type SettingsItem, type SettingsKind } from '@nexgile/platform-client'
import { settingsKind } from '@nexgile/platform-client/schemas/settings-kinds'
import { scopesOf } from '../../authz/authorize.ts'
import { auditActor } from '../../audit/route-hook.ts'
import { insufficientScope } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { switchedOff } from '../../flags/registry.ts'
import { gatesOf, NotAsked, type Asking, type PageRoutes } from './call.ts'
import type { Calls, Found, SettingsDriver } from './driver.ts'
import { KIND_WORDS } from './kinds/words.ts'
import { dropMark, readMarks, setMark } from './marks.ts'
import { afterOf, changedValue, cursorOf, isTwin, nameOf, tagOf, wholeValue, type Json } from './value.ts'

type Drivers = Readonly<Record<SettingsKind, SettingsDriver<any>>>
type Doing = 'create' | 'change' | 'delete'
interface Written {
  value: Json
  managedByCode?: boolean
}
export interface Checked {
  kind: SettingsKind
  id?: string
  as?: string
  value?: Json
  gone?: true
}

/** The lists that were read already, by kind, and who reads one of them or takes it from there. */
type Lists = Map<SettingsKind, readonly Found<Json>[]>
type Every = (kind: SettingsKind, c: Calls) => Promise<readonly Found<Json>[]>

const oneByOne = async <A, B>(all: readonly A[], work: (one: A) => Promise<B>): Promise<B[]> => {
  const out: B[] = []
  for (const one of all) out.push(await work(one))
  return out
}
const byId = (a: Found<Json>, b: Found<Json>) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
const missing = () => new ApiError('not_found')
const there = (kind: SettingsKind, id: string) => new ApiError('conflict', `There is one already (${kind}).`, { details: { reason: 'exists', kind, id } })
const cannot = (kind: SettingsKind, what: Doing) => new ApiError('method_not_allowed', `A setting of the kind ${kind} cannot be ${what === 'create' ? 'made' : what === 'change' ? 'changed' : 'deleted'} through the API.`, { details: { reason: 'not_possible', kind, may: settingsKind(kind).may } })

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
export function canBeId(kind: SettingsKind, id: string): boolean {
  const { one, named, words } = settingsKind(kind)
  if (one) return id === SETTINGS_ONE
  return named === true || (words ? words.some((word) => id.slice(36) === `-${word}`) && UUID.test(id.slice(0, 36)) : UUID.test(id))
}

/** Everything that was tried goes with the transaction. */
class TakenBack extends Error {}

export class Settings {
  constructor(
    private readonly deps: AppDeps,
    private readonly routes: PageRoutes,
    private readonly drivers: Drivers,
  ) {
    for (const kind of SETTINGS_KIND_NAMES) {
      const { routes: named, ...d } = drivers[kind]
      for (const id of [...named.read, ...(named.create ?? []), ...(named.change ?? []), ...(named.delete ?? [])]) routes.use(id)
      for (const what of ['create', 'change', 'delete'] as const) {
        if (settingsKind(kind).may.includes(what) !== (d[what] !== undefined && (named[what]?.length ?? 0) > 0)) throw new Error(`the kind ${kind} of the settings API does not agree with what it may do (${what})`)
      }
    }
  }

  /** The switch of what the kind is about. */
  isOn = (kind: SettingsKind, ctx: RequestContext): boolean => {
    const who = this.whoOf(ctx)
    return this.drivers[kind].routes.read.every((id) => switchedOff(this.deps.flags, id, gatesOf(id, ctx), who) === null)
  }
  private whoOf = (ctx: RequestContext) => ({ orgId: ctx.org!.orgId, userId: ctx.principal.kind === 'user' || ctx.principal.kind === 'api_token' ? ctx.principal.userId : null })

  /** Whether it is about the company map alone while that is switched off: then nobody is told that there is such a thing (#2424). */
  isOfMapThatIsOff = ({ routes, starts = [] }: { routes: readonly RouteId[]; starts?: readonly string[] }, ctx: RequestContext): boolean => {
    const ids = [...routes, ...(Object.keys(ROUTES) as RouteId[]).filter((id) => starts.some((start) => id.startsWith(start)))]
    return ids.length > 0 && ids.every((id) => gatesOf(id, ctx).includes('cloud.company_map')) && !this.deps.flags.isEnabled('cloud.company_map', this.whoOf(ctx))
  }
  isHidden = (kind: SettingsKind, ctx: RequestContext): boolean => this.isOfMapThatIsOff({ routes: this.drivers[kind].routes.read }, ctx)

  private named(kind: SettingsKind, ...whats: Array<Doing | 'read'>): RouteId[] {
    const { routes } = this.drivers[kind]
    return whats.flatMap((what) => [...(routes[what] ?? [])])
  }
  /** Whether what is read and what is written can be one transaction. */
  private isOne = (kind: SettingsKind, ...whats: Doing[]): boolean => !this.drivers[kind].ownTransaction && this.named(kind, 'read', ...whats).every((id) => this.routes.sharesTransaction(id))

  /** A token needs the scope of the area; whoever writes may read. */
  private scoped(kind: SettingsKind, ctx: RequestContext, what: 'read' | 'write'): void {
    const scopes = scopesOf(ctx.principal)
    if (!scopes) return
    const { read, write } = settingsScopes(settingsKind(kind).area)
    if (what === 'read' && !scopes.includes(read) && !scopes.includes(write)) throw insufficientScope([read])
    if (what === 'write' && !scopes.includes(write)) throw insufficientScope([write])
  }
  private mayWrite(kind: SettingsKind, ctx: RequestContext): boolean {
    try {
      this.scoped(kind, ctx, 'write')
      return true
    } catch {
      return false
    }
  }

  private calls(kind: SettingsKind, about: Omit<Asking, 'counted'>, ...whats: Array<Doing | 'read'>): Calls {
    const asking: Asking = { ...about, counted: new Set() }
    const may = new Set(this.named(kind, 'read', ...whats))
    return {
      orgId: asking.ctx.org!.orgId,
      ctx: asking.ctx,
      tx: asking.tx,
      call: (id, sent = {}) => {
        if (!may.has(id)) throw new Error(`the kind ${kind} of the settings API does not name the route ${id} for this`)
        return this.routes.call(id, sent, asking)
      },
    }
  }

  /** Runs `work` in one transaction of the organisation. The rights are asked for route by route. */
  private async inOne<T>(ctx: RequestContext, name: string, work: (tx: OrgTx) => Promise<T>): Promise<T> {
    const done = await this.deps.authorizer.inOrg(ctx.principal, 'org.read', { orgId: ctx.org!.orgId }, ({ tx }) => work(tx), { name })
    // whoever got here was let in a moment ago
    if (!done.allowed) throw missing()
    return done.value
  }
  private reading<T>(kind: SettingsKind, ctx: RequestContext, work: (c: Calls) => Promise<T>): Promise<T> {
    this.scoped(kind, ctx, 'read')
    if (!this.isOne(kind)) return work(this.calls(kind, { ctx }))
    return this.inOne(ctx, 'settings_api.read', (tx) => work(this.calls(kind, { ctx, tx })))
  }

  private async page(kind: SettingsKind, c: Calls, { limit, cursor }: { limit: number; cursor?: string }): Promise<{ items: Found<Json>[]; nextCursor: string | null }> {
    const { items, nextCursor } = await this.drivers[kind].list(c, { limit, ...(cursor !== undefined && { cursor }) })
    if (nextCursor !== undefined) return { items, nextCursor }
    const after = cursor === undefined ? null : afterOf(cursor)
    const rest = [...items].sort(byId).filter((i) => after === null || i.id > after)
    const some = rest.slice(0, limit)
    return { items: some, nextCursor: rest.length > limit ? cursorOf(some.at(-1)!.id) : null }
  }
  private async every(kind: SettingsKind, c: Calls): Promise<Found<Json>[]> {
    const all: Found<Json>[] = []
    let cursor: string | undefined
    do {
      const page: { items: Found<Json>[]; nextCursor?: string | null } = await this.drivers[kind].list(c, { limit: 100, ...(cursor !== undefined && { cursor }) })
      all.push(...page.items)
      cursor = page.nextCursor ?? undefined
    } while (cursor !== undefined)
    return all
  }
  /** `every`: the list of all where it is asked for, for whoever has read it already. */
  private async find(kind: SettingsKind, c: Calls, id: string, every: Every = (k, calls) => this.every(k, calls)): Promise<Found<Json> | null> {
    const d = this.drivers[kind]
    return d.find ? d.find(c, id) : ((await every(kind, c)).find((i) => i.id === id) ?? null)
  }
  private async twin(kind: SettingsKind, c: Calls, value: Json, every: Every = (k, calls) => this.every(k, calls)): Promise<string | null> {
    const d = this.drivers[kind]
    return d.twin ? d.twin(c, value) : ((await every(kind, c)).find((i) => isTwin(kind, value, i))?.id ?? null)
  }
  /** What a whole set of the kind would have to name. */
  private ids = async (kind: SettingsKind, c: Calls): Promise<string[]> => this.drivers[kind].ids?.(c) ?? (await this.every(kind, c)).map((i) => i.id)

  private asKept = async (kind: SettingsKind, c: Calls, given: Json, was: Found<Json>): Promise<Json> => (await this.drivers[kind].asKept?.(c, given, was)) ?? given

  /** Marks are read and written in the transaction of the change, or, without one, in their own. */
  private withMarks<T>(ctx: RequestContext, tx: OrgTx | undefined, work: (tx: OrgTx) => Promise<T>): Promise<T> {
    return tx ? work(tx) : this.deps.db.withOrg(ctx.org!.orgId, work, { name: 'settings_api.marks' })
  }
  private async items(kind: SettingsKind, c: Calls, found: readonly Found<Json>[]): Promise<SettingsItem[]> {
    const marks = found.length === 0 ? [] : await this.withMarks(c.ctx, c.tx, (tx) => readMarks(tx, [kind], found.map((f) => f.id)))
    const by = new Map(marks.map((m) => [m.id, m.mark]))
    return found.map((f) => ({ kind, id: f.id, value: f.value, about: f.about ?? {}, etag: tagOf(f), managedByCode: by.get(f.id) ?? null }))
  }

  async list(kind: SettingsKind, ctx: RequestContext, query: { limit: number; cursor?: string }) {
    return this.reading(kind, ctx, async (c) => {
      const { items, nextCursor } = await this.page(kind, c, query)
      return { items: await this.items(kind, c, items), nextCursor }
    })
  }

  async get(kind: SettingsKind, ctx: RequestContext, id: string): Promise<SettingsItem> {
    return this.reading(kind, ctx, async (c) => {
      const found = await this.find(kind, c, id)
      if (!found) throw missing()
      return (await this.items(kind, c, [found]))[0]!
    })
  }

  /** Runs a write: its scope, its rights before anything is read, and one transaction where the routes of the page allow it. */
  private async writing<T>(kind: SettingsKind, ctx: RequestContext, what: Doing, id: string | null, work: (c: Calls) => Promise<T>): Promise<T> {
    this.scoped(kind, ctx, 'write')
    if (!settingsKind(kind).may.includes(what)) throw cannot(kind, what)
    const may = async (tx: OrgTx) => {
      for (const route of this.named(kind, what)) await this.routes.mayCall(route, { ctx, tx }, {})
    }
    if (!this.isOne(kind, what)) {
      await this.inOne(ctx, 'settings_api.may', may)
      return work(this.calls(kind, { ctx }, what))
    }
    return this.inOne(ctx, 'settings_api.write', async (tx) => {
      await may(tx)
      // two calls of the settings API for the same kind go one after the other
      await tx.named('settings_api.one_at_a_time')`select pg_advisory_xact_lock(hashtextextended(${`settings:${tx.orgId}:${kind}`}, 0))`
      await this.drivers[kind].lock?.(tx, id)
      return work(this.calls(kind, { ctx, tx }, what))
    })
  }

  private async mark(kind: SettingsKind, c: Calls, id: string, managed: boolean | undefined): Promise<void> {
    if (managed === undefined) return
    const { principal } = c.ctx
    if (managed && principal.kind !== 'api_token') throw new ApiError('validation_failed', undefined, { details: [{ path: 'body.managedByCode', message: 'is for a token: a person changes a setting on the page' }] })
    await this.withMarks(c.ctx, c.tx, async (tx) => {
      const isOther = managed && principal.kind === 'api_token' ? await setMark(tx, kind, id, principal.tokenId, new Date(this.deps.now())) : await dropMark(tx, kind, id)
      if (isOther) await this.recordMark(c.ctx, tx, kind, id, managed)
    })
  }
  private async recordMark(ctx: RequestContext, tx: OrgTx, kind: SettingsKind, id: string, managed: boolean): Promise<void> {
    const actor = auditActor(ctx.principal)
    await this.deps.auditSink.record(
      {
        action: 'settings.marked',
        orgId: tx.orgId,
        actor: { type: actor.actorType, id: actor.actorId },
        target: { type: 'setting', id: `${kind}/${id}` },
        outcome: 'success',
        details: { kind, managed_by_code: managed },
        requestId: ctx.requestId,
        ip: ctx.clientIp,
        userAgent: ctx.headers.get('user-agent')?.slice(0, 512) ?? null,
      },
      tx,
    )
  }

  async create(kind: SettingsKind, ctx: RequestContext, body: Written): Promise<SettingsItem> {
    return this.writing(kind, ctx, 'create', null, async (c) => {
      const found = await this.make(kind, c, body.value)
      await this.mark(kind, c, found.id, body.managedByCode)
      return (await this.items(kind, c, [found]))[0]!
    })
  }
  private async make(kind: SettingsKind, c: Calls, given: Json): Promise<Found<Json>> {
    const value = wholeValue(kind, given)
    const twin = await this.twin(kind, c, value)
    if (twin !== null) throw there(kind, twin)
    const id = await this.drivers[kind].create!(c, value)
    return this.again(kind, c, id)
  }
  private async again(kind: SettingsKind, c: Calls, id: string): Promise<Found<Json>> {
    const found = await this.find(kind, c, id)
    if (!found) throw new ApiError('internal', undefined, { cause: new Error(`the ${kind} that was just written is not there`) })
    return found
  }

  async change(kind: SettingsKind, ctx: RequestContext, id: string, body: Written, given: string | null): Promise<SettingsItem> {
    return this.writing(kind, ctx, 'change', id, async (c) => {
      const was = await this.find(kind, c, id)
      if (!was) throw missing()
      const ifMatch = needsTag(given)
      const { value, changed } = changedValue(kind, was, await this.asKept(kind, c, body.value, was))
      // what is asked for is there already: it may be this very request, whose answer did not arrive
      let found = was
      // and who asks for no change says that it is as they read it
      if (changed.size > 0 || Object.keys(body.value).length === 0) sameTag(ifMatch, was)
      if (changed.size > 0) {
        await this.drivers[kind].change!(c, was, value, changed)
        found = await this.again(kind, c, id)
      }
      await this.mark(kind, c, id, body.managedByCode)
      return (await this.items(kind, c, [found]))[0]!
    })
  }

  async delete(kind: SettingsKind, ctx: RequestContext, id: string, ifMatch: string | null): Promise<void> {
    await this.writing(kind, ctx, 'delete', id, async (c) => {
      const was = await this.find(kind, c, id)
      if (!was) throw missing()
      sameTag(needsTag(ifMatch), was)
      await this.drivers[kind].delete!(c, was)
      await this.withMarks(ctx, c.tx, (tx) => dropMark(tx, kind, id))
    })
  }

  /** What the pages say about code: the marks of what the caller sees, with the names that people know. */
  async managed(ctx: RequestContext, { page, kind: only }: { page?: string | undefined; kind?: SettingsKind | undefined }): Promise<ManagedSetting[]> {
    const kinds = SETTINGS_KIND_NAMES.filter((k) => (page === undefined || settingsKind(k).page === page) && (only === undefined || k === only))
    const marks = await this.withMarks(ctx, undefined, (tx) => readMarks(tx, kinds))
    const out: ManagedSetting[] = []
    for (const kind of kinds) {
      const mine = marks.filter((m) => m.kind === kind)
      if (mine.length === 0) continue
      let found: Map<string, Found<Json>>
      try {
        const some = this.drivers[kind].isLong ? (c: Calls) => oneByOne(mine, (m) => this.find(kind, c, m.id)) : (c: Calls) => this.every(kind, c)
        found = new Map((await this.reading<(Found<Json> | null)[]>(kind, ctx, some)).flatMap((f) => (f ? [[f.id, f]] : [])))
      } catch (err) {
        // whoever does not see it does not hear of it either
        if (err instanceof ApiError && (err.code === 'forbidden' || err.code === 'feature_disabled' || err.code === 'not_found')) continue
        throw err
      }
      const mayChange = await this.mayUnmark(kind, ctx)
      for (const { id, mark } of mine) {
        const f = found.get(id)
        if (!f) continue
        out.push({ kind, id, page: settingsKind(kind).page, title: KIND_WORDS[kind].title, name: id === SETTINGS_ONE ? null : (nameOf(kind, f)?.slice(0, 400) ?? null), mark, mayChange })
      }
    }
    return out
  }

  /** Throws unless the caller may write the kind, and so may say that it is not kept in code any more. */
  private async writes(kind: SettingsKind, ctx: RequestContext, tx: OrgTx): Promise<void> {
    this.scoped(kind, ctx, 'write')
    for (const route of this.named(kind, settingsKind(kind).may.includes('change') ? 'change' : 'delete')) await this.routes.mayCall(route, { ctx, tx }, {})
  }
  private async mayUnmark(kind: SettingsKind, ctx: RequestContext): Promise<boolean> {
    try {
      await this.withMarks(ctx, undefined, (tx) => this.writes(kind, ctx, tx))
      return true
    } catch (err) {
      if (err instanceof ApiError && err.code === 'forbidden') return false
      throw err
    }
  }

  /** A person says that it is not kept in code any more; whoever may write it may say so. */
  async unmark(kind: SettingsKind, ctx: RequestContext, id: string): Promise<void> {
    await this.inOne(ctx, 'settings_api.unmark', async (tx) => {
      await this.writes(kind, ctx, tx)
      if (!(await dropMark(tx, kind, id))) throw missing()
      await this.recordMark(ctx, tx, kind, id, false)
    })
  }

  /**
   * What a whole set of settings would change. Everything is done in one transaction with the routes of the page, one setting after the other, and taken
   * back at the end: so a refusal is the one that the change would meet. A setting whose route asks somebody else, and every setting for a token that may
   * only read it, is compared and not tried.
   */
  async check(ctx: RequestContext, settings: readonly Checked[], whole: readonly SettingsKind[]): Promise<CheckedAnswer[]> {
    let answers: CheckedAnswer[] = []
    try {
      await this.inOne(ctx, 'settings_api.check', async (tx) => {
        answers = await this.checkIn(ctx, tx, settings, whole)
        throw new TakenBack()
      })
    } catch (err) {
      if (!(err instanceof TakenBack)) throw err
    }
    return answers
  }

  private async checkIn(ctx: RequestContext, tx: OrgTx, settings: readonly Checked[], whole: readonly SettingsKind[]): Promise<CheckedAnswer[]> {
    const names = new Map<string, string>()
    const answers: CheckedAnswer[] = []
    const named = new Map<SettingsKind, Set<string>>()
    // most of a set is as it was: the list of a kind is read once, and again only after something was tried
    const lists: Lists = new Map()
    const attempt = async (one: Checked) => {
      const answer: CheckedAnswer = { kind: one.kind, id: one.id ?? null, as: one.as ?? null, what: one.gone ? 'delete' : 'nothing', differences: [], problem: null, isTried: false }
      answers.push(answer)
      await tx.named('settings_api.check_begin')`savepoint one_setting`
      try {
        await this.checkOne(ctx, tx, one, answer, names, lists)
        await tx.named('settings_api.check_done')`release savepoint one_setting`
      } catch (err) {
        if (!(err instanceof ApiError) || err.code === 'internal') throw err
        await tx.named('settings_api.check_undo')`rollback to savepoint one_setting`
        lists.clear()
        answer.problem = { code: err.code, message: err.message, details: err.details ?? null }
      }
      if (answer.id) named.set(one.kind, (named.get(one.kind) ?? new Set()).add(answer.id))
    }
    for (const one of settings) await attempt(one)
    // what is not named any more goes last, and first what points at something else
    for (const kind of [...SETTINGS_KIND_NAMES].reverse()) {
      if (!whole.includes(kind) || !settingsKind(kind).may.includes('delete')) continue
      const seen = named.get(kind)
      for (const id of await this.reading(kind, ctx, (c) => this.ids(kind, c))) if (!seen?.has(id)) await attempt({ kind, id, gone: true })
    }
    return answers
  }

  private async checkOne(ctx: RequestContext, tx: OrgTx, one: Checked, answer: CheckedAnswer, names: Map<string, string>, lists: Lists): Promise<void> {
    const { kind } = one
    this.scoped(kind, ctx, 'read')
    const info = settingsKind(kind)
    const needsValue = () => new ApiError('validation_failed', undefined, { details: [{ path: 'body.value', message: 'is missing' }] })
    const reads = (whats: Doing[]) => {
      const isOne = this.isOne(kind, ...whats)
      return { isOne, c: this.calls(kind, { ctx, isTry: true, ...(this.isOne(kind) && { tx }) }, ...whats) }
    }
    const { c } = reads([])
    const every: Every = async (k, calls) => {
      const all = lists.get(k) ?? (await this.every(k, calls))
      lists.set(k, all)
      return all
    }
    const given = one.value && resolved(one.value, info.refs, names)
    let was: Found<Json> | null = null
    const id = one.id ?? (info.one ? SETTINGS_ONE : null)
    if (id) {
      if (!canBeId(kind, id)) throw missing()
      was = await this.find(kind, c, id, every)
      if (!was) throw missing()
    } else if (one.gone) throw new ApiError('validation_failed', undefined, { details: [{ path: 'body.id', message: 'is needed to say what would be deleted' }] })
    else {
      if (!given) throw needsValue()
      const twin = await this.twinFor(kind, c, given, every)
      if (twin) was = await this.find(kind, c, twin, every)
    }
    const what: Doing = one.gone ? 'delete' : was ? 'change' : 'create'
    answer.what = what
    answer.id = was?.id ?? null
    if (one.as && was) names.set(one.as, was.id)
    const isTried = this.isOne(kind, what) && this.mayWrite(kind, ctx)
    const writes = this.calls(kind, { ctx, isTry: true, ...(isTried ? { tx } : { isDry: true }) }, what)
    /** Does it, or, where it cannot be tried, looks at what is sent as far as nobody is asked. */
    const tries = async (work: () => Promise<unknown>) => {
      lists.clear()
      try {
        return await work()
      } catch (err) {
        if (!(err instanceof NotAsked)) throw err
      }
    }
    const may = async () => {
      if (!info.may.includes(what)) throw cannot(kind, what)
      if (this.mayWrite(kind, ctx)) for (const route of this.named(kind, what)) await this.routes.mayCall(route, { ctx, tx }, {})
    }
    if (what === 'delete') {
      await may()
      answer.isTried = isTried
      await tries(() => this.drivers[kind].delete!(writes, was!))
      return
    }
    if (!given) throw needsValue()
    if (what === 'create') {
      if (!info.may.includes(what)) throw cannot(kind, what)
      const value = wholeValue(kind, given)
      answer.differences = Object.keys(value).filter((f) => value[f] !== undefined).map((field) => difference(info.writeOnly, field, null, one.value![field] ?? value[field]))
      await may()
      answer.isTried = isTried
      const made = await tries(() => this.drivers[kind].create!(writes, value))
      if (one.as) names.set(one.as, typeof made === 'string' ? made : randomUUID())
      return
    }
    const { value, changed } = changedValue(kind, was!, await this.asKept(kind, c, given, was!))
    if (changed.size === 0) answer.what = 'nothing'
    answer.differences = [...changed].map((field) => difference(info.writeOnly, field, was!.value[field], one.value![field]))
    answer.isTried = isTried || changed.size === 0
    if (changed.size === 0) return
    await may()
    await tries(() => this.drivers[kind].change!(writes, was!, value, changed))
  }
  /** A name is enough to find it; whether the rest is right is said afterwards. */
  private async twinFor(kind: SettingsKind, c: Calls, given: Json, every: Every): Promise<string | null> {
    try {
      return await this.twin(kind, c, wholeValue(kind, given), every)
    } catch (err) {
      if (!(err instanceof ApiError) || err.code !== 'validation_failed') throw err
      return (await every(kind, c)).find((i) => isTwin(kind, given, i))?.id ?? null
    }
  }
}

const difference = (writeOnly: readonly string[] | undefined, field: string, from: unknown, to: unknown) => (writeOnly?.includes(field) ? { field, from: null, to: null, isSecret: true } : { field, from: from ?? null, to: to ?? null, isSecret: false })

/** Every text at `path` of a value (`triggers[].people`: in each entry of a list, and a list at the end is one of texts), through `to`. */
function mapAt(value: unknown, path: string, to: (text: string) => string): unknown {
  if (path === '') return Array.isArray(value) ? value.map((v) => (typeof v === 'string' ? to(v) : v)) : typeof value === 'string' ? to(value) : value
  const [, name = '', isList, rest = ''] = /^([^.[]+)(\[\])?\.?(.*)$/.exec(path) ?? []
  if (!value || typeof value !== 'object' || !Object.hasOwn(value, name)) return value
  const at = (value as Json)[name]
  return { ...value, [name]: isList ? (Array.isArray(at) ? at.map((v) => mapAt(v, rest, to)) : at) : mapAt(at, rest, to) }
}
/** `@name` where the id of something else stands is the one of that name in the same question. */
function resolved(value: Json, refs: Readonly<Record<string, string>> | undefined, names: ReadonlyMap<string, string>): Json {
  return Object.keys(refs ?? {}).reduce((out, path) => mapAt(out, path, (text) => {
    if (!text.startsWith('@')) return text
    const id = names.get(text.slice(1))
    if (id === undefined) throw new ApiError('validation_failed', undefined, { details: [{ path: `body.value.${path}`, message: `names ${text}, which stands nowhere before it` }] })
    return id
  }) as Json, value)
}

function needsTag(ifMatch: string | null): string {
  if (!ifMatch) throw new ApiError('validation_failed', undefined, { details: [{ path: 'headers.if-match', message: 'is needed: the etag that you read, or * for whatever is there' }] })
  return ifMatch
}

/** A proxy that packs an answer makes its tag a weak one (`W/"…"`): the same one for us. */
function sameTag(ifMatch: string, was: Found<Json>): void {
  const tag = tagOf(was)
  if (ifMatch === '*' || ifMatch.split(',').some((t) => t.trim().replace(/^W\//, '') === tag)) return
  throw new ApiError('precondition_failed', 'It was changed since you read it, so nothing was written. Read it again.', { details: { reason: 'changed_meanwhile', etag: tag } })
}


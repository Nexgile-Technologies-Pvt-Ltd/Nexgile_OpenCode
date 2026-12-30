/**
 * What the units of the organisation in Studio say about the agents here (ORG-3, docs/agents/units.md#in-a-runtime), for a Runtime whose settings
 * take `rules`. `StudioLink` keeps the newest message in the database, and each copy of the program reads it here every few seconds.
 *
 * Nothing here makes anything looser: each part of the program asks beside what the settings say. What Studio said last holds while Studio or
 * the database is away, and it goes with the connection: the operators of the Runtime decide whether they take rules at all.
 */
import { contentProblem, type ContentPlace, type ContentRule, type ContentShape } from '@nexgile/agent-spec/content'
import { type StudioLinkBudget, type StudioLinkLimit, StudioLinkRules, type StudioLinkRuleSet } from '@nexgile/agent-spec/studio-link'
import type { Clock } from '../contracts/index.ts'
import { getStudioRules, listReleasesInUse, listStudioCosts, type Store } from '../store/index.ts'

export interface ContentAtLeast {
  kind: ContentShape
  place: ContentPlace
  rule: ContentRule
}

export interface StudioRulesOptions {
  store: Pick<Store, 'asAdministrator' | 'inArea'>
  clock: Pick<Clock, 'now'>
  /** The areas of the settings. */
  areas: readonly string[]
  /** One of its content checks is none that this version knows. A newer one is needed to hold it. */
  onUnknown?(content: { kind: string; place: string; rule: string }): void
  /** The time zone of one of its limits is none that this machine knows, so its hours and days are those of UTC here. */
  onUnknownZone?(limit: { id: string; timeZone: string }): void
}

/** What the units say has changed for this area: the content checks, or the budgets. */
export type StudioRulesChange = { areaId: string; what: 'content' | 'budgets' }

interface Known extends StudioLinkRules {
  /** The set that names a package. */
  byPackage: ReadonlyMap<string, StudioLinkRuleSet>
  /** The one for all others. */
  rest: StudioLinkRuleSet | null
}
const isTimeZone = (name: string): boolean => {
  try {
    return new Intl.DateTimeFormat('en', { timeZone: name }) !== null
  } catch {
    return false
  }
}
const NOTHING: Known = { digest: '', sets: [], budgets: [], byPackage: new Map(), rest: null }

const whose = (set: Pick<StudioLinkRuleSet, 'unit'>): string => (set.unit === null ? 'The rules of the organisation in Studio' : `The rules of "${set.unit}" in Studio`)

const whyNot = (set: StudioLinkRuleSet | null, names: readonly string[]): string | null => (!set || set.models === null || names.some((model) => set.models!.includes(model)) ? null : `${whose(set)} do not allow it.`)

export class StudioRules {
  private known = NOTHING
  /** What the models cost in this month, for each area and package. */
  private costs: { month: string; rows: Array<{ area: string; package: string; usd: number }> } = { month: '', rows: [] }
  /** The sets whose packages run in an area, also only in older runs. */
  private readonly inArea = new Map<string, readonly StudioLinkRuleSet[]>()
  private readonly content = new Map<string, readonly ContentAtLeast[]>()
  private readonly listeners = new Set<(change: StudioRulesChange) => void>()

  constructor(private readonly options: StudioRulesOptions) {}

  /** Reads what is new. It rejects when the database does not answer: then what is known holds on. */
  async look(): Promise<void> {
    const { store, areas, clock } = this.options
    const { digest, rules } = await store.asAdministrator((tx) => getStudioRules(tx, this.known.digest || null), 'studio.rules')
    const before = this.known
    if ((digest ?? '') !== before.digest) this.known = digest === null ? NOTHING : this.read({ ...(rules as object), digest })
    const { sets, budgets } = this.known
    if (budgets.length > 0) {
      const month = clock.now().toISOString().slice(0, 7)
      const rows = await store.asAdministrator((tx) => listStudioCosts(tx, `${month}-01`), 'studio.costs')
      this.costs = { month, rows: rows.map(({ usd, ...row }) => ({ ...row, usd: Number(usd) })) }
    }
    const asksForPackages = sets.some(({ packages }) => packages !== null)
    for (const areaId of areas) {
      const names = new Set(asksForPackages ? (await store.inArea(areaId, (tx) => listReleasesInUse(tx), 'studio.packages')).map((release) => release.package) : [])
      const here = sets.filter(({ packages }) => packages === null || packages.some((name) => names.has(name)))
      this.inArea.set(areaId, here)
      const now = here.flatMap(({ content }) => content).filter((one): one is ContentAtLeast => contentProblem(one) === null)
      const isNew = JSON.stringify(now) !== JSON.stringify(this.contentOf(areaId))
      if (!isNew) continue
      this.content.set(areaId, now)
      this.tell({ areaId, what: 'content' })
    }
    if (before !== this.known && JSON.stringify([before.budgets, before.limits ?? []]) !== JSON.stringify([budgets, this.known.limits ?? []])) for (const areaId of areas) this.tell({ areaId, what: 'budgets' })
  }

  private read(kept: object): Known {
    const rules = StudioLinkRules.parse(kept)
    const byPackage = new Map(rules.sets.flatMap((set) => (set.packages ?? []).map((name) => [name, set] as const)))
    for (const one of rules.sets.flatMap(({ content }) => content)) if (contentProblem(one) !== null) this.options.onUnknown?.(one)
    // it holds in any case: rather with the wrong midnight than not at all
    const limits = (rules.limits ?? []).map((limit) => {
      const { id, timeZone } = limit
      if (timeZone === null || isTimeZone(timeZone)) return limit
      this.options.onUnknownZone?.({ id, timeZone })
      return { ...limit, timeZone: 'UTC' }
    })
    return { ...rules, limits, byPackage, rest: rules.sets.find(({ packages }) => packages === null) ?? null }
  }

  onChange(listener: (change: StudioRulesChange) => void): () => void {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }
  private tell(change: StudioRulesChange): void {
    for (const listener of this.listeners) listener(change)
  }

  /** What holds for a package. Null: for what belongs to none, such as a judge of a text. */
  private setFor(name: string | null): StudioLinkRuleSet | null {
    return (name === null ? undefined : this.known.byPackage.get(name)) ?? this.known.rest
  }

  // ── the content checks ─────────────────────────────────────────────────────

  /**
   * The checks work for an area and not for a package. So an area does what each of its packages needs, and the strictest of it holds for all:
   * a unit that wants more than the others has an area of its own.
   */
  contentOf(areaId: string): readonly ContentAtLeast[] {
    return this.content.get(areaId) ?? []
  }

  // ── models and ready connections ───────────────────────────────────────────

  /** Why an agent of this package may not use a model, in a sentence, or null. `names`: what the settings call it, and the model that it is. */
  whyNotModel(name: string | null, names: readonly string[]): string | null {
    return whyNot(this.setFor(name), names)
  }

  /** The same for a model that works for a whole area, such as the one of the search: each package there has to allow it. */
  whyNotModelIn(areaId: string, names: readonly string[]): string | null {
    for (const set of this.inArea.get(areaId) ?? []) {
      const why = whyNot(set, names)
      if (why !== null) return why
    }
    return null
  }

  /** The same for a ready connection, by its id in the catalogue. */
  whyNotApp(name: string, app: string): string | null {
    const set = this.setFor(name)
    if (!set || ((set.connections.only === null || set.connections.only.includes(app)) && !set.connections.not.includes(app))) return null
    return `${whose(set)} do not allow the ready connection "${app}".`
  }

  // ── budgets ────────────────────────────────────────────────────────────────

  get budgets(): readonly StudioLinkBudget[] {
    return this.known.budgets
  }
  /** The limits that Studio divides between Runtimes. The shares of this one stand in the database, where every program reads them as they are. */
  get limits(): readonly StudioLinkLimit[] {
    return this.known.limits ?? []
  }

  /**
   * What a unit has used in this month outside of this area: in the other areas here, as they stand now, and in other Runtimes, as Studio heard
   * of them. `month`: of the window that is asked about, in the time zone of the area. What is known of another month does not count.
   */
  usedElsewhere(areaId: string, { month: told, elsewhereUsd, packages }: StudioLinkBudget, month: string): number {
    const here = this.costs.month !== month ? 0 : this.costs.rows.reduce((sum, row) => (row.area !== areaId && (packages === null || packages.includes(row.package)) ? sum + row.usd : sum), 0)
    return here + (told === month ? Number(elsewhereUsd) : 0)
  }
}

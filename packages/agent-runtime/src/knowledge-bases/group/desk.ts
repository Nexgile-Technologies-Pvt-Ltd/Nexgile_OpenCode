/**
 * Which knowledge bases of an area are searched as one (KNW-8), and how the ones are chosen that fit a question: by the meaning of what they say about themselves,
 * or by a model, which costs money. The first is for everybody who may search in them, and the second is set by an administrator for the whole area.
 */
import { createHash } from 'node:crypto'
import type { AgentPackage, BasesAsOne } from '@nexgile/agent-spec/schema'
import type { Clock, Decimal } from '../../contracts/index.ts'
import { dayOf } from '../../ledger/index.ts'
import { addAreaEvent } from '../../record/index.ts'
import { type AreaTx, basesOfGroup, type Choosing, type ChoosingWay, choosingCostOf, getArea, getChoosing, listBases, setChoosing, type Store } from '../../store/index.ts'
import { BaseRefused } from '../allowed.ts'
import { actorOf, madeByOf } from '../of-version.ts'
import { type Asker, rightsOf, seesAll } from '../rights.ts'
import { groupsIn } from '../users.ts'
import { placeText } from './place.ts'

export interface BaseInGroups {
  id: string
  title: string
  maySearch: boolean
  /** Say which part answers a question. */
  mayChange: boolean
  /** Change its description and its questions, and see what another person finds in it. */
  maySet: boolean
}
export interface GroupOfBases {
  /** Names it: `#service`, or `+it-help+travel`. */
  place: string
  /** Null: packages name the bases one by one. */
  label: string | null
  /** Those that are for this one, by their ids. */
  bases: string[]
  /** The packages that search them as one. */
  packages: Array<{ name: string; title: string }>
}
export interface GroupsView {
  timeZone: string
  /** All that somebody can search in or looks after, by their titles. */
  bases: BaseInGroups[]
  groups: GroupOfBases[]
}
export interface ChoosingView extends Pick<Choosing, 'by' | 'mostUsd' | 'changed'> {
  /** What the choices of this day cost. Null: this one does not hear it. */
  today: { day: string; usd: Decimal; choices: number } | null
  /** For which of the two ways a model is there. */
  models: Record<ChoosingWay, boolean>
  mayChange: boolean
  /** Whoever sends it along changes nothing that they have not seen. */
  seen: string
}

export interface GroupDeskParts {
  store: Store
  clock: Pick<Clock, 'now'>
  /** The releases for new runs. */
  packagesOf(areaId: string): Promise<ReadonlyArray<Pick<AgentPackage, 'manifest' | 'connections'>>>
  modelsOf(areaId: string): Record<ChoosingWay, boolean>
}

const ADMINISTRATOR = 'administrator'

export class GroupDesk {
  constructor(private readonly parts: GroupDeskParts) {}

  /** The labels first, both in the order of the alphabet. A base that is not for this one is in no group, and nothing says that there is another one. */
  async groups(areaId: string, asker: Asker): Promise<GroupsView> {
    const packages = await this.parts.packagesOf(areaId)
    const { rows, timeZone } = await this.parts.store.inArea(areaId, async (tx) => ({ rows: await listBases(tx), timeZone: (await getArea(tx))!.timeZone }), 'bases.groups')
    const open = rows.map((base) => ({ base, may: rightsOf(base, asker) })).filter(({ may }) => may.search || may.change)
    const known = new Set(open.map(({ base }) => base.id))
    const found = new Map<string, GroupOfBases>()
    const byLabel = new Map<string, string[]>()
    for (const { base: { id, labels } } of open) for (const label of labels) byLabel.set(label, [...(byLabel.get(label) ?? []), id])
    for (const [label, bases] of byLabel) found.set(placeText({ label }), { place: placeText({ label }), label, bases, packages: [] })
    for (const { manifest: { name, title }, ...pkg } of packages) {
      for (const group of groupsIn(pkg).values()) {
        const bases = 'bases' in group ? group.bases.filter((id) => known.has(id)) : []
        const place = placeText('label' in group ? group : { bases })
        // one that is left of several is no group for this one
        if ('bases' in group && bases.length > 1 && !found.has(place)) found.set(place, { place, label: null, bases, packages: [] })
        const one = found.get(place)
        if (one && !one.packages.some((other) => other.name === name)) one.packages.push({ name, title })
      }
    }
    return {
      timeZone, bases: open.map(({ base: { id, title }, may }) => ({ id, title, maySearch: may.search, mayChange: may.change, maySet: may.set })),
      groups: [...found.values()].sort((a, b) => (a.label === null ? 1 : 0) - (b.label === null ? 1 : 0) || (a.place < b.place ? -1 : 1)),
    }
  }

  /** Of each of these groups the bases that this one can search in or looks after, by the name of its place. One in which there is none for them is left out. */
  testedBy(areaId: string, asker: Asker, groups: readonly BasesAsOne[]): Promise<Map<string, string[]>> {
    return this.parts.store.inArea(areaId, async (tx) => {
      const tested = new Map<string, string[]>()
      for (const [place, group] of new Map(groups.map((one) => [placeText(one), one]))) {
        const open = (await basesOfGroup(tx, group)).filter((base) => ((may) => may.search || may.change)(rightsOf(base, asker))).map(({ id }) => id)
        if (open.length > 0) tested.set(place, open)
      }
      return tested
    }, 'bases.tested_as_one')
  }

  choosing(areaId: string, asker: Asker): Promise<ChoosingView> {
    return this.parts.store.inArea(areaId, async (tx) => this.viewOf(tx, areaId, asker, await getChoosing(tx)), 'bases.choosing')
  }

  async setChoosing(areaId: string, asker: Asker, { by, mostUsd }: Pick<Choosing, 'by' | 'mostUsd'>, seen?: string): Promise<ChoosingView> {
    if (!asker.roles.has(ADMINISTRATOR)) throw new BaseRefused('not_allowed', 'Only an administrator says how knowledge bases are chosen: it holds for the whole area, and a model that chooses costs money.')
    const { store, clock } = this.parts
    return store.inArea(areaId, async (tx) => {
      const before = await getChoosing(tx, { holds: true })
      if (before.by !== by || Number(before.mostUsd) !== Number(mostUsd)) {
        if (seen !== undefined && seen !== tokenOf(before)) throw new BaseRefused('changed', 'Somebody else has changed how knowledge bases are chosen since you have opened it. Look at it once more, and then change it.')
        await setChoosing(tx, { by, mostUsd }, asker.id, clock.now())
        await addAreaEvent(tx, clock, { type: 'bases.choosing_changed', v: 1, actor: actorOf(madeByOf(asker)), details: { before: { by: before.by, mostUsd: before.mostUsd }, after: { by, mostUsd } } })
      }
      return this.viewOf(tx, areaId, asker, await getChoosing(tx))
    }, 'bases.set_choosing')
  }

  private async viewOf(tx: AreaTx, areaId: string, asker: Asker, choosing: Choosing): Promise<ChoosingView> {
    const day = dayOf(this.parts.clock.now(), (await getArea(tx))!.timeZone)
    return { ...choosing, today: seesAll(asker.roles) ? { day, ...(await choosingCostOf(tx, day)) } : null, models: this.parts.modelsOf(areaId), mayChange: asker.roles.has(ADMINISTRATOR), seen: tokenOf(choosing) }
  }
}

const tokenOf = ({ by, mostUsd, changed }: Choosing): string => createHash('sha256').update(JSON.stringify([by, mostUsd, changed?.at.toISOString() ?? null])).digest('hex').slice(0, 24)

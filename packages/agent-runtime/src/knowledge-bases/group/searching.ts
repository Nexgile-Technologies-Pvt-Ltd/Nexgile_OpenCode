/**
 * What somebody finds in several knowledge bases that are searched as one (KNW-8, docs/agents/knowledge-bases.md): the page "Test a search" for a group. It asks as
 * an agent asks (`ask.ts`), and says beside the parts which bases were chosen, why, and what each of them gave.
 *
 * Every base keeps its own rights. One in which this person may not search is not asked, and nothing here names it.
 */
import type { AgeSetting, FixedCondition } from '@nexgile/agent-spec/documents'
import type { BasesAsOne, SearchAge, SearchWay } from '@nexgile/agent-spec/schema'
import type { Clock } from '../../contracts/index.ts'
import { dayOf } from '../../ledger/index.ts'
import { addAreaEvent } from '../../record/index.ts'
import { againByAge, type FoundPart, MOST_PARTS_ASKED, type NotSorted, type OutsideOfBases, standsFor, type WithoutMeaning } from '../../search/index.ts'
import {
  type AreaTx, type BaseRow, basesOfGroup, countDays, type DaysInBase, findKnownQuestion, getArea, getChoosing, getPersonInArea, getRebuild, getVersion, hiddenThere, type Mark, type SearchSettings, sourcesWithRights, type Store, versionTimes,
} from '../../store/index.ts'
import { BaseRefused, editionFor, settingsOutside } from '../allowed.ts'
import { approvedOn } from '../approval.ts'
import { choose } from '../for-decision.ts'
import { actorOf, madeByOf } from '../of-version.ts'
import { type Asker, type BaseRights, NO_READER, readerOf, rightsOf } from '../rights.ts'
import { type FoundInBase, type SearchAs, settingsToken, shownFor } from '../searching.ts'
import { ONLY_HERE, type RightsThere } from '../there.ts'
import { askGroup, type AskedBase, type GroupParts } from './ask.ts'
import type { ChosenBases } from './chooser.ts'
import type { JoinedPart } from './join.ts'
import { placeText } from './place.ts'

export interface FoundInGroup extends FoundInBase {
  base: string
  /** The same text in other bases of the group. */
  alsoInBases: Array<{ base: string; name: string; title: string }>
}

/** What became of one base of the group for a question. */
export interface BaseForQuestion {
  id: string
  title: string
  /** The version that was searched. 0: none has ever answered, or it is searched in an index of the company. */
  version: number
  /** `asked`: chosen for this question. `left`: others fit better. `empty`: there is no document in it. `closed`: whoever it is searched for may not search there. */
  was: 'asked' | 'left' | 'empty' | 'closed'
  /** How well it fits the question by what it says about itself, from 0 to 1. Null: nobody had to compare that. */
  score: number | null
  /** Parts that it gave, before they were joined, and whether it has more. */
  found: number
  more: boolean
  by: SearchWay | null
  /** Its settings ask for the meaning, and only words were compared. */
  without: WithoutMeaning | null
  /** It gave no answer. */
  trouble: 'late' | 'failed' | null
  /** For a decision, no agent gets a text of it: its owner has not approved this version, or not for this day. */
  isHeld: boolean
  /** What the index of the company could not do, in whole sentences, and the titles of sources of which nobody could say who may read them. */
  said: string[]
  notAsked: string[]
  ms: number
}

export interface SearchedGroup {
  chosen: Pick<ChosenBases, 'by' | 'why' | 'model' | 'ms'>
  /** Those that were asked first, the best one first. */
  bases: BaseForQuestion[]
  /** What an agent would get, the best part first. */
  parts: FoundInGroup[]
  /** So many parts of all bases fit, each text once. */
  found: number
  more: boolean
  /** They made room for others, because a better part says nearly the same. */
  alike: FoundInGroup[]
  sortedBy: string | null
  notSorted: NotSorted | null
  /** With `as`: the titles of sources whose documents are in it only when whoever asks may read them there, too. */
  onlyOwn: string[]
  ms: number
}

/** `seen`: whoever sends it along changes nothing that they have not seen. Null: this one may not change how the base is searched. */
export type AgesOfGroup = Array<{ id: string; age: AgeSetting | null; days: DaysInBase | null; seen: string | null }>

export interface AskedOfGroup {
  question: string
  by?: SearchWay
  limit?: number
  /** For all of them, in place of what the settings of each base say. */
  age?: SearchAge
  where?: readonly FixedCondition[]
  /** Of these bases another version than the one that answers. */
  versions?: Readonly<Record<string, number>>
  /** What another one finds: only in those bases that the person who asks owns, and an administrator in all. The record says that they did. */
  as?: SearchAs
  isForDecision?: boolean
  signal?: AbortSignal
}

export interface GroupSearchingParts {
  store: Store
  clock: Clock
  group: Omit<GroupParts, 'clock'>
  outside?: Pick<OutsideOfBases, 'of'>
  there?: RightsThere
}

/** A base of the group as this search sees it. */
interface Seen {
  base: BaseRow
  may: BaseRights
  /** Null: no version of it has ever answered, and it is searched in no index of the company. */
  version: number | null
  settings: SearchSettings | null
  /** Null: whoever it is searched for may not search in it. */
  reader: readonly string[] | null
  marks: readonly Mark[]
  isHeld: boolean
}

export class GroupSearching {
  constructor(private readonly parts: GroupSearchingParts) {}

  async search(areaId: string, asker: Asker, group: BasesAsOne, { question, versions = {}, as, isForDecision = false, signal, ...own }: AskedOfGroup): Promise<SearchedGroup> {
    const { store, clock } = this.parts
    const { all, choosing, day, timeZone } = await store.inArea(areaId, async (tx) => {
      const { timeZone } = (await getArea(tx))!
      const day = dayOf(clock.now(), timeZone)
      const open = await openIn(tx, asker, group, as === undefined ? 'search' : 'set', as === 'nobody')
      const person = as === undefined || as === 'nobody' ? null : await this.personAs(tx, asker, as.person, group)
      const reader = ({ base }: { base: BaseRow }): readonly string[] | null => (as === undefined ? readerOf(asker) : as === 'nobody' ? NO_READER : rightsOf(base, person!).search ? readerOf(person!) : null)
      const all: Seen[] = []
      // a base can be called `constructor`
      const asked = new Map(Object.entries(versions))
      for (const one of open) all.push({ ...one, reader: reader(one), ...(await this.versionOf(tx, areaId, one, asked.get(one.base.id), { question, day, isForDecision })) })
      return { all, day, timeZone, choosing: await getChoosing(tx) }
    }, 'bases.may_search_as_one')

    const seen = new Map(all.map((one) => [one.base.id, one]))
    const toAsk = all.flatMap(({ base: { id, title, about, examples }, version, settings, reader }) => (version === null || reader === null ? [] : [{ id, title, about, examples, version, settings, reader }]))
    const without = (was: 'empty' | 'closed') => all.filter(({ version, reader }) => (was === 'closed' ? reader === null : reader !== null && version === null)).map((one) => ({ ...rowOf(one), was }))
    if (toAsk.length === 0) return { chosen: { by: 'all', why: null, model: null, ms: 0 }, bases: [...without('empty'), ...without('closed')], parts: [], found: 0, more: false, alike: [], sortedBy: null, notSorted: null, onlyOwn: [], ms: 0 }

    const limit = own.limit === undefined ? undefined : Math.min(own.limit, MOST_PARTS_ASKED)
    const answer = await askGroup({ ...this.parts.group, clock }, {
      areaId, bases: toAsk, choosing, question, day, timeZone, isForDecision, ...(own.by !== undefined && { by: own.by }), ...(own.age && { age: own.age }), ...(limit !== undefined && { limit }), ...(own.where && { where: own.where }), ...(signal && { signal }),
    })
    const { chosen: given } = choose({ parts: answer.parts }, answer.limit, isForDecision)
    const { parts, alike, onlyOwn } = as === undefined || as === 'nobody' ? { parts: given as JoinedPart[], alike: answer.alike, onlyOwn: [] } : await this.ownOnly(areaId, asker, answer.asked.map(({ base }) => seen.get(base)!.base), given as JoinedPart[], answer.alike)
    /** Nothing says how much of these is left out: only what is shown is counted. */
    const isInPart = onlyOwn.length > 0
    const shown = await this.shown(areaId, question, seen, [...parts, ...alike])
    const { by, why, model, ms } = answer.chosen
    const score = new Map([...answer.chosen.asked, ...answer.chosen.left].map((fit) => [fit.base, fit.score]))
    return {
      chosen: { by, why, model, ms },
      bases: [
        ...answer.asked.map((one) => askedOf(seen.get(one.base)!, one, score.get(one.base) ?? null)).map((row) => (isInPart ? { ...row, found: parts.filter(({ base }) => base === row.id).length, more: false } : row)),
        ...answer.chosen.left.map((fit) => ({ ...rowOf(seen.get(fit.base)!), was: 'left' as const, score: fit.score })),
        ...without('empty'), ...without('closed'),
      ],
      parts: shown.slice(0, parts.length), alike: shown.slice(parts.length), found: isInPart ? parts.length : answer.found, more: !isInPart && (answer.more || answer.parts.length > given.length),
      sortedBy: answer.sortedBy, notSorted: answer.notSorted, onlyOwn, ms: answer.ms,
    }
  }

  /**
   * How the age of a document counts in each base of the group, and which days its documents have: of the version that answers, and only of those that this one
   * may read. `days` is null where they stand in an index of the company: nobody has counted them.
   */
  days(areaId: string, asker: Asker, group: BasesAsOne): Promise<AgesOfGroup> {
    return this.parts.store.inArea(areaId, async (tx) => {
      const bases: AgesOfGroup = []
      for (const { base, may } of await openIn(tx, asker, group, 'change', true)) {
        const seen = may.change ? settingsToken(base, await getRebuild(tx, base.id)) : null
        if (this.parts.outside?.of(areaId, base.id)) {
          bases.push({ id: base.id, seen, age: (await settingsOutside(tx, base))?.age ?? null, days: null })
          continue
        }
        const age = base.inUse === base.startsAfter ? base.settings?.age : (await getVersion(tx, base.id, base.inUse))!.settings?.age
        const names = await (this.parts.there ?? ONLY_HERE).namesOf(tx, base, readerOf(asker))
        bases.push({ id: base.id, seen, age: age ?? null, days: await countDays(tx, base.shelf, { edition: base.inUse, reader: may.change ? null : names, readerThere: names }) })
      }
      return bases
    }, 'bases.days_as_one')
  }

  private async versionOf(tx: AreaTx, areaId: string, { base, may }: Pick<Seen, 'base' | 'may'>, wanted: number | undefined, { question, day, isForDecision }: { question: string; day: string; isForDecision: boolean }): Promise<Pick<Seen, 'version' | 'settings' | 'marks' | 'isHeld'>> {
    const marks = may.change ? ((await findKnownQuestion(tx, base.id, question))?.marks ?? []) : []
    if (this.parts.outside?.of(areaId, base.id)) return { version: 0, settings: await settingsOutside(tx, base), marks, isHeld: isForDecision }
    const edition = await editionFor(tx, base, may, wanted)
    if (edition === base.startsAfter) return { version: null, settings: base.settings, marks, isHeld: false }
    const row = (await getVersion(tx, base.id, edition))!
    return { version: edition, settings: row.settings, marks, isHeld: isForDecision && approvedOn(base, row, day) === null }
  }

  /** For whom it is searched. The record says who has looked, and never what they asked. */
  private async personAs(tx: AreaTx, asker: Asker, id: string, group: BasesAsOne): Promise<Asker> {
    const person = await getPersonInArea(tx, id)
    if (!person?.active) throw new BaseRefused('not_there', 'There is nobody with this id in this area.')
    if (!(asker.kind === 'person' && asker.id === id)) await addAreaEvent(tx, this.parts.clock, { type: 'bases.searched_as', v: 1, actor: actorOf(madeByOf(asker)), details: { group: placeText(group), person: id } })
    return { kind: 'person', id: person.id, roles: new Set(person.roles) }
  }

  /** Whoever searches as somebody else does not see what another system keeps from themselves. */
  private ownOnly(areaId: string, asker: Asker, bases: readonly BaseRow[], parts: readonly JoinedPart[], alike: readonly JoinedPart[]): Promise<{ parts: JoinedPart[]; alike: JoinedPart[]; onlyOwn: string[] }> {
    const there = this.parts.there ?? ONLY_HERE
    return this.parts.store.inArea(areaId, async (tx) => {
      const onlyOwn: string[] = []
      const hidden = new Map<string, ReadonlySet<string>>()
      for (const base of bases) {
        const sources = await sourcesWithRights(tx, base.id)
        if (sources.length === 0) continue
        onlyOwn.push(...sources.map(({ title }) => title))
        const names = [...parts, ...alike].flatMap((part) => [...(part.base === base.id ? [part.of.name, ...part.alsoIn.map(({ name }) => name)] : []), ...part.alsoInBases.flatMap((other) => (other.base === base.id ? [other.of.name] : []))])
        hidden.set(base.id, await hiddenThere(tx, base, [...new Set(names)], await there.namesOf(tx, base, readerOf(asker))))
      }
      const isOpen = (base: string, { name }: { name: string }) => !hidden.get(base)?.has(name)
      const own = (all: readonly JoinedPart[]): JoinedPart[] => all.flatMap((part): JoinedPart[] => {
        const alsoIn = part.alsoIn.filter((of) => isOpen(part.base, of))
        const alsoInBases = part.alsoInBases.filter(({ base, of }) => isOpen(base, of))
        if (isOpen(part.base, part.of)) return [{ ...part, alsoIn, alsoInBases }]
        const [next, ...rest] = alsoIn
        if (next) return [{ ...standsFor(part, next), alsoIn: rest, alsoInBases }]
        const [other, ...others] = alsoInBases
        return other ? [{ ...standsFor(part, other.of), base: other.base, alsoIn: [], alsoInBases: others }] : []
      })
      return { parts: againByAge(own(parts)), alike: own(alike), onlyOwn }
    }, 'bases.only_own_of_all')
  }

  private async shown(areaId: string, question: string, seen: ReadonlyMap<string, Seen>, parts: readonly JoinedPart[]): Promise<FoundInGroup[]> {
    const byBase = Map.groupBy(parts, ({ base }) => base)
    const times = await this.parts.store.inArea(areaId, async (tx) => {
      const all = new Map<string, Map<number, Date>>()
      for (const [base, those] of byBase) if (seen.get(base)!.version! > 0) all.set(base, await versionTimes(tx, base, [...new Set(those.map(({ of }) => Number(of.about.version)))]))
      return all
    }, 'bases.found_as_one')
    const shownOf = new Map([...byBase.keys()].map((base) => [base, shownFor(question, seen.get(base)!.marks, times.get(base) ?? new Map())]))
    return parts.map((part): FoundInGroup => {
      const one = shownOf.get(part.base)!(part as FoundPart)
      // what stands in an index of the company has no version here, and only that one may say when it was changed
      const isThere = seen.get(part.base)!.version === 0
      const document = isThere ? { ...one.document, version: '0', at: typeof part.of.about.changedAt === 'string' ? new Date(part.of.about.changedAt) : null } : one.document
      return { ...one, document, base: part.base, alsoInBases: part.alsoInBases.map(({ base, of }) => ({ base, name: of.name, title: of.title })) }
    })
  }
}

const rowOf = ({ base: { id, title }, version, isHeld }: Seen): BaseForQuestion => ({ id, title, version: version ?? 0, was: 'left', score: null, found: 0, more: false, by: null, without: null, trouble: null, isHeld, said: [], notAsked: [], ms: 0 })
function askedOf(one: Seen, { got, trouble, ms }: AskedBase, score: number | null): BaseForQuestion {
  const answer = got?.answer ?? null
  return {
    ...rowOf(one), was: 'asked', score, found: answer?.parts.length ?? 0, more: answer?.more ?? false, by: got?.by ?? null, without: got && got.by !== 'words' ? (answer?.without ?? null) : null, trouble: trouble?.why ?? null,
    said: answer?.said ?? [], notAsked: answer?.notAsked ?? [], ms: Math.round(ms),
  }
}

/** Those bases of the group in which this one may do it. `orSearch`: whoever searches in it may, too. */
export async function openIn(tx: AreaTx, asker: Asker, group: BasesAsOne, needs: 'search' | 'set' | 'change', orSearch = false): Promise<Array<{ base: BaseRow; may: BaseRights }>> {
  const all = (await basesOfGroup(tx, group)).map((base) => ({ base, may: rightsOf(base, asker) })).filter(({ may }) => may.see)
  const open = all.filter(({ may }) => may[needs] || (orSearch && may.search))
  if (open.length > 0) return open
  // one that is not there, and one that is not for them: the same refusal
  if (all.length === 0) throw new BaseRefused('not_there', 'label' in group ? `There is no knowledge base with the label "${group.label}", or none is for you.` : 'There is none of these knowledge bases, or none is for you.')
  throw new BaseRefused('not_allowed', needs === 'search' ? 'You may search in none of these knowledge bases. Their owners name the roles that do.' : 'Only the owners of these knowledge bases and an administrator may do this.')
}

/**
 * How a knowledge base is searched (KBS-4, docs/agents/knowledge-bases.md), for people and for programs with a key: its settings, the new index that
 * some of them need, and a search that somebody tries before they keep anything.
 *
 * The settings are a part of a version, as its documents are. So a run searches as it did when its work began, somebody can go back to how it was, and
 * where the owner approves new versions, they see new settings too.
 */
import { createHash } from 'node:crypto'
import { Finder, type FixedCondition, searchWords, tellingWords, wordsOf } from '@nexgile/agent-spec/documents'
import type { SearchAge, SearchWay } from '@nexgile/agent-spec/schema'
import type { Clock, Decimal } from '../contracts/index.ts'
import { dayOf } from '../ledger/index.ts'
import { addAreaEvent } from '../record/index.ts'
import { type Aged, EARLIER_SETTINGS, type FoundPart, MOST_PARTS_ASKED, type NotSorted, type OutsideOfBases, type SearchAnswer, settingsProblem, type WithoutMeaning } from '../search/index.ts'
import {
  type AreaTx, type BaseDocumentRow, type BaseRow, countDays, countReadBefore, type DaysInBase, countWithoutVectors, draftCostOf, dropRebuild, findKnownQuestion, getArea, getBase, hiddenThere, sourcesWithRights, getPersonInArea, getRebuild, getVersion, listAreaPeople, type MadeBy, makeSettingsVersion, type Mark, namesOfIds, needsRebuild, type RebuildProgress, rebuildProgress, type RebuildRow, type SearchSettings, setFirstSettings, setRebuild, type Store, versionTimes,
} from '../store/index.ts'
import { baseFor, BaseRefused, editionFor, fromOutside, settingsOutside } from './allowed.ts'
import { approvedOn } from './approval.ts'
import { askBase, type AskParts } from './ask.ts'
import type { NotDrafted } from './drafts.ts'
import { choose } from './for-decision.ts'
import { actorOf, madeByOf } from './of-version.ts'
import { saidOfPart } from './known.ts'
import { addressOfPart } from './part-address.ts'
import { type Asker, NO_READER, readerOf, rightsOf } from './rights.ts'
import { documentsIn, ONLY_HERE, type RightsThere, withoutDocuments } from './there.ts'
import { settingsAnswer, settingsChanged } from './settings-version.ts'

export interface HowItSearches {
  /** The newest one. 0: the base has none yet. */
  version: number
  /** Of the newest version: what is changed is changed from here, unless a new index is being made. */
  settings: SearchSettings
  /** It is from before a base had settings: each read says itself how it is searched, and these say what a read means that leaves it out. */
  isEarlier: boolean
  /** Of the version that answers, when that is another one: the newest waits for its owner. */
  answering: { version: number; settings: SearchSettings } | null
  /**
   * Documents are being read once more: all of them for other settings, or those that an older version of the program has read (`read_again`, with the
   * settings of now). Until that is done, everybody finds what they found before.
   */
  rebuild: (Pick<RebuildRow, 'what' | 'madeBy' | 'madeAt'> & { settings: SearchSettings } & RebuildProgress) | null
  /** So many documents of the newest version were read by an older version of the program, which made other parts of some files. Null: this one does not change the base. */
  readBefore: number | null
  /** What the drafted answers of this day have cost, in US dollars. */
  drafts: { day: string; usd: Decimal; drafts: number }
  /** For which of the settings a model is there. A setting without one changes nothing, and each answer says so. */
  models: { meaning: boolean; sorts: boolean; drafts: boolean }
  /** Names the settings and those of the new index. Whoever sends it along changes nothing that they have not seen. */
  seen: string
}

export interface FoundInBase extends Pick<FoundPart, 'place' | 'text' | 'by' | 'inWords' | 'inMeaning' | 'likeness' | 'score'> {
  /** Null: the age of its document did not count. */
  aged: Omit<Aged, 'isFirst' | 'since'> | null
  document: Pick<BaseDocumentRow, 'id' | 'name' | 'title'> & { address: string | null; version: string; /** When this version came. Null: the base does not keep it any more. */ at: Date | null }
  /** Where a person reads it in the original. Null: nobody has said where that is. */
  address: string | null
  /** The number of the part in its document. */
  number: number
  /** The names of others with the same text. */
  alsoIn: string[]
  /** The words of the question that stand in it, in some form. */
  words: string[]
  /** What somebody has said of it for this question. Null: nothing, or this one does not look after the known questions. */
  is: 'right' | 'wrong' | null
}

/** As whom somebody searches. `nobody`: what an agent finds that works for no person, so only what everybody in the base may read. */
export type SearchAs = { person: string } | 'nobody'

export interface SearchedBase {
  version: number
  /** Whoever it is that was searched for may not search in this base at all, so there is nothing. */
  mayNot: boolean
  /** This question is a known one. Null: it is none, or this one does not look after them. */
  known: string | null
  /** What an agent would get, the best part first. */
  parts: FoundInBase[]
  /** Whether others fit, too. */
  more: boolean
  /** For a decision, no agent gets a text of this version: its owner has not approved it, or not for this day. */
  isHeld: boolean
  /** The best of those that lie under the lowest score, and how many there are. No agent gets them. */
  under: FoundInBase[]
  underCount: number
  /** The lowest score that was asked for, with what somebody tries. */
  least: number
  /** They made room for others, because a better part says nearly the same. */
  alike: FoundInBase[]
  without: WithoutMeaning | null
  /** Documents of this version, at most a thousand, whose meaning is still being worked out. Until then they are found by their words alone. */
  waiting: number
  /** The model that has read the best ones again. */
  sortedBy: string | null
  notSorted: NotSorted | null
  /** What a model has written for this question. It is no answer: what is in it can be wrong. */
  draft: string | null
  notDrafted: NotDrafted | null
  /** The index of the company in which it was searched, and what that one could not do, in whole sentences. Null: in the database of the Runtime. */
  outside: { title: string; index: string; said: string[] } | null
  /** The titles of sources of which nobody could say now who may read some of their documents. They are left out. */
  notAsked: string[]
  /** With `as`: the titles of sources whose documents are in it only when whoever asks may read them there, too. */
  onlyOwn: string[]
  ms: number
}

export interface AskedOfBase {
  question: string
  /** Left out: as the settings say it. */
  by?: SearchWay
  limit?: number
  /** As the read of an agent says it. */
  age?: SearchAge
  version?: number
  /** Other settings for this one search. Nothing is kept. */
  tries?: Partial<SearchSettings>
  /** What another one finds. Only the owner of the base and an administrator may ask that of a person, and the record says that they did. */
  as?: SearchAs
  /** As somebody searches who decides with it: each document gives its best part first, and no model writes a draft. */
  isForDecision?: boolean
  /** Beside those of the settings: as the read of an agent has them. */
  where?: readonly FixedCondition[]
  signal?: AbortSignal
}

export interface BaseSearchingParts extends AskParts {
  store: Store
  clock: Pick<Clock, 'now'>
  modelsOf(areaId: string): { /** The model that makes the vectors. Null: there is none, and only words are compared. */ meaning: string | null; /** There is one that reads the best parts again. */ sorts: boolean; /** There is one that writes drafts. */ drafts: boolean }
  /** Which bases are searched in an index of the company. `search` knows it by itself. */
  outside?: Pick<OutsideOfBases, 'of'>
  /** Who may read the documents that come from another system with their rights. Left out: there are none. */
  there?: RightsThere
  /** There is something to read. */
  ring(): void
  /** Somebody wants the best parts read again from now on: the first question must not wait until the model that does it is in the memory. */
  wakeSorting?(areaId: string): void
}

const NOTHING_FOUND = { mayNot: false, parts: [], more: false, isHeld: false, under: [], underCount: 0, least: 0, alike: [], without: null, waiting: 0, sortedBy: null, notSorted: null, outside: null, notAsked: [], onlyOwn: [], ms: 0 }

const MOST_WAITING = 1_000

export class BaseSearching {
  constructor(private readonly parts: BaseSearchingParts) {}

  get(areaId: string, asker: Asker, id: string): Promise<HowItSearches> {
    return this.parts.store.inArea(areaId, async (tx) => this.viewOf(tx, areaId, await baseFor(tx, asker, id, 'see')), 'bases.settings')
  }

  /**
   * Changes what is named, and nothing else. It is a new version at once, unless the documents have to be cut in another way: then all of them are read
   * once more first. `seen`: what this one has looked at. When somebody else has changed it meanwhile, nothing is changed. Where all of it is so already
   * nobody is refused: a request whose answer got lost is sent again.
   */
  async set(areaId: string, asker: Asker, id: string, changed: Partial<SearchSettings>, { seen }: { seen?: string } = {}): Promise<HowItSearches> {
    const { store, clock, ring } = this.parts
    const view = await store.inArea(areaId, async (tx) => {
      const { base, may } = await baseFor(tx, asker, id, 'change', { holds: true })
      const rebuild = await getRebuild(tx, id)
      const now = rebuild?.settings ?? base.settings
      const next: SearchSettings = { ...(now ?? EARLIER_SETTINGS), ...changed }
      const problem = settingsProblem(next)
      if (problem !== null) throw new BaseRefused('bad_settings', problem)
      if (now !== null && Bun.deepEquals(now, next)) return this.viewOf(tx, areaId, { base, may })
      if (seen !== undefined && seen !== settingsToken(base, rebuild)) throw new BaseRefused('changed', 'Somebody else has changed how this knowledge base is searched since you have opened it. Look at it once more, and then change it.')
      const madeBy = madeByOf(asker)
      const at = clock.now()
      if (base.latest === base.startsAfter) {
        await setFirstSettings(tx, id, next, at)
        await this.note(tx, base, madeBy, { ...settingsChanged(base.settings, next), index: 'none' })
      } else if (await needsRebuild(tx, base, next)) {
        await setRebuild(tx, base, { what: 'settings', settings: next, documents: null, madeBy, answers: may.approve }, at)
        await this.note(tx, base, madeBy, { ...settingsChanged(now, next), index: 'begun' })
      } else {
        // a new index was wanted for what is not wanted any more. What is only read again goes on, and these settings hold at once
        if (rebuild?.what === 'settings' && (await dropRebuild(tx, id))) await this.note(tx, base, madeBy, { ...settingsChanged(now, next), index: 'stopped' })
        if (base.settings === null || !Bun.deepEquals(base.settings, next)) await settingsAnswer(tx, clock, base, await makeSettingsVersion(tx, base, next, { madeBy, at }), { madeBy, mayApprove: may.approve })
      }
      return this.viewOf(tx, areaId, await baseFor(tx, asker, id, 'change'))
    }, 'bases.set_settings')
    if (view.rebuild) ring()
    if (view.settings.sort || view.rebuild?.settings.sort) this.parts.wakeSorting?.(areaId)
    return view
  }

  /**
   * Has every document read once more that an older version of the program has read. Nothing happens when there is none, or when all of them are being
   * read again already. The vectors of new parts cost money with some models, so nobody does it but a person or a program that asks for it.
   */
  async readAgain(areaId: string, asker: Asker, id: string): Promise<HowItSearches> {
    const { store, clock, ring } = this.parts
    const view = await store.inArea(areaId, async (tx) => {
      const { base, may } = await baseFor(tx, asker, id, 'change', { holds: true })
      const documents = (await getRebuild(tx, id)) ? 0 : await this.readBefore(tx, base)
      if (documents > 0) {
        const madeBy = madeByOf(asker)
        await setRebuild(tx, base, { what: 'read_again', settings: base.settings ?? EARLIER_SETTINGS, documents, madeBy, answers: may.approve }, clock.now())
        await this.note(tx, base, madeBy, { before: {}, after: {}, index: 'begun', readAgain: documents })
      }
      return this.viewOf(tx, areaId, { base, may })
    }, 'bases.read_again')
    if (view.rebuild) ring()
    return view
  }

  /** No new index: it is searched as before, and what was read for it goes. */
  stopRebuild(areaId: string, asker: Asker, id: string): Promise<HowItSearches> {
    return this.parts.store.inArea(areaId, async (tx) => {
      const { base, may } = await baseFor(tx, asker, id, 'change', { holds: true })
      const rebuild = await getRebuild(tx, id)
      if (rebuild) {
        await dropRebuild(tx, id)
        const { before, after } = settingsChanged(base.settings, rebuild.settings)
        await this.note(tx, base, madeByOf(asker), { before: after, after: before, index: 'stopped', ...(rebuild.what === 'read_again' && { readAgain: rebuild.documents ?? 0 }) })
      }
      return this.viewOf(tx, areaId, { base, may })
    }, 'bases.stop_rebuild')
  }

  /** What somebody finds in it, with their own rights. Only whoever may change the settings tries others. */
  async search(areaId: string, asker: Asker, id: string, { question, version, tries, signal, as, where, isForDecision = false, ...own }: AskedOfBase): Promise<SearchedBase> {
    const { store, clock, modelsOf } = this.parts
    const index = this.parts.outside?.of(areaId, id) ?? null
    const { edition, settings, day, timeZone, reader, known, isHeld, waiting } = await store.inArea(areaId, async (tx) => {
      const { base, may } = await baseFor(tx, asker, id, as === undefined || as === 'nobody' ? 'search' : 'set', { ...(as === 'nobody' && { orElse: 'set' }) })
      if (tries && !may.change) throw new BaseRefused('not_allowed', 'Only whoever may change this knowledge base tries other settings.')
      const edition = index ? base.startsAfter : await editionFor(tx, base, may, version)
      const row = edition === base.startsAfter ? null : (await getVersion(tx, id, edition))!
      const { timeZone } = (await getArea(tx))!
      const day = dayOf(clock.now(), timeZone)
      const reader = as === undefined ? readerOf(asker) : as === 'nobody' ? NO_READER : await this.readerAs(tx, base, asker, as.person, edition)
      const model = modelsOf(areaId).meaning
      return { edition: edition === base.startsAfter ? 0 : edition, settings: tried(index ? await settingsOutside(tx, base) : row ? row.settings : base.settings, tries), day, timeZone, isHeld: isForDecision && (index !== null || (row !== null && approvedOn(base, row, day) === null)), reader, known: may.change ? await findKnownQuestion(tx, id, question.trim()) : null, waiting: row && model !== null ? await countWithoutVectors(tx, { shelf: base.shelf, edition, model }, MOST_WAITING) : 0 }
    }, 'bases.may_search')
    const nothing = { known: known?.id ?? null, draft: null, notDrafted: null, ...NOTHING_FOUND }
    if (edition === 0 && !index) return { ...nothing, version: 0 }
    if (reader === null) return { ...nothing, version: edition, mayNot: true }
    const limit = own.limit === undefined ? undefined : Math.min(own.limit, MOST_PARTS_ASKED)
    // before a base had settings, a person who did not say how got both ways
    const by = own.by ?? (settings === null ? 'both' : undefined)
    const { answer: found, draft, notDrafted, limit: given, by: way } = await fromOutside(askBase(this.parts, { areaId, base: id, version: edition, settings, reader, question, day, timeZone, isForDecision, isTry: tries !== undefined, ...(where && { where }), ...(by !== undefined && { by }), ...(limit !== undefined && { limit }), ...(own.age && { age: own.age }), ...(signal && { signal }) }))
    if (!found) return { ...nothing, version: edition, draft, notDrafted }
    const { answer, onlyOwn } = as === undefined || as === 'nobody' ? { answer: found, onlyOwn: [] } : await this.ownOnly(areaId, asker, id, found)
    const numbers = index ? [] : [...answer.parts, ...answer.under, ...answer.alike].map(({ of }) => Number(of.about.version))
    const times = numbers.length === 0 ? new Map<number, Date>() : await store.inArea(areaId, (tx) => versionTimes(tx, id, [...new Set(numbers)]), 'bases.found')
    const { underCount, without, sortedBy, notSorted, ms } = answer
    const { chosen } = choose(answer, given, isForDecision)
    // what stands in an index of the company has no version here, and only that one may say when it was changed
    const shown = (part: FoundPart): FoundInBase => {
      const one = shownFor(question, known?.marks ?? [], times)(part)
      return index ? { ...one, document: { ...one.document, version: '0', at: typeof part.of.about.changedAt === 'string' ? new Date(part.of.about.changedAt) : null } } : one
    }
    return { version: edition, mayNot: false, known: known?.id ?? null, parts: chosen.map(shown), more: answer.more || answer.parts.length > chosen.length, isHeld, under: answer.under.map(shown), underCount, least: (settings ?? EARLIER_SETTINGS).least, alike: answer.alike.map(shown), without, waiting: way === 'words' || without !== null ? 0 : waiting, sortedBy, notSorted, draft, notDrafted, outside: index && { title: index.title, index: index.index, said: answer.said ?? [] }, notAsked: answer.notAsked ?? [], onlyOwn, ms: Math.round(ms) }
  }

  /**
   * Whoever searches as somebody else sees what that one finds here, but not what another system keeps from themselves. Nothing says whether something was left out: only that it is so.
   */
  private ownOnly(areaId: string, asker: Asker, id: string, answer: SearchAnswer): Promise<{ answer: SearchAnswer; onlyOwn: string[] }> {
    const there = this.parts.there ?? ONLY_HERE
    return this.parts.store.inArea(areaId, async (tx) => {
      const sources = await sourcesWithRights(tx, id)
      if (sources.length === 0) return { answer, onlyOwn: [] }
      const base = (await getBase(tx, id))!
      const seen = withoutDocuments(answer, await hiddenThere(tx, base, documentsIn(answer), await there.namesOf(tx, base, readerOf(asker))))
      return { answer: { ...seen, more: false, underCount: seen.under.length }, onlyOwn: sources.map(({ title }) => title) }
    }, 'bases.only_own')
  }

  /**
   * Which days the documents have of the version that answers, or of the newest one for whoever changes the base: only of those that this one may read. Null:
   * they stand in an index of the company, and nobody has counted them.
   */
  days(areaId: string, asker: Asker, id: string): Promise<(DaysInBase & { version: number }) | null> {
    return this.parts.store.inArea(areaId, async (tx) => {
      const { base, may } = await baseFor(tx, asker, id, 'search', { orElse: 'change' })
      if (this.parts.outside?.of(areaId, id)) return null
      const version = may.change ? base.latest : base.inUse
      const names = await (this.parts.there ?? ONLY_HERE).namesOf(tx, base, readerOf(asker))
      return { version: version === base.startsAfter ? 0 : version, ...(await countDays(tx, base.shelf, { edition: version, reader: may.change ? null : names, readerThere: names })) }
    }, 'bases.days')
  }

  /** For whom somebody can search: everybody with a role in the area, by name. Only for whoever may search as somebody else. */
  people(areaId: string, asker: Asker, id: string, { search, after, limit }: { search?: string; after?: string; limit: number }): Promise<Array<{ id: string; name: string; maySearch: boolean }>> {
    return this.parts.store.inArea(areaId, async (tx) => {
      const { base } = await baseFor(tx, asker, id, 'set')
      const people = await listAreaPeople(tx, { limit, ...(search !== undefined && { search }), ...(after !== undefined && { after }) })
      const names = (await namesOfIds(tx, { people: people.map((person) => person.id) })).people
      return people.map((person) => ({ id: person.id, name: names[person.id] ?? person.name, maySearch: rightsOf(base, { kind: 'person', roles: new Set(person.roles.map(({ role }) => role)) }).search }))
    }, 'bases.people')
  }

  /** What this person may read here. Null: they may not search in this base. The record says who has looked, and never what they asked. */
  private async readerAs(tx: AreaTx, base: BaseRow, asker: Asker, id: string, version: number): Promise<readonly string[] | null> {
    const person = await getPersonInArea(tx, id)
    if (!person?.active) throw new BaseRefused('not_there', 'There is nobody with this id in this area.')
    const as: Asker = { kind: 'person', id: person.id, roles: new Set(person.roles) }
    if (!(asker.kind === 'person' && asker.id === id)) await addAreaEvent(tx, this.parts.clock, { type: 'base.searched_as', v: 1, actor: actorOf(madeByOf(asker)), details: { base: base.id, person: id, version } })
    return rightsOf(base, as).search ? readerOf(as) : null
  }

  private async readBefore(tx: AreaTx, base: BaseRow): Promise<number> {
    return (await countReadBefore(tx, [base])).get(base.shelf) ?? 0
  }

  private async viewOf(tx: AreaTx, areaId: string, { base, may }: Pick<Awaited<ReturnType<typeof baseFor>>, 'base' | 'may'>): Promise<HowItSearches> {
    const { clock, modelsOf } = this.parts
    const { meaning, sorts, drafts } = modelsOf(areaId)
    const rebuild = await getRebuild(tx, base.id)
    const inUse = base.latest === base.inUse ? null : await getVersion(tx, base.id, base.inUse)
    const day = await today(tx, clock)
    return {
      version: base.latest === base.startsAfter ? 0 : base.latest, settings: base.settings ?? EARLIER_SETTINGS, isEarlier: base.settings === null,
      answering: inUse && { version: inUse.number, settings: inUse.settings ?? EARLIER_SETTINGS },
      rebuild: rebuild && { what: rebuild.what, settings: rebuild.settings ?? EARLIER_SETTINGS, madeBy: rebuild.madeBy, madeAt: rebuild.madeAt, ...(await rebuildProgress(tx, base, rebuild, meaning)) },
      readBefore: may.change ? await this.readBefore(tx, base) : null,
      drafts: { day, ...(await draftCostOf(tx, base.id, day)) },
      models: { meaning: meaning !== null || this.parts.outside?.of(areaId, base.id)?.comparesItself === true, sorts, drafts },
      seen: settingsToken(base, rebuild),
    }
  }

  /** `index`: whether documents are read once more for it from now on, or not any more. `readAgain`: so many of them, and only because an older version of the program has read them. */
  private async note(tx: AreaTx, base: BaseRow, madeBy: MadeBy, details: ReturnType<typeof settingsChanged> & { index: 'none' | 'begun' | 'stopped'; readAgain?: number }): Promise<void> {
    await addAreaEvent(tx, this.parts.clock, { type: 'base.search_changed', v: 1, actor: actorOf(madeBy), details: { base: base.id, ...details } })
  }
}

const today = async (tx: AreaTx, clock: Pick<Clock, 'now'>): Promise<string> => dayOf(clock.now(), (await getArea(tx))!.timeZone)

/** Of the version that is searched, with what somebody tries. The length of the parts is in the index, so nobody can try it without a new one. */
function tried(settings: SearchSettings | null, tries: Partial<SearchSettings> | undefined): SearchSettings | null {
  if (!tries) return settings
  const { length, shared, ...now } = settings ?? EARLIER_SETTINGS
  if ((tries.length ?? length) !== length || (tries.shared ?? shared) !== shared) throw new BaseRefused('bad_settings', 'The length of the parts cannot be tried: all documents have to be read once more for it. Keep the new length, and until the new index is there, everybody finds what they found before.')
  // a try spends no more than somebody has allowed for a day
  return { ...now, ...tries, length, shared, draftUsd: Math.min(tries.draftUsd ?? now.draftUsd, now.draftUsd) }
}

/** Documents come and go all day long, and that is nothing that somebody who changes the settings has to look at again. */
export const settingsToken = ({ settings }: Pick<BaseRow, 'settings'>, rebuild: RebuildRow | null): string =>
  createHash('sha256').update(JSON.stringify([settings, rebuild?.settings ?? null, rebuild?.madeAt.toISOString() ?? null])).digest('hex').slice(0, 24)

/** Each part with the words of the question that stand in it, and with what somebody has said of it. */
export function shownFor(question: string, marks: readonly Mark[], times: ReadonlyMap<number, Date>): (part: FoundPart) => FoundInBase {
  const words = [...new Set(tellingWords(searchWords(question)))]
  const finder = new Finder(words)
  return ({ of, alsoIn, number, place, text, by, inWords, inMeaning, likeness, score, aged }) => ({
    number, place, text, by, inWords, inMeaning, likeness, score, aged: aged ? { fits: aged.fits, place: aged.place, weight: aged.weight, day: aged.day } : null, alsoIn: alsoIn.map(({ name }) => name),
    words: [...finder.countIn(wordsOf(`${of.title} ${place} ${text}`)).keys()].sort((a, b) => a - b).map((at) => words[at]!),
    is: saidOfPart(marks, { names: [of.name, ...alsoIn.map(({ name }) => name)], text }),
    address: addressOfPart(of.about, place),
    document: { id: of.id, name: of.name, title: of.title, address: (of.about.address ?? null) as string | null, version: String(of.about.version), at: times.get(Number(of.about.version)) ?? null },
  })
}

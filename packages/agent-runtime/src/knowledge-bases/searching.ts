/**
 * How a knowledge base is searched (KBS-4, docs/agents/knowledge-bases.md), for people and for programs with a key: its settings, the new index that
 * some of them need, and a search that somebody tries before they keep anything.
 *
 * The settings are a part of a version, as its documents are. So a run searches as it did when its work began, somebody can go back to how it was, and
 * where the owner approves new versions, they see new settings too.
 */
import { createHash } from 'node:crypto'
import type { SearchWay } from '@nexgile/agent-spec/schema'
import type { Clock, Decimal } from '../contracts/index.ts'
import { dayOf } from '../ledger/index.ts'
import { addAreaEvent } from '../record/index.ts'
import { EARLIER_SETTINGS, type FoundPart, MOST_PARTS_ASKED, type NotSorted, settingsProblem, type WithoutMeaning } from '../search/index.ts'
import {
  type AreaTx, type BaseDocumentRow, type BaseRow, draftCostOf, dropRebuild, getArea, getRebuild, getVersion, type MadeBy, makeSettingsVersion, needsRebuild, type RebuildProgress, rebuildProgress, type RebuildRow, type SearchSettings, setFirstSettings, setRebuild, type Store,
} from '../store/index.ts'
import { baseFor, BaseRefused, editionFor } from './allowed.ts'
import { askBase, type AskParts } from './ask.ts'
import type { NotDrafted } from './drafts.ts'
import { actorOf, madeByOf } from './of-version.ts'
import { type Asker, readerOf } from './rights.ts'
import { settingsAnswer, settingsChanged } from './settings-version.ts'

export interface HowItSearches {
  /** Of the newest version: what is changed is changed from here, unless a new index is being made. */
  settings: SearchSettings
  /** It is from before a base had settings: each read says itself how it is searched, and these say what a read means that leaves it out. */
  isEarlier: boolean
  /** Of the version that answers, when that is another one: the newest waits for its owner. */
  answering: { version: number; settings: SearchSettings } | null
  /** Other settings, for which all documents are being read once more. Until that is done, everybody finds what they found before. */
  rebuild: (Pick<RebuildRow, 'settings' | 'madeBy' | 'madeAt'> & RebuildProgress) | null
  /** What the drafted answers of this day have cost, in US dollars. */
  drafts: { day: string; usd: Decimal; drafts: number }
  /** For which of the settings a model is there. A setting without one changes nothing, and each answer says so. */
  models: { meaning: boolean; sorts: boolean; drafts: boolean }
  /** Names the settings and those of the new index. Whoever sends it along changes nothing that they have not seen. */
  seen: string
}

export interface FoundInBase extends Pick<FoundPart, 'place' | 'text' | 'by' | 'inWords' | 'inMeaning' | 'likeness' | 'score'> {
  document: Pick<BaseDocumentRow, 'id' | 'name' | 'title'> & { address: string | null; version: string }
  /** The names of others with the same text. */
  alsoIn: string[]
}

export interface SearchedBase {
  version: number
  /** What an agent would get, the best part first. */
  parts: FoundInBase[]
  /** Whether others fit, too. */
  more: boolean
  /** The best of those that lie under the lowest score, and how many there are. No agent gets them. */
  under: FoundInBase[]
  underCount: number
  /** They made room for others, because a better part says nearly the same. */
  alike: FoundInBase[]
  without: WithoutMeaning | null
  /** The model that has read the best ones again. */
  sortedBy: string | null
  notSorted: NotSorted | null
  /** What a model has written for this question. It is no answer: what is in it can be wrong. */
  draft: string | null
  notDrafted: NotDrafted | null
  ms: number
}

export interface AskedOfBase {
  question: string
  /** Left out: as the settings say it. */
  by?: SearchWay
  limit?: number
  version?: number
  /** Other settings for this one search. Nothing is kept. */
  tries?: Partial<SearchSettings>
  signal?: AbortSignal
}

export interface BaseSearchingParts extends AskParts {
  store: Store
  clock: Pick<Clock, 'now'>
  modelsOf(areaId: string): { /** The model that makes the vectors. Null: there is none, and only words are compared. */ meaning: string | null; /** There is one that reads the best parts again. */ sorts: boolean; /** There is one that writes drafts. */ drafts: boolean }
  /** There is something to read. */
  ring(): void
  /** Somebody wants the best parts read again from now on: the first question must not wait until the model that does it is in the memory. */
  wakeSorting?(areaId: string): void
}

const NOTHING_FOUND = { parts: [], more: false, under: [], underCount: 0, alike: [], without: null, sortedBy: null, notSorted: null, ms: 0 }

export class BaseSearching {
  constructor(private readonly parts: BaseSearchingParts) {}

  get(areaId: string, asker: Asker, id: string): Promise<HowItSearches> {
    return this.parts.store.inArea(areaId, async (tx) => this.viewOf(tx, areaId, (await baseFor(tx, asker, id, 'see')).base), 'bases.settings')
  }

  /**
   * Changes what is named, and nothing else. It is a new version at once, unless the documents have to be cut in another way: then all of them are read
   * once more first. `seen`: what this one has looked at. When somebody else has changed it meanwhile, nothing is changed.
   */
  async set(areaId: string, asker: Asker, id: string, changed: Partial<SearchSettings>, { seen }: { seen?: string } = {}): Promise<HowItSearches> {
    const { store, clock, ring } = this.parts
    const view = await store.inArea(areaId, async (tx) => {
      const { base, may } = await baseFor(tx, asker, id, 'change', { holds: true })
      const rebuild = await getRebuild(tx, id)
      if (seen !== undefined && seen !== tokenOf(base, rebuild)) throw new BaseRefused('changed', 'Somebody else has changed how this knowledge base is searched since you have opened it. Look at it once more, and then change it.')
      const now = rebuild?.settings ?? base.settings
      const next: SearchSettings = { ...(now ?? EARLIER_SETTINGS), ...changed }
      const problem = settingsProblem(next)
      if (problem !== null) throw new BaseRefused('bad_settings', problem)
      if (now !== null && Bun.deepEquals(now, next)) return this.viewOf(tx, areaId, base)
      const madeBy = madeByOf(asker)
      const at = clock.now()
      if (base.latest === base.startsAfter) {
        await setFirstSettings(tx, id, next, at)
        await this.note(tx, base, madeBy, { ...settingsChanged(base.settings, next), index: 'none' })
      } else if (await needsRebuild(tx, base, next)) {
        await setRebuild(tx, base, { settings: next, madeBy, answers: may.approve }, at)
        await this.note(tx, base, madeBy, { ...settingsChanged(now, next), index: 'begun' })
      } else {
        // a new index was wanted for what is not wanted any more
        if (await dropRebuild(tx, id)) await this.note(tx, base, madeBy, { ...settingsChanged(now, next), index: 'stopped' })
        if (base.settings === null || !Bun.deepEquals(base.settings, next)) await settingsAnswer(tx, clock, base, await makeSettingsVersion(tx, base, next, { madeBy, at }), { madeBy, mayApprove: may.approve })
      }
      return this.viewOf(tx, areaId, (await baseFor(tx, asker, id, 'change')).base)
    }, 'bases.set_settings')
    if (view.rebuild) ring()
    if (view.settings.sort || view.rebuild?.settings.sort) this.parts.wakeSorting?.(areaId)
    return view
  }

  /** No new index: it is searched as before, and what was read for it goes. */
  stopRebuild(areaId: string, asker: Asker, id: string): Promise<HowItSearches> {
    return this.parts.store.inArea(areaId, async (tx) => {
      const { base } = await baseFor(tx, asker, id, 'change', { holds: true })
      const rebuild = await getRebuild(tx, id)
      if (rebuild) {
        await dropRebuild(tx, id)
        const { before, after } = settingsChanged(base.settings, rebuild.settings)
        await this.note(tx, base, madeByOf(asker), { before: after, after: before, index: 'stopped' })
      }
      return this.viewOf(tx, areaId, base)
    }, 'bases.stop_rebuild')
  }

  /** What somebody finds in it, with their own rights. Only whoever may change the settings tries others. */
  async search(areaId: string, asker: Asker, id: string, { question, version, tries, signal, ...own }: AskedOfBase): Promise<SearchedBase> {
    const { store, clock } = this.parts
    const { edition, settings, day } = await store.inArea(areaId, async (tx) => {
      const { base, may } = await baseFor(tx, asker, id, 'search')
      if (tries && !may.change) throw new BaseRefused('not_allowed', 'Only whoever may change this knowledge base tries other settings.')
      const edition = await editionFor(tx, base, may, version)
      const of = edition === base.startsAfter ? base.settings : (await getVersion(tx, id, edition))!.settings
      return { edition: edition === base.startsAfter ? 0 : edition, settings: tried(of, tries), day: await today(tx, clock) }
    }, 'bases.may_search')
    if (edition === 0) return { version: 0, draft: null, notDrafted: null, ...NOTHING_FOUND }
    const limit = own.limit === undefined ? undefined : Math.min(own.limit, MOST_PARTS_ASKED)
    // before a base had settings, a person who did not say how got both ways
    const by = own.by ?? (settings === null ? 'both' : undefined)
    const { answer, draft, notDrafted } = await askBase(this.parts, { areaId, base: id, version: edition, settings, reader: readerOf(asker), question, day, isTry: tries !== undefined, ...(by !== undefined && { by }), ...(limit !== undefined && { limit }), ...(signal && { signal }) })
    if (!answer) return { version: edition, draft, notDrafted, ...NOTHING_FOUND }
    const { more, underCount, without, sortedBy, notSorted, ms } = answer
    return { version: edition, parts: answer.parts.map(shown), more, under: answer.under.map(shown), underCount, alike: answer.alike.map(shown), without, sortedBy, notSorted, draft, notDrafted, ms: Math.round(ms) }
  }

  private async viewOf(tx: AreaTx, areaId: string, base: BaseRow): Promise<HowItSearches> {
    const { clock, modelsOf } = this.parts
    const { meaning, sorts, drafts } = modelsOf(areaId)
    const rebuild = await getRebuild(tx, base.id)
    const inUse = base.latest === base.inUse ? null : await getVersion(tx, base.id, base.inUse)
    const day = await today(tx, clock)
    return {
      settings: base.settings ?? EARLIER_SETTINGS, isEarlier: base.settings === null,
      answering: inUse && { version: inUse.number, settings: inUse.settings ?? EARLIER_SETTINGS },
      rebuild: rebuild && { settings: rebuild.settings, madeBy: rebuild.madeBy, madeAt: rebuild.madeAt, ...(await rebuildProgress(tx, base, rebuild.settings, meaning)) },
      drafts: { day, ...(await draftCostOf(tx, base.id, day)) },
      models: { meaning: meaning !== null, sorts, drafts },
      seen: tokenOf(base, rebuild),
    }
  }

  /** `index`: whether all documents are read once more for it from now on, or not any more. */
  private async note(tx: AreaTx, base: BaseRow, madeBy: MadeBy, details: ReturnType<typeof settingsChanged> & { index: 'none' | 'begun' | 'stopped' }): Promise<void> {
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
const tokenOf = ({ settings }: Pick<BaseRow, 'settings'>, rebuild: RebuildRow | null): string =>
  createHash('sha256').update(JSON.stringify([settings, rebuild?.settings ?? null, rebuild?.madeAt.toISOString() ?? null])).digest('hex').slice(0, 24)

const shown = ({ of, alsoIn, place, text, by, inWords, inMeaning, likeness, score }: FoundPart): FoundInBase => ({
  place, text, by, inWords, inMeaning, likeness, score, alsoIn: alsoIn.map(({ name }) => name),
  document: { id: of.id, name: of.name, title: of.title, address: (of.about.address ?? null) as string | null, version: String(of.about.version) },
})

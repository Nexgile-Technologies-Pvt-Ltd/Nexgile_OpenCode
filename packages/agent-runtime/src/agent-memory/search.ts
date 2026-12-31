/**
 * What agents remember, found by its words, by its meaning, or by both (#2081). An agent searches in the one memory of its case, and whoever has no
 * right to the others finds nothing that says that they are there. People search in all memories of the area.
 *
 * It never gets worse than the search by words: whatever is missing for the meaning leaves the words, and `without` says what it was.
 */
import { Finder, searchWords, tellingWords, wordsOf } from '@nexgile/agent-spec/documents'
import type { Clock } from '../contracts/index.ts'
import { anyForm, type Asker, candidatesOf, codesOf, exactly, type FoundBy, hasCode, joinByRank, MANY_PARTS, type NoVector, type QuestionVectors, rarityOf, saysSomething, short, type VectorModel } from '../search/index.ts'
import {
  type AreaTx, countMemoryRead, type MemoryEntryKey, type MemoryEntryListed, type MemoryOfAgent, memoryWithWords, type NearMemory, nearestMemory, readMemoryEntries, readMemoryVectors, type Store, vectorsOfMemory,
} from '../store/index.ts'
import type { Hit } from '../search/words.ts'
import { ENOUGH_WORDS, type Meanings } from './choose.ts'
import type { MemoryServices } from './service/services.ts'

/**
 * Why only words were compared: nobody named a model, the entries have no vectors yet, the model does not answer, or not in time, the rules of the
 * area keep the question from it, it gave nothing for it, the question has nothing but codes and numbers, or there are too many entries for a
 * database without pgvector. `service_away`: the memory service of the area does not answer, or not in time (#2083).
 */
export type OnlyWords = 'no_model' | 'not_ready' | NoVector | 'only_codes' | 'too_many' | 'service_away'

export interface MemorySearchParts {
  store: Store
  clock: Pick<Clock, 'now'>
  /** The model of the area. Null: the settings name none, or the area has this part switched off. */
  modelOf(areaId: string): VectorModel | null
  /** Whether the area has this part at all. If not, all is as it was before there was one, and nobody says that something is missing. */
  isOn(areaId: string): boolean
  questions: QuestionVectors
  /** Whether PostgreSQL finds the nearest vectors itself. */
  hasPgvector(areaId: string): Promise<boolean>
  /** The memory services of other companies. An area that uses one has its entries compared there. */
  services?: Pick<MemoryServices, 'near' | 'nearHere'>
  /** Hears why a search went without the meaning, for the log. Never a word of the question. */
  onWithout?(areaId: string, why: OnlyWords, details: string): void
}

/** What was asked, ready to be compared. `named`: the model that would have been asked. */
export type Asked = { model: VectorModel; vector: Float32Array } | { without: OnlyWords; named: string | null }

export interface FoundEntry extends MemoryEntryListed {
  by: FoundBy
  /** How much it says the same as the question, up to 1. Null: it was found by words alone. */
  likeness: number | null
}

export interface MemoryFound {
  /** The best one first. */
  entries: FoundEntry[]
  /** Whether others fit, too. */
  more: boolean
  without: OnlyWords | null
}

/** Of each list, before they are one. */
const NEAREST = 50
/** Of the entries with one word, so many at the most are looked at: a word that more of them have says little. */
const MOST_HITS = 2_000
/** So many entries are read and counted. */
const MOST_READ = 300
const READ_AT_ONCE = 2_000

export class MemorySearch {
  constructor(private readonly parts: MemorySearchParts) {}

  isOn(areaId: string): boolean {
    return this.parts.isOn(areaId)
  }

  /** The vector of what somebody asks. It is asked for outside of a transaction, because a model can take seconds. */
  async asked(asker: Asker, words: string, signal?: AbortSignal): Promise<Asked> {
    const { areaId } = asker
    const model = this.parts.modelOf(areaId)
    if (!model) return { without: 'no_model', named: null }
    if (!saysSomething(words)) return { without: 'only_codes', named: null }
    const got = await this.parts.questions.of(asker, model, words, signal)
    if ('vector' in got) return { model, vector: got.vector }
    this.parts.onWithout?.(areaId, got.without, got.why)
    return { without: got.without, named: model.name }
  }

  /** How near each entry of this one memory is to what was asked. */
  async meaningsIn(tx: AreaTx, memoryId: string, asked: Asked): Promise<Meanings | { without: OnlyWords }> {
    if ('without' in asked) return asked
    const { model, vector } = asked
    const vectors = await vectorsOfMemory(tx, memoryId, model.name)
    if (vectors.length === 0) return { without: 'not_ready' }
    const likeness = new Map(vectors.map(({ number, embedding }) => [number, product(vector, embedding)]))
    return { likeness, least: leastOf(model, Math.max(...likeness.values())) }
  }

  /** In all memories of the area, or in those of one agent. */
  async inArea(areaId: string, { text, limit, ...of }: MemoryOfAgent & { text: string; limit: number }, signal?: AbortSignal): Promise<MemoryFound> {
    const { store, clock, services } = this.parts
    // of an area that uses a service, no vector is asked for. With an agent named, more of what it finds can be of others
    const isPart = of.package !== null || of.agent !== null || Boolean(of.fields ?? of.memories ?? of.kind ?? of.source) || of.isOfAgents === true
    const outside = (await services?.near(areaId, text, isPart ? 4 * NEAREST : NEAREST + 1, signal)) ?? null
    const asked = outside ? { without: 'without' in outside ? outside.without : 'not_ready', named: null } satisfies Asked : await this.asked({ areaId }, text, signal)
    const model = 'model' in asked ? asked.model.name : null
    const hasPgvector = model !== null && (await this.parts.hasPgvector(areaId))
    return store.inArea(areaId, async (tx) => {
      const now = clock.now()
      const size = await countMemoryRead(tx, model, of, now)
      const words = await byWords(tx, text, { ...of, now, entries: size.entries })
      const near = outside && services && 'open' in outside ? await services.nearHere(tx, outside, of) : 'without' in asked ? asked : size.read === 0 ? ({ without: size.entries === 0 ? null : 'not_ready' } as const) : await this.nearest(tx, asked, { ...of, now, read: size.read, hasPgvector })
      const nearest = Array.isArray(near) ? near.slice(0, NEAREST) : []
      const known = new Map(words.entries.map(({ entry }) => [keyOf({ memory: entry.id, number: entry.number }), entry]))
      for (const entry of await readMemoryEntries(tx, nearest.filter((one) => !known.has(keyOf(one))), now)) known.set(keyOf({ memory: entry.id, number: entry.number }), entry)
      const likeness = new Map(nearest.map((one) => [keyOf(one), one.likeness]))
      const codes = codesOf(text)
      const [share, listed] = [new Map(words.entries.map((one) => [one.entry, one.share])), (entry: MemoryEntryListed) => keyOf({ memory: entry.id, number: entry.number })]
      const [fields, memories] = [of.fields && new Set(of.fields), of.memories && new Set(of.memories)]
      const isMeant = (entry: MemoryEntryListed): boolean => (!fields || fields.has(entry.field ?? '')) && (!memories || memories.has(entry.id)) && !(of.isOfAgents && entry.package === '') && entry.kind === (of.kind ?? entry.kind) && entry.source === (of.source ?? entry.source)
      const joined = joinByRank<MemoryEntryListed>({
        words: words.entries.flatMap(({ entry }) => (isMeant(entry) ? [entry] : [])),
        // an entry can be deleted between two questions to the database
        meaning: nearest.flatMap((one) => known.get(keyOf(one)) ?? []).filter(isMeant),
        keyOf: listed, isFaint: (entry) => share.get(entry)! < ENOUGH_WORDS, isFirst: (entry) => hasCode(entry.text, codes),
      })
      return {
        entries: joined.slice(0, limit).map(({ hit, by }) => ({ ...hit, by, likeness: by === 'words' ? null : likeness.get(listed(hit))! })),
        more: joined.length > limit || words.more || (Array.isArray(near) && near.length > NEAREST),
        without: Array.isArray(near) ? null : near.without,
      }
    }, 'memory.find')
  }

  /** One more than are shown, so that the page knows whether others fit, too. */
  private async nearest(tx: AreaTx, { model, vector }: Extract<Asked, { model: unknown }>, { read, hasPgvector, ...of }: MemoryOfAgent & { now: Date; read: number; hasPgvector: boolean }): Promise<NearMemory[] | { without: OnlyWords }> {
    const near = (sorted: NearMemory[]): NearMemory[] => sorted.filter(({ likeness }) => likeness >= leastOf(model, sorted[0]!.likeness))
    if (hasPgvector) return near(await nearestMemory(tx, { ...of, model: model.name, vector, most: NEAREST + 1, entries: read }))
    if (read > MANY_PARTS) return { without: 'too_many' }
    const best: NearMemory[] = []
    for (let after: MemoryEntryKey | null = null; ; ) {
      const rows: Array<MemoryEntryKey & { embedding: Float32Array }> = await readMemoryVectors(tx, { ...of, model: model.name, after, most: READ_AT_ONCE })
      for (const { memory, number, embedding } of rows) best.push({ memory, number, likeness: product(vector, embedding) })
      best.sort((a, b) => b.likeness - a.likeness || (a.memory < b.memory ? -1 : a.memory > b.memory ? 1 : a.number - b.number)).splice(NEAREST + 1)
      if (rows.length < READ_AT_ONCE) return near(best)
      const { memory, number } = rows.at(-1)!
      after = { memory, number }
    }
  }
}

/** Entries that have words of the question in any form, those with many and rare ones first. */
async function byWords(tx: AreaTx, question: string, { entries: size, ...of }: MemoryOfAgent & { now: Date; entries: number }): Promise<{ entries: Array<{ entry: MemoryEntryListed; share: number }>; more: boolean }> {
  const words = [...new Set(tellingWords(searchWords(question)))]
  if (words.length === 0) return { entries: [], more: false }
  const codes = codesOf(question).map((code) => [...new Set(wordsOf(code).map(short))])
  // an entry with all words together, or with a code, must not be missed because each of its words alone is in very many entries
  const together = [...(words.length > 1 ? [words.map(anyForm)] : []), ...codes.filter((code) => code.length > 1).map((code) => code.map(exactly))].map((all) => all.join(' & '))
  const found = await memoryWithWords(tx, { ...of, asked: [...words.map(anyForm), ...together], most: MOST_HITS })
  const counts = words.map(() => 0)
  for (const { asked } of found) if (asked <= words.length) counts[asked - 1]!++
  const hits = found.map(({ asked, memory, number }): Hit => ({ document: memory, number, has: asked <= words.length ? [asked - 1] : 'all' }))
  const candidates = candidatesOf(hits, counts, size)
  const rare = rarityOf(counts, size)
  const finder = new Finder(words)
  const read = await readMemoryEntries(tx, candidates.slice(0, MOST_READ).map(({ document, number }) => ({ memory: document, number })), of.now)
  const weighed = read
    .map((entry) => {
      // the index knows only how words begin
      const has = [...finder.countIn(wordsOf(entry.text)).keys()]
      return { entry, share: has.length / words.length, weight: has.reduce((sum, word) => sum + rare[word]!, 0) }
    })
    .filter(({ share }) => share > 0)
    .sort((a, b) => b.weight - a.weight || b.entry.at.getTime() - a.entry.at.getTime() || (a.entry.id < b.entry.id ? -1 : a.entry.id > b.entry.id ? 1 : a.entry.number - b.entry.number))
  return { entries: weighed.slice(0, NEAREST), more: weighed.length > NEAREST || candidates.length > MOST_READ }
}

/** An entry that is less like the question than this says something else. For a model that nobody has measured: less than half as like as the best one. */
const leastOf = ({ leastOfSentence, least }: VectorModel, best: number): number => leastOfSentence ?? least ?? Math.max(best / 2, Number.MIN_VALUE)
const keyOf = ({ memory, number }: MemoryEntryKey): string => `${memory} ${number}`
/** Of two vectors with the length 1: their likeness. One can have zeros behind it. */
function product(one: Float32Array, other: Float32Array): number {
  let sum = 0
  for (let i = 0; i < Math.min(one.length, other.length); i++) sum += one[i]! * other[i]!
  return sum
}

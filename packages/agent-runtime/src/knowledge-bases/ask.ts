/** One question to a knowledge base as its settings say it (KBS-4): the same for an agent, for a person who tries the search, and for a program. */
import { ageAsked, type FixedCondition } from '@nexgile/agent-spec/documents'
import type { SearchAge, SearchWay } from '@nexgile/agent-spec/schema'
import { type DocumentSearch, EARLIER_SETTINGS, fixedConditions, type SearchAnswer, USUAL_PARTS } from '../search/index.ts'
import type { SearchSettings } from '../store/index.ts'
import type { Draft, Drafts, NotDrafted } from './drafts.ts'

/** For a decision, each document gives a part before one gets a second one. And for one day, those that do not hold on it are left out. So many are looked at for that. */
export const LOOKED_AT = 50

export interface AskParts {
  search: Pick<DocumentSearch, 'ask'>
  /** Without it, no model writes drafts here. */
  drafts?: Pick<Drafts, 'of'>
}

export interface BaseQuestion {
  areaId: string
  base: string
  version: number
  /** Of this version. Null: from before a base had any. Then what the question says holds, and the order is the one of the places in the two lists. */
  settings: SearchSettings | null
  reader: readonly string[]
  question: string
  /** In the time zone of the area. */
  day: string
  timeZone: string
  /** What is said here wins over the settings. */
  by?: SearchWay
  limit?: number
  /** How much newer documents count more in this search. */
  age?: SearchAge
  /** Beside the ones of the settings. */
  where?: readonly FixedCondition[]
  /** Only documents that name one of these records of the business map, by their marks. */
  marks?: readonly string[]
  isForDecision?: boolean
  /** The day for which it is searched. Left out: today. Whoever asks leaves out what does not hold on it, and gets more parts for that. */
  on?: string | null
  /** A person tries other settings, and waits until every model is awake. */
  isTry?: boolean
  /** The digest of the release whose run asks. */
  forRelease?: string
  /** One that was written for this question before, in place of a new one. */
  drafted?: Draft | null
  /** So long an index of the company may take. */
  withinMs?: number
  /** It is one of several bases that are searched as one: whoever joins their answers says how many parts there are and in which order (`group/ask.ts`). */
  isOneOfMany?: boolean
  signal?: AbortSignal
}

export interface BaseAnswer {
  /** Null: there is no document in the base. */
  answer: SearchAnswer | null
  by: SearchWay
  /** Parts that whoever asked gets. */
  limit: number
  /** What was written for the question. Null: nothing. */
  draft: string | null
  /** Null: there is a draft, or the settings want none. */
  notDrafted: NotDrafted | null
  /** So long the model took for the draft. 0: there is none. */
  draftMs: number
}

export async function askBase({ search, drafts }: AskParts, { areaId, base, version, settings, reader, question, day, timeZone, isForDecision = false, on = null, isTry = false, drafted: before = null, where = [], marks, forRelease, withinMs, isOneOfMany = false, signal, ...own }: BaseQuestion): Promise<BaseAnswer> {
  const { meaning, least, alike, sort, draft: wantsDraft, draftUsd, where: always } = settings ?? EARLIER_SETTINGS
  const by = own.by ?? (settings ?? EARLIER_SETTINGS).by
  const limit = own.limit ?? settings?.limit ?? USUAL_PARTS
  const age = ageAsked(own.age, settings?.age ?? null)
  // words are compared with the question itself. And what somebody decides must not hang on a text that a model has made up
  const drafted = !wantsDraft || by === 'words' ? null : isForDecision ? { why: 'for_decision' as const } : before ?? ((await drafts?.of({ areaId, base, question, day, mostUsd: draftUsd, ...(forRelease !== undefined && { forRelease }), ...(signal && { signal }) })) ?? { why: 'no_model' as const })
  const answer = await search.ask({
    areaId, shelf: { kind: 'base', owner: base }, edition: version, reader, question, by, where: [...fixedConditions(always, on ?? day), ...where], ...(marks && { marks }), isTry, ...(forRelease !== undefined && { forRelease }), ...(withinMs !== undefined && { withinMs }), ...(signal && { signal }),
    limit: isForDecision || on !== null ? Math.max(limit, LOOKED_AT) : limit,
    // for a decision and for one day nothing makes room for something else: two rules that sound the same can differ in the one number that counts
    ...((settings || isOneOfMany || age) && { how: { meaning, least, once: alike === 'once' && !isForDecision && on === null, sort, age: age && { ...age, today: on ?? day, timeZone } } }),
    ...(isOneOfMany && { isOneOfMany }),
    ...(drafted && 'text' in drafted && { draft: drafted.text }),
  })
  return { answer, by, limit, draft: drafted && 'text' in drafted ? drafted.text : null, notDrafted: drafted && 'why' in drafted ? drafted.why : null, draftMs: drafted && 'ms' in drafted ? drafted.ms : 0 }
}

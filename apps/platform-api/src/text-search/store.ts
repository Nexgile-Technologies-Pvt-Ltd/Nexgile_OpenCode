/**
 * LNG-2: what the two searches (knowledge/retrieve.ts, specs/search/query.ts) and the two indexers keep and ask in
 * PostgreSQL about languages.
 *
 * - `organizations.search_configs`: the text search configurations the organisation's passages use beside `english`,
 *   at most seven words. An indexer adds one the first time a passage needs it (`rememberConfigs`), in the transaction
 *   that writes the passage, so a passage is never stored in a language that is not asked. None is taken away again:
 *   asking one language too many finds nothing more and costs one look into an index.
 * - `questionQueries`: a question in each of those configurations. The words come from `readQuestion` as bound values.
 */
import type { OrgTx } from '@nexgile/db'
import { textArray } from '../modules/oauth/clients.ts'
import { letterWays } from './accents.ts'
import { SEARCH_CONFIGS, type SearchConfig } from './passage.ts'
import { hasRuns, readQuestion, typedWords, usualForms, wordsToTry, type Question } from './words.ts'

const isConfig = (value: string): value is SearchConfig => (SEARCH_CONFIGS as readonly string[]).includes(value)

/** The configurations the organisation's passages use beside `english`. */
export async function orgSearchConfigs(tx: OrgTx): Promise<SearchConfig[]> {
  const [row] = await tx.named('search.languages.org')<{ configs: string[] }>`select search_configs as configs from organizations where id = ${tx.orgId}`
  return (row?.configs ?? []).filter(isConfig)
}

/** Adds the configurations passages are being written with to the organisation's list; writes only when one is new. */
export async function rememberConfigs(tx: OrgTx, known: readonly SearchConfig[], used: Iterable<SearchConfig>): Promise<void> {
  const added = [...new Set(used)].filter((c) => c !== 'english' && !known.includes(c))
  if (added.length === 0) return
  // read again inside the update: another transaction may have added one meanwhile
  await tx.named('search.languages.remember')`
    update organizations set search_configs = array(select distinct c from unnest(search_configs || ${textArray(added)}::text[]) c order by c)
    where id = ${tx.orgId} and not search_configs @> ${textArray(added)}::text[]`
}

/** A question as the search functions take it: `english` for the passages `tsv` serves, the rest for the others. */
export interface QuestionQueries {
  /** `tsquery` text; null when the question has no word for `tsv` in English. */
  english: string | null
  /** PostgreSQL arrays of the same length: each configuration and its `tsquery`. */
  configs: string
  queries: string
}

/**
 * The question in `english` and in each configuration of the organisation, without those that leave no word to look
 * for (only stop words, only excluded words); null when none is left. `asWritten`: a word may also be there exactly as
 * typed (Search in Specs, whose passages hold both). The scripts without spaces are asked with `simple`, which knows no
 * stop word: alone it is a question only when it asks for such a run.
 */
export async function questionQueries(tx: OrgTx, question: Question, options: { asWritten: boolean }): Promise<QuestionQueries | null> {
  if (question.groups.length === 0) return null
  const org = await orgSearchConfigs(tx)
  const configs: SearchConfig[] = ['english', ...org]
  const rows = await tx.named('search.languages.question')<{ config: SearchConfig; query: string }>`
    select c.config, q.query::text as query
    from unnest(${textArray(configs)}::text[]) with ordinality as c(config, n)
    cross join lateral (select search_query(c.config, (${{ v: org.includes('german') ? question.german : question.groups }}::jsonb) -> 'v', ${options.asWritten}) as query) q
    where q.query is not null order by c.n`
  if (question.marks.runs.length === 0 && rows.every((r) => r.config === 'simple')) return null
  return rows.length > 0 ? queriesOf(rows) : null
}

/** The words before the last one, and that one, when it may be the beginning of a word: not in quotes, excluded or an `or`. */
export function lastWord(text: string): { before: string; begun: string } | null {
  const m = /^(.*?)([\p{L}\p{M}\p{N}]{2,})$/su.exec(text)
  if (!m) return null
  const [, before, begun] = m as unknown as [string, string, string]
  const isQuoted = before.split('"').length % 2 === 0
  if (isQuoted || /(?:^|\s)-\S*$/u.test(before) || begun.toLowerCase() === 'or' || hasRuns(begun)) return null
  // of "basket or cart" either is enough
  return { before: /(?:^|\s)or\s+$/iu.test(before) ? '' : before.trim(), begun }
}

/**
 * The question with its last word as the beginning of one ("clear baskets af" also finds "after"), in the same languages; null
 * when that word is none (`lastWord`), or one that says nothing by itself ("the") in any of these languages. The passages hold their words as written beside their stems, which is where it is found.
 */
export async function begunQueries(tx: OrgTx, text: string): Promise<QuestionQueries | null> {
  const last = lastWord(usualForms(text))
  if (!last) return null
  const before = readQuestion(last.before)
  // letters and digits only: nothing of it is more than a word to PostgreSQL
  const beginning = letterWays(last.begun.toLowerCase()).map((way) => `'${way}':*`).join(' | ')
  const org = await orgSearchConfigs(tx)
  const configs: SearchConfig[] = ['english', ...org]
  const rows = await tx.named('search.languages.begun')<{ config: SearchConfig; query: string; isStop: boolean }>`
    select c.config, numnode(plainto_tsquery(c.config::regconfig, ${last.begun})) = 0 as "isStop", (case when q.query is null then ${beginning}::tsquery else q.query && ${beginning}::tsquery end)::text as query
    from unnest(${textArray(configs)}::text[]) with ordinality as c(config, n)
    cross join lateral (select search_query(c.config, (${{ v: org.includes('german') ? before.german : before.groups }}::jsonb) -> 'v', true) as query) q
    order by c.n`
  return rows.some((row) => row.isStop) ? null : queriesOf(rows)
}

/** A question of which some words may be missing: how many are looked for, from the most on. */
export interface SomeWords {
  words: string[]
  kept: string[]
  /** All of `words`, or one less when that was asked already. */
  most: number
  /** Two, or one of up to three: phrases count too. */
  least: number
}

/**
 * The words of `text` for a search that found nothing with all of them; null when none may be missing: it is one word, or an `or` says
 * what is enough. A word that says nothing ("because") in any of the organisation's languages does not count, and one that is there
 * twice ("pay", "pays") counts once.
 */
export async function someWords(tx: OrgTx, text: string): Promise<SomeWords | null> {
  const typed = typedWords(text)
  if (!typed || typed.words.length === 0) return null
  const configs: SearchConfig[] = ['english', ...(await orgSearchConfigs(tx))]
  const rows = await tx.named('search.languages.words')<{ stems: string[] }>`
    select array_agg(plainto_tsquery(c.config::regconfig, w.word)::text order by c.n) as stems
    from unnest(${textArray(typed.words)}::text[]) with ordinality as w(word, n) cross join unnest(${textArray(configs)}::text[]) with ordinality as c(config, n)
    group by w.n order by w.n`
  const seen = configs.map(() => new Set<string>())
  let isLess = false
  const telling = typed.words.filter((word, at) => {
    // what PostgreSQL makes of a run says nothing: it is asked for by its pairs
    const stems = hasRuns(word) ? configs.map(() => word) : rows[at]!.stems
    if (stems.some((stem) => stem === '')) {
      // in English it was asked for, and another language calls it a word that says nothing
      if (stems[0] !== '') isLess = true
      return false
    }
    if (stems.some((stem, i) => seen[i]!.has(stem))) return false
    stems.forEach((stem, i) => seen[i]!.add(stem))
    return true
  })
  const words = wordsToTry(telling)
  const most = isLess || words.length < telling.length ? words.length : words.length - 1
  const least = (words.length + typed.phrases > 3 ? 2 : 1) - typed.phrases
  const from = Math.max(least, typed.phrases > 0 ? 0 : 1)
  return most >= from ? { words, kept: typed.kept, most, least: from } : null
}

export function queriesOf(rows: ReadonlyArray<{ config: SearchConfig; query: string }>): QuestionQueries {
  return {
    english: rows.find((r) => r.config === 'english')?.query ?? null,
    configs: textArray(rows.map((r) => r.config)),
    queries: textArray(rows.map((r) => r.query)),
  }
}

/** Any of the words of `asked` (the agent's snippets: a spec's name, titles and first lines), in the same languages. */
export async function anyWordQueries(tx: OrgTx, asked: string, runs: string | null): Promise<QuestionQueries | null> {
  const text = letterWays(asked).join(' ')
  const configs: SearchConfig[] = ['english', ...(await orgSearchConfigs(tx))]
  const rows = await tx.named('search.languages.any_word')<{ config: SearchConfig; query: string }>`
    select c.config, q.query::text as query
    from unnest(${textArray(configs)}::text[]) with ordinality as c(config, n)
    cross join lateral (
      select nullif(concat_ws(' | ', nullif(replace(plainto_tsquery(c.config::regconfig, ${text})::text, ' & ', ' | '), ''), ${runs}::text), '')::tsquery as query
    ) q
    where numnode(q.query) > 0 and (c.config <> 'simple' or ${runs}::text is not null) order by c.n`
  return rows.length > 0 ? queriesOf(rows) : null
}

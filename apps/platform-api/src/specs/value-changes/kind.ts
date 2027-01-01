/**
 * SOU-3: the agent job `same_value` (docs/specs/value-changes.md). The program found every place that still has the old value; a quick model
 * reads them beside the sentence that changed and says of each whether it is about the same thing, with its reason.
 *
 * Before it is asked, the runner looks through the whole code of the project's repositories: what no requirement rests on yet is found there.
 * Of rules that a meeting decided anew (SOU-4) it also reads the sentences that speak of the same things: which of them still tell an old
 * rule in other words, and how they have to read then. Only those that it names become places. Rules that were decided together are asked
 * about together, so a sentence that tells two of them is a place of one. A sentence with a word that only an old rule has needs an answer:
 * one that the agent is silent about waits as a place, and the next job (work.ts) asks about it again. When more sentences have such a word
 * than one question holds, the next job asks about the others.
 * Only the work of a change creates these jobs (work.ts), as the person who decided the change. The model gets its prompt and nothing else
 * (`noFiles`): what a sentence asks for is not done. Its answer says what a place means. It never writes into a page: a person looks at the
 * places and says which change.
 */
import { createHash } from 'node:crypto'
import { wholeProject, type OrgTx } from '@nexgile/db'
import { VALUE_CHANGE_LIMITS } from '@nexgile/platform-client'
import { EARS_LANGUAGES } from '@nexgile/spec-model/ears-languages'
import { inTurn, nearRule, type NearRule } from '@nexgile/spec-model/decided-rules'
import { splitRuleRef } from '@nexgile/spec-model/feature-rules'
import { buildRuleMeaningPrompt, parseRuleMeaningReply, RULE_MEANING_LIMITS, type RuleMeaningAnswer, type RuleMeaningInput, type RulePlaceText } from '@nexgile/spec-model/rule-meaning'
import { likeness, namesBoth, stemsIn } from '@nexgile/spec-model/value-places'
import { buildValueMeaningPrompt, parseValueMeaningReply, VALUE_MEANING_LIMITS, type MeaningPlace } from '@nexgile/spec-model/value-meaning'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { CODE_READING_LIMITS, type CodeReadingSearchRequest, type CodeReadingSearchResult } from '@nexgile/shared/protocol'
import { searchHits } from '../../code-index/reading.ts'
import { quickModelOf } from '../agent-chat/models.ts'
import { AgentJobTargetGone } from '../agent-jobs/document-kinds.ts'
import { refuseOtherFields, saveReport } from '../agent-jobs/kinds/report.ts'
import { invalid, type AgentJobKind, type RunnerQuestions } from '../agent-jobs/service.ts'
import { authorizeSpecs } from '../authz.ts'
import type { ProjectRepository } from '../design-docs/code-rules.ts'
import { projectRepositories } from '../design-docs/project-repositories.ts'
import { projectWritingStandard } from '../templates.ts'
import type { ValueChangesEnv } from './env.ts'
import { codePlaces, codeQuery, finderOf, findNearPlaces } from './find.ts'
import { changesOfJob, dropPlaces, insertPlaces, isAsked, isExample, nowOf, placeRows, readChange, readPlaces, waitsForReading, writeChange, writePlaces, type ChangeRow, type FoundPlace, type PlaceRow } from './store.ts'

export const SAME_VALUE_KIND = 'same_value'
/** Lines of code that are asked about: more of them say that the number is no limit. */
const CODE_MAX = 40
const SEARCH_WAIT_MS = 5_000
/** So much of its words a sentence shares with a decision that it is. */
const SAME_WORDS = 0.95

interface SameValueReport extends Record<string, unknown> {
  kind: typeof SAME_VALUE_KIND
  changeId: string
  counts: { places: number; answered?: number }
}
interface Asked {
  /** The places by their keys in the prompt. */
  places: Map<string, PlaceRow>
  /** Of rules that were decided: what was asked, the change of each, and the sentences that are no place yet, by their keys. */
  rules: { input: RuleMeaningInput; changes: Map<string, string>; near: Map<string, NearPlace>; isMoreOld: boolean } | null
}
/** A sentence that speaks of the same as a rule that was decided. */
interface NearPlace {
  found: FoundPlace
  /** The change whose rule it is near; with an old word, the one that this word is of. */
  changeId: string
  hasOldWord: boolean
  /** It goes on after a sentence that says the rule itself, and may rest on it in words of its own. */
  goesOn: boolean
}
/** Signs of a sentence that is asked about: one that is longer cannot be given back whole. */
const NEAR_CHARS = RULE_MEANING_LIMITS.sentenceChars

const PAGE_NAMES: Readonly<Record<string, string>> = { feature: 'Feature', requirements: 'Requirements', bugfix: 'Bug report', design: 'Design', tasks: 'Tasks', product: 'Product page', steering: 'Steering page', system_design: 'Design', contract: 'API contract' }
/** Where a place is, for the model. */
export function placeName(p: Pick<PlaceRow, 'foundOn' | 'pageKind' | 'name' | 'ref' | 'heading' | 'path' | 'line' | 'field'>): string {
  const page = `${PAGE_NAMES[p.pageKind ?? ''] ?? 'Page'} "${p.name}"${p.ref ? `, ${p.ref}` : ''}${p.heading ? `, under "${p.heading}"` : ''}${p.foundOn === 'page' && p.field === 'code' ? ', a line of code or of a diagram' : ''}`
  switch (p.foundOn) {
    case 'page':
      return page
    case 'title':
      return `Name of the page "${p.name}"`
    case 'test':
      return `Test case ${p.name}${p.field?.startsWith('steps.') ? `, step ${Number(p.field.split('.')[1]) + 1}, ${p.field.endsWith('expected') ? 'what should happen' : 'what to do'}` : ''}`
    case 'data':
      return `Test data "${p.name}", rule${p.ref ? ` ${p.ref}` : ''}`
    case 'item':
      return `Work item ${p.name}`
    case 'term':
      return `Meaning of the term "${p.name}"`
    case 'comment':
      return `Comment on ${page}`
    case 'drawing':
      return `Drawing "${p.name}"`
    case 'code':
      return `Code, ${p.path}, line ${p.line}`
    case 'release':
      return `Release ${p.name}`
    case 'file':
      return `File "${p.name}"${p.heading ? `, ${p.heading}` : ''}`
  }
}

export function sameValueKind(envOf: () => ValueChangesEnv): AgentJobKind {
  return {
    kind: SAME_VALUE_KIND,
    automatable: false,

    async authorize(tx, actor, input, env) {
      refuseOtherFields(input, ['target', 'instruction', 'selection', 'specId', 'documentId', 'workItemIds', 'sources'])
      if (input.source !== 'automation' || !input.valueChange) throw invalid('body.kind', 'is not a kind of agent job')
      await (env.checkSpecs ?? authorizeSpecs)(tx, { ...actor, source: 'person' }, 'document.suggest', { projectId: input.projectId })
      const { changeId, places } = input.valueChange
      return { specId: null, documentId: null, target: null, baseVersions: [], result: { kind: SAME_VALUE_KIND, changeId, counts: { places } } satisfies SameValueReport }
    },

    async buildRequest(tx, job, { modelWords }) {
      const env = envOf()
      const { orgId, projectId, requestedBy } = job
      if (!requestedBy) throw new AgentJobTargetGone('requester_deleted')
      if (!env.flagEnabled({ orgId, userId: requestedBy })) throw new AgentJobTargetGone('turned_off', 'feature_disabled')
      const changes = (await wholeProject(tx, () => changesOfJob(tx, job.id))).filter((c) => c.state === 'open')
      if (changes.length === 0) throw new AgentJobTargetGone('change_over')
      const { language } = await projectWritingStandard(tx, projectId)
      const repositories = changes.every((c) => c.codeLooked) ? [] : (await projectRepositories(tx, projectId)).filter((r) => !r.removed)
      const context: Asked = { places: new Map(), rules: null }
      const model = await quickModelOf(tx, projectId, modelWords)
      return {
        prompt: '',
        context,
        noFiles: true,
        // about old rules it thinks in its answer
        ...(changes.some(isDecidedRule) ? { thinking: 'off' as const } : {}),
        ...(model ? { model } : {}),
        async collect(runner) {
          const who = { orgId, projectId, userId: requestedBy, jobId: job.id }
          const code = new Map<string, FoundPlace[]>()
          for (const c of changes) {
            const lines = await placesInCode(env, runner, who, c, repositories)
            if (lines) code.set(c.id, lines)
          }
          const { near, oldWords } = await env.whole(orgId, 'specs.value_changes.near', (tx) => nearPlaces(tx, changes))
          const now = await env.whole(orgId, 'specs.value_changes.ask', async (tx) => {
            const held = (await changesOfJob(tx, job.id)).filter((c) => c.state === 'open')
            const places: PlaceRow[] = []
            for (const c of held) {
              const lines = code.get(c.id)
              if (lines) await keepCode(tx, c, lines)
              places.push(...(await readPlaces(tx, c.id)))
            }
            const known = new Set([...places, ...(await placesOfItsMeeting(tx, held))].map(wordsKeyOf))
            return { changes: held, places, near: near.filter((p) => !known.has(wordsKeyOf(p.found)) && !isSeen(held, p.found)), also: await alsoDecided(tx, held), origins: await namesOf(tx, held) }
          })
          const change = now.changes[0]
          if (!change) return { error: 'target_gone', detail: 'change_over', status: 'canceled' }
          const asked = now.places.filter(isAsked).slice(0, VALUE_MEANING_LIMITS.places)
          if (now.changes.some(isDecidedRule)) {
            // those with an old word first, then what goes on after the rule itself, and room for some that tell the old rule in other words
            const old = now.near.filter((p) => p.hasOldWord).slice(0, RULE_MEANING_LIMITS.oldPlaces)
            const rest = now.near.filter((p) => !old.includes(p))
            const more = [...old, ...rest.filter((p) => p.goesOn), ...rest.filter((p) => !p.goesOn)].slice(0, Math.max(0, RULE_MEANING_LIMITS.places - asked.length))
            if (asked.length + more.length === 0) return { suggestionCount: 0, skippedCount: 0 }
            context.places = new Map(asked.map((p, i) => [`P${i + 1}`, p]))
            const unknown = new Map(more.map((p, i) => [`P${asked.length + i + 1}`, p]))
            // the meeting changed a value in it, and it still has a word of the old rule: then it is asked about, and is no decision to be right with
            const isAskedAbout = (text: string) => old.some((p) => more.includes(p) && likeness(stemsIn(splitRuleRef(p.found.written).rest), stemsIn(text)) >= 0.95)
            const input: RuleMeaningInput = {
              rules: now.changes.map((c, i) => ({ key: `C${i + 1}`, was: c.was, now: c.now, on: onOf(c, now.origins) })),
              also: now.also.filter((text) => !isAskedAbout(text)),
              places: [...[...context.places].map(([key, p]): [string, FoundPlace] => [key, p]), ...[...unknown].map(([key, p]): [string, FoundPlace] => [key, p.found])].map(([key, p]): RulePlaceText => ({ key, name: placeName(p), text: p.written, row: p.sentence.includes(p.written) && p.sentence.length > p.written.length ? p.sentence : null, after: p.before ?? null, isName: p.foundOn === 'title' || p.field === 'title', ...(p.foundOn === 'page' && p.field === 'code' ? { isDiagram: true } : {}), oldWords: oldWords(p.written) })),
              language: EARS_LANGUAGES[language].englishName,
            }
            context.rules = { input, changes: new Map(input.rules.map((r, i) => [r.key, now.changes[i]!.id])), near: unknown, isMoreOld: now.near.some((p) => p.hasOldWord && !more.includes(p)) }
            return buildRuleMeaningPrompt(input)
          }
          if (asked.length === 0) return { suggestionCount: 0, skippedCount: 0 }
          context.places = new Map(asked.map((p, i) => [`P${i + 1}`, p]))
          const { was, now: next, kind, origins } = change
          return buildValueMeaningPrompt({
            kind,
            was,
            now: next,
            origins: origins.slice(-3).map((o) => ({ name: [now.origins.get(o.documentId) ?? 'A page', o.ref].filter(Boolean).join(', '), was: o.was, now: o.now })),
            places: [...context.places].map(([key, p]): MeaningPlace => ({ key, name: placeName(p), sentence: p.sentence, written: p.written, hint: isExample(p, change.facts) ? 'between' : p.fit === 'same' ? null : p.fit })),
            language: EARS_LANGUAGES[language].englishName,
          })
        },
      }
    },

    async onResult(jobs, job, result, raw) {
      const env = envOf()
      const asked = raw as Asked
      if (!env.flagEnabled({ orgId: job.orgId, ...(job.requestedBy ? { userId: job.requestedBy } : {}) })) return { error: 'feature_disabled', status: 'canceled' }
      if (asked.rules) {
        const answer = parseRuleMeaningReply(result.reply, asked.rules.input)
        if (!answer) return { error: 'no_verdict', detail: 'no_old_rule_block' }
        await env.whole(job.orgId, 'specs.value_changes.keep_rule_answer', (tx) => keepRuleAnswer(tx, job.id, asked, answer))
        const count = asked.places.size + asked.rules.near.size
        await saveReport(jobs, job, (r) => ({ ...r, counts: { places: count, answered: count - answer.silent.size } }))
        return { suggestionCount: 0, skippedCount: 0 }
      }
      const answer = parseValueMeaningReply(result.reply, [...asked.places.keys()])
      if (!answer || answer.size === 0) return { error: 'no_verdict', detail: 'no_same_value_block' }
      await env.whole(job.orgId, 'specs.value_changes.keep_answer', async (tx) => {
        const [change] = await changesOfJob(tx, job.id)
        if (!change) return
        const now = new Map((await readPlaces(tx, change.id)).map((p) => [p.id, p]))
        const said = [...asked.places].flatMap(([key, then]): PlaceRow[] => {
          const p = now.get(then.id)
          const meaning = answer.get(key)
          // somebody wrote another sentence there meanwhile, or said it already
          if (!p || !meaning || !isAsked(p) || p.sentence !== then.sentence) return []
          const isUnsure = meaning.same === null || (meaning.same && change.facts.kind === 'value' && namesBoth(p.sentence, change.facts.was, change.facts.now))
          return [{ ...p, means: isUnsure ? 'unsure' : meaning.same ? 'same' : 'other', why: meaning.why || null, judgedBy: 'agent' }]
        })
        // an example that is as right as before never had the old value: nobody needs to read about it
        const isNone = (p: PlaceRow) => p.means === 'other' && isExample(p, change.facts)
        await writePlaces(tx, said.filter((p) => !isNone(p)), await nowOf(tx))
        await dropPlaces(tx, said.filter(isNone).map((p) => p.id))
      })
      await saveReport(jobs, job, (r) => ({ ...r, counts: { places: asked.places.size, answered: answer.size } }))
      return { suggestionCount: 0, skippedCount: 0 }
    },
  }
}

const isDecidedRule = (c: ChangeRow): boolean => c.facts.kind === 'rule' && c.facts.near !== undefined
/** The page where it was decided, with the number of the rule. */
const onOf = (c: ChangeRow, names: ReadonlyMap<string, string>): string => {
  const last = c.origins.at(-1)
  return [last && names.get(last.documentId), last?.ref].filter(Boolean).join(', ') || 'A page'
}

type Words = Pick<PlaceRow, 'documentId' | 'objectId' | 'field' | 'written'>
const wordsKeyOf = (p: Words) => JSON.stringify([p.documentId, p.objectId, p.field, p.written])
/** The same, short enough to be kept with the change. */
const seenKeyOf = (p: Words) => createHash('sha256').update(wordsKeyOf(p)).digest('base64url').slice(0, 10)
/** Whether an agent has looked at it already for each of the rules that wait. */
function isSeen(changes: readonly ChangeRow[], p: Words): boolean {
  const key = seenKeyOf(p)
  const waiting = changes.filter(waitsForReading)
  return waiting.length > 0 && waiting.every(({ facts }) => facts.kind === 'rule' && facts.seen?.includes(key) === true)
}

/**
 * The sentences that speak of the same as the rules that were decided, as long as nobody read them. Those that are a place already are among
 * them; what the same meeting wrote is not, unless it left an old word there. `oldWords`: the words of a text that only an old one of these rules has.
 */
async function nearPlaces(tx: OrgTx, changes: readonly ChangeRow[]): Promise<{ near: NearPlace[]; oldWords: (text: string) => string[] }> {
  const rules: Array<{ changeId: string; words: NearRule }> = []
  const near: Array<Array<{ found: FoundPlace; changeId: string }>> = []
  for (const change of changes) {
    const { id: changeId, projectId, documentId, facts } = change
    if (facts.kind !== 'rule' || facts.near === undefined) continue
    const words = nearRule(facts, { also: changes.flatMap((c) => (c === change ? [] : (c.now ?? []))) })
    rules.push({ changeId, words })
    if (!waitsForReading(change)) continue
    const places = await findNearPlaces(tx, projectId, facts, words, { documentId }, RULE_MEANING_LIMITS.seen)
    near.push(places.filter((p) => p.written.length <= NEAR_CHARS).map((found) => ({ found, changeId })))
  }
  const wasOf = await writtenByMeeting(tx, changes)
  const oldWords = (text: string) => {
    const before = wasOf(text)
    return rules.map((r) => ({ changeId: r.changeId, words: r.words.oldWords(text, before) }))
  }
  // which words few sentences have is known when those of every rule were read
  return {
    near: inTurn(near, (p) => wordsKeyOf(p.found), RULE_MEANING_LIMITS.seen * RULE_MEANING_LIMITS.rules).flatMap((p) => {
      const old = oldWords(p.found.written).find((r) => r.words.length > 0)
      // what the meeting itself wrote there is right, and no other of its rules takes it back
      if (!old && wasOf(p.found.written) !== undefined) return []
      return [{ ...p, changeId: old?.changeId ?? p.changeId, hasOldWord: old !== undefined, goesOn: rules.some((r) => r.words.goesOn(p.found)) }]
    }),
    oldWords: (text) => [...new Set(oldWords(text).flatMap((r) => r.words))],
  }
}

/** The meetings in which these rules were decided. */
const meetingsOf = (changes: readonly ChangeRow[]): string[] => [...new Set(changes.filter(isDecidedRule).flatMap((c) => c.fileId ?? []))]

/**
 * What a sentence said before the meeting of these rules wrote it: its decisions, and the new words of what was changed for them. Null: it is new;
 * undefined: the meeting did not write it.
 */
async function writtenByMeeting(tx: OrgTx, changes: readonly ChangeRow[]): Promise<(text: string) => string | null | undefined> {
  const [first] = changes
  const files = meetingsOf(changes)
  if (!first || files.length === 0) return () => undefined
  const rows = await tx.named('specs.value_changes.written_by_meeting')<{ was: string | null; now: string }>`
    select m.was, m.text as now from spec_meeting_points m join spec_suggestions s on s.org_id = m.org_id and (s.id = m.id or (m.result_type = 'comment' and s.answers_thread_id = m.result_id))
    where m.org_id = ${tx.orgId} and m.project_id = ${first.projectId} and m.file_id = any(string_to_array(${files.join(',')}, ',')::uuid[]) and m.kind in ('add', 'change', 'against') and m.text <> '' and s.status = 'accepted'
    union
    select p.written, p.now_text from value_changes c join value_change_places p on p.org_id = c.org_id and p.change_id = c.id
    where c.org_id = ${tx.orgId} and c.project_id = ${first.projectId} and c.file_id = any(string_to_array(${files.join(',')}, ',')::uuid[]) and p.state in ('changed', 'suggested') and p.now_text <> ''
    limit 2000`
  const wrote = rows.map((r) => ({ was: r.was, stems: stemsIn(splitRuleRef(r.now).rest) }))
  const known = new Map<string, string | null | undefined>()
  const isLike = (a: readonly string[], b: readonly string[]) => (2 * Math.min(a.length, b.length)) / (a.length + b.length) >= SAME_WORDS && likeness(a, b) >= SAME_WORDS
  return (text) => {
    if (known.has(text)) return known.get(text)
    const stems = stemsIn(splitRuleRef(text).rest)
    const from = wrote.filter((w) => isLike(w.stems, stems)).map((w) => w.was)
    const was = from.filter((w) => w !== null)
    const before = from.length === 0 ? undefined : was.length === 0 ? null : was.join('\n')
    known.set(text, before)
    return before
  }
}

/** What waits for a person already because of another rule of the same meeting: it is in one list only. */
async function placesOfItsMeeting(tx: OrgTx, changes: readonly ChangeRow[]): Promise<Words[]> {
  const [first] = changes
  const files = meetingsOf(changes)
  if (!first || files.length === 0) return []
  return tx.named('specs.value_changes.places_of_meeting')<Words>`
    select p.document_id as "documentId", p.object_id as "objectId", p.field, p.written
    from value_changes c join value_change_places p on p.org_id = c.org_id and p.change_id = c.id
    where c.org_id = ${tx.orgId} and c.project_id = ${first.projectId} and c.kind = 'rule' and c.state in ('open', 'changing') and c.file_id = any(string_to_array(${files.join(',')}, ',')::uuid[])
      and p.means = 'same' and p.state in ('open', 'suggested')`
}

/** What else was decided in the same meeting and taken over, that of the same page first: the new words of a sentence have to be right with it. */
async function alsoDecided(tx: OrgTx, changes: readonly ChangeRow[]): Promise<string[]> {
  const [first] = changes
  const files = meetingsOf(changes)
  if (!first || files.length === 0) return []
  const rows = await tx.named('specs.value_changes.also_decided')<{ text: string }>`
    select m.text from spec_meeting_points m join spec_suggestions s on s.org_id = m.org_id and s.id = m.id
    where m.org_id = ${tx.orgId} and m.project_id = ${first.projectId} and m.file_id = any(string_to_array(${files.join(',')}, ',')::uuid[]) and m.kind in ('add', 'change') and s.status = 'accepted'
    order by m.document_id = any(string_to_array(${changes.map((c) => c.documentId).join(',')}, ',')::uuid[]) desc, m.position, m.id limit 60`
  return [...new Set(rows.map((r) => r.text))].filter((text) => !changes.some((c) => c.now !== null && likeness(stemsIn(c.now), stemsIn(text)) >= 0.95)).slice(0, RULE_MEANING_LIMITS.also)
}

/** What an agent named still tells an old rule, with the words that it has to say. Where it is silent about a sentence with an old word, that waits; everything else that it read fits. */
async function keepRuleAnswer(tx: OrgTx, jobId: string, { places: askedPlaces, rules }: Asked, { told, silent }: RuleMeaningAnswer): Promise<void> {
  const held = (await changesOfJob(tx, jobId)).filter((c) => c.state === 'open' && isDecidedRule(c))
  if (held.length === 0 || !rules) return
  const at = await nowOf(tx)
  const wordsOf = (key: string) => {
    const said = told.get(key)
    return said && { ...said, now: said.now !== null && redactSecretsInText(said.now) === said.now ? said.now : null }
  }
  // another answer about the same meeting may have named it meanwhile, or does so now
  await tx.named('specs.value_changes.lock_rules')`select pg_advisory_xact_lock(hashtextextended(${`specs.value_changes.rules:${held[0]!.projectId}`}, 0))`
  const taken = new Set((await placesOfItsMeeting(tx, held)).map(wordsKeyOf))
  for (const change of held) {
    const places = await readPlaces(tx, change.id)
    const now = new Map(places.map((p) => [p.id, p]))
    const said = [...askedPlaces].flatMap(([key, then]): PlaceRow[] => {
      const p = now.get(then.id)
      const words = wordsOf(key)
      // somebody wrote another sentence there meanwhile, or said it already
      if (!p || !isAsked(p) || p.sentence !== then.sentence || silent.has(key)) return []
      return [words ? { ...p, means: 'same', why: words.why || null, judgedBy: 'agent', nowText: p.foundOn === 'comment' ? p.nowText : words.now } : { ...p, means: 'other', why: null, judgedBy: 'agent' }]
    })
    await writePlaces(tx, said, at)
    const found = [...rules.near]
      .flatMap(([key, { found: p }]) => {
        const words = wordsOf(key)
        return words && rules.changes.get(words.rule) === change.id && !taken.has(wordsKeyOf(p)) ? [{ found: { ...p, nowText: words.now }, why: words.why || null }] : []
      })
      .slice(0, Math.max(0, VALUE_CHANGE_LIMITS.places - places.length))
    const waits = [...rules.near].flatMap(([key, p]) => (silent.has(key) && p.changeId === change.id && !taken.has(wordsKeyOf(p.found)) ? [p.found] : [])).slice(0, Math.max(0, VALUE_CHANGE_LIMITS.places - places.length - found.length))
    const rows = placeRows(change, [...found.map((f) => f.found), ...waits], (places.at(-1)?.place ?? 0) + 1).map((row, i): PlaceRow => (found[i] ? { ...row, means: 'same', why: found[i].why, judgedBy: 'agent' } : row))
    await insertPlaces(tx, rows, at)
    await writeChange(tx, { ...change, facts: factsAfter(change, rules) }, at)
  }
}

/** Whether the next question goes on with the sentences that this one had no room for: only as long as one of them has an old word. */
function factsAfter({ facts }: ChangeRow, { near, isMoreOld }: NonNullable<Asked['rules']>): ChangeRow['facts'] {
  if (facts.kind !== 'rule') return facts
  const { seen: before = [], ...rule } = facts
  const seen = [...new Set([...before, ...[...near.values()].map((p) => seenKeyOf(p.found))])]
  return isMoreOld && facts.near === 'waits' && seen.length > before.length && seen.length < RULE_MEANING_LIMITS.seen ? { ...rule, near: 'waits', seen } : { ...rule, near: 'read' }
}

/** The pages where it changed, by what people call them. */
async function namesOf(tx: OrgTx, changes: readonly ChangeRow[]): Promise<Map<string, string>> {
  const rows = await tx.named('specs.value_changes.origin_names')<{ id: string; title: string }>`
    select d.id, coalesce(s.title, d.title) as title from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where d.org_id = ${tx.orgId} and d.id = any(string_to_array(${changes.flatMap((c) => c.origins.map((o) => o.documentId)).join(',')}, ',')::uuid[])`
  return new Map(rows.map((r) => [r.id, r.title]))
}

/** The lines of code that have it, in the repositories that this person may read; null when nobody could look. */
async function placesInCode(env: ValueChangesEnv, runner: RunnerQuestions, who: { orgId: string; projectId: string; userId: string; jobId: string }, change: ChangeRow, repositories: readonly ProjectRepository[]): Promise<FoundPlace[] | null> {
  if (change.codeLooked) return null
  const query = codeQuery(change)
  if (query === null || repositories.length === 0) return []
  const scope = await env.personScope(who)
  const names = new Map(repositories.filter((r) => !scope || scope.readable.has(r.id) || scope.readable.has(r.gitRepositoryId)).map((r) => [r.gitRepositoryId.toLowerCase(), r]))
  if (names.size === 0) return []
  const request: CodeReadingSearchRequest = { query, repositoryIds: [...names.values()].slice(0, CODE_READING_LIMITS.searchRepositories).map((r) => r.gitRepositoryId), session: `job:${who.jobId}`, waitMs: SEARCH_WAIT_MS }
  let answer: CodeReadingSearchResult
  try {
    answer = (await runner.ask('codeReading:search', request, SEARCH_WAIT_MS + CODE_READING_LIMITS.searchMs * 1.5 + 1_000)) as CodeReadingSearchResult
  } catch (err) {
    env.logger.info('Changed value: the code was not looked through', { event: 'specs.value_changes.code_not_searched', change_id: change.id, err })
    return null
  }
  const hits = searchHits(answer?.hits, (id) => names.get(id)?.gitRepositoryId)
  // a passage begins with the line before the one that was found
  const rows = hits.flatMap((h) => (h.text === null ? [] : [{ repositoryId: names.get(h.repositoryId.toLowerCase())!.id, repository: names.get(h.repositoryId.toLowerCase())!.fullName, path: h.path, line: Math.max(h.startLine, h.line - 1), lines: h.text }]))
  return codePlaces(rows, finderOf(change.facts)).slice(0, CODE_MAX)
}

/** Adds the lines that are not a place yet. */
async function keepCode(tx: OrgTx, change: ChangeRow, code: readonly FoundPlace[]): Promise<void> {
  const at = await nowOf(tx)
  const there = await readPlaces(tx, change.id)
  const keyOf = (p: Pick<PlaceRow, 'path' | 'line' | 'name'>) => JSON.stringify([p.name.toLowerCase(), p.path, p.line])
  const known = new Set(there.filter((p) => p.foundOn === 'code').map(keyOf))
  const more = code.filter((p) => !known.has(keyOf(p))).slice(0, Math.max(0, VALUE_CHANGE_LIMITS.places - there.length))
  await insertPlaces(tx, placeRows(change, more, (there.at(-1)?.place ?? 0) + 1), at)
  change.codeLooked = true
  await writeChange(tx, change, at)
}

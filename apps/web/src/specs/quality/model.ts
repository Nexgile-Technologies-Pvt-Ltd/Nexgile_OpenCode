/**
 * What the dialog **Choose quality targets** holds (SCP-5), without React: the answers somebody typed, what is counted,
 * what is wrong with them, and the entries by topic. The sentences, the checks of an answer and the names are
 * `@nexgile/spec-model`'s, so the app writes what the agent's tool writes.
 */
import { parseRequirementsMd } from '@nexgile/spec-model/ears'
import type { SpecLanguage } from '@nexgile/spec-model/ears-languages'
import { QUALITY_SYSTEM_NAMES, QUALITY_TOPICS, type QualitySystem, type QualityTopic } from '@nexgile/spec-model/quality-catalogue'
import { answerQuestions, calledInSentence, qualityEntryNamed, qualitySystemNamed, questionsFor, type AnsweredQuestions, type OrgQualityEntry, type QualityAnswerIssue } from '@nexgile/spec-model/quality-entries'
import { qualityTargetsOf, systemCalledIn, type QualityTargets } from '@nexgile/spec-model/quality-targets'

/** One question's answer: a target with its blanks, or that it does not matter and why. */
export interface EntryDraft {
  choice: 'target' | 'not_relevant'
  answers: Readonly<Record<string, string>>
  measuredBy: string
  reason: string
}

export interface QualityDraft {
  system: QualitySystem | null
  /** What the sentences call the system; null: the usual word for its kind. */
  called: string | null
  entries: Readonly<Record<string, EntryDraft>>
}

export const EMPTY_ENTRY: Omit<EntryDraft, 'choice'> = { answers: {}, measuredBy: '', reason: '' }

/** The draft a document starts with: the kind of system it names and, when its criteria name the system, what they call it. */
export const startDraft = (says: Pick<QualityTargets, 'system'>, called: string | null = null): QualityDraft => ({ system: says.system ? qualitySystemNamed(says.system) : null, called, entries: {} })

/**
 * The draft of a document's text. Targets that are chosen later call the system as most criteria of the document do
 * (`THE data portal SHALL …`), as the agent's tool does, and not by the usual word of its kind.
 */
export function startDraftOf(markdown: string, language: SpecLanguage): QualityDraft {
  const named = systemCalledIn(parseRequirementsMd(markdown, { language }))
  return startDraft(qualityTargetsOf(markdown), named ? calledInSentence(named, language) : null)
}

/** Another choice for an entry; the same one again takes it back. What was typed stays until the dialog has done its work. */
export function choose(draft: QualityDraft, entryId: string, choice: EntryDraft['choice'] | null): QualityDraft {
  const entries = { ...draft.entries }
  if (choice === null) delete entries[entryId]
  else entries[entryId] = { ...EMPTY_ENTRY, ...entries[entryId], choice }
  return { ...draft, entries }
}

export function change(draft: QualityDraft, entryId: string, patch: Partial<Omit<EntryDraft, 'choice'>>): QualityDraft {
  const now = draft.entries[entryId]
  return now ? { ...draft, entries: { ...draft.entries, [entryId]: { ...now, ...patch } } } : draft
}

export const calledOf = (draft: Pick<QualityDraft, 'called' | 'system'>, language: SpecLanguage): string =>
  draft.called ?? (draft.system ? QUALITY_SYSTEM_NAMES[draft.system].called[language] : '')

export interface TopicGroup {
  topic: QualityTopic
  entries: OrgQualityEntry[]
}

/** The questions of a kind of system in the document's language, by topic; `leftOut`: without a sentence in it. */
export function topicsFor(entries: readonly OrgQualityEntry[], system: QualitySystem, language: SpecLanguage): { groups: TopicGroup[]; leftOut: number } {
  const found = questionsFor(entries, system, language)
  return {
    groups: QUALITY_TOPICS.map((topic) => ({ topic, entries: found.entries.filter((e) => e.topic === topic) })).filter((g) => g.entries.length > 0),
    leftOut: found.leftOut,
  }
}

/** What the document says about an entry already. */
export type InDocument = { kind: 'target'; criterionIds: string[] } | { kind: 'not_relevant'; reason: string }

export function inDocument(entries: readonly OrgQualityEntry[], says: Pick<QualityTargets, 'targets' | 'notRelevant'>): Map<string, InDocument> {
  const out = new Map<string, InDocument>()
  for (const n of says.notRelevant) {
    const id = qualityEntryNamed(entries, n.name)?.id
    if (id) out.set(id, { kind: 'not_relevant', reason: n.reason })
  }
  for (const t of says.targets) {
    const id = qualityEntryNamed(entries, t.name)?.id
    if (!id) continue
    const now = out.get(id)
    out.set(id, { kind: 'target', criterionIds: [...(now?.kind === 'target' ? now.criterionIds : []), t.criterionId] })
  }
  return out
}

/** The entries of the draft that the chosen kind of system asks for: another kind keeps them out without forgetting them. */
function asked(entries: readonly OrgQualityEntry[], draft: QualityDraft, language: SpecLanguage): Array<[string, EntryDraft]> {
  if (!draft.system) return []
  const ids = new Set(questionsFor(entries, draft.system, language).entries.map((e) => e.id))
  // in the catalogue's order, not in the order somebody pressed the buttons
  return entries.flatMap((e) => (ids.has(e.id) && draft.entries[e.id] ? [[e.id, draft.entries[e.id]!] as [string, EntryDraft]] : []))
}

export function counts(entries: readonly OrgQualityEntry[], draft: QualityDraft, language: SpecLanguage): { targets: number; notRelevant: number } {
  const all = asked(entries, draft, language)
  const targets = all.filter(([, d]) => d.choice === 'target').length
  return { targets, notRelevant: all.length - targets }
}

/** The draft as criteria and reasons, with what is wrong with it. */
export function answered(entries: readonly OrgQualityEntry[], draft: QualityDraft, language: SpecLanguage): AnsweredQuestions {
  const all = asked(entries, draft, language)
  return answerQuestions(entries, {
    language,
    called: calledOf(draft, language),
    targets: all.flatMap(([entry, d]) => (d.choice === 'target' ? [{ entry, answers: d.answers, measuredBy: d.measuredBy }] : [])),
    notRelevant: all.flatMap(([entry, d]) => (d.choice === 'not_relevant' ? [{ entry, reason: d.reason }] : [])),
  })
}

/** The words for each thing that can be wrong with an answer. */
export const ISSUE_KEYS: Readonly<Record<QualityAnswerIssue['problem'], string>> = {
  empty: 'specs.quality.problem.empty',
  too_long: 'specs.quality.problem.tooLong',
  not_a_number: 'specs.quality.problem.notANumber',
  too_small: 'specs.quality.problem.tooSmall',
  too_large: 'specs.quality.problem.tooLarge',
  not_a_time: 'specs.quality.problem.notATime',
  marks: 'specs.quality.problem.marks',
  no_reason: 'specs.quality.problem.noReason',
  vague: 'specs.quality.problem.vague',
  not_ears: 'specs.quality.problem.notARequirement',
  finding: 'specs.quality.problem.notARequirement',
  // these cannot come out of the dialog, whose questions are the catalogue's: said when the entries changed meanwhile
  unknown_entry: 'specs.quality.problem.entryGone',
  unknown_blank: 'specs.quality.problem.entryGone',
  no_sentence: 'specs.quality.problem.entryGone',
  twice: 'specs.quality.problem.entryGone',
}

/**
 * The form of one entry of the catalogue (SCP-5), without React: what the fields hold, the entry they make, and what is
 * wrong with it in words. The blanks are not chosen: they are the names between braces in the sentences.
 */
import type { SpecQualityEntryContent } from '@nexgile/platform-client'
import { SPEC_LANGUAGES, type SpecLanguage } from '@nexgile/spec-model/ears-languages'
import type { QualityBlank, QualityEntry, QualitySystem, QualityTopic, QualityUsual } from '@nexgile/spec-model/quality-catalogue'
import { qualityEntryProblems, type QualityEntryProblem } from '@nexgile/spec-model/quality-entries'
import { amountText, readAmount } from '../typed-numbers'

type PerLanguage = Record<SpecLanguage, string>

export interface BlankForm {
  label: string
  kind: QualityBlank['kind']
  min: string
  max: string
  /** A `text` blank has an example in each language of the sentence; the others use the English one. */
  example: PerLanguage
}

export interface UsualForm {
  /** For the list's keys: rows are added and taken out. */
  key: string
  text: string
  title: string
  url: string
  read: string
  /** Kept as it was: the form does not show it. */
  systems?: readonly QualitySystem[]
}

export interface EntryForm {
  topic: QualityTopic
  systems: readonly QualitySystem[]
  question: string
  name: PerLanguage
  sentence: PerLanguage
  /** By name; one whose name left the sentences stays here, so that a slip of the keyboard loses nothing. */
  blanks: Readonly<Record<string, BlankForm>>
  usual: readonly UsualForm[]
  proof: string
}

const perLanguage = (text: Readonly<Partial<Record<SpecLanguage, string>>> = {}): PerLanguage => ({ en: text.en ?? '', de: text.de ?? '', fr: text.fr ?? '' })
const EMPTY_BLANK: BlankForm = { label: '', kind: 'number', min: '', max: '', example: perLanguage() }

export function formOf(entry: Omit<QualityEntry, 'id'> | null): EntryForm {
  if (!entry) return { topic: 'answer_time', systems: [], question: '', name: perLanguage(), sentence: perLanguage(), blanks: {}, usual: [], proof: '' }
  return {
    topic: entry.topic,
    systems: entry.systems,
    question: entry.question,
    name: perLanguage(entry.name),
    sentence: perLanguage(entry.sentence),
    blanks: Object.fromEntries(
      entry.blanks.map((b) => [
        b.id,
        { label: b.label, kind: b.kind, min: b.min === undefined ? '' : amountText(b.min), max: b.max === undefined ? '' : amountText(b.max), example: typeof b.example === 'string' ? { en: b.example, de: b.example, fr: b.example } : perLanguage(b.example) },
      ]),
    ),
    usual: entry.usual.map((u, i) => ({ key: `u${i}`, text: u.text, title: u.source.title, url: u.source.url, read: u.source.read, ...(u.systems ? { systems: u.systems } : {}) })),
    proof: entry.proof,
  }
}

const BLANK_NAME = /\{([a-z][a-z0-9_]{0,30})\}/g

/** The blanks the sentences name, in the order they are first read; `{system}` is not one. */
export function blankNames(sentence: Readonly<PerLanguage>): string[] {
  const out: string[] = []
  for (const language of SPEC_LANGUAGES) for (const m of sentence[language].matchAll(BLANK_NAME)) if (m[1] !== 'system' && !out.includes(m[1]!)) out.push(m[1]!)
  return out
}

export const blankOf = (form: EntryForm, name: string): BlankForm => form.blanks[name] ?? EMPTY_BLANK

const filled = (text: PerLanguage): Partial<Record<SpecLanguage, string>> =>
  Object.fromEntries(SPEC_LANGUAGES.flatMap((language) => (text[language].trim() ? [[language, text[language].trim()]] : [])))

/** What the form itself can say, before the entry is checked: an empty field, a range that is none. */
export type FormProblem =
  | { code: 'missing'; field: 'question' | 'proof' | 'usual' }
  | { code: 'blank_label' | 'blank_range'; blank: string }
  | QualityEntryProblem

/** A number of a range field; undefined when it is empty, null when it is none. */
const limitOf = (text: string): number | undefined | null => {
  if (!text.trim()) return undefined
  const value = readAmount(text)
  return value !== null && value >= 0 && value <= 1e12 ? value : null
}

/** The entry of the form, and what is wrong with it (empty: it can be saved). */
export function entryOf(form: EntryForm): { entry: SpecQualityEntryContent; problems: FormProblem[] } {
  const problems: FormProblem[] = []
  if (!form.question.trim()) problems.push({ code: 'missing', field: 'question' })
  if (!form.proof.trim()) problems.push({ code: 'missing', field: 'proof' })
  const sentence = filled(form.sentence)
  const blanks = blankNames(form.sentence).map((id): QualityBlank => {
    const b = blankOf(form, id)
    if (!b.label.trim()) problems.push({ code: 'blank_label', blank: id })
    const [min, max] = [limitOf(b.min), limitOf(b.max)]
    if (b.kind === 'number' && (min === null || max === null || (min !== undefined && max !== undefined && min > max))) problems.push({ code: 'blank_range', blank: id })
    const example = b.kind === 'text' ? Object.fromEntries(Object.entries(filled(b.example)).filter(([language]) => sentence[language as SpecLanguage])) : b.example.en.trim()
    return { id, label: b.label.trim(), kind: b.kind, ...(b.kind === 'number' && typeof min === 'number' ? { min } : {}), ...(b.kind === 'number' && typeof max === 'number' ? { max } : {}), example }
  })
  const usual = form.usual.map((u): QualityUsual => ({ text: u.text.trim(), source: { title: u.title.trim(), url: u.url.trim(), read: u.read }, ...(u.systems ? { systems: u.systems } : {}) }))
  if (usual.some((u) => !u.text || !/^\d{4}-\d{2}-\d{2}$/.test(u.source.read))) problems.push({ code: 'missing', field: 'usual' })
  const entry = { topic: form.topic, name: filled(form.name), systems: form.systems, question: form.question.trim(), sentence, blanks, usual, proof: form.proof.trim() }
  problems.push(...qualityEntryProblems(entry))
  return { entry: entry as unknown as SpecQualityEntryContent, problems }
}

export const PROBLEM_KEYS: Readonly<Record<FormProblem['code'], string>> = {
  missing: 'specs.quality.entry.problem.missing',
  blank_label: 'specs.quality.entry.problem.blankLabel',
  blank_range: 'specs.quality.entry.problem.blankRange',
  no_sentence: 'specs.quality.entry.problem.noSentence',
  no_systems: 'specs.quality.entry.problem.noSystems',
  name_missing: 'specs.quality.entry.problem.nameMissing',
  name_marks: 'specs.quality.entry.problem.nameMarks',
  example_missing: 'specs.quality.entry.problem.exampleMissing',
  example_wrong: 'specs.quality.entry.problem.exampleWrong',
  blank_unknown: 'specs.quality.entry.problem.blankUnknown',
  blank_unused: 'specs.quality.entry.problem.blankUnused',
  blank_twice: 'specs.quality.entry.problem.blankTwice',
  brace_open: 'specs.quality.entry.problem.braceOpen',
  not_ears: 'specs.quality.entry.problem.notARequirement',
  vague: 'specs.quality.entry.problem.vague',
  finding: 'specs.quality.entry.problem.finding',
  usual_without_source: 'specs.quality.entry.problem.usualWithoutSource',
  source_not_https: 'specs.quality.entry.problem.sourceNotHttps',
}

const FIELD_KEYS: Readonly<Record<'question' | 'proof' | 'usual', string>> = { question: 'specs.quality.entry.question', proof: 'specs.quality.entry.proof', usual: 'specs.quality.entry.usual' }
export const LANGUAGE_KEYS: Readonly<Record<SpecLanguage, string>> = { en: 'specs.quality.language.en', de: 'specs.quality.language.de', fr: 'specs.quality.language.fr' }

/** A problem as a sentence. */
export function problemText(problem: FormProblem, t: (key: string, values?: Record<string, unknown>) => string): string {
  return t(PROBLEM_KEYS[problem.code], {
    ...('field' in problem ? { field: t(FIELD_KEYS[problem.field]) } : {}),
    ...('blank' in problem ? { blank: problem.blank } : {}),
    ...('language' in problem ? { language: t(LANGUAGE_KEYS[problem.language]) } : {}),
    ...('word' in problem ? { word: problem.word } : {}),
    ...('message' in problem ? { message: problem.message } : {}),
  })
}

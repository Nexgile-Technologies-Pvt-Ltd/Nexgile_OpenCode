/**
 * What the page "Message rules" says and sends (CTL-13, docs/cloud/message-rules.md), without drawing it: the words for what a rule looks for, and the
 * form of a rule, with what is wrong with it and the body that it makes.
 */
import type { TFunction } from 'i18next'
import {
  MESSAGE_PERSONAL_KINDS, MESSAGE_RULE_LIMITS as L, type MessageFoundKind, MessageFileName, type MessagePersonalKind, type MessageRule, type MessageRuleAction, type MessageRuleKind,
  type MessageRuleWhat,
} from '@nexgile/platform-client'
import { whyNoPattern } from '@nexgile/agent-spec/content-rules'
import { formatNumber, lowerCase } from '../../../format'

// ── words ───────────────────────────────────────────────────────────────────

const THEN_KEYS: Record<MessageRuleAction, string> = {
  note: 'web.settings.messages.then.note',
  hide: 'web.settings.messages.then.hide',
  ask: 'web.settings.messages.then.ask',
  refuse: 'web.settings.messages.then.refuse',
}
/** Null: a service of one's own says it. */
export const thenWords = (then: MessageRuleAction | null, t: TFunction): string => t(then ? THEN_KEYS[then] : 'web.settings.messages.then.decides')

/** In the colours of the target: what is hidden like something done, what is refused like a mistake. */
export const THEN_TONES: Record<MessageRuleAction | 'decides', string> = {
  note: 'bg-fill-selected text-foreground',
  hide: 'bg-accent-tint text-accent',
  ask: 'bg-info-tint text-info',
  refuse: 'bg-destructive-tint text-destructive',
  decides: 'bg-kind-unclear-tint text-kind-unclear',
}

/** "names", "bank accounts": as a rule about them says it. */
export const personalWords = (kind: MessagePersonalKind, t: TFunction): string => t(`web.settings.messages.personal.${kind}`)
/** "name", "bank account": one of what was found, as its sign says it. */
export const foundWords = (kind: MessageFoundKind, t: TFunction): string => t(`chat.hidden.kind.${kind}`)

/** The groups in which a person picks kinds of personal data. */
export const PERSONAL_GROUPS = [
  { id: 'people', kinds: ['name', 'birth_date', 'address', 'email', 'phone'] },
  { id: 'money', kinds: ['iban', 'bank_code', 'card'] },
  { id: 'papers', kinds: ['national_id', 'us_ssn', 'tax_id', 'health_id', 'passport', 'driving_licence', 'number_plate'] },
  { id: 'devices', kinds: ['user_name', 'ip_address', 'mac_address', 'device_number', 'location'] },
] as const satisfies ReadonlyArray<{ id: string; kinds: readonly MessagePersonalKind[] }>
export type PersonalGroup = (typeof PERSONAL_GROUPS)[number]['id']

/** So many words, names of files or kinds stand in the table; the rest is counted. */
const SHOWN = 3
/** `parts` are names of files, to be written as code. */
export interface WhatWords {
  text: string
  parts: string[]
  more: number
}
export function whatWords(what: MessageRuleWhat, t: TFunction, list: (words: string[]) => string): WhatWords {
  const none = { parts: [], more: 0 }
  switch (what.kind) {
    case 'keys':
      return { text: t('web.settings.messages.what.keys'), ...none }
    case 'personal':
      return {
        text: what.kinds.length === MESSAGE_PERSONAL_KINDS.length
          ? t('web.settings.messages.what.personalAll')
          : t('web.settings.messages.what.personal', { kinds: list(what.kinds.slice(0, SHOWN).map((kind) => personalWords(kind, t))) }),
        parts: [],
        more: what.kinds.length === MESSAGE_PERSONAL_KINDS.length ? 0 : Math.max(0, what.kinds.length - SHOWN),
      }
    case 'words':
      return {
        text: t('web.settings.messages.what.words', { count: what.words.length, words: list(what.words.slice(0, SHOWN).map((word) => t('web.settings.messages.what.word', { word }))) }),
        parts: [],
        more: Math.max(0, what.words.length - SHOWN),
      }
    case 'pattern':
      return { text: t('web.settings.messages.what.pattern'), parts: [what.pattern], more: 0 }
    case 'subject':
      return { text: t('web.settings.messages.what.subject', { about: what.about }), ...none }
    case 'files':
      return { text: t('web.settings.messages.what.files'), parts: what.names.slice(0, SHOWN), more: Math.max(0, what.names.length - SHOWN) }
    case 'service':
      return { text: t('web.settings.messages.what.service'), ...none }
  }
}

/** Everything that a person can look for in the table: the name, what it looks for and where it holds. */
export function matching(rules: readonly MessageRule[], text: string, t: TFunction, locale: string): readonly MessageRule[] {
  const needle = lowerCase(text.trim(), locale)
  if (needle === '') return rules
  return rules.filter(({ name, what, then, set }) =>
    [
      name, set?.name ?? '', thenWords(then, t), whatWords(what, t, (words) => words.join(' ')).text,
      ...(what.kind === 'words' ? what.words : what.kind === 'files' ? what.names : what.kind === 'personal' ? what.kinds.map((kind) => personalWords(kind, t)) : what.kind === 'pattern' ? [what.pattern] : what.kind === 'service' ? [what.url] : []),
    ].some((one) => lowerCase(one, locale).includes(needle)))
}

// ── the form ────────────────────────────────────────────────────────────────

/** Everything that was typed, also for the kinds that are not chosen: whoever looks at another one and comes back finds their words. */
export interface RuleForm {
  kind: MessageRuleKind
  personal: readonly MessagePersonalKind[]
  words: string
  pattern: string
  about: string
  files: string
  url: string
  seconds: number
  away: 'go_on' | 'stop'
  everywhere: boolean
  then: MessageRuleAction
  /** Null: nobody typed one, and it is the usual one of its kind. */
  name: string | null
  setId: string | null
  on: boolean
}

/** What can be checked by its digits, and what hardly stands in code by chance. Names are for the person to add, who has tried them. */
const USUAL_PERSONAL: readonly MessagePersonalKind[] = [...PERSONAL_GROUPS[1].kinds, ...PERSONAL_GROUPS[2].kinds]

export function formOf(rule: Pick<MessageRule, 'name' | 'what' | 'then' | 'set' | 'on'> | null): RuleForm {
  const form: RuleForm = {
    kind: 'keys', personal: USUAL_PERSONAL, words: '', pattern: '', about: '', files: '', url: '', seconds: L.serviceSeconds.usual, away: 'stop', everywhere: false, then: 'hide', name: null, setId: null, on: true,
  }
  if (!rule) return form
  const { what } = rule
  return {
    ...form,
    kind: what.kind,
    ...(what.kind === 'personal' && { personal: what.kinds }),
    ...(what.kind === 'words' && { words: what.words.join('\n') }),
    ...(what.kind === 'pattern' && { pattern: what.pattern }),
    ...(what.kind === 'subject' && { about: what.about, everywhere: what.everywhere }),
    ...(what.kind === 'files' && { files: what.names.join('\n') }),
    ...(what.kind === 'service' && { url: what.url, seconds: what.seconds, away: what.away, everywhere: what.everywhere }),
    then: rule.then ?? 'hide',
    name: rule.name,
    setId: rule.set?.id ?? null,
    on: rule.on,
  }
}

/** One to a line, each once. */
export const linesOf = (text: string): string[] => [...new Set(text.split(/\r\n?|\n/).map((line) => line.trim()).filter(Boolean))]

const SUGGESTED_KEYS: Record<MessageRuleKind, string> = {
  keys: 'web.settings.messages.name.keys',
  personal: 'web.settings.messages.name.personal',
  words: 'web.settings.messages.name.words',
  pattern: 'web.settings.messages.name.pattern',
  subject: 'web.settings.messages.name.subject',
  files: 'web.settings.messages.name.files',
  service: 'web.settings.messages.name.service',
}
/**
 * The name that a rule has as long as nobody gives it another one. It never holds a word that the rule looks for: whoever is refused reads it. `taken`: the
 * names of the other rules.
 */
export function usualName(kind: MessageRuleKind, taken: readonly string[], t: TFunction): string {
  const usual = t(SUGGESTED_KEYS[kind])
  const used = new Set(taken.map((one) => one.toLowerCase()))
  if (!used.has(usual.toLowerCase())) return usual
  for (let n = 2; ; n++) if (!used.has(`${usual} ${n}`.toLowerCase())) return `${usual} ${n}`
}

export function whatOf(form: RuleForm): MessageRuleWhat {
  switch (form.kind) {
    case 'keys':
      return { kind: 'keys' }
    case 'personal':
      return { kind: 'personal', kinds: MESSAGE_PERSONAL_KINDS.filter((kind) => form.personal.includes(kind)) }
    case 'words':
      return { kind: 'words', words: linesOf(form.words) }
    case 'pattern':
      return { kind: 'pattern', pattern: form.pattern.trim() }
    case 'subject':
      return { kind: 'subject', about: form.about.trim(), everywhere: form.everywhere }
    case 'files':
      return { kind: 'files', names: linesOf(form.files) }
    case 'service':
      return { kind: 'service', url: form.url.trim(), seconds: form.seconds, away: form.away, everywhere: form.everywhere }
  }
}

export type RuleField = 'personal' | 'words' | 'pattern' | 'about' | 'files' | 'url' | 'name'
export type RuleFaults = Partial<Record<RuleField, string>>

/** What is wrong with a list of short texts, one to a line; null: nothing. */
function linesFault(lines: readonly string[], limits: { least: number; longest: number; most: number }, t: TFunction): string | null {
  const length = (line: string) => [...line].length
  const [short, long] = [lines.find((line) => length(line) < limits.least), lines.find((line) => line.length > limits.longest)]
  if (short !== undefined) return t('web.settings.messages.fault.short', { word: short, least: formatNumber(limits.least) })
  if (long !== undefined) return t('web.settings.messages.fault.long', { word: `${long.slice(0, 40)}…`, most: formatNumber(limits.longest) })
  return lines.length > limits.most ? t('web.settings.messages.fault.tooMany', { most: formatNumber(limits.most), number: formatNumber(lines.length) }) : null
}
export const wordsFault = (lines: readonly string[], most: number, t: TFunction): string | null => linesFault(lines, { least: 2, longest: L.word, most }, t)

/** Whether it can be the address of a service at all; the platform says whether it may be called. */
function isAddress(url: string): boolean {
  const read = URL.parse(url)
  return read !== null && (read.protocol === 'https:' || read.protocol === 'http:')
}

/** What is wrong with the form, each fault at its field. `name`: as it would be saved. */
export function faultsOf(form: RuleForm, name: string, others: readonly Pick<MessageRule, 'name'>[], t: TFunction): RuleFaults {
  const faults: RuleFaults = {}
  if (form.kind === 'personal' && form.personal.length === 0) faults.personal = t('web.settings.messages.fault.noKind')
  if (form.kind === 'words') {
    const words = linesOf(form.words)
    const fault = words.length === 0 ? t('web.settings.messages.fault.noWord') : wordsFault(words, L.words, t)
    if (fault) faults.words = fault
  }
  if (form.kind === 'pattern') {
    const why = form.pattern.trim() === '' ? null : whyNoPattern(form.pattern.trim())
    if (form.pattern.trim() === '') faults.pattern = t('web.settings.messages.fault.noPattern')
    else if (why) faults.pattern = t('web.settings.messages.fault.pattern', { why })
  }
  if (form.kind === 'subject' && form.about.trim() === '') faults.about = t('web.settings.messages.fault.noSubject')
  if (form.kind === 'files') {
    const names = linesOf(form.files)
    const wrong = names.find((one) => !MessageFileName.safeParse(one).success)
    if (names.length === 0) faults.files = t('web.settings.messages.fault.noFile')
    else if (wrong !== undefined) faults.files = t('web.settings.messages.fault.file', { name: wrong.slice(0, 80) })
    else if (names.length > L.files) faults.files = t('web.settings.messages.fault.tooMany', { most: formatNumber(L.files), number: formatNumber(names.length) })
  }
  if (form.kind === 'service' && !isAddress(form.url.trim())) faults.url = t('web.settings.messages.fault.address')
  if (name.trim() === '') faults.name = t('web.settings.messages.fault.noName')
  else if (others.some((one) => one.name.toLowerCase() === name.trim().normalize('NFC').toLowerCase())) faults.name = t('web.settings.messages.fault.nameTaken')
  return faults
}

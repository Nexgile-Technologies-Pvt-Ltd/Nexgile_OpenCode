/** What the page "Rule sets" shows and sends (CTL-6, docs/cloud/rule-sets.md): pure functions of what the platform answers. */
import {
  MODEL_WORDS, ORG_PLUGIN_NAME, READY_SET_RULES, RULE_APPROVALS, RULE_KINDS, RULE_SET_LIMITS, RuleHost,
  type AiPermissionMode, type ModelWord, type OrganizationRules, type PreviewReach, type ReadySet, type ResourceClassName, type RuleApproval, type RuleKind, type RuleSet, type RuleSetList,
  type SetRules, type UpdateRuleSetBody,
} from '@nexgile/platform-client'
import { PERMISSION_MODE_ORDER } from '@nexgile/shared/agent/mode-types'
import { bothHosts, bothLists, SHARING_ORDER, SIZE_ORDER } from '@nexgile/shared/rule-sets'
import type { z } from 'zod'
import { formatNumber } from '../format'
import { globListProblem, linesOf, linesText } from '../settings/ai-settings-org-model'
import { BUILT_IN_HOSTS } from '../settings/pages/network-model'
import { settingsProblem, type SettingsProblem } from '../settings/settings-errors'
import { codeOf, detailsOf, invalidPaths, reasonOf } from '../shell/errors'
import { holdsWords } from '../shell/find-words'

export const RULE_SETS_FLAG = 'cloud.rule_sets'
/** What is looked for before a message goes to a model (CTL-13). */
export const MESSAGE_RULES_FLAG = 'cloud.message_rules'
/** Which plugins may be used (CTL-14). */
export const PLUGIN_RULES_FLAG = 'cloud.plugin_rules'

export const READY_WORDS: Readonly<Record<ReadySet, { name: string; about: string }>> = {
  strict: { name: 'web.settings.ruleSets.ready.strict', about: 'web.settings.ruleSets.ready.strictAbout' },
  trying: { name: 'web.settings.ruleSets.ready.trying', about: 'web.settings.ruleSets.ready.tryingAbout' },
}

// ── how two compare ──────────────────────────────────────────────────────────

const isNamed = <T>(value: T | undefined): value is T => value !== undefined
const sameEntries = (a: readonly string[], b: readonly string[]) => a.length === b.length && [...a].sort().join('\n') === [...b].sort().join('\n')
const upTo = <T>(order: readonly T[], a: T, b: T) => order.indexOf(a) <= order.indexOf(b)
/** Whether every entry of `a` is one that `b` lets through too. */
const insideList = (a: readonly string[], b: readonly string[]) => sameEntries(bothLists(a, b), bothLists(a, ['*']))
const insideHosts = (a: readonly string[], b: readonly string[]) => sameEntries(bothHosts(a, b), [...new Set(a.map((host) => host.toLowerCase()))])

/** For each kind, whether what `a` says allows nothing that `b` does not allow. */
const INSIDE: { readonly [K in RuleKind]: (a: NonNullable<SetRules[K]>, b: NonNullable<SetRules[K]>) => boolean } = {
  models: (a, b) => a.words.every((word) => b.words.includes(word)) && insideList(a.names, b.names),
  mode: (a, b) => upTo(PERMISSION_MODE_ORDER, a, b),
  approvals: (a, b) => b.every((one) => a.includes(one)),
  network: (a, b) => (b.packages || !a.packages) && insideHosts(a.hosts, b.hosts),
  sources: insideList,
  skills: insideList,
  plugins: insideList,
  // More that is there asks for more
  givenPlugins: (a, b) => b.every((one) => a.includes(one)),
  secrets: insideList,
  threadsAtOnce: (a, b) => a <= b,
  threadsADay: (a, b) => a <= b,
  mergeWhenReady: () => true,
  sharing: (a, b) => upTo(SHARING_ORDER, a, b),
  size: (a, b) => upTo(SIZE_ORDER, a, b),
}

/** Which of two sets is the stricter one in a rule. `each`: each of them allows something that the other does not, so together they are stricter than either. */
export type Stricter = 'same' | 'first' | 'second' | 'each'
export function stricterOf(kind: RuleKind, a: SetRules, b: SetRules): Stricter {
  const inside = (x: SetRules, y: SetRules): boolean => {
    if (!isNamed(y[kind])) return true
    if (!isNamed(x[kind])) return false
    return (INSIDE[kind] as (x: unknown, y: unknown) => boolean)(x[kind], y[kind])
  }
  const [first, second] = [inside(a, b), inside(b, a)]
  return first && second ? 'same' : first ? 'first' : second ? 'second' : 'each'
}

/** What a set says and the organisation does not allow, so that it changes nothing there: the names of a list, or none for a rule of one value. Null: nothing. */
export function looserThan(says: OrganizationRules, kind: RuleKind, rules: SetRules): string[] | null {
  const lost = (names: readonly string[], isThere: (name: string) => boolean) => {
    const out = names.filter((name) => !isThere(name))
    return out.length > 0 ? out : null
  }
  switch (kind) {
    case 'mode': return rules.mode && !upTo(PERMISSION_MODE_ORDER, rules.mode, says.mode) ? [] : null
    case 'sharing': return rules.sharing && !upTo(SHARING_ORDER, rules.sharing, says.sharing) ? [] : null
    case 'size': return rules.size && !upTo(SIZE_ORDER, rules.size, says.size) ? [] : null
    case 'threadsAtOnce': case 'threadsADay': return rules[kind] !== undefined && says[kind] !== null && rules[kind] > says[kind] ? [] : null
    case 'models': return rules.models && says.models ? lost(rules.models.names, (name) => bothLists([name], says.models!).length > 0) : null
    case 'sources': return rules.sources && says.sources ? lost(rules.sources, (name) => bothLists([name], says.sources!).length > 0) : null
    case 'network': return rules.network ? lost(rules.network.hosts, (host) => bothHosts([host], [...BUILT_IN_HOSTS, ...says.network.hosts]).length > 0) : null
    default: return null
  }
}

/** What is said about plugins shows only where the organisation has rules for them (CTL-14), and where a set says something of it already. */
export const showsKind = (kind: RuleKind, hasPlugins: boolean, ...sets: ReadonlyArray<SetRules | undefined>): boolean =>
  hasPlugins || (kind !== 'plugins' && kind !== 'givenPlugins') || sets.some((rules) => rules?.[kind] !== undefined)

/** The kinds that a set says something of, in the order of the page. */
export const kindsOf = (rules: SetRules): RuleKind[] => RULE_KINDS.filter((kind) => rules[kind] !== undefined)

// ── the form ─────────────────────────────────────────────────────────────────

/** The rules that are a list of names, one on each line. */
export const NAME_KINDS = ['sources', 'skills', 'plugins', 'givenPlugins', 'secrets'] as const
export type NameKind = (typeof NAME_KINDS)[number]
export type ListKind = NameKind | 'models' | 'network'
export type ThreadKind = 'threadsAtOnce' | 'threadsADay'

/** What is typed: a rule that is empty or off says nothing, and what the organisation says holds. */
export interface SetForm extends Record<ThreadKind, string> {
  name: string
  description: string
  mode: AiPermissionMode | ''
  sharing: PreviewReach | ''
  size: ResourceClassName | ''
  /** Nobody switches it on. */
  neverMerges: boolean
  approvals: readonly RuleApproval[]
  /** The lists that say something; what is typed in one that is off stays there. */
  lists: readonly ListKind[]
  words: readonly ModelWord[]
  packages: boolean
  names: Readonly<Record<ListKind, string>>
}

export function formOf({ name, description, rules }: { name: string; description: string; rules: SetRules }): SetForm {
  const count = (value: number | undefined) => (value === undefined ? '' : String(value))
  return {
    name,
    description,
    mode: rules.mode ?? '',
    sharing: rules.sharing ?? '',
    size: rules.size ?? '',
    threadsAtOnce: count(rules.threadsAtOnce),
    threadsADay: count(rules.threadsADay),
    neverMerges: rules.mergeWhenReady === false,
    approvals: rules.approvals ?? [],
    lists: (['models', 'network', ...NAME_KINDS] as const).filter((kind) => rules[kind] !== undefined),
    words: rules.models?.words ?? [],
    packages: rules.network?.packages ?? true,
    names: {
      models: linesText(rules.models?.names),
      network: linesText(rules.network?.hosts),
      sources: linesText(rules.sources),
      skills: linesText(rules.skills),
      plugins: linesText(rules.plugins),
      givenPlugins: linesText(rules.givenPlugins),
      secrets: linesText(rules.secrets),
    },
  }
}

const COUNT = /^\d{1,4}$/
export function rulesOf(form: SetForm): SetRules {
  const has = (kind: ListKind) => form.lists.includes(kind)
  const count = (kind: ThreadKind): SetRules => (COUNT.test(form[kind].trim()) ? { [kind]: Number(form[kind].trim()) } : {})
  return {
    ...(has('models') && { models: { words: MODEL_WORDS.filter((word) => form.words.includes(word)), names: linesOf(form.names.models) } }),
    ...(form.mode && { mode: form.mode }),
    ...(form.approvals.length > 0 && { approvals: RULE_APPROVALS.filter((one) => form.approvals.includes(one)) }),
    ...(has('network') && { network: { packages: form.packages, hosts: linesOf(form.names.network.toLowerCase()) } }),
    ...Object.fromEntries(NAME_KINDS.filter(has).map((kind) => [kind, linesOf(form.names[kind])])),
    ...count('threadsAtOnce'),
    ...count('threadsADay'),
    ...(form.neverMerges && { mergeWhenReady: false as const }),
    ...(form.sharing && { sharing: form.sharing }),
    ...(form.size && { size: form.size }),
  }
}

export type FormField = 'name' | 'threadsAtOnce' | 'threadsADay' | ListKind
export type FormProblems = Partial<Record<FormField, { key: string; values?: Record<string, string | number> }>>

const wordOf = (name: string) => name.trim().normalize('NFC').toLowerCase()
export const isTaken = (name: string, list: Pick<RuleSetList, 'items'>, except?: string): boolean => list.items.some((set) => set.id !== except && wordOf(set.name) === wordOf(name))

/** What is wrong with what is typed, by field. */
export function problemsOf(form: SetForm, list: Pick<RuleSetList, 'items'>, setId?: string): FormProblems {
  const out: FormProblems = {}
  if (form.name.trim() === '') out.name = { key: 'web.settings.ruleSets.problem.name' }
  else if (isTaken(form.name, list, setId)) out.name = { key: 'web.settings.ruleSets.problem.nameTaken' }
  for (const kind of ['threadsAtOnce', 'threadsADay'] as const) {
    const typed = form[kind].trim()
    if (typed !== '' && !(COUNT.test(typed) && Number(typed) <= RULE_SET_LIMITS.threads)) out[kind] = { key: 'web.settings.ruleSets.problem.number', values: { max: RULE_SET_LIMITS.threads } }
  }
  for (const kind of form.lists) {
    const lines = linesOf(kind === 'network' ? form.names.network.toLowerCase() : form.names[kind])
    if (lines.length > RULE_SET_LIMITS.list) out[kind] = { key: 'web.settings.ruleSets.problem.tooMany', values: { max: RULE_SET_LIMITS.list, n: formatNumber(lines.length) } }
    else if (kind === 'network') {
      const wrong = lines.find((line) => !RuleHost.safeParse(line).success)
      if (wrong !== undefined) out.network = { key: 'web.settings.ruleSets.problem.host', values: { host: wrong.slice(0, 80) } }
    } else if (kind === 'givenPlugins') {
      const wrong = lines.find((line) => !ORG_PLUGIN_NAME.test(line))
      if (lines.length === 0) out.givenPlugins = { key: 'web.settings.ruleSets.problem.noPlugin' }
      else if (wrong !== undefined) out.givenPlugins = { key: 'web.settings.ruleSets.problem.plugin', values: { name: wrong.slice(0, 80) } }
    } else {
      const problem = globListProblem(lines)
      if (problem) out[kind] = problem
    }
  }
  return out
}

/** The kinds that this page does not know, of a platform that is newer than it: they stay as they are, else saving would loosen them without a word. */
const unknownOf = (rules: SetRules): SetRules => Object.fromEntries(Object.entries(rules).filter(([kind]) => !(RULE_KINDS as readonly string[]).includes(kind)))
const text = (value: unknown) => JSON.stringify(value)

/** Only what differs from the set as it was read; null: nothing does. */
export function changesOf(form: SetForm, was: RuleSet): z.input<typeof UpdateRuleSetBody> | null {
  const [name, description, rules] = [form.name.trim(), form.description.trim(), rulesOf(form)]
  const changes = {
    ...(name !== was.name && { name }),
    ...(description !== was.description && { description }),
    ...(text(rules) !== text(rulesOf(formOf(was))) && { rules: { ...rules, ...unknownOf(was.rules) } }),
  }
  return Object.keys(changes).length === 0 ? null : { expectedVersion: was.version, ...changes }
}

/** The first name of these that is free: "Strict", "Strict 2", "Strict 3". */
export function freeName(name: string, list: Pick<RuleSetList, 'items'>): string {
  for (let i = 1; ; i++) {
    const tail = i === 1 ? '' : ` ${i}`
    // Cut to the length that fits, and never through the middle of a sign
    const cut = name.slice(0, RULE_SET_LIMITS.name - tail.length).replace(/[\uD800-\uDBFF]$/, '')
    if (!isTaken(cut + tail, list)) return cut + tail
  }
}

/** Where a new set starts: from nothing, one of the two sets to begin with, or one that is there. A personal space has nobody else to share with. */
export function startOf(from: string, list: RuleSetList, t: (key: string) => string, isPersonal = false): SetForm {
  if (from === 'strict' || from === 'trying') {
    const { sharing, ...rules } = READY_SET_RULES[from]
    return formOf({ name: freeName(t(READY_WORDS[from].name), list), description: '', rules: { ...rules, ...(sharing && !(isPersonal && sharing === 'org') && { sharing }) } })
  }
  const set = list.items.find(({ id }) => id === from)
  return formOf(set ? { name: freeName(set.name, list), description: set.description, rules: set.rules } : { name: '', description: '', rules: {} })
}

/** The ready sets that are not there yet. */
export const readyLeft = (list: RuleSetList): ReadySet[] => (['strict', 'trying'] as const).filter((ready) => !list.items.some((set) => set.ready === ready))

export const matches = (set: Pick<RuleSet, 'name' | 'description' | 'places'>, search: string): boolean => holdsWords(search, set.name, set.description, ...set.places.first.map(({ name }) => name))

// ── refusals ─────────────────────────────────────────────────────────────────

export interface RuleSetProblem extends SettingsProblem {
  /** Somebody else was first: what is typed stays, and what they saved is read again. */
  isConflict?: boolean
  isName?: boolean
}

export function ruleSetProblem(error: unknown): RuleSetProblem {
  const reason = reasonOf(error)
  if (reason === 'version_conflict') return { key: 'web.settings.ruleSets.problem.changedElsewhere', isConflict: true }
  if (reason === 'name_taken') return { key: 'web.settings.ruleSets.problem.nameTaken', isName: true }
  if (reason === 'place_not_found') return { key: 'web.settings.ruleSets.problem.placeGone', gone: true }
  if (reason === 'place_gone') return { key: 'web.settings.ruleSets.problem.takenAlready', gone: true }
  // what comes with the set besides its rules is for whoever may open that
  if (reason === 'right_missing') return { key: (detailsOf(error).rights as unknown[] | undefined)?.includes('secrets.manage') ? 'web.settings.ruleSets.problem.opensAccounts' : 'web.settings.ruleSets.problem.opensSystems' }
  if (codeOf(error) === 'limit_reached') return { key: 'web.settings.ruleSets.full', values: { max: RULE_SET_LIMITS.sets } }
  if (codeOf(error) === 'feature_disabled') return { key: 'web.settings.ruleSets.switchedOff' }
  const problem = settingsProblem(error)
  if (problem.fields?.includes('name')) return { key: 'web.settings.ruleSets.problem.name', isName: true }
  if (invalidPaths(error).some((path) => path.startsWith('body.rules'))) return { key: 'web.settings.ruleSets.problem.rules' }
  return problem.gone ? { ...problem, key: 'web.settings.ruleSets.problem.gone' } : problem
}

/**
 * How the page "Rule sets" (CTL-6, docs/cloud/rule-sets.md) says a rule: what the organisation says itself, what a set says, and what holds somewhere. The
 * lists are over `RULE_KINDS`, so the compiler asks for the words of a new kind.
 */
import { PACKAGE_HOSTS, RESOURCE_CLASS_SIZES, type BudgetPeriod, type ModelWord, type OrganizationRules, type RuleApproval, type RuleDoor, type RuleKind, type RulePlace, type SetRules } from '@nexgile/platform-client'
import { PERMISSION_LEVEL_LABEL_KEYS } from '@/lib/permission-labels'
import { BOTH } from '@nexgile/shared/managed-settings/match'
import type { HeldRules } from '@nexgile/shared/rule-sets'
import { SIZE_NAME_KEYS } from '../cloud/agents/workspace-settings'
import { formatList, formatNumber } from '../format'
import { REACH_KEYS } from '../settings/pages/previews-model'
import type { ListKind } from './model'

export interface Words {
  t(key: string, values?: Record<string, unknown>): string
  locale: string
  /** The name of the organisation. */
  org: string
}

export const KIND_WORDS: Readonly<Record<RuleKind, { name: string; hint: string }>> = {
  models: { name: 'web.settings.ruleSets.kind.models', hint: 'web.settings.ruleSets.hint.models' },
  mode: { name: 'web.settings.ruleSets.kind.mode', hint: 'web.settings.ruleSets.hint.mode' },
  approvals: { name: 'web.settings.ruleSets.kind.approvals', hint: 'web.settings.ruleSets.hint.approvals' },
  network: { name: 'web.settings.ruleSets.kind.network', hint: 'web.settings.ruleSets.hint.network' },
  sources: { name: 'web.settings.ruleSets.kind.sources', hint: 'web.settings.ruleSets.hint.sources' },
  skills: { name: 'web.settings.ruleSets.kind.skills', hint: 'web.settings.ruleSets.hint.skills' },
  plugins: { name: 'web.settings.ruleSets.kind.plugins', hint: 'web.settings.ruleSets.hint.plugins' },
  givenPlugins: { name: 'web.settings.ruleSets.kind.givenPlugins', hint: 'web.settings.ruleSets.hint.givenPlugins' },
  secrets: { name: 'web.settings.ruleSets.kind.secrets', hint: 'web.settings.ruleSets.hint.secrets' },
  threadsAtOnce: { name: 'web.settings.ruleSets.kind.threadsAtOnce', hint: 'web.settings.ruleSets.hint.threadsAtOnce' },
  threadsADay: { name: 'web.settings.ruleSets.kind.threadsADay', hint: 'web.settings.ruleSets.hint.threadsADay' },
  mergeWhenReady: { name: 'web.settings.ruleSets.kind.mergeWhenReady', hint: 'web.settings.ruleSets.hint.mergeWhenReady' },
  sharing: { name: 'web.settings.ruleSets.kind.sharing', hint: 'web.settings.ruleSets.hint.sharing' },
  size: { name: 'web.settings.ruleSets.kind.size', hint: 'web.settings.ruleSets.hint.size' },
}
/** The rules that are a list of names: the box that turns one on, the field, and how a name is written. */
export const LIST_WORDS: Readonly<Record<ListKind, { only: string; names: string; hint: string }>> = {
  models: { only: 'web.settings.ruleSets.form.only.models', names: 'web.settings.ruleSets.form.names.models', hint: 'web.settings.ruleSets.form.namesHint.models' },
  network: { only: 'web.settings.ruleSets.form.only.network', names: 'web.settings.ruleSets.form.names.network', hint: 'web.settings.ruleSets.form.namesHint.network' },
  sources: { only: 'web.settings.ruleSets.form.only.sources', names: 'web.settings.ruleSets.form.names.sources', hint: 'web.settings.ruleSets.form.namesHint.sources' },
  skills: { only: 'web.settings.ruleSets.form.only.skills', names: 'web.settings.ruleSets.form.names.skills', hint: 'web.settings.ruleSets.form.namesHint.skills' },
  plugins: { only: 'web.settings.ruleSets.form.only.plugins', names: 'web.settings.ruleSets.form.names.plugins', hint: 'web.settings.ruleSets.form.namesHint.plugins' },
  givenPlugins: { only: 'web.settings.ruleSets.form.only.givenPlugins', names: 'web.settings.ruleSets.form.names.givenPlugins', hint: 'web.settings.ruleSets.form.namesHint.givenPlugins' },
  secrets: { only: 'web.settings.ruleSets.form.only.secrets', names: 'web.settings.ruleSets.form.names.secrets', hint: 'web.settings.ruleSets.form.namesHint.secrets' },
}
export const MODEL_WORDS_OF_SETS: Readonly<Record<ModelWord, string>> = { recommended: 'web.settings.ruleSets.word.recommended', strong: 'web.settings.ruleSets.word.strong', quick: 'web.settings.ruleSets.word.quick' }
export const APPROVAL_WORDS: Readonly<Record<RuleApproval, string>> = {
  commands: 'web.settings.ruleSets.approval.commands',
  push: 'web.settings.ruleSets.approval.push',
  pull_request: 'web.settings.ruleSets.approval.pullRequest',
  sources: 'web.settings.ruleSets.approval.sources',
  web: 'web.settings.ruleSets.approval.web',
}
export const PLACE_WORDS: Readonly<Record<RulePlace, { one: string; count: string; named: string }>> = {
  repository: { one: 'web.settings.ruleSets.place.repository', count: 'web.settings.ruleSets.places.repository', named: 'web.settings.ruleSets.named.repository' },
  group: { one: 'web.settings.ruleSets.place.group', count: 'web.settings.ruleSets.places.group', named: 'web.settings.ruleSets.named.group' },
  directory: { one: 'web.settings.ruleSets.place.directory', count: 'web.settings.ruleSets.places.directory', named: 'web.settings.ruleSets.named.directory' },
  workspace: { one: 'web.settings.ruleSets.place.workspace', count: 'web.settings.ruleSets.places.workspace', named: 'web.settings.ruleSets.named.workspace' },
  task: { one: 'web.settings.ruleSets.place.task', count: 'web.settings.ruleSets.places.task', named: 'web.settings.ruleSets.named.task' },
  automation: { one: 'web.settings.ruleSets.place.automation', count: 'web.settings.ruleSets.places.automation', named: 'web.settings.ruleSets.named.automation' },
  door: { one: 'web.settings.ruleSets.place.door', count: 'web.settings.ruleSets.places.door', named: 'web.settings.ruleSets.named.door' },
}
export const DOOR_WORDS: Readonly<Record<RuleDoor, string>> = {
  api: 'web.settings.ruleSets.door.api',
  mcp: 'web.settings.ruleSets.door.mcp',
  slack: 'web.settings.ruleSets.door.slack',
  teams: 'web.settings.ruleSets.door.teams',
  comment: 'web.settings.ruleSets.door.comment',
  cli: 'web.settings.ruleSets.door.cli',
  security: 'web.settings.ruleSets.door.security',
  ticket: 'web.settings.ruleSets.door.ticket',
  alert: 'web.settings.ruleSets.door.alert',
  voice: 'web.settings.ruleSets.door.voice',
  address: 'web.settings.ruleSets.door.address',
}
export const PERIOD_WORDS: Readonly<Record<BudgetPeriod, string>> = { day: 'web.settings.ruleSets.budget.day', week: 'web.settings.ruleSets.budget.week', month: 'web.settings.ruleSets.budget.month' }

/** A door is named by its word, everything else by its own name. */
export const placeName = (place: { kind: RulePlace; name: string }, { t }: Pick<Words, 't'>): string =>
  place.kind === 'door' && Object.hasOwn(DOOR_WORDS, place.name) ? t(DOOR_WORDS[place.name as RuleDoor]) : place.name

/** Two patterns that both have to fit are one entry, with a sign between them that nobody can read. */
const readable = (entry: string, { t }: Pick<Words, 't'>) => entry.split(BOTH).reduce((a, b) => t('web.settings.ruleSets.bothPatterns', { a, b }))

/** Up to `most` names, and how many more there are. */
export function namesInWords(names: readonly string[], words: Words, most: number): string {
  const { t, locale } = words
  const shown = names.length > most + 1 ? names.slice(0, most) : names
  const rest = names.length - shown.length
  return formatList([...shown.map((name) => readable(name, words)), ...(rest > 0 ? [t('web.settings.ruleSets.more', { count: rest, number: formatNumber(rest, { locale }) })] : [])], { locale })
}

const MOST = 3
const only = (names: readonly string[] | null | undefined, words: Words, most: number): string =>
  !names ? words.t('web.settings.ruleSets.value.all') : names.length === 0 ? words.t('web.settings.ruleSets.value.none') : words.t('web.settings.ruleSets.value.only', { names: namesInWords(names, words, most) })
const given = (names: readonly string[] | undefined, words: Words, most: number): string => (names?.length ? namesInWords(names, words, most) : words.t('web.settings.ruleSets.value.givenToAll'))
const threads = (most: number | null | undefined, { t, locale }: Words): string => (most === null || most === undefined ? t('web.settings.ruleSets.value.noLimit') : most === 0 ? t('web.settings.ruleSets.value.none') : formatNumber(most, { locale }))
const sizeWords = (size: keyof typeof RESOURCE_CLASS_SIZES, { t }: Words): string => t(SIZE_NAME_KEYS[size])

/** What a set says. `most`: how many names of a list are shown. */
export function setWords(kind: RuleKind, rules: SetRules, words: Words, most = MOST): string {
  const { t, locale, org } = words
  switch (kind) {
    case 'models': {
      const all = rules.models && [...rules.models.words.map((word) => t(MODEL_WORDS_OF_SETS[word])), ...rules.models.names]
      return only(all, words, most)
    }
    case 'mode': return rules.mode ? t(PERMISSION_LEVEL_LABEL_KEYS[rules.mode]) : ''
    case 'approvals': return formatList((rules.approvals ?? []).map((one) => t(APPROVAL_WORDS[one])), { locale })
    case 'network': {
      if (!rules.network) return ''
      const { packages, hosts } = rules.network
      return hosts.length === 0 ? t(packages ? 'web.settings.ruleSets.value.packagesOnly' : 'web.settings.ruleSets.value.gitOnly') : t(packages ? 'web.settings.ruleSets.value.hostsAndPackages' : 'web.settings.ruleSets.value.hostsOnly', { hosts: namesInWords(hosts, words, most) })
    }
    case 'sources': case 'skills': case 'plugins': case 'secrets': return only(rules[kind], words, most)
    case 'givenPlugins': return given(rules.givenPlugins, words, most)
    case 'threadsAtOnce': case 'threadsADay': return threads(rules[kind], words)
    case 'mergeWhenReady': return t('web.settings.ruleSets.value.nobodySwitches')
    case 'sharing': return rules.sharing ? t(REACH_KEYS[rules.sharing], { org }) : ''
    case 'size': return rules.size ? sizeWords(rules.size, words) : ''
  }
}

export function organizationWords(kind: RuleKind, says: OrganizationRules, words: Words, most = MOST): string {
  const { t, org } = words
  switch (kind) {
    case 'models': return says.models === null ? t('web.settings.ruleSets.value.allConnected') : only(says.models, words, most)
    case 'mode': return t(PERMISSION_LEVEL_LABEL_KEYS[says.mode])
    case 'approvals': return t('web.settings.ruleSets.value.asTheMode')
    case 'network': return says.network.hosts.length === 0 ? t('web.settings.ruleSets.value.usual') : t('web.settings.ruleSets.value.usualAnd', { hosts: namesInWords(says.network.hosts, words, most) })
    case 'sources': return says.sources === null ? t('web.settings.ruleSets.value.allConnected') : only(says.sources, words, most)
    case 'skills': case 'secrets': return t('web.settings.ruleSets.value.all')
    case 'plugins': return t('web.settings.ruleSets.value.allAllowed')
    case 'givenPlugins': return given(undefined, words, most)
    case 'threadsAtOnce': case 'threadsADay': return threads(says[kind], words)
    case 'mergeWhenReady': return t('web.settings.ruleSets.value.aPersonSwitches')
    case 'sharing': return t(REACH_KEYS[says.sharing], { org })
    case 'size': return sizeWords(says.size, words)
  }
}

/** What holds somewhere: words for models have become names there, and packages hosts. Null: nobody says anything, so all is allowed. */
export function heldWords(kind: RuleKind, value: unknown, says: OrganizationRules | null, isOnlyOrganization: boolean, words: Words, most = MOST): string {
  const { t } = words
  // The usual addresses are a long list that nobody wants to read
  if (isOnlyOrganization && kind === 'network') return says ? organizationWords(kind, says, words, most) : t('web.settings.ruleSets.value.usual')
  const rules = { [kind]: value ?? undefined } as HeldRules
  switch (kind) {
    case 'network': {
      if (!rules.network) return t('web.settings.ruleSets.value.usual')
      const packages = PACKAGE_HOSTS.every((host) => rules.network!.includes(host))
      return setWords(kind, { network: { packages, hosts: rules.network.filter((host) => !packages || !PACKAGE_HOSTS.includes(host)) } }, words, most)
    }
    case 'models': return rules.models ? only(rules.models, words, most) : t('web.settings.ruleSets.value.allConnected')
    case 'approvals': return rules.approvals?.length ? setWords(kind, { approvals: rules.approvals }, words, most) : t('web.settings.ruleSets.value.asTheMode')
    case 'mergeWhenReady': return t(rules.mergeWhenReady === false ? 'web.settings.ruleSets.value.nobodySwitches' : 'web.settings.ruleSets.value.aPersonSwitches')
    case 'plugins': return rules.plugins ? only(rules.plugins, words, most) : t('web.settings.ruleSets.value.allAllowed')
    case 'givenPlugins': return given(rules.givenPlugins, words, most)
    case 'sources': case 'skills': case 'secrets': return rules[kind] ? only(rules[kind], words, most) : t(kind === 'sources' ? 'web.settings.ruleSets.value.allConnected' : 'web.settings.ruleSets.value.all')
    case 'threadsAtOnce': case 'threadsADay': return threads(rules[kind], words)
    case 'mode': case 'sharing': case 'size': return value ? setWords(kind, rules as SetRules, words, most) : ''
  }
}

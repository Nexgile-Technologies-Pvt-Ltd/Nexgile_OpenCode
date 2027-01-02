/**
 * What a release does that another one does not, in the words of the reader. `describeChanges` (docs/agents/changes.md) says what is
 * different, with a key; `agents.change.<key>` is its name, and a test goes through all keys of `CHANGE_KEYS`.
 */
import { moneyIn } from '@nexgile/agent-spec/values'
import type { Answer } from '../api/client.ts'
import { keyNamed, type TextKey, type Texts } from '../i18n/index.ts'
import { roleName } from '../ui/role-name.ts'
import { visible } from '../ui/outside.ts'
import { durationText } from './duration.ts'
import { limitText } from './one-agent.ts'
import type { Limit } from './words.ts'

export type ReleaseChange = Answer<'releases.changes'>['changes'][number]

export interface ChangeWords {
  /** `Action “Book a refund” › Step “Pay”` */
  where: string
  /** `Limit`, `New: Step “Pay”` */
  what: string
  before: string | null
  after: string | null
}

const PART_THINGS: Readonly<Record<string, string>> = { actions: 'action', agents: 'agent', connections: 'connection', documents: 'document', examples: 'example', facts: 'facts', judges: 'judge', links: 'link', manifest: 'manifest', matches: 'map_match', models: 'model', numbers: 'number', objects: 'object', personas: 'persona', policies: 'policy', python: 'script', javascript: 'script', reads: 'read', rules: 'rule', skillFiles: 'skill_file', skills: 'skill', tables: 'table_file', templates: 'template', tests: 'test', things: 'map_thing', wishes: 'wish', words: 'map_word', workflows: 'workflow' }
/** A thing inside a file, by the key under which its name stands. The rest are fields of something. */
const INSIDE_THINGS: Readonly<Record<string, string>> = { step: 'step', trigger: 'trigger', branch: 'branch', class: 'class', row: 'row', variant: 'variant', form_field: 'form_field', connection: 'connection', model: 'model', statement: 'policy.statement', kept: 'kept', thing: 'thing', fact: 'fact', source: 'thing_part' }

/** While a Runtime is replaced, a newer one can answer an older page: then the key itself stands there. */
const nameOf = ({ t }: Texts, key: string): string => {
  const name = keyNamed(`agents.change.${key}`)
  return name ? t(name) : key
}

const called = (texts: Texts, key: string, name: string | undefined): string => (name ? texts.t('agents.change.called', { thing: nameOf(texts, key), name: visible(name) }) : nameOf(texts, key))

export function changeWords(texts: Texts, change: ReleaseChange): ChangeWords {
  const { t } = texts
  const { key, kind, part, id, title, inside, before, after, words } = change
  const things = [called(texts, PART_THINGS[part] ?? part, title ?? id), ...inside.map((one) => called(texts, INSIDE_THINGS[one.what] ?? 'data.field', one.title ?? one.id))]
  // something that came or went is the last thing itself, and what holds it stands before it
  const isThing = !key.includes('.') || (kind !== 'changed' && inside.length > 0 && ['policy.statement', 'data.field', 'agent.input', 'action.output'].includes(key))
  const what = isThing ? things.pop()! : nameOf(texts, key)
  const said = kind === 'changed' ? what : t(`agents.change.did.${kind}`, { what })
  const isTable = key === 'table_file' && kind === 'changed'
  const shows = !words && (isTable || !(isThing && kind !== 'moved' && kind !== 'renamed'))
  const textOf = (value: unknown): string => (isTable ? rowsText(texts, value) : kind === 'moved' ? standing(texts, isObject(value) ? value : {}) : valueText(texts, value))
  const [was, is] = [before, after].map((value) => (shows && value !== undefined ? textOf(value) : null)) as [string | null, string | null]
  // two values with the same words, such as "x" and a list with nothing but "x": then as they stand in the package
  const isAlike = was !== null && was === is && !isTable
  return { where: things.join(' › '), what: said, before: isAlike ? visible(JSON.stringify(before)) : was, after: isAlike ? visible(JSON.stringify(after)) : is }
}

const NEW_NAMES: Readonly<Record<string, TextKey>> = { action: 'agents.changes.newName.action', agent: 'agents.changes.newName.agent', workflow: 'agents.changes.newName.workflow' }
/** Why nobody can say whether a change is more or less. With another name it is another thing for the Runtime, and a reader has to know what that means. */
export const unclearText = ({ t }: Texts, { key, kind }: Pick<ReleaseChange, 'key' | 'kind'>): string => t((kind === 'renamed' && NEW_NAMES[key]) || 'agents.changes.unclear')

const tagOf = ({ language }: Texts): string => (language === 'en' ? 'en-GB' : 'de-DE')
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** A value as it is in the package, with money, limits, times and people in words. */
export function valueText(texts: Texts, value: unknown): string {
  const { t, language } = texts
  if (value === null || value === undefined || value === '') return t('agents.change.value.nothing')
  if (typeof value === 'boolean') return t(value ? 'agents.change.value.yes' : 'agents.change.value.no')
  if (typeof value === 'number') return new Intl.NumberFormat(tagOf(texts), { maximumFractionDigits: 20 }).format(value)
  if (typeof value === 'string') {
    const duration = durationText(texts, value)
    if (duration !== null) return duration
    if (value.startsWith('role:')) return t('agents.change.value.role', { role: roleName(texts, value.slice('role:'.length)) })
    return visible(value)
  }
  if (Array.isArray(value)) return value.length === 0 ? t('agents.change.value.nothing') : value.map((one) => valueText(texts, one)).join(', ')
  if (!isObject(value)) return String(value)
  const fields = Object.entries(value)
  if (fields.length === 0) return t('agents.change.value.nothing')
  const { amount, currency, max, per } = value
  if (fields.length === 2 && typeof amount === 'string' && typeof currency === 'string') return moneyIn(language, { value: amount, currency })
  if (typeof max !== 'undefined' && typeof per === 'string' && typeof value.for === 'string' && ('sum_of' in value || 'count_of' in value)) {
    const limit = limitText(texts, { per, for: value.for, max: String(max), currency: typeof currency === 'string' ? currency : null } as Limit)
    return typeof value.sum_of === 'string' ? t('agents.change.value.adds', { limit, value: visible(value.sum_of) }) : limit
  }
  return fields.map(([name, one]) => `${visible(name)}: ${isObject(one) ? `(${valueText(texts, one)})` : valueText(texts, one)}`).join(', ')
}

/** How many rows a table from a file has, and how many of them are only on this side. */
function rowsText({ t }: Texts, value: unknown): string {
  const { rows, different } = isObject(value) ? value : {}
  const all = t('agents.change.value.rows', { count: Number(rows) })
  return Number(different) > 0 ? t('agents.change.value.rowsDifferent', { rows: all, different: Number(different) }) : all
}

/** Where a step or a row stands: behind which other one, and inside of what. */
function standing(texts: Texts, value: Record<string, unknown>): string {
  const thing = (one: unknown): string | null => (isObject(one) ? called(texts, INSIDE_THINGS[String(one.what)] ?? 'data.field', String(one.title ?? one.id ?? '')) : null)
  const [behind, inside] = [thing(value.behind), thing(value.in)]
  return [behind === null ? texts.t('agents.change.value.first') : texts.t('agents.change.value.behind', { thing: behind }), ...(inside === null ? [] : [inside])].join(', ')
}

/** Why the Runtime said no to something with a release, in words of the Console: `reason` of the answer (docs/agents/releases.md). */
const REFUSALS = new Set([
  'another_is_active', 'bad_signature', 'breaks_others', 'code_not_allowed', 'digest_differs', 'format_too_new', 'in_use', 'key_expired', 'key_revoked', 'missing_bases', 'missing_connections', 'missing_features', 'missing_labels', 'missing_models', 'missing_packages', 'missing_tools', 'not_a_release', 'package_invalid', 'packages_later', 'release_revoked', 'release_unusable', 'taken_back', 'test_report_missing',
  'tests_not_passed', 'unknown_key', 'used_by_others', 'version_taken',
])
/** These only ask. The person ticks that they know it, and the same once more is done (`isConfirmed`). */
export const ASKS_ONCE_MORE: ReadonlySet<string | null> = new Set(['missing_tools', 'packages_later', 'used_by_others'])
export const refusalText = ({ t }: Texts, reason: string | null): string | null => (reason !== null && REFUSALS.has(reason) ? t(`agents.release.refused.${reason}` as TextKey) : null)

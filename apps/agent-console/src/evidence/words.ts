/** What the page "Evidence" says about an exception and about a change. A name that a newer Runtime sends stands there as it is. */
import type { Answer } from '../api/client.ts'
import { plainWord, type TextKey, type Texts } from '../i18n/index.ts'
import { roleName } from '../people/words.ts'
import { nameInQuotes } from '../settings/words.ts'
import { visible } from '../ui/outside.ts'
import type { Changed, Exception } from './asked.ts'

/** The numbers of the settings file that a rule can ask for, as the record names them. */
const FACTS: Readonly<Record<string, TextKey>> = {
  record_days: 'evidence.fact.record_days', session_hours: 'evidence.fact.session_hours', idle_minutes: 'evidence.fact.idle_minutes', plain_lines: 'evidence.fact.plain_lines', record_copies: 'evidence.fact.record_copies',
  record_stream: 'evidence.fact.record_stream', alerts_on: 'evidence.fact.alerts_on', budgets_on: 'evidence.fact.budgets_on', files_unscanned: 'evidence.fact.files_unscanned', network_limited: 'evidence.fact.network_limited',
  class_rules: 'evidence.fact.class_rules',
}
/** What a check could not look at, in the words that a run has for it. */
const GAPS: Readonly<Record<string, TextKey>> = {
  file: 'runs.content.gap.file', harm_not_checked: 'runs.content.gap.harm_not_checked', outside_check_failed: 'runs.content.gap.outside_check_failed', own_check_failed: 'runs.content.gap.own_check_failed', picture: 'runs.content.gap.picture', too_deep: 'runs.content.gap.too_deep',
}
const named = ({ t }: Pick<Texts, 't'>, names: Readonly<Record<string, TextKey>>, text: string): string =>
  text.split(', ').map((one) => (Object.hasOwn(names, one) ? t(names[one]!) : visible(one))).join(', ')

export function exceptionWords(texts: Texts, { kind, about }: Pick<Exception, 'kind' | 'about'>): string {
  const { t } = texts
  const what = visible(about)
  switch (kind) {
    case 'texts': return t('evidence.exception.texts', { what: named(texts, GAPS, about) })
    case 'approvals': return t('evidence.exception.approvals', { what })
    case 'faults': return t('evidence.exception.faults', { what })
    case 'releases': return t('evidence.exception.releases', { what: visible(about.split(': ')[0]!) })
    case 'settings': return about === '' ? t('evidence.exception.settings.none') : t('evidence.exception.settings', { what: named(texts, FACTS, about) })
    case 'lists': return t('evidence.exception.lists')
    case 'sign_ins': return about === '' ? t('evidence.exception.sign_ins.nobody') : t('evidence.exception.sign_ins', { who: what })
    default: return [plainWord(kind), what].filter(Boolean).join(' ')
  }
}

const LOOKS = ['numbers', 'log', 'runs', 'run', 'conversations', 'conversation'] as const satisfies ReadonlyArray<Answer<'help_doors.looks'>['looks'][number]['what']>
/** `run 0198…`: what somebody of the support looked at, and which one. */
function lookWords({ t }: Texts, more: string): string {
  const [what, about] = more.split(' ')
  const known = LOOKS.find((one) => one === what)
  return known ? [t(`help.look.${known}`), about].filter(Boolean).join(' ') : more
}

export function changeWords(texts: Texts, { kind, about, more }: Pick<Changed, 'kind' | 'about' | 'more'>): string {
  const { t } = texts
  const name = about === null ? t('evidence.gone') : visible(about)
  const plain = more === null ? '' : visible(more)
  const role = more === null ? '' : roleName(texts, more)
  switch (kind) {
    case 'setting': return t('evidence.change.setting', { name: nameInQuotes(texts, about ?? '') })
    case 'settings_file': return more === null ? t('evidence.exception.settings.none') : t('evidence.exception.settings', { what: named(texts, FACTS, more) })
    case 'rules': return t('evidence.change.rules', { number: plain, name })
    case 'rules_ended': return t('evidence.change.rules_ended')
    case 'role_given': return t('evidence.change.role_given', { who: name, role })
    case 'role_taken': return t('evidence.change.role_taken', { who: name, role })
    case 'person_back': return t('evidence.change.person_back', { who: name })
    case 'person_away': return t('evidence.change.person_away', { who: name })
    case 'person_here_again': return t('evidence.change.person_here_again', { who: name })
    case 'key_made': return t('evidence.change.key_made', { name, role })
    case 'key_ended': return t('evidence.change.key_ended', { name })
    case 'secret_given': return t('evidence.change.secret_given', { name })
    case 'secret_removed': return t('evidence.change.secret_removed', { name })
    case 'old_secret_ended': return t('evidence.change.old_secret_ended', { name })
    case 'encryption_key': return t('evidence.change.encryption_key', { name: plain })
    case 'release': return t('evidence.change.release', { name, version: plain })
    case 'help_opened': return t(more === 'texts' ? 'evidence.change.help_opened.texts' : 'evidence.change.help_opened', { name })
    case 'help_refused': return t('evidence.change.help_refused', { name })
    case 'help_ended': return t('evidence.change.help_ended', { name })
    case 'help_looked': return t('evidence.change.help_looked', { name, what: lookWords(texts, plain) })
    default: return [plainWord(kind), about === null ? '' : name, plain].filter(Boolean).join(' ')
  }
}

/** Who did it. */
export function byWords({ t }: Pick<Texts, 't'>, { kind, name }: Changed['by']): string {
  switch (kind) {
    case 'person': return name === null ? t('evidence.gone') : visible(name)
    case 'access_key': return name === null ? t('evidence.gone') : t('evidence.by.access_key', { name: visible(name) })
    case 'studio': return t('evidence.by.studio')
    case 'server': return t('evidence.by.server', { name: visible(name ?? '') })
    case 'program': return t('evidence.by.program')
    default: return name === null ? plainWord(kind) : visible(name)
  }
}

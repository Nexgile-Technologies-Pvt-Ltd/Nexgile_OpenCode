/** What the page of a set says about what was replaced: the kind, and what stands there now. Never a value of before. */
import type { TextKey, Texts } from '../../i18n/index.ts'
import { tagOf } from '../../runs/lengths.ts'
import { visible } from '../../ui/outside.ts'
import type { CaseSet } from './words.ts'

/** What stands now in the place of the values of one kind. */
export function nowText({ t, language }: Texts, { kind, made }: CaseSet['replaced'][number], moved: number | null): string {
  if (kind === 'date' && moved !== null) return t('caseSets.replaced.days', { count: Math.abs(moved), days: Math.abs(moved).toLocaleString(tagOf(language)) })
  if (made.length === 0) return ''
  return t('caseSets.replaced.such', { examples: new Intl.ListFormat(language, { type: 'unit' }).format(made.map(visible)) })
}
/** What the checks of the content do not know as a kind. */
const KINDS: Readonly<Record<string, TextKey>> = { date: 'caseSets.kind.date', id: 'caseSets.kind.id', by_hand: 'caseSets.kind.by_hand', own: 'caseSets.kind.own' }
export const kindOf = ({ t }: Pick<Texts, 't'>, kind: string): string => t(Object.hasOwn(KINDS, kind) ? KINDS[kind]! : (`content.kind.${kind}` as 'content.kind.name'))

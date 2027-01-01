/** Several knowledge bases that are searched as one (KNW-8), in words. The Runtime chooses and counts (`packages/agent-runtime/src/knowledge-bases/group/`). */
import type { Answer } from '../api/client.ts'
import type { TextKey, Texts } from '../i18n/index.ts'
import type { PillTone } from '../ui/Pill.tsx'
import { visible } from '../ui/outside.ts'
import type { AsOne } from './address.ts'
import { scoreText } from './score.ts'
import { wordIn } from './testing.ts'

type T = Pick<Texts, 't' | 'language'>
export type Groups = Answer<'knowledge_groups.list'>
export type BaseInGroups = Groups['bases'][number]
export type SearchedAsOne = Answer<'knowledge_groups.search'>
export type FoundInGroup = SearchedAsOne['parts'][number]
export type BaseAsked = SearchedAsOne['bases'][number]
export type Choosing = Answer<'knowledge_groups.choosing'>
export type MeasuredAsOne = Answer<'knowledge_groups.measured'>
export type MeasurementAsOne = NonNullable<MeasuredAsOne['newest']>
export type QuestionAsOne = Answer<'knowledge_groups.measurement'>['questions'][number]

/** As many are all asked, and nobody chooses. The Runtime has the same number (`group/choose.ts`). */
export const ALL_ASKED = 4

/** One word for a group, the same in whatever order somebody names its bases. As the Runtime has it. */
export const wordOf = (group: AsOne): string => ('label' in group ? `#${group.label}` : `+${[...new Set(group.bases)].toSorted().join('+')}`)
/** The group in the address of a route. */
export const inQuery = (group: AsOne): { label: string } | { bases: string } => ('label' in group ? { label: group.label } : { bases: group.bases.join(',') })
/** The group that such a word names. Null: it names one base. */
export const groupFrom = (word: string): AsOne | null => (word.startsWith('#') ? { label: word.slice(1) } : word.startsWith('+') ? { bases: word.slice(1).split('+') } : null)
export const groupOf = ({ label, bases }: Pick<Groups['groups'][number], 'label' | 'bases'>): AsOne => (label === null ? { bases } : { label })

/** More names than this are counted and not told. */
const MOST_NAMES = 3
/** `Label “service”: 5 bases`, or `Refund rules, Shops and 2 more`. */
export function groupName({ t, language }: T, group: AsOne, bases: ReadonlyArray<Pick<BaseInGroups, 'id' | 'title'>>, count: number | null): string {
  if ('label' in group) return count === null ? t('bases.together.label', { label: group.label }) : t('bases.together.label.count', { label: group.label, count })
  const names = group.bases.map((id) => visible(bases.find((base) => base.id === id)?.title ?? id))
  const shown = names.length <= MOST_NAMES + 1 ? names : [...names.slice(0, MOST_NAMES), t('bases.together.others', { count: names.length - MOST_NAMES })]
  return new Intl.ListFormat(language, { type: 'conjunction' }).format(shown)
}

/** `Refund rules · 0.91`, `Shops · too slow`, `Travel · empty`. */
export function askedText(texts: T, { title, was, score, trouble }: Pick<BaseAsked, 'title' | 'was' | 'score' | 'trouble'>): string {
  const more = trouble !== null ? texts.t(`bases.together.trouble.${trouble}`) : was === 'empty' || was === 'closed' ? texts.t(`bases.together.short.${was}`) : score !== null ? scoreText(texts, score) : null
  return [visible(title), more].filter((one) => one !== null).join(' · ')
}
export const toneOf = ({ was, trouble }: Pick<BaseAsked, 'was' | 'trouble'>): PillTone => (trouble !== null ? 'bad' : was === 'asked' ? 'good' : 'none')

/** Why nobody could say which bases fit, so that all were asked. A newer Runtime can have others. */
const ALL_BECAUSE: Readonly<Record<string, TextKey>> = {
  no_model: 'bases.together.all.noModel', no_price: 'bases.together.all.noModel', no_money: 'bases.together.all.noMoney', kept: 'bases.together.all.kept', away: 'bases.together.all.away', late: 'bases.together.all.late',
}
/** How the bases came to be the ones that were asked, in a sentence. */
export function whyThese({ t }: T, { by, why }: Pick<SearchedAsOne['chosen'], 'by' | 'why'>): string {
  const because = wordIn(ALL_BECAUSE, why, 'bases.together.all.away')
  if (because !== null) return t(because)
  return by === 'all' ? t('bases.together.all', { most: ALL_ASKED }) : t(`bases.together.chosen.${by}`)
}

/** What is to be said of one base, beside its numbers. */
export function saidOf({ t, language }: T, { was, version, isHeld, withoutMeaning, notAsked }: BaseAsked): string[] {
  return [
    was === 'empty' && t('bases.together.empty'),
    was === 'closed' && t('bases.together.closed'),
    was === 'asked' && isHeld && t(version === 0 ? 'bases.together.heldOutside' : 'bases.together.held', { version }),
    withoutMeaning !== null && t('bases.together.onlyWords'),
    notAsked.length > 0 && t('bases.together.notAsked', { sources: new Intl.ListFormat(language, { type: 'conjunction' }).format(notAsked.map(visible)) }),
  ].filter((one) => one !== false)
}

export const ONLY_AS_ONE = ['all', 'not_asked', 'missed'] as const
export type OnlyAsOne = (typeof ONLY_AS_ONE)[number]
export const isOnlyAsOne = (word: string | null): word is OnlyAsOne => (ONLY_AS_ONE as readonly (string | null)[]).includes(word)

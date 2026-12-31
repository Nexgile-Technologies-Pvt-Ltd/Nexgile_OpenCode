/** How the Console says how much an entry of the memory counts today (docs/agents/memory.md, "What an entry is, and how much it weighs"). */
import type { Answer } from '../api/client.ts'
import type { Language, Texts } from '../i18n/index.ts'
import { dateIn } from '../ui/time.ts'

export type Weight = NonNullable<Answer<'memory.entries'>['entries'][number]['weight']>
export const IMPORTANCE = ['low', 'usual', 'high'] as const
export const FADING = ['never', 'year', 'quarter', 'month'] as const

/** `0.80`: two places, so that people compare them in a column. What is there is never shown as nothing. */
export function numberOf(language: Language, value: number): string {
  const text = value.toLocaleString(language, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  return value > 0 && value < 0.005 ? `< ${(0.01).toLocaleString(language)}` : text
}

/** "usual · a year", beside the number. */
export const weightText = ({ t }: Pick<Texts, 't'>, { importance, fades }: Pick<Weight, 'importance' | 'fades'>): string =>
  t('memories.weight.is', { importance: t(`memories.weight.importance.${importance}`), fades: t(`memories.weight.fades.${fades}`) })

/** Why it counts that much, in whole sentences: the two numbers, since when it fades, and who has said so. */
export function whyText({ t, language }: Pick<Texts, 't' | 'language'>, { importance, fades, by, worth, age, since, isRead }: Weight, { isSaid, timeZone }: { /** A program says since when it is so. */ isSaid: boolean; timeZone?: string }): string[] {
  const at = dateIn(language, Date.parse(since), timeZone)
  const from = isRead ? 'read' : isSaid ? 'said' : 'written'
  return [
    t('memories.weight.why', { importance: t(`memories.weight.importance.${importance}`), worth: numberOf(language, worth), age: numberOf(language, age) }),
    fades === 'never' ? t('memories.weight.never') : t(`memories.weight.half.${from}`, { time: t(`memories.weight.time.${fades}`), at }),
    t(`memories.weight.by.${by}`),
  ]
}

import type { ApiError } from '../api/client.ts'
import { keyNamed, type TextKey, type Texts } from '../i18n/index.ts'
import { toldSentence } from '../runs/budget.ts'
import { visible } from '../ui/outside.ts'
import { momentIn } from '../ui/time.ts'

/** Why a message was not taken. The area can have words of its own for whoever wrote it. Null: it has nothing to do with conversations. */
export function refusalWords(texts: Texts, { say, reason, budget }: Pick<ApiError, 'say' | 'reason' | 'budget'>): string | null {
  const { t, language } = texts
  if (say !== null) return visible(say)
  // which budget it is, when there is room again, and what its maker wrote for whoever is held back
  if (budget !== null) return toldSentence(texts, budget, { does: 'unsent', isTheirs: true, moment: (at) => momentIn(language, Date.parse(at)) })
  const key: TextKey | null = reason === null ? null : keyNamed(`chat.refused.${reason}`)
  return key && t(key)
}

/** Why a run failed that is tried again as a whole, in the words of the reader (docs/agents/tries.md). The messages of the Runtime say the same in English. */
import type { Texts } from '../i18n/index.ts'
import { visible } from '../ui/outside.ts'

export interface Failed {
  as: 'away' | 'time_up' | 'refused' | 'unknown' | 'other' | 'canceled'
  /** Where it failed, in the words of the package, or the word of the step. */
  step: string | null
  /** The connection that this step uses. */
  system: string | null
}

/** `bank was away`, `failed at “Book”`: the end of a sentence that begins with a time. */
export function failedWords({ t }: Pick<Texts, 't'>, { as, step, system }: Failed): string {
  const at = step === null ? null : t('runs.quoted', { text: visible(step) })
  switch (as) {
    case 'away': return system === null ? t('tries.why.away') : t('tries.why.away.one', { system: visible(system) })
    case 'canceled': return t('tries.why.canceled')
    default: return at === null ? t(`tries.why.${as}`) : t(`tries.why.${as}.at`, { step: at })
  }
}

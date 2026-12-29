import type { Answer } from '../api/client.ts'
import type { TextKey, Texts } from '../i18n/index.ts'
import type { Shown } from '../state/console.tsx'
import { visible } from '../ui/outside.ts'

export type StudioPage = Answer<'studio.page'>
export type Step = StudioPage['requests'][number]['by']
export interface OnPage {
  area: string
  page: StudioPage
  known: Shown<StudioPage>
}

/** Why the Runtime did not do it, as `error.reason`. */
const REASONS = ['code_invalid', 'studio_off', 'refused', 'studio_away', 'answer_lost', 'not_connected', 'not_every_area', 'not_a_key', 'private_key', 'in_file', 'trusted', 'asked_before', 'name_taken', 'own', 'too_old', 'gone'] as const
type Reason = (typeof REASONS)[number]
/** Null: the page has no words of its own for it. */
export const refusedText = (reason: string | null): TextKey | null => (reason === 'there_is_one' ? 'studio.refused.already' : REASONS.includes(reason as Reason) ? `studio.refused.${reason as Reason}` : null)

export const personName = ({ t }: Texts, { name }: Pick<Step, 'name'>): string => visible(name ?? t('shell.somebody'))

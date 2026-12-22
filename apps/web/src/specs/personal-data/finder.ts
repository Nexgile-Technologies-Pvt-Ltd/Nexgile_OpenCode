/**
 * The finder of personal data in the browser (DSI-6): the same code as the server's, loaded when a text is first looked
 * at, so that a page does not carry it. Nothing leaves the browser for this check.
 */
import type { PersonalDataKind } from '@nexgile/platform-client'

const finder = () => import('@nexgile/shared/personal-data')

/** The text with every value of the kinds hidden. */
export async function hidePersonalData(text: string, kinds: readonly PersonalDataKind[]): Promise<string> {
  return (await finder()).maskPersonalData(text, { kinds }).text
}

/** The kinds and counts in the text. */
export async function findPersonalData(text: string): Promise<Array<{ kind: PersonalDataKind; count: number }>> {
  return (await finder()).findPersonalData(text).map(({ kind, count }) => ({ kind, count }))
}

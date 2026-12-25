/** After a request whose answer got lost: first that nobody knows whether it was done, in the words of the page, and as soon as the page has heard the Runtime, that it was not. */
import type { TextKey } from '../i18n/index.ts'
import { useTexts } from '../state/console.tsx'
import { isHeard, type Lost } from '../state/lost.ts'
import { Notice } from './Notice.tsx'

/** `at`: when the page heard last. The page itself has to see that it was done, and shows this no more then. */
export function NoAnswer({ text, at, lost: { since } }: { text: TextKey; at: number | null; lost: Lost }) {
  const { t } = useTexts()
  return <Notice kind="bad">{t(isHeard(at, since) ? 'shell.notDone' : text)}</Notice>
}

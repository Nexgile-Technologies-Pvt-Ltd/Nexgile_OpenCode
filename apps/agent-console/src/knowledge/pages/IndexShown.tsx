/** An index of the company among the connections: the same words as on the page of its knowledge base, where an administrator changes it. */
import { SettingsShown } from '../../http-services/pages/Settings.tsx'
import type { Held } from '../../http-services/pages/use-edit.tsx'
import { useTexts } from '../../state/console.tsx'
import { shownOf, wordsOf } from '../index-form.ts'

export function IndexShown({ held }: { held: Pick<Held, 'settings' | 'test'> }) {
  const texts = useTexts()
  return <SettingsShown held={{ ...held, settings: shownOf(texts, held.settings) }} words={wordsOf(String(held.settings.store))} />
}

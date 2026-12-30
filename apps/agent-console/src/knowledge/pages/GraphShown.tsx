/** The Neo4j for the facts of a knowledge base among the connections: the same words as on the page of its base, where an administrator changes it. */
import { SettingsShown } from '../../http-services/pages/Settings.tsx'
import type { Held } from '../../http-services/pages/use-edit.tsx'
import { useTexts } from '../../state/console.tsx'
import { GRAPH_WORDS, shownOf } from '../graph-form.ts'

export function GraphShown({ held }: { held: Pick<Held, 'settings' | 'test'> }) {
  const texts = useTexts()
  return <SettingsShown held={{ ...held, settings: shownOf(texts, held.settings) }} words={GRAPH_WORDS} />
}

/**
 * A name in Arabic or Hebrew in a sentence of Studio. A browser lays a number that follows such a name on its other side: "<name>, 3 Jan 2027" reads "3, <name>
 * Jan 2027". i18next hands each finished sentence to this module, which holds the names of those where that happens (`@nexgile/ui/from-right`).
 *
 * Studio only: the specs and the settings hold their names themselves (`apart` in `shell/display.ts`).
 */
import type { PostProcessorModule } from 'i18next'
import { outOfItsPlace, sentenceInPlace } from '@nexgile/ui/from-right'

export const NAMES_IN_PLACE = 'namesInPlace'

/**
 * Texts that Studio saves or sends, and none of them may hold a sign that nobody sees: the message of a version, what it asks its assistant, and the first title
 * of something new or of a copy. A text for a version has `message` in its key, at the end or as a part of its own, and every other one stands here. Each browser
 * test fails when such a sign goes to the server (`requestGuard` in `e2e/support/guards.ts`).
 */
const SAVED = new RegExp(`\\.message(?:[.A-Z]|$)|^studio\\.(?:${[
  'assistant\\.draft\\.writeAgainText', 'facts\\.draft\\.words', 'judges\\.ready\\.copyTitle', 'map\\.questions\\.(?:asking\\.made|found\\.headAbout)', 'ownTables\\.made\\.',
  'project\\.copy\\.name', 'rounds\\.keep\\.first',
].join('|')})`)

/** Whether the text of this key is for the eyes only. */
export const isForEyes = (key: string): boolean => key.startsWith('studio.') && !SAVED.test(key)

export const namesInPlace: PostProcessorModule = {
  type: 'postProcessor',
  name: NAMES_IN_PLACE,
  process: (sentence: unknown, key: string | string[], values: object) => {
    // what `returnObjects` gives is no sentence
    if (typeof sentence !== 'string' || !String(key).startsWith('studio.')) return sentence as string
    return isForEyes(String(key)) ? sentenceInPlace(sentence, Object.values(values)) : outOfItsPlace(sentence)
  },
}

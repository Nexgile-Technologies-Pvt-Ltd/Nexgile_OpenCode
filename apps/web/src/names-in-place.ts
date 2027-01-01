/**
 * A name in Arabic or Hebrew in a sentence of Studio or of Specs. A browser lays a number that follows such a name on its other side: "<name>, 3 Jan 2027" reads
 * "3, <name> Jan 2027". i18next hands each finished sentence to this module, which holds the names of those where that happens (`@nexgile/ui/from-right`).
 *
 * The settings, and a line that is put together of several parts, hold their names themselves (`apart` in `shell/display.ts`).
 */
import type { PostProcessorModule } from 'i18next'
import { outOfItsPlace, sentenceInPlace } from '@nexgile/ui/from-right'

export const NAMES_IN_PLACE = 'namesInPlace'

/** The areas whose sentences come here. */
const AREAS = /^(?:studio|specs)\./
/**
 * Texts that are saved or sent, and none of them may hold a sign that nobody sees. In Studio the message of a version, what it asks its assistant, and the first
 * title of something new or of a copy: a text for a version has `message` in its key, at the end or as a part of its own, and every other one stands here. In
 * Specs what a button writes into a field, such as the title of a point or the name of a copy. What it asks the agent comes out of its place in the chat
 * (`specs/agent/chat/store.ts`), and what goes into the clipboard there (`specs/components/copy-text.ts`). Each browser test fails when such a sign goes to the
 * server (`requestGuard` in `e2e/support/guards.ts`).
 */
const SAVED = new RegExp(`^studio\\b.*\\.message(?:[.A-Z]|$)|^studio\\.(?:${[
  'assistant\\.draft\\.writeAgainText', 'facts\\.draft\\.words', 'judges\\.ready\\.copyTitle', 'map\\.questions\\.(?:asking\\.made|found\\.headAbout)', 'ownTables\\.made\\.',
  'project\\.copy\\.name', 'rounds\\.keep\\.first',
].join('|')})|^specs\\.(?:${[
  'cases\\.answer\\.draft', 'contents\\.setUp\\.repositoryFor', 'differences\\.answers\\.askDraft', 'drawings\\.versions\\.backNote', 'openPoints\\.(?:alike\\.reasonAs|rule\\.addTitle)',
  'plan\\.build\\.requestText', 'project\\.copy\\.defaultName', 'security\\.workItem\\.title', 'topics\\.point\\.note', 'upgrades\\.plan\\.runName',
].join('|')})$`)

/** Whether the text of this key is for the eyes only. */
export const isForEyes = (key: string): boolean => AREAS.test(key) && !SAVED.test(key)

export const namesInPlace: PostProcessorModule = {
  type: 'postProcessor',
  name: NAMES_IN_PLACE,
  process: (sentence: unknown, key: string | string[], values: object) => {
    // what `returnObjects` gives is no sentence
    if (typeof sentence !== 'string' || !AREAS.test(String(key))) return sentence as string
    return isForEyes(String(key)) ? sentenceInPlace(sentence, Object.values(values)) : outOfItsPlace(sentence)
  },
}

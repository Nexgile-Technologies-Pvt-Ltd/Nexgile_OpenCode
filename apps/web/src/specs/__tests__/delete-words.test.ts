/**
 * #1865 "somebody takes back what they just did": whoever is asked "Delete …?" reads before the press whether it can be taken back. A
 * question about deleting something says so in its own words or in those beside it: "This cannot be undone", or how to have it back.
 */
import { describe, expect, test } from 'bun:test'
import en from '../../../../../packages/shared/src/i18n/locales/en.json'

const WORDS: Record<string, string> = en
const SAYS = /undo|undone|restor|brings? (it|them) back|(get|have) (it|them) back|30 days|for good|is lost|again later|Nothing in it is deleted/i

/** What is asked together: the keys of one place whose last part begins alike ("deleteTitle", "deleteText"), or those of a group "….delete". */
function groups(): Map<string, string[]> {
  const out = new Map<string, string[]>()
  for (const [key, words] of Object.entries(WORDS)) {
    if (!key.startsWith('specs.') || !/delet|remov/i.test(key)) continue
    const at = key.lastIndexOf('.')
    const place = key.slice(0, at)
    const isGroup = /(delete|remove|removal)$/i.test(place)
    const name = isGroup ? place : `${place}#${/^(delete|remove)/i.exec(key.slice(at + 1))?.[1] ?? ''}`
    out.set(name, [...(out.get(name) ?? []), words])
  }
  return out
}

/** Asked elsewhere, each with why it needs no such words. */
const ELSEWHERE: Record<string, string> = {
  'specs.agent.chat.confirm#delete': 'the sentence of each kind of thing is in confirm.deleteWhat',
  'specs.knowledge.folders#delete': 'only an empty folder can be deleted',
}

describe('what a question about deleting says', () => {
  test('whether it can be taken back', () => {
    const silent = [...groups()].filter(([name, all]) => !(name in ELSEWHERE) && all.some((words) => /^Delete\b.*\?/.test(words)) && !all.some((words) => SAYS.test(words))).map(([name]) => name)
    expect(silent).toEqual([])
  })
})

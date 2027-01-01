/** A document with a break between two sections: what is deleted on both sides of it comes back on its own side (ACT-9, #2143). */
import { expect, test } from 'bun:test'
import type { JsonObject } from '../../../json.ts'
import { putBlocks } from '../docs/blocks.ts'
import { Draft } from '../docs/edit.ts'
import type { Seen } from '../docs/engine.ts'
import { Marks } from '../docs/marks.ts'
import { docOf } from '../docs/model.ts'
import { type Step, takeAway } from '../docs/text.ts'

/** Each word is a paragraph. `|`: a new section begins, which takes one place of its own. */
function documentOf(words: readonly string[]) {
  let at = 0
  const content = words.map((word): JsonObject => {
    const [startIndex, endIndex] = [at, (at += word === '|' ? 1 : word.length + 1)]
    return { startIndex, endIndex, ...(word === '|' ? { sectionBreak: {} } : { paragraph: { elements: [{ startIndex, endIndex, textRun: { content: `${word}\n`, textStyle: {} } }], paragraphStyle: {} } }) }
  })
  const doc = docOf({ documentId: 'd', revisionId: 'r', tabs: [{ tabProperties: { tabId: 't.0', title: 'Tab' }, documentTab: { body: { content }, lists: {}, documentStyle: {} } }] })
  return { doc, marks: new Marks(doc) }
}
const deletions = (requests: readonly unknown[]): number[][] => requests.flatMap((one) => { const { deleteContentRange: gone } = one as Record<string, any>; return gone ? [[gone.range.startIndex, gone.range.endIndex]] : [] })
const insertions = (requests: readonly unknown[]): Array<[number, string]> => requests.flatMap((one) => { const { insertText: put } = one as Record<string, any>; return put ? [[put.location.index, put.text] as [number, string]] : [] })

test.each([
  // "Aa|" and "Dd" stay: the line before the break takes over its end, the one behind it goes whole
  [['|', 'Aa', 'Bb', '|', 'Cc', 'Dd'], ['Bb', 'Cc'], [[8, 11], [3, 6]], ['|', 'Aa', '|', 'Dd'], [[5, 'Cc\n'], [3, '\nBb']]],
  // nothing stands before the break any more, so Google keeps an empty line there, and that one is used again
  [['|', 'Bb', '|', 'Cc', 'Dd'], ['Bb', 'Cc'], [[5, 8], [1, 3]], ['|', '', '|', 'Dd'], [[3, 'Cc\n'], [1, 'Bb']]],
  // both sides are empty
  [['|', 'Bb', '|', 'Cc'], ['Bb', 'Cc'], [[5, 7], [1, 3]], ['|', '', '|', ''], [[3, 'Cc'], [1, 'Bb']]],
])('%p without %p', (words, gone, taken, left, put) => {
  const { doc, marks } = documentOf(words as string[])
  const spots = (gone as string[]).map((word) => marks.spot(doc.tabs[0]!.body.blocks.find((block) => block.kind === 'paragraph' && block.pieces[0]!.text.startsWith(word))!)!)
  const { requests, output } = takeAway({ doc, find: (mark: string) => marks.find(mark) } as unknown as Seen, spots)
  expect(deletions(requests)).toEqual(taken as number[][])
  const now = documentOf(left as string[])
  const draft = new Draft()
  for (const step of JSON.parse((output.before as { steps: string }).steps) as Array<Extract<Step, { do: 'put' }>>) putBlocks(draft, { beside: now.marks.find(step.beside), side: step.side, line: step.line === true }, step.blocks)
  expect(insertions(draft.finish())).toEqual(put as Array<[number, string]>)
})

/** Documents at the made-up Google: what is in them, seen past our own functions, and whether anything else has changed. */
import { expect } from 'bun:test'
import type { JsonObject } from '../../../../contracts/index.ts'
import { googleWorld, MIA } from './google-world.ts'

/** Without the places, which move, and without the numbers that Google gives out anew. */
function bare(value: any, lists: Record<string, any>): any {
  if (Array.isArray(value)) return value.map((one) => bare(one, lists))
  if (value === null || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value).filter(([name]) => !['startIndex', 'endIndex', 'headingId'].includes(name)).map(([name, one]) => {
    // a list is what it looks like
    if (name === 'listId') return ['list', kindOf(lists[one as string])]
    if (name === 'inlineObjectId') return [name, 'a picture']
    if (name === 'footnoteId') return [name, 'a note']
    return [name, bare(one, lists)]
  }))
}
const kindOf = (list: any): string => { const [first] = list?.listProperties?.nestingLevels ?? []; return `${first?.glyphType ?? ''}${first?.glyphSymbol ?? ''}` }
/** Every block of every part of every tab, as one line each. */
export function linesOf(raw: any): string[] {
  const tabs = (all: any[]): any[] => all.flatMap((tab) => [tab, ...tabs(tab.childTabs ?? [])])
  return tabs(raw.tabs).flatMap(({ documentTab: tab, tabProperties }: any) => {
    const lines = (name: string, content: any[]) => content.map((block) => `${tabProperties.tabId} ${name} ${JSON.stringify(bare(block, tab.lists ?? {}))}`)
    return [...lines('text', tab.body.content), ...['headers', 'footers', 'footnotes'].flatMap((kind) => Object.values(tab[kind] ?? {}).flatMap(({ content }: any) => lines(kind, content))),
      // the names of places, but not the ones that our own changes leave behind for two days
      ...Object.keys(tab.namedRanges ?? {}).filter((name) => !name.startsWith('nexgile_call ')).map((name) => `${tabProperties.tabId} name ${name}`).sort()]
  })
}

export function docsWorld(...how: Parameters<typeof googleWorld>) {
  const w = googleWorld(...how)
  const raw = async (document: string): Promise<any> => {
    const { status, body } = await w.google.call(await w.google.asService(MIA, 'drive'), 'GET', `docs.googleapis.com/v1/documents/${document}?includeTabsContent=true&commentsViewMode=COMMENTS_VIEW_MODE_DEFAULT_FOR_CURRENT_ACCESS`)
    if (status !== 200) throw new Error(JSON.stringify(body))
    return body
  }
  const read = (document: string, more: JsonObject = {}): Promise<any> => w.out('read-document', { document, ...more })
  return Object.assign(w, {
    raw, read,
    /** A document that a person has written. */
    document: async (text: string, more: JsonObject = {}): Promise<string> => (await w.tell('file', { in: 'mia', name: 'Contract', type: 'document', text, ...more })).id,
    /** One of Mia's in which Eddie writes too. */
    async shared(text: string): Promise<string> {
      const id = (await w.tell('file', { in: 'mia', name: 'Contract', type: 'document', text })).id
      await w.tell('share_file', { file: id, with: 'eddie', role: 'writer' })
      return id
    },
    /** Its text as Markdown, as our own function reads it. */
    text: async (document: string, more: JsonObject = {}): Promise<string> => (await read(document, { marks: false, ...more })).text,
    /** The mark of the block that begins with these words. */
    async mark(document: string, words: string): Promise<string> {
      const line = String((await read(document)).text).split('\n').find((one) => one.replace(/^\S+\] /, '').replace(/^(?:[|#>*\s-]|\d+\.|\[.\])*/, '').startsWith(words))
      if (!line) throw new Error(`There is no "${words}".`)
      return /^\[([^\]]+)\]/.exec(line)![1]!
    },
    /** The mark of its first table, and of the others. */
    table: async (document: string, nth = 0): Promise<string> => [...String((await read(document)).text).matchAll(/^\[([^\]]+)\] \[\[table/gm)][nth]![1]!,
    /**
     * Does one change, and looks that all other blocks are as they were, letter by letter and look by look. Then it is taken back, and everything is as
     * before. `isChanged`: how many blocks may go, come or be another one.
     */
    async change(action: string, document: string, input: JsonObject, { blocks = 1, isBack = true }: { blocks?: number; isBack?: boolean } = {}): Promise<any> {
      const before = linesOf(await raw(document))
      const output = await w.out(action, { document, ...input })
      const after = linesOf(await raw(document))
      expect(different(before, after)).toBeLessThanOrEqual(blocks)
      expect(after).not.toEqual(before)
      if (isBack) {
        expect({ before: Object.keys(output.before) }).toEqual({ before: ['steps'] })
        const shown = await read(document)
        const { emptyLines = 0 } = await w.out('put-text-back', { document, before: output.before })
        const back = linesOf(await raw(document))
        if (emptyLines > 0) {
          // below a list and above a table Google keeps an empty line, and the answer says so. Nothing else is another one
          expect([emptyLines, back.length - before.length, different(before, back)]).toEqual([1, 1, 1])
          return output
        }
        expect(back).toEqual(before)
        // and once more, for whoever looks at it afterwards
        await w.done(action, { document, ...input })
        expect(linesOf(await raw(document))).toEqual(after)
        // a picture that is put in once more has another number
        const words = ({ text }: any) => text.replace(/\[\[picture #\w+/g, '[[picture')
        expect(words(await read(document))).toBe(words(shown))
      }
      return output
    },
  })
}
/** How many lines are not in both, in their order. */
function different(before: string[], after: string[]): number {
  let from = 0
  while (from < before.length && before[from] === after[from]) from++
  let back = 0
  while (back < Math.min(before.length, after.length) - from && before.at(-1 - back) === after.at(-1 - back)) back++
  return Math.max(before.length, after.length) - from - back
}

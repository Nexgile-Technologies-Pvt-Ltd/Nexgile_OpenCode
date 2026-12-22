/**
 * The Word file that is sent to a reviewer in the tests of SGN-3.3: made from a Markdown text as the service makes one.
 * `bun returned-files.ts sent.docx` writes the one of `fixtures/returned/checkout.md`, for `libreoffice.py`.
 */
import { join } from 'node:path'
import { acceptedTree, documentTree, parseSpecMarkdown, type SpecDocumentKind } from '@nexgile/spec-editor'
import { fileWords, translator } from '../../specs/doc-files/words.ts'
import type { DocFileComment } from '../content.ts'
import { makeWord } from '../word.ts'

export const CHECKOUT_ID = '01a2273d-97a2-7000-9e62-918f72541c90'
export const RETURNED_FIXTURES = join(import.meta.dir, 'fixtures/returned')
export const checkout = (): Promise<string> => Bun.file(join(RETURNED_FIXTURES, 'checkout.md')).text()

export interface SentDocument {
  markdown: string
  id?: string
  revision?: number
  kind?: SpecDocumentKind
  title?: string
  comments?: DocFileComment[]
}

export async function sentFile(...documents: SentDocument[]): Promise<Uint8Array> {
  const items = documents.map((d, i) => ({
    id: d.id ?? (i === 0 ? CHECKOUT_ID : `${CHECKOUT_ID.slice(0, -2)}${(i + 0x90).toString(16)}`),
    group: null,
    title: d.title ?? 'Design',
    revision: d.revision ?? 3,
    line: null,
    blocks: async () => acceptedTree(documentTree(parseSpecMarkdown(d.markdown, d.kind ?? 'design').doc)),
    parts: async () => ({ comments: d.comments ?? [], changes: null, pictures: new Map(), diagrams: new Map(), links: {}, videos: new Set<string>() }),
  }))
  const head = { title: 'Checkout: Design', subtitles: ['Shop', 'Version 3'], version: 'Version 3', state: '', project: 'Shop', date: '22 December 2026', label: null, language: 'en-US', words: fileWords(translator()), appendices: [] }
  return (await makeWord(head, items, null)).bytes
}

/** The comment that `checkout.md`'s file has: on its paragraph about the ways to pay. */
export const OWN_COMMENT: DocFileComment = {
  place: 3,
  from: 28,
  to: 57,
  entries: [
    { author: 'Olivia Owner', at: '2026-12-20T14:05:37.000Z', when: '20 December 2026', text: 'Cards only, for now?' },
    { author: 'Eddie Editor', at: '2026-12-20T15:10:12.000Z', when: '20 December 2026', text: 'Let us ask them.' },
  ],
}

if (import.meta.main) await Bun.write(process.argv[2]!, await sentFile({ markdown: await checkout(), comments: [OWN_COMMENT] }))

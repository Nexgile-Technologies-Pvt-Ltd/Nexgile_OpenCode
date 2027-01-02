/**
 * Makes a PDF (SGN-3) with Typst, compiled to WebAssembly (`@myriaddreamin/typst-ts-web-compiler`, Apache-2.0): a
 * typesetter that writes tagged PDF, needs no browser and no program of the machine, and reads only what it is given
 * here. `docs/specs/word-and-pdf.md` says why it was chosen.
 *
 * What a file has: a title, a language, bookmarks, the contents with links and page numbers, the documents
 * (`pdf-body.ts`), the approvals and sources, and the comments with links to and from the words they are about. The same
 * job makes the same bytes twice: no time and no chance is in it.
 */
import { createRequire } from 'node:module'
import type { TreeBlock } from '@nexgile/spec-editor'
import init, { get_font_info, TypstCompilerBuilder } from '@myriaddreamin/typst-ts-web-compiler'
import type { DocFileHead } from './content.ts'
import { fontBytes, NoFont, PDF_FONTS } from './fonts.ts'
import { appendixHeadings, headingsOf, levelShift, textOfTree, type FileItem } from './items.ts'
import { levelUnderTitle, onePageOf, onOnePage, underTitle } from './one-page.ts'
import { A4, LETTER } from './page-layout.ts'
import { PdfBody } from './pdf-body.ts'
import { finishPdf, pagesOf } from './pdf-finish.ts'
import { builtInEdges, INK, lookSource, type PdfLook } from './pdf-look.ts'
import { lookOfTemplate } from './pdf-template.ts'
import { eastAsianLanguage, isRightToLeft } from './scripts.ts'
import { block, str } from './typst.ts'

export interface PdfResult {
  bytes: Uint8Array
  headings: number
  comments: number
}

const require = createRequire(import.meta.url)
let ready: ReturnType<typeof withFonts> | null = null

/** Typst with the fonts, and which characters they have: reading them takes longer than a short file, so they are read once. */
async function typst() {
  const made = await (ready ??= withFonts())
  made.compiler.reset_shadow()
  return made
}

async function withFonts() {
  await init({ module_or_path: await Bun.file(require.resolve('@myriaddreamin/typst-ts-web-compiler/wasm')).bytes() })
  const builder = new TypstCompilerBuilder()
  // no files but the ones added below, and no packages from the network
  builder.set_dummy_access_model()
  const fonts = new Uint8Array(0x110000)
  for (const font of PDF_FONTS) {
    const bytes = await fontBytes(font)
    let at = 0
    let has = false
    for (const run of (get_font_info(bytes) as { info: { coverage: number[] }[] }).info[0]!.coverage) {
      if (has) fonts.fill(1, at, at + run)
      at += run
      has = !has
    }
    await builder.add_raw_font(bytes)
  }
  return { compiler: await builder.build(), fonts }
}

/** The source with what no font has left out: signs become `□`, and a letter ends it. */
function shown(source: string, fonts: Uint8Array): string {
  // the usual text needs no look at each character
  if (/^[\n\t\u0020-\u007e\u00a0-\u024f]*$/.test(source)) return source
  return source.replace(/[^\n\t\u0020-\u007e]/gu, (char) => {
    if (fonts[char.codePointAt(0)!]) return char
    if (/\p{L}/u.test(char)) throw new NoFont()
    return /[\p{Default_Ignorable_Code_Point}\p{M}]/u.test(char) ? '' : '□'
  })
}

let turn: Promise<unknown> = Promise.resolve()
/** One file at a time, because they are made with the same compiler. */
export function makePdf(head: DocFileHead, items: readonly FileItem[], template: Uint8Array | null = null): Promise<PdfResult> {
  const made = turn.then(() => madePdf(head, items, template))
  turn = made.catch(() => null)
  return made
}

async function madePdf(head: DocFileHead, items: readonly FileItem[], template: Uint8Array | null): Promise<PdfResult> {
  const { compiler, fonts } = await typst()
  const pictures = new Map<string, string>()
  const picture = (bytes: Uint8Array, extension: 'png' | 'jpeg') => {
    const hash = Bun.hash(bytes).toString(36)
    let name = pictures.get(hash)
    if (!name) {
      name = `/picture${pictures.size + 1}.${extension === 'jpeg' ? 'jpg' : 'png'}`
      pictures.set(hash, name)
      compiler.map_shadow(name, bytes)
    }
    return name
  }
  const paper = head.paper === 'letter' ? LETTER : A4
  const look: PdfLook = template ? await lookOfTemplate(head, template, picture) : { page: head.isOnePage ? onePageOf(paper, head.paper) : paper, ink: INK, headingColour: INK, ...builtInEdges(head) }
  const hasContents = head.hasContents !== false && !head.isOnePage
  const body = new PdfBody({
    words: head.words,
    page: look.page,
    documents: new Map(items.map((item, i) => [item.id, i + 1])),
    language: head.language,
    picture,
    goesOn: !hasContents,
    withoutTitle: head.isOnePage === true,
  })
  const add = (path: string, code: string) => compiler.add_source(path, shown(code, fonts))
  const start = '#import "/look.typ": *\n'

  const shift = levelShift(items)
  const files: string[] = []
  let headings = appendixHeadings(head).length
  let eastAsian: ReturnType<typeof eastAsianLanguage> = null
  for (const [i, item] of items.entries()) {
    const blocks: readonly TreeBlock[] = head.isOnePage ? underTitle(head, await item.blocks()) : await item.blocks()
    const levels = head.isOnePage ? levelUnderTitle(blocks) : shift
    headings += headingsOf(item, blocks, levels).length
    // kana anywhere in the file make its titles Japanese too
    if (eastAsian !== 'ja') eastAsian = eastAsianLanguage(textOfTree(blocks)) ?? eastAsian
    files.push(`/document${i + 1}.typ`)
    add(files.at(-1)!, `${start}#{\n${body.write(item, i + 1, levels, blocks, await item.parts(blocks))}\n}\n`)
  }
  add('/end.typ', `${start}#{\n${[...head.appendices.map((a) => body.appendix(a)), body.notes()].join('\n')}\n}\n`)

  eastAsian ??= eastAsianLanguage([head.title, ...head.subtitles, head.project].join(' '))

  const [language, region] = head.language.split('-') as [string, string?]
  const line = (text: string, content: string) => (isRightToLeft(text) ? `to-left(${str(language)}, ${content})` : content)
  const authors = body.suggestionAuthors
  add(
    '/main.typ',
    `${start}#show: body => look(${[str(head.title), str(language), region ? str(region) : 'none', ['ar', 'he'].includes(language) ? 'rtl' : 'ltr', 'body'].join(', ')})\n#{\n${[
      line(head.title, 'title()'),
      ...head.subtitles.map((text) => line(text, `under-title(${str(text)})`)),
      ...(head.banner
        ? [
            line(head.banner.text, `par[#text(${str(`${head.banner.text} `)})#out(${str(head.banner.link.href)}, ${str(head.banner.link.text)})]`),
            ...(head.banner.notice === null ? [] : [line(head.banner.notice, `par(strong(${str(head.banner.notice)}))`)]),
          ]
        : []),
      ...(authors.length > 0 ? [`par(${block([`small(${str(`${head.words.suggestions} `)})`, `added(${str(head.words.suggestionAdded)})`, '" · "', `gone(${str(head.words.suggestionGone)})`, `small(${str(` · ${authors.join(', ')}`)})`])})`] : []),
      ...(headings > 0 && hasContents ? [`outline(title: ${str(head.words.contents)}, indent: 11pt)`] : []),
      ...files.map((file) => `include ${str(file)}`),
      'include "/end.typ"',
    ].join('\n')}\n}\n`,
  )
  const compiled = (scale: number | null): Uint8Array => {
    add('/look.typ', lookSource({ ...look, onePageScale: scale }, eastAsian))
    const made = compiler.compile('/main.typ', undefined, 'pdf', 3) as { result?: Uint8Array; diagnostics?: unknown[] }
    if (!made.result) throw new Error(`Typst made no file: ${JSON.stringify(made.diagnostics?.[0] ?? made)}`)
    return made.result
  }
  const made = head.isOnePage
    ? await onOnePage(async (scale) => {
        const file = compiled(scale)
        return { pages: pagesOf(file), file }
      })
    : compiled(null)
  const bytes = finishPdf(made, {
    title: head.title,
    subject: head.project,
    language: head.language,
    custom: Object.fromEntries(items.map((item, i) => [`nexgile.document.${i + 1}`, `${item.id} revision=${item.revision}`])),
  })
  return { bytes, headings, comments: body.commentCount }
}

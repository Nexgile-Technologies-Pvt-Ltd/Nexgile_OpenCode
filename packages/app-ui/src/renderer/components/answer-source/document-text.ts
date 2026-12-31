/**
 * The document a statement of an answer comes from, as the panel beside the chat shows it: a PDF as its pages, everything
 * else as its text. An Office file is converted as for its preview, and only the text of that page is taken, never its HTML.
 */
import type { Message } from '@nexgile/core/types'
import { classifyDeliverable, classifyFile, fileNameOfPath, findPassage } from '@nexgile/ui'
import type { PdfMark, PdfMarkStretch } from '@nexgile/ui/pdf/inline-preview'
import { textOfHtml } from './html-text'

export type DocumentKind = 'pdf' | 'office' | 'html' | 'text'

/** Null for a file whose words the app cannot look through: a picture, a model, a sound, an archive. */
export function documentKind(path: string): DocumentKind | null {
  const kind = classifyDeliverable(path)
  if (kind === 'pdf' || kind === 'office' || kind === 'html') return kind
  const { type } = classifyFile(path)
  return type && type !== 'image' && type !== 'model' ? 'text' : null
}

/** The newest file of that name the person sent in the chat: agents know its name better than where it is stored. */
export function attachedDocument(messages: readonly Pick<Message, 'attachments'>[], path: string): string | null {
  const name = fileNameOfPath(path)
  return messages.flatMap(message => message.attachments ?? []).findLast(file => file.name === name || fileNameOfPath(file.storedPath) === name)?.storedPath ?? null
}

export type SourceDocument = { kind: 'pdf'; data: Uint8Array } | { kind: 'text'; text: string }

type Files = Pick<typeof window.electronAPI, 'readFile' | 'readFileBinary' | 'previewOfficeFile'>

export async function loadSourceDocument(path: string, files: Files): Promise<SourceDocument> {
  const kind = documentKind(path)
  if (kind === 'pdf') return { kind: 'pdf', data: await files.readFileBinary(path) }
  if (kind === 'office') {
    const page = await files.previewOfficeFile(path)
    if (!page.ok) throw new Error(page.message)
    return { kind: 'text', text: textOfHtml(page.html) }
  }
  const text = await files.readFile(path)
  return { kind: 'text', text: kind === 'html' ? textOfHtml(text) : text }
}

/** Looks for the words of a quote in the pieces of text that pdf.js reads from a page. `isScan`: no page had any. */
export function pdfPassage(quote: string): PdfMark & { isScan(): boolean } {
  let hasWords = false
  return {
    from: null,
    to: null,
    isScan: () => !hasWords,
    find(pieces) {
      hasWords ||= pieces.some(piece => piece.trim() !== '')
      const starts: number[] = []
      let text = ''
      for (const piece of pieces) {
        starts.push(text.length)
        // Two pieces are two words, or two lines
        text += `${piece}\n`
      }
      const placeOf = (at: number) => {
        const piece = starts.findLastIndex(start => start <= at)
        return { piece, at: at - starts[piece]! }
      }
      const [first, ...more] = (findPassage(text, quote) ?? []).map(({ start, end }): PdfMarkStretch => {
        const last = placeOf(end - 1)
        return { start: placeOf(start), end: { piece: last.piece, at: last.at + 1 } }
      })
      return first ? { ...first, more } : null
    },
  }
}

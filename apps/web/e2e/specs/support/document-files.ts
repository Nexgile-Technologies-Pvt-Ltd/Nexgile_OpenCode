/** Downloads of Word files and PDFs in the browser tests (SGN-3, RPL-1): waits for one, and reads what it says. */
import { readFileSync } from 'node:fs'
import type { Download, Page } from '@playwright/test'
import { strFromU8, unzipSync } from 'fflate'
import { pdfFile } from '../../../../platform-api/src/doc-files/__tests__/pdf-files.ts'
import { expect } from './specs-fixtures.ts'

/** What a downloaded Word file says: every part, and the text of the document. */
function wordFile(path: string) {
  const parts = unzipSync(readFileSync(path))
  const xml = (name: string) => (parts[name] ? strFromU8(parts[name]) : '')
  const words = (markup: string) => markup.replace(/<w:(?:instrText|delText)\b[^>]*>[^<]*<\/w:(?:instrText|delText)>/g, '').replace(/<\/w:p>/g, '\n').replace(/<[^>]+>/g, '')
  const names = Object.keys(parts)
  const edges = names.filter(name => /header|footer/.test(name)).map(name => words(xml(name))).join('')
  return { names, xml, text: words(xml('word/document.xml')), comments: words(xml('word/comments.xml')), edges }
}

export async function saved(page: Page, act: () => Promise<void>) {
  const download = page.waitForEvent('download', { timeout: 60_000 })
  await act()
  const done: Download = await download
  expect(await done.failure()).toBeNull()
  return { name: done.suggestedFilename(), path: (await done.path())! }
}

export async function savedWord(page: Page, act: () => Promise<void>) {
  const { name, path } = await saved(page, act)
  return { name, ...wordFile(path) }
}

export async function savedPdf(page: Page, act: () => Promise<void>) {
  const { name, path } = await saved(page, act)
  const { pages, stored, bookmarks } = await pdfFile(readFileSync(path))
  return { name, pages: pages.map(p => p.text.replace(/\s+/g, ' ')), bookmarks, stored }
}

/** Downloads of Word files, PDFs and JSON files in the browser tests (SGN-3, RPL-1, OLD-7): waits for one, and reads what it says. */
import { readFileSync } from 'node:fs'
import type { Download, Locator, Page } from '@playwright/test'
import { strFromU8, unzipSync } from 'fflate'
import { savedAt } from '../../support/downloads'
import { savedAt } from '../../support/downloads.ts'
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
  return { name: done.suggestedFilename(), path: await savedAt(done) }
}

/**
 * A file of plain text, Markdown or JSON that `act` saves. Playwright's WebKit shows such a file in the tab even when it is sent as an
 * attachment (Safari saves it): there the answer that came into the tab has to say that it is one, and the page comes back afterwards.
 */
export async function savedText(page: Page, act: () => Promise<void>): Promise<{ name: string; bytes: Uint8Array }> {
  if (page.context().browser()?.browserType().name() !== 'webkit') {
    const { name, path } = await saved(page, act)
    return { name, bytes: new Uint8Array(readFileSync(path)) }
  }
  const opened = page.waitForResponse(r => r.request().isNavigationRequest() && r.request().frame() === page.mainFrame() && r.status() === 200)
  // a file whose kind WebKit does not show, as the combined one, is saved there too
  const download = page.waitForEvent('download', { timeout: 60_000 })
  for (const one of [opened, download]) one.catch(() => {})
  await act()
  const file = await Promise.race([opened, download])
  if ('suggestedFilename' in file) {
    expect(await file.failure()).toBeNull()
    return { name: file.suggestedFilename(), bytes: new Uint8Array(readFileSync(await savedAt(file))) }
  }
  const said = file.headers()['content-disposition'] ?? ''
  expect(said).toMatch(/^attachment;/)
  const bytes = new Uint8Array(await file.body())
  await page.goBack()
  return { name: decodeURIComponent(/filename\*=UTF-8''([^;]+)/.exec(said)![1]!), bytes }
}

/** A JSON file that a link of the page saves. */
export async function savedJson(page: Page, link: Locator): Promise<{ name: string; bytes: Uint8Array }> {
  const file = await savedText(page, () => link.click())
  await expect(link).toBeVisible()
  return file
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

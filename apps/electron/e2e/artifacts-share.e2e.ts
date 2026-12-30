/**
 * Share (ART-41, #274), end to end with two profiles:
 * - profile A sends a copy of a doc from the viewer's Export menu (Send a copy…, with the name and
 *   the comment), and a newer copy; the file is inspected: no session ids, owner, grants or
 *   provenance. A version holding a key is refused. Publish to Claude without a Claude account is
 *   disabled with the reason;
 * - profile B opens the copy from the gallery (Open shared…): it is under Shared with you, with
 *   the Shared badge, and draws the same as in A (screenshot compare); the newer copy adds version
 *   2, the same copy again changes nothing; a page opened by the system (`open-file`) lands with
 *   no grants; a damaged, a non-bundle and a zip-slip file dropped on the gallery are refused with
 *   a clear message.
 *
 * Set E2E_SCREENSHOT_DIR to keep screenshots.
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { expect, test } from './support/fixtures'
import { createProfile, launchApp } from './support/app'
import { enterWithoutConnection } from './support/setup'
import { currentWorkspace, navigateTo, openArtifactPage, seedArtifact, setAppTheme, type WorkspaceRef } from './support/artifacts'
import { formatViolations, scanAccessibility } from './support/axe'
import { isWritten } from './support/files'
import type { ElectronAPI } from '@nexgile/app-ui/shared/types'

type Api = ElectronAPI

const j = (...parts: string[]) => parts.join('')
// Built from parts so the repository holds no key
const AWS_KEY = j('AKIA', 'Z7QW3RTY', 'UIOP4ASD')
const FAILING_IMPACTS = ['serious', 'critical']

async function shot(window: Page, name: string): Promise<void> {
  const dir = process.env.E2E_SCREENSHOT_DIR
  await window.screenshot({ path: dir ? join(dir, `${name}.png`) : test.info().outputPath(`${name}.png`) })
}

/** Calls `electronAPI[method](...args)` in the window. */
const call = <T>(window: Page, method: keyof Api, ...args: unknown[]): Promise<T> =>
  window.evaluate(async ({ method, args }) => {
    const api = (globalThis as unknown as { electronAPI: Record<string, (...a: unknown[]) => Promise<unknown>> }).electronAPI
    return api[method]!(...args)
  }, { method: method as string, args }) as Promise<T>

const answerSaveDialog = (app: ElectronApplication, path: string) =>
  app.evaluate(({ dialog }, path) => {
    dialog.showSaveDialog = (async () => ({ canceled: false, filePath: path })) as unknown as typeof dialog.showSaveDialog
  }, path)

const answerOpenDialog = (app: ElectronApplication, paths: string[]) =>
  app.evaluate(({ dialog }, paths) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: paths })) as typeof dialog.showOpenDialog
  }, paths)

async function openSendCopy(window: Page): Promise<void> {
  await expect(async () => {
    await window.getByTestId('artifact-export-menu').click()
    await window.getByTestId('artifact-send-copy').click({ timeout: 2_000 })
  }).toPass({ timeout: 15_000 })
}

async function sendCopyFromViewer(window: Page, options: { name: boolean; comments: boolean }): Promise<void> {
  await openSendCopy(window)
  const dialog = window.getByTestId('artifact-send-copy-dialog')
  await expect(dialog).toBeVisible()
  if (options.name) await dialog.getByTestId('artifact-send-copy-name').check()
  if (options.comments) await dialog.getByTestId('artifact-send-copy-comments').check()
  await dialog.getByTestId('artifact-send-copy-save').click()
}

/** The share of pixels that differ by more than a little between two screenshots of the same size (decoded in the window). */
async function pixelDifference(window: Page, a: Buffer, b: Buffer): Promise<number> {
  return window.evaluate(async ({ a, b }) => {
    const decode = async (base64: string) => {
      const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(base64), c => c.charCodeAt(0))], { type: 'image/png' }))
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
      const context = canvas.getContext('2d')!
      context.drawImage(bitmap, 0, 0)
      return context.getImageData(0, 0, bitmap.width, bitmap.height)
    }
    const [one, two] = await Promise.all([decode(a), decode(b)])
    if (one.width !== two.width || one.height !== two.height) return 1
    let differing = 0
    for (let i = 0; i < one.data.length; i += 4) {
      const delta = Math.abs(one.data[i]! - two.data[i]!) + Math.abs(one.data[i + 1]! - two.data[i + 1]!) + Math.abs(one.data[i + 2]! - two.data[i + 2]!)
      if (delta > 24) differing++
    }
    return differing / (one.width * one.height)
  }, { a: a.toString('base64'), b: b.toString('base64') })
}

/** Drops files made in the page (no path on disk) on the gallery. */
async function dropOnGallery(window: Page, files: Array<{ name: string; base64: string }>): Promise<void> {
  const transfer = await window.evaluateHandle((files) => {
    const data = new DataTransfer()
    for (const file of files) {
      const bytes = Uint8Array.from(atob(file.base64), c => c.charCodeAt(0))
      data.items.add(new File([bytes], file.name, { type: 'application/octet-stream' }))
    }
    return data
  }, files)
  const gallery = window.getByTestId('artifacts-gallery')
  await gallery.dispatchEvent('dragenter', { dataTransfer: transfer })
  await expect(window.getByTestId('artifacts-drop-overlay')).toBeVisible()
  await gallery.dispatchEvent('dragover', { dataTransfer: transfer })
  await gallery.dispatchEvent('drop', { dataTransfer: transfer })
}

test('ART-41: a copy sent from one profile opens in another under Shared with you, draws the same, and a newer copy adds a version', async ({ launch, profile }) => {
  test.setTimeout(300_000)

  // ── Profile A: the sender ──────────────────────────────────────────────────
  const a = await launch()
  await enterWithoutConnection(a.window)
  await setAppTheme(a.app, a.window, 'light')
  const wsA = await currentWorkspace(a.window)
  await call(a.window, 'writePreferences', JSON.stringify({ name: 'Asha Rao' }))

  const doc = await seedArtifact(a.window, wsA, 'doc', { place: 'chat' })
  expect(doc.sessionId).toBeTruthy()
  await call(a.window, 'addArtifactComment', wsA.id, { id: doc.config.id, version: 1, text: 'Add the launch date', target: { kind: 'whole' }, send: 'hold' })

  const view = await openArtifactPage(a.window, doc.config.id)
  const content = view.getByTestId('artifact-content')
  await expect(content).toBeVisible()
  await a.window.waitForTimeout(500)
  const drawnInA = await content.screenshot()

  // Publish to Claude: no Claude account here, so it is disabled and says why
  await a.window.getByTestId('artifact-export-menu').click()
  const publish = a.window.getByTestId('artifact-publish-claude')
  await expect(publish).toBeVisible()
  await expect(publish).toHaveAttribute('data-disabled', '')
  await expect(publish.getByTestId('artifact-publish-claude-reason')).toHaveText('Connect a Claude account in Settings → AI')
  await shot(a.window, 'art41-export-menu-light')
  await a.window.keyboard.press('Escape')
  await expect(publish).toBeHidden()

  // Send a copy… with the name and the comment
  const v1File = join(profile.home, 'Launch plan.nexgile-artifact')
  await answerSaveDialog(a.app, v1File)
  await openSendCopy(a.window)
  const dialog = a.window.getByTestId('artifact-send-copy-dialog')
  await expect(dialog).toBeVisible()
  await expect(dialog.getByText('Include my name (Asha Rao)')).toBeVisible()
  await dialog.getByTestId('artifact-send-copy-name').check()
  await dialog.getByTestId('artifact-send-copy-comments').check()
  const violations = (await scanAccessibility(a.window, '[role="dialog"]')).filter(v => v.impact && FAILING_IMPACTS.includes(v.impact))
  expect(violations, formatViolations(violations)).toEqual([])
  await shot(a.window, 'art41-send-copy-light')
  await setAppTheme(a.app, a.window, 'dark')
  await shot(a.window, 'art41-send-copy-dark')
  await setAppTheme(a.app, a.window, 'light')
  await dialog.getByTestId('artifact-send-copy-save').click()
  await expect(a.window.getByText('Saved a copy of Launch plan')).toBeVisible()
  await expect.poll(() => isWritten(v1File)).toBe(true)

  // The file: the doc and its comment, the sender's name, and nothing about chats, owner or grants
  const files = unzipSync(new Uint8Array(readFileSync(v1File)))
  expect(Object.keys(files).sort()).toEqual(['artifact.json', 'content', 'manifest.json'])
  const everything = Object.values(files).map(f => strFromU8(f)).join('\n')
  expect(everything).not.toContain(doc.sessionId!)
  for (const word of ['provenance', '"owner"', 'capabilityGrants', 'sentTo', 'references']) expect(everything).not.toContain(word)
  expect(JSON.parse(strFromU8(files['manifest.json']!))).toMatchObject({ format: 'nexgile-artifact', formatVersion: 1, from: 'Asha Rao' })
  const record = JSON.parse(strFromU8(files['artifact.json']!))
  expect(record).toMatchObject({ type: 'doc', name: 'Launch plan', version: { n: 1 } })
  expect(record.comments.map((c: { text: string }) => c.text)).toEqual(['Add the launch date'])

  // A page with a grant: the grant stays behind
  const page = await seedArtifact(a.window, wsA, 'html')
  await call(a.window, 'setArtifactCapabilityGrant', wsA.id, page.config.id, 'db', 'allow')
  const pageFile = join(profile.home, 'Release checklist.nexgile-artifact')
  const shared = await call<{ base64: string }>(a.window, 'shareArtifact', wsA.id, { id: page.config.id })
  writeFileSync(pageFile, Buffer.from(shared.base64, 'base64'))
  expect(Object.values(unzipSync(new Uint8Array(readFileSync(pageFile)))).map(f => strFromU8(f)).join('\n')).not.toContain('capabilityGrants')

  // Version 2, sent as a second file
  await call(a.window, 'updateArtifact', wsA.id, doc.config.id, { base: 1, content: '# Launch plan\n\nVersion two: the date is set.\n' })
  const v2File = join(profile.home, 'Launch plan v2.nexgile-artifact')
  await answerSaveDialog(a.app, v2File)
  await openArtifactPage(a.window, doc.config.id)
  await sendCopyFromViewer(a.window, { name: false, comments: false })
  await expect.poll(() => existsSync(v2File)).toBe(true)

  // A version holding a key cannot be sent; the notice names the line, never the key
  const keyed = await seedArtifact(a.window, wsA, 'doc', { name: 'Server setup notes', content: '# Server\n\nNo key here.\n' })
  writeFileSync(join(wsA.rootPath, 'artifacts', keyed.config.id, 'versions', '0001', 'content'), `# Server\n\nKey: ${AWS_KEY}\n`)
  const keyedFile = join(profile.home, 'Server setup notes.nexgile-artifact')
  await answerSaveDialog(a.app, keyedFile)
  await openArtifactPage(a.window, keyed.config.id)
  await sendCopyFromViewer(a.window, { name: false, comments: false })
  const refused = a.window.locator('[data-sonner-toast]').filter({ hasText: 'Could not send a copy' })
  await expect(refused).toBeVisible()
  await expect(refused).toContainText('line 3')
  await expect(refused).not.toContainText(AWS_KEY)
  expect(existsSync(keyedFile)).toBe(false)
  expect(a.pageErrors).toEqual([])
  await a.app.close()

  // ── Profile B: the receiver ────────────────────────────────────────────────
  const profileB = createProfile()
  const b = await launchApp(profileB)
  try {
    await enterWithoutConnection(b.window)
    await setAppTheme(b.app, b.window, 'light')
    const wsB: WorkspaceRef = await currentWorkspace(b.window)

    // Open shared… in the gallery (the same dialog as File → Open Shared Artifact…)
    await navigateTo(b.window, 'artifacts')
    await answerOpenDialog(b.app, [v1File])
    await b.window.getByTestId('artifacts-open-shared').click()
    await expect(b.window.getByText('Opened Launch plan')).toBeVisible()
    await expect(b.window.getByText('From Asha Rao. It is under Shared with you.')).toBeVisible()
    const viewB = b.window.getByTestId('artifact-view')
    await expect(viewB).toBeVisible()
    const contentB = viewB.getByTestId('artifact-content')
    await expect(contentB).toBeVisible()
    await b.window.waitForTimeout(500)
    const drawnInB = await contentB.screenshot()
    expect(await pixelDifference(b.window, drawnInA, drawnInB)).toBeLessThan(0.005)
    await shot(b.window, 'art41-opened-light')

    const list = await call<Array<{ id: string; origin: string; importedFrom?: string; shared?: { version: number; from?: string }; capabilityGrants?: unknown; comments?: unknown[]; provenance: { sessionId: string } }>>(b.window, 'listArtifacts', wsB.id)
    expect(list).toHaveLength(1)
    const opened = list[0]!
    expect(opened).toMatchObject({ origin: 'imported', importedFrom: 'Asha Rao', shared: { version: 1, from: 'Asha Rao' } })
    expect(opened.provenance.sessionId).toBe('')
    expect(opened.comments).toHaveLength(1)

    // Shared with you, with the Shared badge
    await navigateTo(b.window, 'artifacts')
    await b.window.getByTestId('artifacts-gallery-tab-shared').click()
    const items = b.window.getByTestId('artifacts-gallery-item')
    await expect(items).toHaveCount(1)
    await expect(items.first().locator('[data-badge="shared"]')).toBeVisible()
    await shot(b.window, 'art41-shared-with-you-light')
    await setAppTheme(b.app, b.window, 'dark')
    await shot(b.window, 'art41-shared-with-you-dark')
    await setAppTheme(b.app, b.window, 'light')

    // The newer copy adds version 2 to the same artifact; the same copy again changes nothing
    await answerOpenDialog(b.app, [v2File])
    await b.window.getByTestId('artifacts-open-shared').click()
    await expect(b.window.getByText('Added version 2 of Launch plan')).toBeVisible()
    await expect(b.window.getByTestId('artifact-version-label')).toHaveText(/^v2 of 2$/)
    await navigateTo(b.window, 'artifacts')
    await answerOpenDialog(b.app, [v2File])
    await b.window.getByTestId('artifacts-open-shared').click()
    await expect(b.window.getByText('You already have this copy of Launch plan')).toBeVisible()
    expect(await call<unknown[]>(b.window, 'listArtifacts', wsB.id)).toHaveLength(1)

    // A file the system opened the app with (double-click, Open With): the page, without its grant
    await b.app.evaluate(({ app }, path) => { app.emit('open-file', { preventDefault() {} }, path) }, pageFile)
    await expect(b.window.getByText('Opened Release checklist')).toBeVisible()
    const pageB = (await call<Array<{ name: string; type: string; capabilityGrants?: unknown; origin: string }>>(b.window, 'listArtifacts', wsB.id)).find(x => x.type === 'html')!
    expect(pageB.origin).toBe('imported')
    expect(pageB.capabilityGrants).toBeUndefined()

    // Damaged, not a bundle, and zip-slip files dropped on the gallery are refused with a clear message
    await navigateTo(b.window, 'artifacts')
    const good = unzipSync(new Uint8Array(readFileSync(v1File)))
    const slip = Buffer.from(zipSync({ ...good, '../../evil.sh': strToU8('echo hi') })).toString('base64')
    await dropOnGallery(b.window, [{ name: 'Evil.nexgile-artifact', base64: slip }])
    await expect(b.window.locator('[data-sonner-toast]').filter({ hasText: 'Could not open Evil.nexgile-artifact' })).toContainText('outside its folder')
    const damaged = Buffer.from(readFileSync(v1File).subarray(0, 200)).toString('base64')
    await dropOnGallery(b.window, [{ name: 'Broken.nexgile-artifact', base64: damaged }])
    await expect(b.window.locator('[data-sonner-toast]').filter({ hasText: 'Could not open Broken.nexgile-artifact' })).toContainText('damaged')
    await dropOnGallery(b.window, [{ name: 'notes.txt', base64: Buffer.from('hello').toString('base64') }])
    await expect(b.window.getByText('Only .nexgile-artifact files open here')).toBeVisible()
    expect(await call<unknown[]>(b.window, 'listArtifacts', wsB.id)).toHaveLength(2)
    expect(b.pageErrors).toEqual([])
  } finally {
    await b.app.close().catch(() => {})
    profileB.dispose()
  }
})

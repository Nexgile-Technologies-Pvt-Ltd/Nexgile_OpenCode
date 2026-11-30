/**
 * WEB-09 step 8 against a fake runner client: Save as PDF prints on the runner (RUN-15's
 * `export:printHtmlToPdf`) and downloads the PDF, offered only while the runner prints; a PDF or a
 * creation's export too large for one answer is refused in the person's words with its size.
 */
import { describe, expect, test } from 'bun:test'
import { setupI18n } from '@nexgile/shared/i18n'
import en from '@nexgile/shared/i18n/locales/en.json' with { type: 'json' }
import { CodedError, formatAttachmentBytes, RPC_CHANNELS } from '@nexgile/shared/protocol'
import { METHOD_DISPOSITIONS } from '../method-dispositions'
import { exportTooLargeOf } from '../methods/exports'
import { setupHost } from './fakes'

setupI18n()

const PRINT = RPC_CHANNELS.export.PRINT_HTML_TO_PDF
const PDF = new TextEncoder().encode('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF\n')
const base64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes))
const t = (key: keyof typeof en, values: Record<string, string> = {}) => Object.entries(values).reduce((text, [name, value]) => text.replace(`{{${name}}}`, value), en[key] as string)

function setup(options: { registered?: string[]; kind?: 'dev-runner' | 'cloud-runner' } = {}) {
  const downloads: Array<{ name: string; bytes: Uint8Array }> = []
  const crumbs: unknown[] = []
  const host = setupHost({
    registered: options.registered,
    kind: options.kind,
    deps: {
      download: (bytes, name) => { downloads.push({ name, bytes }) },
      crash: { enabled: true, consentChanged: () => {}, captureException: () => {}, addBreadcrumb: crumb => { crumbs.push(crumb) } },
    },
  })
  return { ...host, downloads, crumbs }
}

describe('savePdfFile', () => {
  test('is the web host\'s own method, built on the runner\'s printing channel', () => {
    expect(METHOD_DISPOSITIONS.savePdfFile).toEqual({ kind: 'browser', whenChannel: PRINT })
  })

  test('offered only while the runner prints: hidden on a runner without the channel', () => {
    expect(setup({ registered: [PRINT] }).host.capabilities.isMethodAvailable('savePdfFile')).toBe(true)
    expect(setup({ registered: [RPC_CHANNELS.file.STAT] }).host.capabilities.isMethodAvailable('savePdfFile')).toBe(false)
    expect(setup({ registered: [PRINT], kind: 'cloud-runner' }).host.capabilities.isMethodAvailable('savePdfFile')).toBe(true)
  })

  test('the runner prints the document (with its page size when asked) and the PDF downloads under the suggested name', async () => {
    const { api, client, downloads } = setup()
    client.answers.set(PRINT, () => ({ base64: base64(PDF), bytes: PDF.length }))
    const saved = await api.savePdfFile({ defaultFileName: 'Team chat.pdf', html: '<!doctype html><p>Hi</p>', title: 'Save as PDF', cssPageSize: true })
    expect(saved).toEqual({ filePath: 'Team chat.pdf' })
    expect(client.invoked).toEqual([[PRINT, ['<!doctype html><p>Hi</p>', { cssPageSize: true }]]])
    expect(downloads).toEqual([{ name: 'Team chat.pdf', bytes: PDF }])
    await api.savePdfFile({ defaultFileName: 'a.pdf', html: '<p>x</p>' })
    expect(client.invoked[1]).toEqual([PRINT, ['<p>x</p>', { cssPageSize: false }]])
  })

  test('an answer that is no PDF is refused and nothing is saved', async () => {
    const { api, client, downloads } = setup()
    client.answers.set(PRINT, () => ({ base64: base64(new TextEncoder().encode('<html>')), bytes: 6 }))
    await expect(api.savePdfFile({ defaultFileName: 'a.pdf', html: '<p>x</p>' })).rejects.toThrow(t('web.files.pdfFailed'))
    client.answers.set(PRINT, () => null)
    await expect(api.savePdfFile({ defaultFileName: 'a.pdf', html: '<p>x</p>' })).rejects.toThrow(t('web.files.pdfFailed'))
    expect(downloads).toEqual([])
  })

  test('a PDF too large for one answer: the person\'s words with its size and the limit, and a breadcrumb without names', async () => {
    const { api, client, downloads, crumbs } = setup()
    client.answers.set(PRINT, () => Promise.reject(Object.assign(new Error('The PDF is 20.0 MB, more than one answer can carry here'), { code: 'TRANSFER_TOO_LARGE', data: { size: 20_000_000, limit: 11_744_051 } })))
    const refused = await api.savePdfFile({ defaultFileName: 'Secret plan.pdf', html: '<p>x</p>' }).catch((error: unknown) => error)
    expect(refused).toMatchObject({ code: 'file_too_large', size: 20_000_000, limit: 11_744_051, use: 'export' })
    expect((refused as Error).message).toBe(t('web.files.exportTooLarge', { size: formatAttachmentBytes(20_000_000), limit: formatAttachmentBytes(11_744_051) }))
    expect(crumbs).toEqual([{ category: 'files', message: 'file_too_large', data: { area: 'files', kind: 'export', sizeMb: 20 } }])
    expect(JSON.stringify(crumbs)).not.toContain('Secret')
    expect(downloads).toEqual([])
  })

  test('the runner\'s other refusals (a document over 2 MiB, no printing) reach the app as they are', async () => {
    const { api, client } = setup()
    const tooMuchHtml = Object.assign(new Error('The document is 3.0 MB; a print takes at most 2.0 MB of HTML.'), { code: 'TRANSFER_TOO_LARGE' })
    client.answers.set(PRINT, () => Promise.reject(tooMuchHtml))
    await expect(api.savePdfFile({ defaultFileName: 'a.pdf', html: '<p>x</p>' })).rejects.toBe(tooMuchHtml)
    const unavailable = Object.assign(new Error('Printing to PDF is not available on this runner.'), { code: 'CAPABILITY_UNAVAILABLE' })
    client.answers.set(PRINT, () => Promise.reject(unavailable))
    await expect(api.savePdfFile({ defaultFileName: 'a.pdf', html: '<p>x</p>' })).rejects.toBe(unavailable)
  })
})

describe('a creation\'s export too large for one answer', () => {
  test('exportArtifact stays the runner\'s method; its too-large refusal becomes the person\'s words', async () => {
    expect(METHOD_DISPOSITIONS.exportArtifact).toEqual({ kind: 'runner' })
    const { api, client, crumbs } = setup()
    client.answers.set(RPC_CHANNELS.artifacts.EXPORT, () => Promise.reject(Object.assign(new Error('This export is 15.0 MB'), { code: 'TRANSFER_TOO_LARGE', data: { size: 15_000_000, limit: 11_744_051 } })))
    const refused = await api.exportArtifact('ws', { id: 'a1', format: 'xlsx', destination: 'download' }).catch((error: unknown) => error)
    expect(refused).toMatchObject({ code: 'file_too_large', size: 15_000_000, use: 'export' })
    expect((refused as Error).message).toBe(t('web.files.exportTooLarge', { size: formatAttachmentBytes(15_000_000), limit: formatAttachmentBytes(11_744_051) }))
    expect(crumbs).toHaveLength(1)
  })

  test('an export that fits comes back as the runner sent it; other refusals pass through', async () => {
    const { api, client } = setup()
    const result = { id: 'a1', name: 'Plan', version: 2, format: 'md', destination: 'download', files: [{ name: 'Plan.md', mime: 'text/markdown', sizeBytes: 2, base64: 'aGk=' }] }
    client.answers.set(RPC_CHANNELS.artifacts.EXPORT, () => result)
    expect(await api.exportArtifact('ws', { id: 'a1', format: 'md', destination: 'download' })).toEqual(result as never)
    const secret = Object.assign(new Error('Version 1 holds a key on line 3.'), { code: 'HANDLER_ERROR' })
    client.answers.set(RPC_CHANNELS.artifacts.EXPORT, () => Promise.reject(secret))
    await expect(api.exportArtifact('ws', { id: 'a1', format: 'md', destination: 'download' })).rejects.toBe(secret)
  })

  test('exportTooLargeOf reads only a TRANSFER_TOO_LARGE refusal with a numeric size and limit', () => {
    const coded = new CodedError('TRANSFER_TOO_LARGE', 'x', { size: 5, limit: 4 })
    expect(exportTooLargeOf(coded)).toMatchObject({ size: 5, limit: 4 })
    expect(exportTooLargeOf(new CodedError('TRANSFER_TOO_LARGE', 'x'))).toBeNull()
    expect(exportTooLargeOf(new CodedError('HANDLER_ERROR', 'x', { size: 5, limit: 4 }))).toBeNull()
    expect(exportTooLargeOf(Object.assign(new Error('x'), { code: 'TRANSFER_TOO_LARGE', data: { size: '5', limit: 4 } }))).toBeNull()
    expect(exportTooLargeOf(null)).toBeNull()
  })
})

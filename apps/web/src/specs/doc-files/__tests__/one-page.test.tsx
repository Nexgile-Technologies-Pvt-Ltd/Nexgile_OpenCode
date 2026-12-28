/** PGE-7: a file on one page: the paper that is usual where the person is, the choice in the dialog, the request, and a button that makes the file and hands it over at once. */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { PlatformApiError, type OnePagePaper, type SpecDocumentFile } from '@nexgile/platform-client'
import { render, textOf } from '../../__tests__/fixtures'
import { SaidProblem } from '../../editor/document-menu'
import { FileChoices } from '../DocumentFileDialog'
import { makeNow, type MakeNow } from '../make-now'
import { askForFile, usualPaper, type FileTarget } from '../model'

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const PAGE: FileTarget = { of: 'document', documentId: ID(1), projectId: ID(2), kind: 'product', shared: false, onePage: true }
const file = (over: Partial<SpecDocumentFile> = {}): SpecDocumentFile => ({ id: ID(3), projectId: ID(2), format: 'pdf', include: [], status: 'queued', failure: null, fileName: null, sizeBytes: null, documents: null, picturesLeftOut: null, createdAt: '2026-12-28T10:00:00.000Z', finishedAt: null, expiresAt: '2027-01-04T10:00:00.000Z', ...over })

describe('the paper', () => {
  test('is Letter where people print on it, and A4 everywhere else', () => {
    expect(['en-US', 'en-CA', 'es-MX', 'en', 'fil-PH'].map((language) => usualPaper(language, 'America/Chicago'))).toEqual(Array(5).fill('letter'))
    expect(['en-GB', 'de', 'de-DE', 'fr', 'en-IN', 'ja', '', 'not a language'].map((language) => usualPaper(language, 'America/Chicago'))).toEqual(Array(8).fill('a4'))
    // American English is what many browsers say in Europe and in India too
    expect(['Europe/Berlin', 'Asia/Kolkata', 'Africa/Lagos'].map((clock) => usualPaper('en-US', clock))).toEqual(Array(3).fill('a4'))
    expect(['Asia/Manila', 'Pacific/Honolulu', 'UTC'].map((clock) => usualPaper('en-US', clock))).toEqual(Array(3).fill('letter'))
  })
})

describe('the dialog', () => {
  const choices = (onePage: OnePagePaper | null, isFor = true) =>
    render(createElement(FileChoices, { target: PAGE, format: 'pdf', include: new Set<never>(), module: undefined, disabled: false, onFormat: () => {}, onInclude: () => {}, onModule: () => {}, ...(isFor ? { onePage, onOnePage: () => {} } : {}) }))
  test('of a page for people who decide has the paper, and nothing that has no room beside the text', () => {
    const html = choices('letter')
    expect(textOf(html)).toContain('All on one page, A4')
    expect(html).toMatch(/<input[^>]*data-document-file-pages="letter"[^>]*checked=""/)
    expect(html).not.toContain('data-document-file-include')
  })
  test('with as many pages as it needs has them again', () => {
    const html = choices(null)
    expect(html).toMatch(/<input[^>]*data-document-file-pages="any"[^>]*checked=""/)
    expect(html).toContain('data-document-file-include="comments"')
  })
  test('of every other document does not ask', () => expect(choices(null, false)).not.toContain('data-document-file-pages'))
})

describe('the request', () => {
  test('for one page has the paper and nothing else to put in', async () => {
    const sent: unknown[] = []
    const client = { call: async (id: string, input: unknown) => { sent.push([id, input]); return file() } } as unknown as MakeNow['client']
    await askForFile(client, ID(9), PAGE, { format: 'pdf', include: ['comments'], onePage: 'a4' }, 'key')
    expect(sent).toEqual([['specs.documentFiles.createForDocument', { params: { orgId: ID(9), documentId: ID(1) }, body: { format: 'pdf', include: [], timeZone: expect.any(String), onePage: 'a4' } }]])
  })
})

describe('a button that makes the file at once', () => {
  const refused = (status: number, code: 'unavailable' | 'not_found' | 'feature_disabled') => new PlatformApiError({ status, code, message: code })
  /** Answers one after the other; the last one again and again. */
  async function press(answers: Array<SpecDocumentFile | Error>, more: Partial<MakeNow> = {}): Promise<{ downloads: string[]; asked: number; said: string | null }> {
    const downloads: string[] = []
    let asked = 0
    const client = {
      call: async () => {
        const answer = answers[Math.min(asked, answers.length - 1)]!
        asked++
        if (answer instanceof Error) throw answer
        return answer
      },
    } as unknown as MakeNow['client']
    const said = await makeNow({ client, orgId: ID(9), target: PAGE, format: 'pdf', onePage: 'a4', download: (href) => downloads.push(href), wait: async () => {}, ...more }).then(() => null, (error: unknown) => (error instanceof SaidProblem ? error.problem.key : String(error)))
    return { downloads, asked, said }
  }
  const ADDRESS = `/api/v1/orgs/${ID(9)}/document-files/${ID(3)}/download`

  test('waits until it is there, and downloads it once', async () => {
    expect(await press([file(), file({ status: 'working' }), file({ status: 'ready' })])).toEqual({ downloads: [ADDRESS], asked: 3, said: null })
    expect(await press([file({ status: 'ready' })])).toEqual({ downloads: [ADDRESS], asked: 1, said: null })
  })
  test('waits a short interruption out, but not a file that is gone', async () => {
    expect(await press([file(), refused(503, 'unavailable'), file({ status: 'ready' })])).toEqual({ downloads: [ADDRESS], asked: 3, said: null })
    expect((await press([file(), refused(404, 'not_found')])).downloads).toEqual([])
  })
  test('says why there is none', async () => {
    expect(await press([file(), file({ status: 'failed', failure: 'not_one_page' })])).toEqual({ downloads: [], asked: 2, said: 'specs.docFiles.failed.notOnePage' })
    expect((await press([refused(503, 'unavailable')])).said).toBe('specs.project.errors.unavailable')
    expect((await press([file()])).said).toBe('specs.docFiles.failed.timeout')
  })
  test('downloads nothing over another page', async () => {
    expect(await press([file(), file({ status: 'ready' })], { isGone: () => true })).toEqual({ downloads: [], asked: 1, said: null })
  })
})

/**
 * EDT-6's **Download as one file**: the request the real platform client sends (`module`, the filter's `specIds`), the
 * file's name from the answer, the sentences of the limits read by code and `details.limit` (never the English
 * message), more than 200 specs refused without a request, and what the Specs, Product and Design pages render: the
 * pair on the Specs page names the specs shown and is off while the filter shows none or the list is loading.
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { REPO_SYNC_LIMITS } from '@nexgile/platform-client'
import { createWebPlatformClient } from '../../../shell/platform'
import { en, ORG_ID, PROJECT_ID, ready, render, spec, textOf } from '../../__tests__/fixtures'
import { SpecList } from '../../pages/ProjectHomePage'
import { CombinedDownloadButton, combinedFileName, combinedProblem, fetchCombined, SpecsCombinedDownload, tooManySpecs } from '../CombinedDownload'

const A = '00000000-0000-4000-8000-000000000601'
const B = '00000000-0000-4000-8000-000000000602'

/** The real client over a `fetch` that answers `answer` and records each path. */
function client(answer: () => Response) {
  const paths: string[] = []
  const c = createWebPlatformClient({
    onUnauthorized: () => {},
    fetch: async (url) => {
      const parsed = new URL(url, 'http://localhost:5180')
      paths.push(`${parsed.pathname}${parsed.search}`)
      return answer()
    },
  })
  return { client: c, paths }
}

const markdown = (headers: Record<string, string> = {}) => () => new Response('# Ledger: System design\n', { status: 200, headers: { 'content-type': 'text/markdown; charset=utf-8', ...headers } })
const refusal = (status: number, code: string, details?: unknown) => () =>
  new Response(JSON.stringify({ error: { code, message: `${code} (test)`, requestId: 'req_test_1', ...(details ? { details } : {}) } }), { status, headers: { 'content-type': 'application/json' } })

describe('the request', () => {
  test('module only without a filter; the filter ids as one comma list; the name the answer gives', async () => {
    const { client: c, paths } = client(markdown({ 'content-disposition': 'attachment; filename="led-design.md"' }))
    const file = await fetchCombined(c, { orgId: ORG_ID, projectId: PROJECT_ID, projectKey: 'LED', module: 'design' })
    expect(await file.blob.text()).toBe('# Ledger: System design\n')
    expect(file.fileName).toBe('led-design.md')
    await fetchCombined(c, { orgId: ORG_ID, projectId: PROJECT_ID, projectKey: 'LED', module: 'requirements', specIds: [A, B] })
    // SCP-10: the text of one variant; without a choice the address is as before
    await fetchCombined(c, { orgId: ORG_ID, projectId: PROJECT_ID, projectKey: 'LED', module: 'product', variant: ['DE', 'PRO'] })
    await fetchCombined(c, { orgId: ORG_ID, projectId: PROJECT_ID, projectKey: 'LED', module: 'product', variant: [] })
    // DOC-7: one folder of the specification
    await fetchCombined(c, { orgId: ORG_ID, projectId: PROJECT_ID, projectKey: 'LED', module: 'complete', folderId: A })
    expect(paths).toEqual([
      `/api/v1/orgs/${ORG_ID}/spec-projects/${PROJECT_ID}/download/combined?module=design`,
      `/api/v1/orgs/${ORG_ID}/spec-projects/${PROJECT_ID}/download/combined?module=requirements&specIds=${A}%2C${B}`,
      `/api/v1/orgs/${ORG_ID}/spec-projects/${PROJECT_ID}/download/combined?module=product&variant=DE%2CPRO`,
      `/api/v1/orgs/${ORG_ID}/spec-projects/${PROJECT_ID}/download/combined?module=product`,
      `/api/v1/orgs/${ORG_ID}/spec-projects/${PROJECT_ID}/download/combined?module=complete&folderId=${A}`,
    ])
  })

  test("the file's name: the answer's, else the project key and the module; a name with a path in it is not used", () => {
    expect(combinedFileName('attachment; filename="pay-specs.md"', 'PAY', 'specs')).toBe('pay-specs.md')
    expect(combinedFileName(null, 'PAY', 'product')).toBe('pay-product.md')
    expect(combinedFileName('attachment; filename="../evil.md"', 'PAY', 'design')).toBe('pay-design.md')
    expect(combinedFileName('attachment', 'PAY', 'requirements')).toBe('pay-requirements.md')
  })

  test('the limits have their own sentences; other refusals are the Specs sentences', async () => {
    const cases: Array<[() => Response, string, Record<string, string | number> | undefined]> = [
      [refusal(422, 'limit_reached', { limit: 'specs_per_download', max: 200 }), 'specs.repo.combined.tooManySpecs', { max: 200 }],
      [refusal(422, 'limit_reached', { limit: 'documents_per_download', max: 2000 }), 'specs.repo.combined.tooManyDocuments', { max: 2000 }],
      [refusal(422, 'limit_reached', { limit: 'download_bytes', max: 52_428_800 }), 'specs.repo.combined.tooLarge', undefined],
      [refusal(404, 'not_found'), 'specs.project.errors.notFound', undefined],
      [refusal(429, 'rate_limited'), 'specs.project.errors.rateLimited', undefined],
    ]
    for (const [answer, key, values] of cases) {
      const { client: c } = client(answer)
      const error = await fetchCombined(c, { orgId: ORG_ID, projectId: PROJECT_ID, projectKey: 'LED', module: 'specs' }).catch((e: unknown) => e)
      const problem = combinedProblem(error)
      expect(problem.key).toBe(key)
      if (values) expect(problem.values).toEqual(values)
      // every sentence exists in English
      expect(en(problem.key, { max: 200, seconds: 5 })).not.toBe(problem.key)
    }
  })

  test('more than 200 specs is refused before any request; 200 are sent', () => {
    const ids = (count: number) => Array.from({ length: count }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`)
    expect(tooManySpecs(undefined)).toBeNull()
    expect(tooManySpecs(ids(REPO_SYNC_LIMITS.specsPerTransfer))).toBeNull()
    expect(tooManySpecs(ids(REPO_SYNC_LIMITS.specsPerTransfer + 1))).toEqual({ key: 'specs.repo.combined.tooManySpecs', values: { max: 200 } })
    expect(en('specs.repo.combined.tooManySpecs', { max: 200 })).toBe('One file holds at most 200 specs. Filter the list first.')
  })
})

describe('the pages', () => {
  const pair = (specIds: readonly string[] | undefined, isReady = true) =>
    render(createElement(SpecsCombinedDownload, { orgId: ORG_ID, projectId: PROJECT_ID, projectKey: 'LED', specIds, ready: isReady }))

  test('the Specs page: the complete specification, the requirements or every document; the specs shown while a filter is on', () => {
    const all = pair(undefined)
    expect(textOf(all)).toContain('Download as one file: Complete specification Requirements All spec documents')
    expect(all).toContain('data-combined-download="complete"')
    // a filter shows specs: the project's own documents are in no such file
    expect(pair([A])).not.toContain('data-combined-download="complete"')
    expect(all).toContain('role="group"')
    expect(all).toContain('data-combined-download="requirements"')
    expect(all).toContain('data-combined-download="specs"')
    expect(all).not.toContain('disabled=""')
    expect(textOf(pair([A]))).toContain('Download the 1 spec shown as one file:')
    expect(textOf(pair([A, B]))).toContain('Download the 2 specs shown as one file:')
  })

  test('off while the filter shows no spec, or while the list is still loading', () => {
    // the two of Markdown, and Download as Word or PDF (SGN-3)
    expect(pair([]).match(/disabled=""/g)?.length).toBe(3)
    expect(pair([A], false).match(/disabled=""/g)?.length).toBe(3)
  })

  test('the spec list renders the pair under its filters, for every role (reading is enough)', () => {
    const html = render(
      createElement(SpecList, {
        orgSlug: 'acme-dev',
        projectKey: 'LED',
        snapshot: ready([spec()]),
        now: Date.now(),
        mayCreate: false,
        onNewSpec: () => undefined,
        onRetry: () => undefined,
        download: (specIds, isReady) => createElement(SpecsCombinedDownload, { orgId: ORG_ID, projectId: PROJECT_ID, projectKey: 'LED', specIds, ready: isReady }),
      }),
    )
    expect(html.indexOf('data-combined-download-group="specs"')).toBeGreaterThan(html.indexOf('data-filter="phase"'))
    expect(html.indexOf('data-combined-download-group="specs"')).toBeLessThan(html.indexOf('data-spec-list=""'))
    // no filter: every spec, so no ids
    expect(textOf(html)).toContain('Download as one file:')
  })

  test('the Product and Design pages: one button in the default words', () => {
    const html = render(createElement(CombinedDownloadButton, { orgId: ORG_ID, projectId: PROJECT_ID, projectKey: 'LED', module: 'design' }))
    expect(textOf(html).trim()).toBe('Download as one file')
    expect(html).toContain('data-combined-download="design"')
    expect(html).toContain('type="button"')
  })
})

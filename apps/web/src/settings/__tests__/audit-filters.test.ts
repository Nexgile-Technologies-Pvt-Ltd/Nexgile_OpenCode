/**
 * WEB-18 step 4: the audit log's filters (H3, C6) build `audit.list`'s query and `audit.export`'s body from the same
 * values (range at most 400 days, `to` exclusive, action prefixes, actor, target, outcome), and the export (C1, C2)
 * writes into a picked file or collects a Blob, keeps nothing partial when the stream breaks, and words its refusals.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { browserTimeZone } from '../../format'
import { AuditExportBody, AuditListQuery, AuditOverviewQuery, PlatformApiError } from '@nexgile/platform-client'
import en from '@nexgile/shared/i18n/locales/en.json' with { type: 'json' }
import {
  actorFilter,
  AUDIT_ACTION_FAMILIES,
  auditExportBody,
  auditAddress,
  auditExportFileName,
  auditFilterProblem,
  auditFiltersKey,
  auditFiltersOf,
  auditListQuery,
  auditOverviewQuery,
  auditRange,
  dayStart,
  defaultAuditFilters,
  detailsPreview,
  rangeDays,
  type AuditFilterValues,
} from '../audit-filters'
import { canPickFile, EXPORT_LARGE_ROWS, ExportStreamFailed, exportProblem, exportRows, pickExportFile, runAuditExport, type PickedFile, type WritableFile } from '../audit-export'

const words = en as Record<string, string>
const NOW = new Date(2026, 11, 1, 15, 30)

function filters(over: Partial<AuditFilterValues> = {}): AuditFilterValues {
  return { ...defaultAuditFilters(NOW), ...over }
}

describe('the filters', () => {
  test('default: the last 30 days up to today, nothing else', () => {
    expect(defaultAuditFilters(NOW)).toEqual({ from: '2026-11-02', to: '2026-12-01', actor: '', family: '', targetType: '', targetId: '', outcome: '', kind: '' })
    expect(rangeDays(defaultAuditFilters(NOW))).toBe(30)
  })

  test('C6: the end before the start, more than 400 days, a day that is not a date', () => {
    expect(auditFilterProblem(filters())).toBeNull()
    expect(auditFilterProblem(filters({ from: '2026-12-02', to: '2026-12-01' }))).toBe('web.settings.audit.filters.rangeOrder')
    expect(auditFilterProblem(filters({ from: '2025-10-28', to: '2026-12-01' }))).toBeNull()
    expect(auditFilterProblem(filters({ from: '2025-10-27', to: '2026-12-01' }))).toBe('web.settings.audit.filters.rangeTooLong')
    expect(auditFilterProblem(filters({ from: '2026-02-30' }))).toBe('web.settings.audit.filters.dateInvalid')
    expect(auditFilterProblem(filters({ to: '' }))).toBe('web.settings.audit.filters.dateInvalid')
    expect(auditFilterProblem(filters({ family: 'nope' }))).toBe('web.settings.audit.filters.familyUnknown')
    expect(auditFilterProblem(filters({ targetId: 'x'.repeat(201) }))).toBe('web.settings.audit.filters.targetTooLong')
    for (const key of ['rangeOrder', 'rangeTooLong', 'dateInvalid', 'familyUnknown', 'targetTooLong']) expect(words[`web.settings.audit.filters.${key}`], key).toBeString()
  })

  test('the range: local midnights, `to` the start of the day after, never longer than 400 × 24 hours', () => {
    const range = auditRange(filters())
    expect(range).toEqual({ from: new Date(2026, 10, 2).toISOString(), to: new Date(2026, 11, 2).toISOString() })
    const longest = auditRange(filters({ from: '2025-10-28', to: '2026-12-01' }))
    expect(Date.parse(longest.to) - Date.parse(longest.from)).toBeLessThanOrEqual(400 * 86_400_000)
    expect(dayStart('2026-13-01')).toBeNull()
  })

  test('the list query: prefix, actor, target and outcome, and PLT-10\'s schema accepts it', () => {
    const query = auditListQuery(filters({ family: 'member', actor: 'user:00000000-0000-4000-8000-000000000002', targetType: ' member ', targetId: '', outcome: 'success' }), 'cursor-1')
    expect(query).toEqual({
      ...auditRange(filters()),
      action: 'member.*',
      actorType: 'user',
      actorId: '00000000-0000-4000-8000-000000000002',
      targetType: 'member',
      outcome: 'success',
      limit: 25,
      cursor: 'cursor-1',
    })
    expect(AuditListQuery.safeParse(query).success).toBe(true)
    for (const family of AUDIT_ACTION_FAMILIES) expect(AuditListQuery.safeParse(auditListQuery(filters({ family }))).success, family).toBe(true)
  })

  test("the families are PLT-10's catalogue's, but for those only the platform's chain holds", () => {
    const catalogue = readFileSync(new URL('../../../../platform-api/src/audit/catalogue.ts', import.meta.url), 'utf8')
    const families = new Set([...catalogue.matchAll(/^  '([a-z_]+)\.[a-z_.]+': \{/gm)].map(m => m[1]!))
    expect(families.size).toBeGreaterThan(20)
    // HND-06's oauth.* rows and OPS-14's legal.* rows belong to a person, never to an organisation (orgId null), so no
    // organisation's log shows them.
    const platformOnly = ['platform', 'waitlist', 'oauth', 'legal']
    expect([...AUDIT_ACTION_FAMILIES].sort() as string[]).toEqual([...families].filter(f => !platformOnly.includes(f)).sort())
    expect(new Set(AUDIT_ACTION_FAMILIES).size).toBe(AUDIT_ACTION_FAMILIES.length)
  })

  test('the export body: the same filters, and PLT-10\'s schema accepts it', () => {
    const body = auditExportBody(filters({ family: 'invitation', actor: 'api_token', outcome: 'denied' }), 'csv')
    expect(body).toEqual({ format: 'csv', separator: 'comma', timeZone: browserTimeZone() ?? 'UTC', ...auditRange(filters()), filters: { action: ['invitation.*'], actorType: 'api_token', outcome: 'denied' } })
    expect(AuditExportBody.safeParse(body).success).toBe(true)
    expect(auditExportBody(filters(), 'jsonl')).toEqual({ format: 'jsonl', ...auditRange(filters()) })
    expect(AuditExportBody.safeParse(auditExportBody(filters(), 'jsonl')).success).toBe(true)
    expect(AuditExportBody.safeParse({ ...body, separator: 'tab' }).success).toBe(false)
  })

  test('actors: a member, a kind of actor, or anyone; nothing else', () => {
    expect(actorFilter('')).toEqual({})
    expect(actorFilter('user:')).toEqual({})
    expect(actorFilter('runner')).toEqual({ actorType: 'runner' })
    expect(actorFilter('robot')).toEqual({})
    expect(actorFilter('api_token:t-1')).toEqual({ actorType: 'api_token', actorId: 't-1' })
    expect(actorFilter('api_token:')).toEqual({})
  })

  test('SEE-6: the overview is asked with the filters of the list, and the kind goes to all three', () => {
    const values = filters({ kind: 'rights', family: 'member', outcome: 'success', targetId: ' x ' })
    const { limit, ...list } = auditListQuery(values)
    expect(limit).toBe(25)
    expect<object>(auditOverviewQuery(values, 'Asia/Kolkata')).toEqual({ ...list, ...auditRange(values), timeZone: 'Asia/Kolkata' })
    expect(list.kind).toBe('rights')
    expect(auditExportBody(values, 'jsonl').filters).toMatchObject({ kind: 'rights' })
    for (const body of [AuditOverviewQuery.safeParse(auditOverviewQuery(values, 'UTC')), AuditExportBody.safeParse(auditExportBody(values, 'jsonl'))]) expect(body.success).toBe(true)
  })

  test('SEE-6: the address holds the filters, comes back the same, and forgives what nobody knows', () => {
    expect(auditAddress(filters(), NOW)).toBe('')
    expect(auditFiltersOf('', NOW)).toEqual(filters())
    const week = { from: '2026-11-25', to: '2026-12-01' }
    expect(auditAddress(filters(week), NOW)).toBe('?days=7')
    for (const values of [
      filters(week), filters({ from: '2026-10-01', to: '2026-10-31' }), filters({ from: '2026-11-30', to: '2026-11-30', actor: 'user:abc', outcome: 'denied' }),
      filters({ kind: 'taken_out', actor: 'api_token:t 1&x=2', family: 'git', targetType: 'a+b', targetId: 'ü/#?', outcome: 'failure' }),
    ]) expect(auditFiltersOf(auditAddress(values, NOW), NOW)).toEqual(values)
    // "the last 7 days" of yesterday's bookmark are the last 7 days of today
    expect(auditFiltersOf('?days=7', new Date(2026, 11, 2))).toMatchObject({ from: '2026-11-26', to: '2026-12-02' })
    for (const wrong of ['?days=0', '?days=7.5', '?days=9999', '?days=x', '?from=2026-13-01&to=2026-12-01', '?from=2026-12-01&to=2026-01-01', '?from=2020-01-01&to=2026-12-01', '?kind=nope&action=nope&outcome=nope&who=robot', '?kind=__proto__']) {
      expect([wrong, auditFiltersOf(wrong, NOW)]).toEqual([wrong, filters()])
    }
  })

  test('the key changes with any filter; the file name; the details preview', () => {
    expect(auditFiltersKey(filters())).toBe(auditFiltersKey(filters()))
    expect(auditFiltersKey(filters({ outcome: 'failure' }))).not.toBe(auditFiltersKey(filters()))
    expect(auditFiltersKey(filters({ kind: 'read' }))).not.toBe(auditFiltersKey(filters()))
    expect(auditFiltersKey(filters({ targetId: ' x ' }))).toBe(auditFiltersKey(filters({ targetId: 'x' })))
    expect(auditExportFileName('acme-dev', filters(), 'csv')).toBe('audit-acme-dev-2026-11-02-2026-12-01.csv')
    expect(auditExportFileName('a/../b', filters(), 'jsonl')).toBe('audit-ab-2026-11-02-2026-12-01.jsonl')
    expect(detailsPreview({})).toBe('')
    expect(detailsPreview({ name: '<img src=x onerror=alert(1)>' })).toBe('{"name":"<img src=x onerror=alert(1)>"}')
    expect(detailsPreview({ long: 'x'.repeat(500) })).toHaveLength(160)
  })
})

/** A response whose body sends `chunks`, then either ends or breaks. */
function streamed(chunks: string[], breakAfter = false, requestId = 'req_export_1'): Response {
  const encoder = new TextEncoder()
  let i = 0
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (i < chunks.length) controller.enqueue(encoder.encode(chunks[i++]!))
      else if (breakAfter) controller.error(new TypeError('network error'))
      else controller.close()
    },
  })
  return new Response(body, { status: 200, headers: { 'content-type': 'text/csv', 'x-request-id': requestId } })
}

function fakeFile() {
  const written: string[] = []
  const state = { closed: false, aborted: false }
  const writable: WritableFile = {
    write: async data => void written.push(new TextDecoder().decode(data)),
    close: async () => void (state.closed = true),
    abort: async () => void (state.aborted = true),
  }
  const file: PickedFile = { createWritable: async () => writable }
  return { file, written, state }
}

describe('the export (C1, C2)', () => {
  test('C1: detected by the property, never by name; the picker is called at once with the file name and type', () => {
    expect(canPickFile({})).toBe(false)
    expect(canPickFile({ showSaveFilePicker: undefined })).toBe(true)
    expect(pickExportFile({}, 'a.csv', 'csv')).toBeNull()
    const calls: unknown[] = []
    const win = { showSaveFilePicker: (options: unknown) => { calls.push(options); return Promise.resolve(fakeFile().file) } }
    const picked = pickExportFile(win, 'audit-acme.csv', 'csv')
    // Synchronously: before any await of the click handler
    expect(calls).toEqual([{ suggestedName: 'audit-acme.csv', types: [{ description: 'CSV', accept: { 'text/csv': ['.csv'] } }] }])
    expect(picked).toBeInstanceOf(Promise)
  })

  test('a picked file is written as the answer arrives, then closed; no Blob', async () => {
    const { file, written, state } = fakeFile()
    const blobs: Blob[] = []
    const seen: number[] = []
    const result = await runAuditExport({ picked: Promise.resolve(file), request: async () => streamed(['a,b\n', '1,2\n3,4\n']), saveBlob: b => blobs.push(b), onLines: n => seen.push(n) }, 'csv')
    expect(result).toEqual({ kind: 'saved', lines: 3 })
    expect(written.join('')).toBe('a,b\n1,2\n3,4\n')
    expect(state).toEqual({ closed: true, aborted: false })
    expect(blobs).toEqual([])
    expect(seen).toEqual([1, 3])
    expect(exportRows(3, 'csv')).toBe(2)
    expect(exportRows(4, 'jsonl')).toBe(2)
    expect(exportRows(0, 'jsonl')).toBe(0)
  })

  test('without a picker: one Blob once the answer is complete', async () => {
    const blobs: Blob[] = []
    const result = await runAuditExport({ picked: null, request: async () => streamed(['{"type":"audit_export"}\n', '{"type":"platform_event"}\n{"type":"audit_export_end"}\n']), saveBlob: b => blobs.push(b) }, 'jsonl')
    expect(result).toEqual({ kind: 'saved', lines: 3 })
    expect(blobs).toHaveLength(1)
    expect(blobs[0]!.type).toBe('application/x-ndjson')
    expect(await blobs[0]!.text()).toBe('{"type":"audit_export"}\n{"type":"platform_event"}\n{"type":"audit_export_end"}\n')
  })

  test('C2: the line count passes 100,000 as it streams, so the page can say a smaller range is faster', async () => {
    const big = 'x\n'.repeat(EXPORT_LARGE_ROWS + 1)
    let last = 0
    await runAuditExport({ picked: null, request: async () => streamed([big]), saveBlob: () => {}, onLines: n => (last = n) }, 'csv')
    expect(last).toBeGreaterThan(EXPORT_LARGE_ROWS)
    expect(words['web.settings.audit.export.large']).toContain('{{max}}')
  })

  test('a stream that breaks after its first chunk: no Blob, the picked file aborted, the request id named', async () => {
    const blobs: Blob[] = []
    const error = await runAuditExport({ picked: null, request: async () => streamed(['a,b\n1,2\n'], true, 'req_broken_9'), saveBlob: b => blobs.push(b) }, 'csv').catch(e => e)
    expect(error).toBeInstanceOf(ExportStreamFailed)
    expect(blobs).toEqual([])
    expect(exportProblem(error)).toEqual({ key: 'web.settings.audit.export.failedWithId', values: { requestId: 'req_broken_9' } })

    const { file, state } = fakeFile()
    await runAuditExport({ picked: Promise.resolve(file), request: async () => streamed(['a,b\n'], true), saveBlob: () => {} }, 'csv').catch(() => {})
    expect(state).toEqual({ closed: false, aborted: true })
  })

  test('cancelling the save dialog sends nothing', async () => {
    let requested = 0
    const result = await runAuditExport({ picked: Promise.reject(new DOMException('The user aborted a request.', 'AbortError')), request: async () => { requested++; return streamed([]) }, saveBlob: () => {} }, 'csv')
    expect(result).toEqual({ kind: 'cancelled' })
    expect(requested).toBe(0)
  })

  test('refusals: export_running, export_too_large, a 500 with its request id, 429', () => {
    const err = (status: number, code: string, details?: unknown, extra = {}) => new PlatformApiError({ status, code: code as never, message: 'x', requestId: 'req_500_1', details, ...extra })
    expect(exportProblem(err(409, 'conflict', { reason: 'export_running' }))).toEqual({ key: 'web.settings.audit.export.running' })
    expect(exportProblem(err(409, 'conflict', { reason: 'export_too_large' }))).toEqual({ key: 'web.settings.audit.export.tooLarge' })
    expect(exportProblem(err(500, 'internal'))).toEqual({ key: 'web.settings.audit.export.failedWithId', values: { requestId: 'req_500_1' } })
    expect(exportProblem(err(429, 'rate_limited', undefined, { retryAfterSeconds: 600 }))).toMatchObject({ key: 'web.common.rateLimited', values: { seconds: 600 } })
    expect(exportProblem(new ExportStreamFailed(undefined))).toEqual({ key: 'web.settings.audit.export.failed' })
    expect(words['web.settings.audit.export.running']).toBe('Exporting…')
  })
})

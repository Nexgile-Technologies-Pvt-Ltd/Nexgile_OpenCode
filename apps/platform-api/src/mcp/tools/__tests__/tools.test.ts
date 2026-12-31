/**
 * HND-01 step 4, the tools' own logic with no database: where a key is looked up (`pickOne`: one match, none,
 * `ambiguous_item` with the organisations, an organisation that refuses), the pages of `read_spec_document`, the
 * acceptance list of `get_work_item`, the merged pages of `list_work_items`, how SPC refusals become tool errors, and
 * `requestId` replay.
 */
import { describe, expect, test } from 'bun:test'
import { ApiError } from '../../../http/errors.ts'
import { MemoryIdempotencyStore } from '../../../http/middleware/idempotency.ts'
import { decodeCursor } from '../../../modules/orgs/store.ts'
import { McpToolFailure, toolErrorOf } from '../../errors.ts'
import { withRequestId } from '../../idempotency.ts'
import { mergePages } from '../../reads.ts'
import type { McpOrganisation } from '../../store.ts'
import { acceptanceOf } from '../get-work-item.ts'
import { OrgRefused, pickOne } from '../lookup.ts'
import { pageOf } from '../read-spec-document.ts'

const org = (slug: string): McpOrganisation => ({ id: `01900000-0000-7000-8000-${slug.padStart(12, '0').slice(-12)}`, slug, name: slug, standing: { role: 'editor' } })
const ACME = org('acme')
const GLOBEX = org('globex')

const codeOf = async (p: Promise<unknown>) => {
  try {
    await p
    return 'ok'
  } catch (err) {
    return err instanceof McpToolFailure ? { code: err.code, details: err.details } : String(err)
  }
}

describe('pickOne', () => {
  test('one match is the answer, with its organisation', async () => {
    const found = await pickOne([ACME, GLOBEX], 'NEX-2', async (o) => (o === GLOBEX ? 'item' : null))
    expect(found).toEqual({ org: GLOBEX, hit: 'item' })
  })

  test('a key in two organisations answers ambiguous_item naming both; none answers not_found', async () => {
    expect(await codeOf(pickOne([ACME, GLOBEX], 'NEX-2', async () => 'item'))).toEqual({ code: 'ambiguous_item', details: { organisations: ['acme', 'globex'] } })
    expect(await codeOf(pickOne([ACME, GLOBEX], 'NEX-2', async () => null))).toEqual({ code: 'not_found', details: undefined })
    expect(await codeOf(pickOne([], 'NEX-2', async () => 'item'))).toEqual({ code: 'not_found', details: undefined })
  })

  test("an organisation whose gate refuses is skipped when another has the key; its refusal answers when none does", async () => {
    const sso = new OrgRefused('forbidden', 'sign in through SSO', { reason: 'sso_required', organisation: 'acme' })
    const found = await pickOne([ACME, GLOBEX], 'NEX-2', async (o) => {
      if (o === ACME) throw sso
      return 'item'
    })
    expect(found.org).toBe(GLOBEX)
    expect(
      await codeOf(
        pickOne([ACME, GLOBEX], 'NEX-2', async (o) => {
          if (o === ACME) throw sso
          return null
        }),
      ),
    ).toEqual({ code: 'forbidden', details: { reason: 'sso_required', organisation: 'acme' } })
    // the one organisation the call names: its refusal is the answer
    expect(await codeOf(pickOne([ACME], 'NEX-2', async () => Promise.reject(sso)))).toEqual({ code: 'forbidden', details: { reason: 'sso_required', organisation: 'acme' } })
  })

  test('any other failure is not swallowed', async () => {
    await expect(pickOne([ACME, GLOBEX], 'NEX-2', async () => Promise.reject(new Error('database down')))).rejects.toThrow('database down')
  })
})

describe('read_spec_document pages', () => {
  test('pages of a 250,000-character document joined are the document', () => {
    const doc = 'abcdefghij'.repeat(25_000)
    const pages: string[] = []
    let offset = 0
    for (;;) {
      const p = pageOf(doc, offset, 100_000)
      pages.push(p.markdown)
      expect(p.total).toBe(250_000)
      offset = p.offset + p.markdown.length
      if (!p.truncated) break
    }
    expect(pages.map((p) => p.length)).toEqual([100_000, 100_000, 50_000])
    expect(pages.join('')).toBe(doc)
  })

  test('a page never ends between the halves of a surrogate pair', () => {
    const doc = `${'a'.repeat(9)}😀${'b'.repeat(5)}`
    const first = pageOf(doc, 0, 10)
    expect(first.markdown).toBe('a'.repeat(9))
    const second = pageOf(doc, first.markdown.length, 10)
    expect(first.markdown + second.markdown).toBe(doc)
    expect(pageOf(doc, 999, 10)).toEqual({ markdown: '', offset: doc.length, total: doc.length, truncated: false })
  })
})

describe('get_work_item acceptance', () => {
  test("the item's own lines, then each linked criterion with its text (or its id alone)", () => {
    expect(acceptanceOf(['Shows an error'], [{ id: '1.1', text: 'WHEN the user signs in THEN …' }, { id: 'gone:2', text: null }])).toEqual([
      'Shows an error',
      '1.1: WHEN the user signs in THEN …',
      'gone:2',
    ])
  })
})

describe('list_work_items pages across organisations', () => {
  test('newest change first across pages, cut to the limit, with a cursor of the last row', () => {
    const row = (us: string, id: string) => ({ us, id })
    const a = [row('300', '01900000-0000-7000-8000-00000000000a'), row('100', '01900000-0000-7000-8000-00000000000b')]
    const b = [row('200', '01900000-0000-7000-8000-00000000000c'), row('200', '01900000-0000-7000-8000-00000000000d')]
    const page = mergePages([a, b], 3)
    expect(page.items.map((r) => r.id.slice(-1))).toEqual(['a', 'd', 'c'])
    expect(decodeCursor(page.nextCursor ?? undefined)).toEqual({ us: '200', id: '01900000-0000-7000-8000-00000000000c' })
    expect(mergePages([a, b], 4).nextCursor).toBeNull()
  })
})

describe('SPC refusals as tool errors', () => {
  const code = (err: unknown) => (toolErrorOf(err)?.structuredContent as { code: string } | undefined)?.code
  test('SPC-10 and SPC-04 codes keep their meaning; anything unknown is left to the caller', () => {
    expect(code(new ApiError('needs_person'))).toBe('needs_person')
    expect(code(new ApiError('assigned_to_other', undefined, { details: { assigneeId: 'u', assigneeName: 'Dana' } }))).toBe('assigned_to_other')
    expect(code(new ApiError('blocked_reason_required'))).toBe('blocked_reason_required')
    expect(code(new ApiError('version_conflict'))).toBe('version_conflict')
    expect(code(new ApiError('secret_in_comment', undefined, { details: { rule: 'github-pat' } }))).toBe('secret_found')
    expect(code(new ApiError('repository_not_connected', undefined, { details: { repo: 'acme/app' } }))).toBe('repository_not_connected')
    expect(code(new ApiError('limit_reached'))).toBe('limit_reached')
    expect(code(new ApiError('anchor_ambiguous', undefined, { details: { count: 2 } }))).toBe('anchor_ambiguous')
    // SPC-04 names the anchor's reason 'not_found': its own code wins
    expect(code(new ApiError('anchor_not_found', undefined, { details: { reason: 'not_found' } }))).toBe('anchor_not_found')
    // a generic code with a reason the tools know
    expect(code(new ApiError('validation_failed', undefined, { details: { reason: 'blocked_reason_required' } }))).toBe('blocked_reason_required')
    expect(code(new ApiError('suggestions_paused'))).toBe('rate_limited')
    expect(code(new ApiError('org_suspended'))).toBe('forbidden')
    expect(code(new Error('boom'))).toBeUndefined()
  })

  test('validation issues are details.issues; not_found carries nothing that could tell what exists', () => {
    const invalid = toolErrorOf(new ApiError('validation_failed', undefined, { details: [{ path: 'body.url', message: 'is not a GitHub pull request address' }] }))
    expect(invalid?.structuredContent).toMatchObject({ code: 'invalid_input', details: { issues: [{ path: 'body.url', message: 'is not a GitHub pull request address' }] } })
    // the reason stands in the message too: many clients show their agent nothing else
    expect((invalid?.content[0] as { text: string }).text).toContain('url: is not a GitHub pull request address')
    expect(toolErrorOf(new ApiError('not_found', 'Item NEX-2 of acme'))?.structuredContent).toEqual({ code: 'not_found', message: 'Not found, or you cannot open it.' })
  })
})

describe('requestId', () => {
  const store = () => new MemoryIdempotencyStore()
  test('the same requestId of a grant runs once and answers the first result again', async () => {
    const s = store()
    let runs = 0
    const run = async () => ({ result: { comment: { id: `c${++runs}` } }, text: 'ok' })
    const first = await withRequestId(s, 'grant-1', 'add_comment', { item: 'NEX-2', body: 'Which branch?', requestId: 'req_0001' }, run)
    const again = await withRequestId(s, 'grant-1', 'add_comment', { item: 'NEX-2', body: 'Which branch?', requestId: 'req_0001' }, run)
    expect(again).toEqual(first)
    expect(runs).toBe(1)
    // another grant's same requestId is its own
    await withRequestId(s, 'grant-2', 'add_comment', { item: 'NEX-2', body: 'Which branch?', requestId: 'req_0001' }, run)
    expect(runs).toBe(2)
  })

  test('other arguments or another tool with a used requestId answer request_id_reused; no requestId always runs', async () => {
    const s = store()
    const run = async () => ({ ok: true })
    await withRequestId(s, 'g', 'add_comment', { item: 'NEX-2', body: 'one', requestId: 'req_0002' }, run)
    expect(await codeOf(withRequestId(s, 'g', 'add_comment', { item: 'NEX-2', body: 'two', requestId: 'req_0002' }, run))).toEqual({ code: 'request_id_reused', details: undefined })
    expect(await codeOf(withRequestId(s, 'g', 'link_pull_request', { item: 'NEX-2', body: 'one', requestId: 'req_0002' }, run))).toEqual({ code: 'request_id_reused', details: undefined })
    let runs = 0
    for (let i = 0; i < 2; i++) await withRequestId(s, 'g', 'add_comment', { item: 'NEX-2', body: 'x' }, async () => ++runs)
    expect(runs).toBe(2)
  })

  test('a refused call is not kept: the same requestId runs again', async () => {
    const s = store()
    let runs = 0
    const failing = async () => {
      runs++
      throw new McpToolFailure('secret_found', 'no')
    }
    expect(await codeOf(withRequestId(s, 'g', 'add_comment', { item: 'NEX-2', body: 'k', requestId: 'req_0003' }, failing))).toEqual({ code: 'secret_found', details: undefined })
    expect(await codeOf(withRequestId(s, 'g', 'add_comment', { item: 'NEX-2', body: 'k', requestId: 'req_0003' }, failing))).toEqual({ code: 'secret_found', details: undefined })
    expect(runs).toBe(2)
  })
})

/**
 * SPJ-2 in the web app: the Specs home's Archived section (rows, the deletion date, Restore and its states, names as
 * text), the strings of the archive confirmation, and the platform client's calls of the two new routes with the
 * answers checked against their schemas.
 */
import { describe, expect, test } from 'bun:test'
import type { SpecArchivedProjectItem } from '@nexgile/platform-client'
import { createWebPlatformClient } from '../../shell/platform'
import { errorAnswer, fakeFetch, IDS, type Answer, type RecordedRequest } from '../../shell/__tests__/fake-fetch'
import { archivedProjectsStore, specsCache } from '../hooks/useSpecsProject'
import { clearHomeNotice, peekHomeNotice, setHomeNotice } from '../home-notice'
import { ArchivedProjects, SpecsHomeView } from '../pages/SpecsHomePage'
import { SPECS_CONFLICT_KEYS, specsProblem } from '../specs-errors'
import { en, listItem, project, ready, render, textOf } from './fixtures'

const ORG = IDS.acme
const BASE = `/api/v1/orgs/${ORG}`
const now = Date.parse('2026-12-10T12:00:00.000Z')

let next = 0x900
function archivedItem(overrides: Partial<SpecArchivedProjectItem> = {}): SpecArchivedProjectItem {
  next += 1
  return {
    id: `00000000-0000-4000-8000-${next.toString(16).padStart(12, '0')}`,
    key: 'GAP',
    name: 'Gap check',
    description: null,
    visibility: 'private',
    createdBy: null,
    createdAt: '2026-11-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
    archivedAt: '2026-12-01T10:00:00.000Z',
    purgeAfter: '2026-12-31T10:00:00.000Z',
    specsCount: 2,
    featuresCount: 0,
    ...overrides,
  }
}

const quiet = { restoringId: null, problem: null, onRestore: () => {} }

describe('the Archived section of the Specs home', () => {
  test('nothing while loading, after an error, or with no archived project', () => {
    expect(render(<ArchivedProjects snapshot={{ status: 'loading', items: [], complete: false, error: null, truncated: false }} {...quiet} />)).toBe('')
    expect(render(<ArchivedProjects snapshot={{ status: 'error', items: [], complete: false, error: new Error('x'), truncated: false }} {...quiet} />)).toBe('')
    expect(render(<ArchivedProjects snapshot={ready([])} {...quiet} />)).toBe('')
  })

  test('each row: the name, key, the date it is deleted for good, its specs, and a Restore button that names the project', () => {
    const html = render(<ArchivedProjects snapshot={ready([archivedItem(), archivedItem({ key: 'OLD', name: 'Old one', specsCount: 1 })])} {...quiet} />)
    const text = textOf(html)
    expect(html).toContain('aria-labelledby="specs-archived-heading"')
    expect(text).toContain(en('specs.project.archived.title'))
    expect(text).toContain('Gap check')
    expect(text).toContain('Scheduled for deletion on Dec 31, 2026')
    expect(html).toContain('dateTime="2026-12-31T10:00:00.000Z"')
    expect(text).toContain('2 specs')
    expect(text).toContain('1 spec')
    expect(html).toContain('aria-label="Restore Gap check"')
    expect(html).toContain('data-restore-project="GAP"')
    expect(html.indexOf('data-archived-project="GAP"')).toBeLessThan(html.indexOf('data-archived-project="OLD"'))
    // archived projects are not links: they cannot be opened until restored
    expect(html).not.toContain('href=')
  })

  test('a project in which something was signed: until when it can be restored, and that it stays stored', () => {
    const text = textOf(render(<ArchivedProjects snapshot={ready([archivedItem({ staysStored: true })])} {...quiet} />))
    expect(text).toContain('Can be restored until Dec 31, 2026')
    expect(text).toContain(en('specs.project.archived.staysStored'))
    expect(text).not.toMatch(/Scheduled for deletion|permanently deleted/)
    // beside one that goes for good, the section says what holds for most of them
    expect(textOf(render(<ArchivedProjects snapshot={ready([archivedItem({ staysStored: true }), archivedItem({ key: 'OLD' })])} {...quiet} />))).toContain('permanently deleted')
  })

  test('while one row restores, its button says Restoring and every Restore is disabled (one request at a time)', () => {
    const a = archivedItem({ key: 'AA' })
    const b = archivedItem({ key: 'BB' })
    const html = render(<ArchivedProjects snapshot={ready([a, b])} {...quiet} restoringId={a.id} />)
    expect(html.match(/disabled=""/g)?.length).toBe(2)
    expect(textOf(html)).toContain(en('specs.project.archived.restoring'))
    expect(textOf(html).match(/Restoring…/g)?.length).toBe(1)
  })

  test('a refusal shows under its own row only', () => {
    const a = archivedItem({ key: 'AA' })
    const b = archivedItem({ key: 'BB' })
    const problem = specsProblem(errorAnswerError(422, 'limit_reached'))
    const html = render(<ArchivedProjects snapshot={ready([a, b])} {...quiet} problem={{ id: b.id, problem }} />)
    const rowB = html.slice(html.indexOf('data-archived-project="BB"'))
    const rowA = html.slice(html.indexOf('data-archived-project="AA"'), html.indexOf('data-archived-project="BB"'))
    expect(textOf(rowB)).toContain(en('specs.project.errors.limitReached'))
    expect(textOf(rowA)).not.toContain(en('specs.project.errors.limitReached'))
  })

  test('a name that is HTML shows as text', () => {
    const html = render(<ArchivedProjects snapshot={ready([archivedItem({ name: '<img src=x onerror=alert(1)>' })])} {...quiet} />)
    expect(html).not.toContain('<img')
    expect(textOf(html)).toContain('<img src=x onerror=alert(1)>')
  })

  test('the home shows Archived under the projects, and the notice of the last archive or restore in a live region', () => {
    const html = render(
      <SpecsHomeView
        orgSlug="acme-dev"
        orgName="Acme Dev"
        mayCreate
        snapshot={ready([listItem({ key: 'NC', name: 'Nexgile Checkout' })])}
        now={now}
        onRetry={() => {}}
        archived={{ snapshot: ready([archivedItem()]), ...quiet }}
        notice={en('specs.project.archived.restored', { name: 'Gap check' })}
      />,
    )
    expect(html.indexOf('data-projects-list')).toBeLessThan(html.indexOf('data-archived-projects'))
    expect(html).toContain('aria-live="polite" data-home-notice=""')
    expect(textOf(html)).toContain('Gap check was restored.')
    // with no live project, the empty state and the Archived section both show
    const empty = render(<SpecsHomeView orgSlug="acme-dev" orgName="Acme Dev" mayCreate snapshot={ready([])} now={now} onRetry={() => {}} archived={{ snapshot: ready([archivedItem()]), ...quiet }} />)
    expect(empty).toContain('data-specs-empty="projects"')
    expect(empty).toContain('data-archived-project="GAP"')
  })
})

describe('the archive strings and refusals', () => {
  test('the confirmation names the project and the date; the done notice too', () => {
    expect(en('specs.project.archive.confirmTitle', { name: 'Gap check' })).toBe('Archive Gap check?')
    expect(en('specs.project.archive.confirmDescription', { name: 'Gap check', date: '18 Jan 2027' })).toContain('It can be restored until 18 Jan 2027.')
    expect(en('specs.project.archive.done', { name: 'Gap check', date: '18 Jan 2027' })).toBe('Gap check was archived. It can be restored until 18 Jan 2027.')
  })

  test("409 not_archived has its own sentence; 404 is gone; 403 is not allowed", () => {
    expect(specsProblem(errorAnswerError(409, 'conflict', { reason: 'not_archived' })).key).toBe(SPECS_CONFLICT_KEYS.not_archived!)
    expect(en(SPECS_CONFLICT_KEYS.not_archived!)).toContain('not archived')
    expect(specsProblem(errorAnswerError(404, 'not_found')).gone).toBe(true)
    expect(specsProblem(errorAnswerError(403, 'forbidden')).notAllowed).toBe(true)
  })

  test('the home notice is kept per organisation until it is cleared', () => {
    setHomeNotice(IDS.acme, 'archived')
    expect(peekHomeNotice(IDS.acme)).toBe('archived')
    expect(peekHomeNotice(IDS.beta)).toBeNull()
    clearHomeNotice(IDS.acme)
    expect(peekHomeNotice(IDS.acme)).toBeNull()
  })
})

describe('SPJ-2 routes through the platform client', () => {
  function setUp(handler: (request: RecordedRequest, index: number) => Answer) {
    const { fetch, requests } = fakeFetch(handler)
    const client = createWebPlatformClient({ onUnauthorized: () => {}, fetch })
    return { client, requests }
  }

  test('the archived list: every page, 100 at a time; an item without purgeAfter fails the schema', async () => {
    specsCache.clear()
    const { client, requests } = setUp((request) => {
      if (request.path === `${BASE}/archived-spec-projects?limit=100`) return { status: 200, body: { items: [archivedItem({ key: 'AA' })], nextCursor: 'c2' } }
      if (request.path === `${BASE}/archived-spec-projects?limit=100&cursor=c2`) return { status: 200, body: { items: [archivedItem({ key: 'BB' })], nextCursor: null } }
      return errorAnswer(404, 'not_found')
    })
    const store = archivedProjectsStore(ORG, client)
    await store.start()
    expect(store.getSnapshot().items.map(p => p.key)).toEqual(['AA', 'BB'])
    expect(requests.map(r => `${r.method} ${r.path}`)).toEqual([`GET ${BASE}/archived-spec-projects?limit=100`, `GET ${BASE}/archived-spec-projects?limit=100&cursor=c2`])
    specsCache.clear()
    const { purgeAfter: _, ...old } = archivedItem()
    const bad = archivedProjectsStore(ORG, setUp(() => ({ status: 200, body: { items: [old], nextCursor: null } })).client)
    await bad.start()
    expect(bad.getSnapshot().status).toBe('error')
    specsCache.clear()
  })

  test('restore posts to the project, and archive deletes it (202 with the purge date)', async () => {
    const id = archivedItem().id
    const { client, requests } = setUp((request) => {
      if (request.method === 'POST') return { status: 200, body: project({ id, myRole: 'owner' }) }
      return { status: 202, body: { id, archivedAt: '2026-12-01T10:00:00.000Z', purgeAfter: '2026-12-31T10:00:00.000Z' } }
    })
    await expect(client.call('specs.projects.restore', { params: { orgId: ORG, projectId: id } })).resolves.toMatchObject({ id })
    await expect(client.call('specs.projects.delete', { params: { orgId: ORG, projectId: id } })).resolves.toMatchObject({ purgeAfter: '2026-12-31T10:00:00.000Z' })
    expect(requests.map(r => `${r.method} ${r.path}`)).toEqual([`POST ${BASE}/spec-projects/${id}/restore`, `DELETE ${BASE}/spec-projects/${id}`])
  })
})

/** An error as the platform client throws it for an answer of `status` and `code`. */
function errorAnswerError(status: number, code: string, details?: unknown): unknown {
  return { status, code, details, requestId: 'req_test_1', message: code }
}

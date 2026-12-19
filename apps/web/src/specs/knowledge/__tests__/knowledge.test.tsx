/**
 * SAG-02 step 10: the Knowledge pages' rules and words (which files may be picked, the status and reason of a file,
 * the sentence of a failed call, who may change files), the browser upload (one request with one Idempotency-Key, a
 * PUT per file with its progress, `objects.complete` per object), a file row and the search's hits (text only, never
 * HTML), the project tab and the organisation settings page. KB-1: images are picked by type or extension (SVG never),
 * over 20 MB refused before any request, and an image's row shows its description as text, with Describe or Edit
 * description for people who may change files.
 */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, type KnowledgeFile, type KnowledgeHit, type KnowledgeVersion } from '@nexgile/platform-client'
import { ProjectFrame } from '../../components/ProjectFrame'
import { en, project, render, textOf } from '../../__tests__/fixtures'
import { orgSettingsRegistry } from '../../../settings/pages/index'
import { DescriptionForm, FileRow, knowledgeDownloadPath, PICK_KEYS, SearchHits, StatusBadge, type FileRowProps } from '../KnowledgePanel'
import { canManageKnowledge, isImageFile, KNOWLEDGE_ACCEPT, knowledgeContentTypeOf, knowledgeProblem, reasonWords, sizeWords, statusWords, stillWorking } from '../model'
import { checkPick, KnowledgePickError, uploadKnowledgeFiles, type PickedFile } from '../upload'

const ORG = '00000000-0000-4000-8000-0000000000a1'
const PROJECT = '00000000-0000-4000-8000-000000000501'
const FILE = '00000000-0000-4000-8000-000000000f01'
const SCRIPT = '<script>alert(1)</script>'

function file(overrides: Partial<KnowledgeFile> = {}): KnowledgeFile {
  return {
    id: FILE,
    projectId: PROJECT,
    name: 'rate-limits.pdf',
    kind: 'file',
    status: 'ready',
    currentVersion: 2,
    contentType: 'application/pdf',
    sizeBytes: 3 * 1024 * 1024,
    description: null,
    refused: null,
    failedReason: null,
    createdBy: '00000000-0000-4000-8000-0000000000b1',
    createdAt: '2026-12-03T10:00:00.000Z',
    updatedAt: '2026-12-03T11:00:00.000Z',
    ...overrides,
  }
}

function rowProps(overrides: Partial<FileRowProps> = {}): FileRowProps {
  const none = () => undefined
  return {
    file: file(),
    orgId: ORG,
    canManage: true,
    locale: 'en',
    addedBy: 'Ann Editor',
    expanded: false,
    versions: null,
    confirmingDelete: false,
    busy: false,
    onToggleVersions: none,
    onRetry: none,
    onAskDelete: none,
    onDelete: none,
    onCancelDelete: none,
    ...overrides,
  }
}

const picked = (name: string, size: number, type = ''): PickedFile => ({ name, size, type, slice: () => new Blob([new Uint8Array(size)]) })

describe('the rules and words', () => {
  test('a picked file is sent with its type, or the type of its extension; anything else is refused', () => {
    expect(knowledgeContentTypeOf({ name: 'a.pdf', type: 'application/pdf' })).toBe('application/pdf')
    expect(knowledgeContentTypeOf({ name: 'notes.md', type: '' })).toBe('text/markdown')
    expect(knowledgeContentTypeOf({ name: 'NOTES.MARKDOWN', type: 'application/octet-stream' })).toBe('text/markdown')
    expect(knowledgeContentTypeOf({ name: 'table.csv', type: 'application/vnd.ms-excel' })).toBe('text/csv')
    expect(knowledgeContentTypeOf({ name: 'page.htm', type: '' })).toBe('text/html')
    expect(knowledgeContentTypeOf({ name: 'readme.txt', type: 'text/plain; charset=utf-8' })).toBe('text/plain')
    expect(knowledgeContentTypeOf({ name: 'setup.exe', type: 'application/x-msdownload' })).toBeNull()
    expect(knowledgeContentTypeOf({ name: 'noextension', type: '' })).toBeNull()
    expect(KNOWLEDGE_ACCEPT).toContain('.docx')
    expect(KNOWLEDGE_ACCEPT).toContain('application/pdf')
  })

  test('KB-1: PNG, JPEG, GIF and WebP by type or extension; SVG, HEIC, TIFF and BMP are not images knowledge takes', () => {
    expect(knowledgeContentTypeOf({ name: 'checkout.png', type: 'image/png' })).toBe('image/png')
    expect(knowledgeContentTypeOf({ name: 'Whiteboard.JPG', type: '' })).toBe('image/jpeg')
    expect(knowledgeContentTypeOf({ name: 'photo.jpeg', type: 'application/octet-stream' })).toBe('image/jpeg')
    expect(knowledgeContentTypeOf({ name: 'diagram.gif', type: '' })).toBe('image/gif')
    expect(knowledgeContentTypeOf({ name: 'wireframe.webp', type: '' })).toBe('image/webp')
    for (const [name, type] of [['logo.svg', 'image/svg+xml'], ['logo.svg', ''], ['phone.heic', 'image/heic'], ['scan.tiff', 'image/tiff'], ['old.bmp', 'image/bmp']] as const) {
      expect(knowledgeContentTypeOf({ name, type })).toBeNull()
    }
    for (const accept of ['image/png', 'image/webp', '.png', '.jpg', '.jpeg', '.gif', '.webp']) expect(KNOWLEDGE_ACCEPT.split(',')).toContain(accept)
    expect(KNOWLEDGE_ACCEPT).not.toContain('svg')
    expect(isImageFile(file({ contentType: 'image/webp' }))).toBe(true)
    expect(isImageFile(file())).toBe(false)
  })

  test("a project's Editors and above and the organisation's Owners and Admins change files", () => {
    expect((['owner', 'admin', 'editor', 'commenter', 'viewer'] as const).map((r) => canManageKnowledge({ projectRole: r }))).toEqual([true, true, true, false, false])
    expect(canManageKnowledge({ projectRole: null })).toBe(false)
    expect((['owner', 'admin', 'editor', 'viewer'] as const).map((r) => canManageKnowledge({ orgRole: r }))).toEqual([true, true, false, false])
  })

  test('each status and each reason has its words; a refusal names the rule and line only', () => {
    for (const status of ['uploading', 'processing', 'ready', 'refused', 'failed'] as const) expect(en(statusWords(status).key)).not.toBe(statusWords(status).key)
    const refused = reasonWords(file({ status: 'refused', refused: { rule: 'aws-access-key', line: 12 } }))!
    expect(en(refused.key, refused.values)).toBe('Refused: line 12 looks like a secret (aws-access-key). Remove it and upload the file again.')
    expect(en(reasonWords(file({ status: 'failed', failedReason: 'timeout' }))!.key)).toContain('took too long')
    expect(en(reasonWords(file({ status: 'failed', failedReason: 'too_large' }))!.key)).toContain('too much text')
    expect(en(reasonWords(file({ status: 'failed', failedReason: 'convert_error' }))!.key)).toContain('could not be converted')
    expect(en(reasonWords(file({ status: 'failed', failedReason: 'upload_rejected' }))!.key)).toContain('did not match')
    expect(reasonWords(file())).toBeNull()
    expect(stillWorking([file(), file({ status: 'processing' })])).toBe(true)
    expect(stillWorking([file(), file({ status: 'failed' })])).toBe(false)
    expect([sizeWords(512, 'en'), sizeWords(1536, 'en'), sizeWords(3 * 1024 * 1024, 'en'), sizeWords(50 * 1024 * 1024, 'en')]).toEqual(['512 B', '1.5 KB', '3.0 MB', '50 MB'])
  })

  test("a failed call's sentence: SAG-02's limits, size, type and switch, then the Specs pages' words", () => {
    const words = (error: unknown) => en(knowledgeProblem(error).key)
    expect(words(new PlatformApiError({ status: 422, code: 'limit_reached', message: 'x', details: { limit: 'knowledge_project_files', max: 1000 } }))).toContain('as many knowledge files here as there can be')
    expect(words(new PlatformApiError({ status: 422, code: 'limit_reached', message: 'x', details: { limit: 'knowledge_org_bytes', max: 1 } }))).toContain('all the space')
    expect(words(new PlatformApiError({ status: 413, code: 'payload_too_large', message: 'x' }))).toContain('50 MB')
    expect(words(new PlatformApiError({ status: 413, code: 'payload_too_large', message: 'x', details: { maxBytes: 20 * 1024 * 1024 } }))).toContain('20 MB knowledge images')
    expect(words(new PlatformApiError({ status: 415, code: 'unsupported_media_type', message: 'x' }))).toContain('PDF, Word')
    expect(words(new PlatformApiError({ status: 403, code: 'feature_disabled', message: 'x' }))).toContain('turned off for now')
    expect(knowledgeProblem(new PlatformApiError({ status: 404, code: 'not_found', message: 'x' })).gone).toBe(true)
    for (const key of Object.values(PICK_KEYS)) expect(en(key, { name: 'a', max: 20, size: '20 MB' })).not.toBe(key)
    expect(en(PICK_KEYS.imageSize, { name: 'huge.png', size: sizeWords(20 * 1024 * 1024, 'en') })).toBe('huge.png is larger than the 20 MB an image may be.')
  })
})

describe('the upload', () => {
  test('one request with one key for the pick, a PUT and objects.complete per file, and the progress of all the bytes', async () => {
    const calls: Array<{ id: string; input: unknown; options: unknown }> = []
    const client = {
      call: async (id: string, input: unknown, options?: unknown) => {
        calls.push({ id, input, options })
        if (id === 'specs.knowledge.project.upload') {
          return {
            files: [file({ id: 'f1', name: 'a.md', status: 'uploading' }), file({ id: 'f2', name: 'b.pdf', status: 'uploading' })],
            uploads: [
              { fileId: 'f1', objectId: 'o1', version: 1, url: 'https://store.test/o1', method: 'PUT', headers: { 'content-type': 'text/markdown' }, expiresAt: '2026-12-03T12:00:00.000Z' },
              { fileId: 'f2', objectId: 'o2', version: 1, url: 'https://store.test/o2', method: 'PUT', headers: {}, expiresAt: '2026-12-03T12:00:00.000Z' },
            ],
          }
        }
        return { object: {} }
      },
    }
    const puts: string[] = []
    const progress: number[] = []
    const files = await uploadKnowledgeFiles(
      {
        client: client as never,
        hash: async (f) => `${f.name.length}`.padStart(64, '0'),
        put: async (url, _headers, f, options) => {
          puts.push(url)
          options.onProgress?.(f.size, f.size)
        },
        newKey: () => 'pick-key',
      },
      { orgId: ORG, projectId: PROJECT },
      [picked(' a.md ', 100), picked('b.pdf', 300, 'application/pdf')],
      { onProgress: (p) => progress.push(p.percent) },
    )
    expect(files.map((f) => f.id)).toEqual(['f1', 'f2'])
    expect(calls.map((c) => c.id)).toEqual(['specs.knowledge.project.upload', 'objects.complete', 'objects.complete'])
    expect(calls[0]!.input).toEqual({
      params: { orgId: ORG, projectId: PROJECT },
      body: {
        files: [
          { name: 'a.md', contentType: 'text/markdown', sizeBytes: 100, sha256: '6'.padStart(64, '0') },
          { name: 'b.pdf', contentType: 'application/pdf', sizeBytes: 300, sha256: '5'.padStart(64, '0') },
        ],
      },
    })
    expect(calls[0]!.options).toMatchObject({ idempotencyKey: 'pick-key' })
    expect(calls.slice(1).map((c) => (c.input as { params: { objectId: string } }).params.objectId)).toEqual(['o1', 'o2'])
    expect(puts).toEqual(['https://store.test/o1', 'https://store.test/o2'])
    expect(progress).toContain(25)
    expect(progress.at(-1)).toBe(100)
  })

  test("the organisation's own files go to its route; a pick SAG-02 would refuse is refused before any request", async () => {
    const ids: string[] = []
    const client = { call: async (id: string) => (ids.push(id), { files: [], uploads: [] }) }
    await uploadKnowledgeFiles({ client: client as never, hash: async () => '0'.repeat(64), put: async () => undefined }, { orgId: ORG, projectId: null }, [picked('a.md', 1)])
    expect(ids).toEqual(['specs.knowledge.org.upload'])
    const reason = (files: PickedFile[]) => {
      try {
        checkPick(files)
        return null
      } catch (error) {
        return error instanceof KnowledgePickError ? [error.reason, error.index] : error
      }
    }
    expect(reason([picked('a.md', 1), picked('setup.exe', 10, 'application/x-msdownload')])).toEqual(['type', 1])
    expect(reason([picked('empty.md', 0)])).toEqual(['empty', 0])
    expect(reason([picked('a/b.md', 1)])).toEqual(['name', 0])
    expect(reason(Array.from({ length: 21 }, (_, i) => picked(`${i}.md`, 1)))).toEqual(['count', 0])
    expect(reason([picked('ok.md', 1)])).toBeNull()
    // KB-1: an image over 20 MB is refused before anything is sent; exactly 20 MB and a 30 MB PDF are not
    expect(reason([picked('ok.md', 1), picked('huge.png', 20 * 1024 * 1024 + 1)])).toEqual(['imageSize', 1])
    expect(reason([picked('edge.webp', 20 * 1024 * 1024)])).toBeNull()
    expect(reason([picked('big.pdf', 30 * 1024 * 1024, 'application/pdf')])).toBeNull()
    expect(reason([picked('empty.png', 0)])).toEqual(['empty', 0])
  })
})

describe('the parts of the page', () => {
  test('a row: name, status, size, version, who and when; Delete asks once more inline; a viewer gets no change control', () => {
    const html = render(<FileRow {...rowProps()} />)
    const text = textOf(html)
    expect(text).toContain('rate-limits.pdf')
    expect(text).toContain('Ready')
    expect(text).toContain('3.0 MB · version 2 · Ann Editor')
    expect(html).toContain('data-knowledge-delete=""')
    expect(html).not.toContain('data-knowledge-retry')
    expect(render(<FileRow {...rowProps({ confirmingDelete: true })} />)).toContain('Delete rate-limits.pdf and all its versions?')
    const viewer = render(<FileRow {...rowProps({ canManage: false, file: file({ status: 'failed', failedReason: 'timeout' }) })} />)
    expect(viewer).not.toContain('data-knowledge-delete')
    expect(viewer).not.toContain('data-knowledge-retry')
    expect(textOf(viewer)).toContain('took too long')
    expect(render(<FileRow {...rowProps({ file: file({ status: 'failed', failedReason: 'convert_error' }) })} />)).toContain('data-knowledge-retry=""')
  })

  test("KB-1: an image's row shows its description as text; managers get Describe or Edit description, a viewer neither", () => {
    const image = (overrides: Partial<KnowledgeFile> = {}) => file({ name: 'checkout.png', contentType: 'image/png', sizeBytes: 38_233, ...overrides })
    const described = render(<FileRow {...rowProps({ file: image({ description: `The checkout screen ${SCRIPT} 🛒 شاشة` }) })} />)
    expect(textOf(described)).toContain('Description: The checkout screen')
    expect(textOf(described)).toContain('🛒 شاشة')
    expect(described).not.toContain('<script>')
    expect(described).toContain('data-knowledge-describe=""')
    expect(described).toContain('aria-label="Edit the description of checkout.png"')
    const bare = render(<FileRow {...rowProps({ file: image() })} />)
    expect(textOf(bare)).toContain('No description yet')
    expect(bare).toContain('aria-label="Describe checkout.png"')
    const viewer = render(<FileRow {...rowProps({ canManage: false, file: image({ description: 'Pay now button' }) })} />)
    expect(textOf(viewer)).toContain('Description: Pay now button')
    expect(viewer).not.toContain('data-knowledge-describe')
    expect(render(<FileRow {...rowProps({ canManage: false, file: image() })} />)).not.toContain('data-knowledge-description')
    // a PDF takes no description
    expect(render(<FileRow {...rowProps()} />)).not.toContain('data-knowledge-describe')
    // while describing: the form holds the description, the shown text and the button go
    const open = render(<FileRow {...rowProps({ file: image({ description: 'Pay now' }), describing: true, describeError: 'Refused: it looks like a secret.' })} />)
    expect(open).toContain('data-knowledge-describe-form=""')
    expect(open).toContain('>Pay now</textarea>')
    expect(open).not.toContain('data-knowledge-description=""')
    expect(open).not.toContain('data-knowledge-describe=""')
    expect(textOf(open)).toContain('Refused: it looks like a secret.')
    expect(textOf(open)).toContain('7 of 2000 characters')
  })

  test('KB-1: the description form counts characters and refuses more than 2,000 before any request', () => {
    const none = () => undefined
    const long = render(<DescriptionForm name="a.png" initial={'x'.repeat(2001)} busy={false} error={null} onSave={none} onCancel={none} />)
    expect(textOf(long)).toContain('A description can be at most 2000 characters.')
    expect(long).toMatch(/data-knowledge-describe-save=""[^>]*disabled|disabled[^>]*data-knowledge-describe-save=""/)
    const edge = render(<DescriptionForm name="a.png" initial={'x'.repeat(2000)} busy={false} error={null} onSave={none} onCancel={none} />)
    expect(textOf(edge)).toContain('2000 of 2000 characters')
    expect(edge).not.toContain('role="alert"')
    expect(render(<DescriptionForm name="a.png" initial={null} busy={true} error={null} onSave={none} onCancel={none} />)).toContain('Saving…')
  })

  test('a refused row names the rule and line; names are text, never HTML', () => {
    const html = render(<FileRow {...rowProps({ file: file({ name: SCRIPT, status: 'refused', refused: { rule: 'github-pat', line: 3 } }) })} />)
    expect(html).not.toContain('<script>')
    expect(html).toContain('&lt;script&gt;')
    expect(textOf(html)).toContain('line 3 looks like a secret (github-pat)')
    expect(render(<StatusBadge status="refused" />)).toContain('data-knowledge-status="refused"')
  })

  test('versions, newest first, each with its download link through the session; one not stored has none', () => {
    const versions: KnowledgeVersion[] = [
      { version: 2, contentType: 'application/pdf', sizeBytes: 2048, sha256: 'a'.repeat(64), uploadedBy: null, uploadedAt: '2026-12-03T11:00:00.000Z', downloadable: true },
      { version: 1, contentType: 'application/pdf', sizeBytes: 1024, sha256: 'b'.repeat(64), uploadedBy: null, uploadedAt: '2026-12-02T11:00:00.000Z', downloadable: false },
    ]
    const html = render(<FileRow {...rowProps({ expanded: true, versions })} />)
    expect(html).toContain(`href="${knowledgeDownloadPath(ORG, FILE, 2)}"`)
    expect(knowledgeDownloadPath(ORG, FILE, 2)).toBe(`/api/v1/orgs/${ORG}/knowledge/${FILE}/versions/2/download`)
    expect(html).not.toContain('versions/1/download')
    expect(textOf(html)).toContain('Not stored')
    expect(html).toContain('aria-expanded="true"')
  })

  test("the search's hits: file, heading path and snippet as text; none found says so", () => {
    const hits: KnowledgeHit[] = [
      { fileId: FILE, name: 'rate-limits.pdf', version: 2, projectId: PROJECT, headingPath: ['Limits', 'Per minute'], snippet: `Sixty requests ${SCRIPT}`, score: 0.5 },
      { fileId: 'f-org', name: 'glossary.md', version: 1, projectId: null, headingPath: [], snippet: 'A word', score: 0.2 },
    ]
    const html = render(<SearchHits hits={hits} query="limits" />)
    expect(textOf(html)).toContain('Limits › Per minute')
    expect(textOf(html)).toContain('Organisation file')
    expect(html).not.toContain('<script>')
    expect(textOf(render(<SearchHits hits={[]} query="nothing" />))).toContain('Nothing matches “nothing”')
  })

  test('the project tab and the organisation settings page', () => {
    const frame = render(<ProjectFrame orgSlug="acme-dev" project={project()} current="knowledge"><p /></ProjectFrame>)
    expect(frame).toContain('href="/o/acme-dev/specs/NEX/knowledge"')
    expect(frame).toMatch(/aria-current="page"[^>]*data-project-tab="knowledge"|data-project-tab="knowledge"[^>]*aria-current="page"/)
    const page = orgSettingsRegistry.page('knowledge')!
    expect([page.titleKey, page.order, page.action, page.minRole]).toEqual(['specs.knowledge.org.title', 200, undefined, undefined])
    expect(en(page.titleKey)).toBe('Knowledge')
  })
})

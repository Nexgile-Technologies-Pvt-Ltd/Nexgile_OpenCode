/**
 * SAG-02 step 10: the Knowledge pages' rules and words (which files may be picked, the status and reason of a file,
 * the sentence of a failed call, who may change files), the browser upload (one request with one Idempotency-Key, a
 * PUT per file with its progress, `objects.complete` per object), a file row and the search's hits (text only, never
 * HTML), the project tab and the organisation settings page. KB-1: images are picked by type or extension (SVG never),
 * over 20 MB refused before any request, and an image's row shows its description as text, with Describe or Edit
 * description for people who may change files. KB-1.3: which rows offer Preview, the preview's address and the words of
 * its refusals, and what it draws: Markdown as elements (never HTML), HTML in a frame with no sandbox token, an image
 * from a blob address with its description as alt text, a PDF loaded only when needed. DRD-1: a file whose reading left
 * something out says so in words with an icon, and its details list each note once with its places.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { KNOWLEDGE_PREVIEW_MAX_BYTES, KNOWLEDGE_READING_NOTES, knowledgePreviewKind, PlatformApiError, type KnowledgeFile, type KnowledgeFileSource, type KnowledgeHit, type KnowledgeReadingNote, type KnowledgeVersion } from '@nexgile/platform-client'
import { setArtifactDocumentKitOrigin, setArtifactFrameKitOrigin } from '@nexgile/shared/artifacts/frame-policy'
import { isolatedFrameHost, setIsolatedFrameHost } from '@nexgile/ui/frames'
import { DEV_FRAMES_ORIGIN } from '../../../host/frames'
import { ProjectFrame } from '../../components/ProjectFrame'
import { en, project, render, textOf } from '../../__tests__/fixtures'
import { orgSettingsRegistry } from '../../../settings/pages/index'
import { DescriptionForm, FileRow, StatusBadge, type FileRowProps } from '../FileRow'
import { AddedWithoutText, LeftOutFiles } from '../AddedFiles'
import { askedName, NamedFiles, NotChecked, SearchHits } from '../SearchHits'
import { addedByWords, arrivals, canManageKnowledge, isImageFile, KNOWLEDGE_ACCEPT, knowledgeContentTypeOf, knowledgeDownloadPath, knowledgeProblem, originalHref, passageWords, readAgain, reasonWords, rereadEach, sizeWords, statusWords, stillWorking, onLaterPages } from '../model'
import { noteFileName } from '../NoteEditor'
import { eventsProjectOf } from '../../editor/registries'
import { KnowledgePreview, loadPreview, PREVIEW_TEXT_MAX_CHARS, PreviewBody, previewOffered, previewProblemOf, previewText } from '../KnowledgePreview'
import { ReadingNoteLine, ReadingNoteList, readingNoteKeys } from '../ReadingNotes'
import { refusedFileProblem } from '../recordings-model'
import { PICK_KEYS, checkPick, inUploadGroups, KnowledgePickError, sortPick, uploadKnowledgeFiles, type PickedFile } from '../upload'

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
    documentId: null,
    folderId: null,
    source: null,
    readingReport: [], pictures: 0,
    languages: [],
    language: null,
    documentState: { state: 'unknown', by: null, version: null, personName: null, at: null, word: null, found: null }, withdrawn: null,
    personalData: null, replacedBy: null, reading: null, attachedTo: null, attachedFiles: 0,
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
    // DRD-11: old Office files and saved emails; the end of the name decides before what the browser says
    expect(knowledgeContentTypeOf({ name: 'Terms.DOC', type: '' })).toBe('application/msword')
    expect(knowledgeContentTypeOf({ name: 'rates.xls', type: 'application/octet-stream' })).toBe('application/vnd.ms-excel')
    expect(knowledgeContentTypeOf({ name: 'Offer.msg', type: '' })).toBe('application/vnd.ms-outlook')
    expect(knowledgeContentTypeOf({ name: 'offer.eml', type: 'application/octet-stream' })).toBe('message/rfc822')
    for (const accept of ['.doc', '.xls', '.ppt', '.rtf', '.odt', '.ods', '.odp', '.msg', '.eml']) expect(KNOWLEDGE_ACCEPT.split(',')).toContain(accept)
    for (const name of ['plan.vsd', 'notes.one']) expect(knowledgeContentTypeOf({ name, type: '' })).toBeNull()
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
    for (const status of ['uploading', 'processing', 'held', 'ready', 'refused', 'failed'] as const) expect(en(statusWords(status).key)).not.toBe(statusWords(status).key)
    const refused = reasonWords(file({ status: 'refused', refused: { rule: 'aws-access-key', line: 12 } }))!
    expect(en(refused.key, refused.values)).toBe('Refused: line 12 looks like a secret (aws-access-key). Remove it and upload the file again.')
    // the kind of secret in words, not by the name of its rule
    const named = reasonWords(file({ status: 'refused', refused: { rule: 'secret.named-password', line: 5 } }))!
    expect(en(named.key, named.values)).toBe('Refused: line 5 looks like a secret (a password or a key next to its name). Remove it and upload the file again.')
    // an image has no lines, and its description is the first thing to look at
    const image = reasonWords(file({ status: 'refused', contentType: 'image/png', refused: { rule: 'secret.aws-access-key', line: 3 } }))!
    expect(en(image.key, image.values)).toBe('Refused: the description, or the text in the image, looks like it holds a secret (an AWS access key). Edit the description, or cover the secret in the image and upload it again.')
    // nobody uploads a file that a sync copies: its original is changed
    const source = { state: 'current', disconnected: false } as unknown as NonNullable<KnowledgeFile['source']>
    const synced = reasonWords(file({ status: 'refused', refused: { rule: 'aws-access-key', line: 12 }, source }))!
    expect(en(synced.key, synced.values)).toBe('Refused: line 12 looks like a secret (aws-access-key). Remove it in the original: the next sync reads the file again.')
    expect(reasonWords(file({ status: 'refused', refused: { rule: 'aws-access-key', line: 12 }, source: { ...source, disconnected: true } }))).toEqual(refused)
    // a note of the editor is no file that somebody uploads again
    const note = reasonWords(file({ status: 'refused', refused: { rule: 'aws-access-key', line: 3 }, documentId: '01a2a8b1-ce72-7069-bc50-f37ceded9954' }))!
    expect(en(note.key, note.values)).toBe('Refused: line 3 looks like a secret (aws-access-key). Take it out of the text: searches find the note again a few seconds later.')
    expect(en(reasonWords(file({ status: 'failed', failedReason: 'timeout' }))!.key)).toContain('took too long')
    expect(en(reasonWords(file({ status: 'failed', failedReason: 'too_large' }))!.key)).toContain('too much text')
    expect(en(reasonWords(file({ status: 'failed', failedReason: 'convert_error' }))!.key)).toContain('could not be converted')
    // an image has no text to convert: it could not be opened
    expect(en(reasonWords(file({ status: 'failed', failedReason: 'convert_error', contentType: 'image/jpeg' }))!.key)).toContain('This picture could not be opened')
    expect(en(reasonWords(file({ status: 'failed', failedReason: 'upload_rejected' }))!.key)).toContain('did not match')
    expect(reasonWords(file())).toBeNull()
    expect(stillWorking([file(), file({ status: 'processing' })])).toBe(true)
    expect(stillWorking([file(), file({ status: 'failed' })])).toBe(false)
    expect([sizeWords(512, 'en'), sizeWords(1536, 'en'), sizeWords(3 * 1024 * 1024, 'en'), sizeWords(50 * 1024 * 1024, 'en')]).toEqual(['512 B', '1.5 KB', '3.0 MB', '50 MB'])
  })

  test('a file that was deleted while it was read in leaves the list, and is not asked for every 3 seconds without end', async () => {
    const answers: Record<string, () => Promise<KnowledgeFile>> = {
      a: async () => file({ id: 'a' }),
      deleted: () => Promise.reject(new PlatformApiError({ status: 404, code: 'not_found', message: 'Not found.' })),
      offline: () => Promise.reject(new TypeError('Failed to fetch')),
      busy: () => Promise.reject(new PlatformApiError({ status: 429, code: 'rate_limited', message: 'Too many requests.' })),
    }
    const found = await rereadEach(['a', 'deleted', 'offline', 'busy'].map((id) => ({ id })), (id) => answers[id]!())
    // what only could not be read now stays as it was, and is asked for again
    expect({ changed: found.changed.map((f) => f.id), gone: found.gone }).toEqual({ changed: ['a'], gone: ['deleted'] })
    const panel = readFileSync(new URL('../KnowledgePanel.tsx', import.meta.url), 'utf8')
    expect(panel).toContain('merged(l.files, changed).filter((f) => !gone.includes(f.id))')
  })

  test('a file that arrives is read out once, whichever reading of the list brought its end', () => {
    const onItsWay = (f: KnowledgeFile) => stillWorking([f])
    const ids = (files: readonly KnowledgeFile[]) => files.map((f) => f.id)
    const uploaded = arrivals(new Set(), [file({ id: 'old' }), file({ id: 'a', status: 'uploading' }), file({ id: 'b', status: 'processing' })], onItsWay)
    expect([ids(uploaded.arrived), [...uploaded.waiting]]).toEqual([[], ['a', 'b']])
    // the first page read again because of a project event, and not by the panel's own rereading of the two
    const refreshed = arrivals(uploaded.waiting, [file({ id: 'a' }), file({ id: 'b', status: 'processing' }), file({ id: 'old' })], onItsWay)
    expect([ids(refreshed.arrived), [...refreshed.waiting]]).toEqual([['a'], ['b']])
    const refused = arrivals(refreshed.waiting, [file({ id: 'a' }), file({ id: 'b', status: 'failed' })], onItsWay)
    expect([ids(refused.arrived), refused.waiting.size]).toEqual([['b'], 0])
    // another folder is shown: a file that is not listed any more is not read out later
    expect(arrivals(refreshed.waiting, [file({ id: 'a' })], onItsWay)).toEqual({ arrived: [], waiting: new Set() })
    // the panel reads out from the list itself, not from what one timer fetched
    const panel = readFileSync(new URL('../KnowledgePanel.tsx', import.meta.url), 'utf8')
    expect(panel).toContain('arrivals(onTheirWay.current.working, listed,')
    expect(panel).toContain('arrivals(onTheirWay.current.reading, listed,')
  })

  test("a failed call's sentence: SAG-02's limits, size, type and switch, then the Specs pages' words", () => {
    const words = (error: unknown) => en(knowledgeProblem(error).key)
    expect(words(new PlatformApiError({ status: 422, code: 'limit_reached', message: 'x', details: { limit: 'knowledge_project_files', max: 1000 } }))).toContain('as many knowledge files here as there can be')
    expect(words(new PlatformApiError({ status: 422, code: 'limit_reached', message: 'x', details: { limit: 'knowledge_org_bytes', max: 1 } }))).toContain('all the space')
    expect(words(new PlatformApiError({ status: 413, code: 'payload_too_large', message: 'x' }))).toContain('50 MB')
    expect(words(new PlatformApiError({ status: 413, code: 'payload_too_large', message: 'x', details: { maxBytes: 20 * 1024 * 1024 } }))).toContain('20 MB knowledge images')
    expect(words(new PlatformApiError({ status: 415, code: 'unsupported_media_type', message: 'x' }))).toContain('PDF, Word')
    // DRD-11: a type Knowledge takes, but this server has nothing that reads it
    expect(words(new PlatformApiError({ status: 415, code: 'unsupported_media_type', message: 'x', details: { reason: 'cannot_read_here' } }))).toStartWith("Old Office, OpenDocument and RTF files and saved emails can't be read here now.")
    expect(words(new PlatformApiError({ status: 403, code: 'feature_disabled', message: 'x' }))).toContain('turned off for now')
    expect(knowledgeProblem(new PlatformApiError({ status: 404, code: 'not_found', message: 'x' })).gone).toBe(true)
    // the plan's storage: what is left of it, since the files can be too much for a storage that is far from full
    const storage = knowledgeProblem(new PlatformApiError({ status: 402, code: 'quota_exceeded', message: 'x', details: { limitKey: 'storage.bytes.max', limit: 1_000_000, used: 22_528, resetsAt: null } }))
    expect(en(storage.key, storage.values)).toBe("The organisation's storage has 955 KB left, which is too little for this. Delete files that nobody needs, or change the plan, before uploading.")
    for (const key of Object.values(PICK_KEYS)) expect(en(key, { name: 'a', max: 20, size: '20 MB' })).not.toBe(key)
    expect(en(PICK_KEYS.imageSize, { name: 'huge.png', size: sizeWords(20 * 1024 * 1024, 'en') })).toBe('huge.png is larger than the 20 MB an image may be.')
  })
})

describe('the upload', () => {
  test('a pick goes in requests whose last file starts while its address is still good: 20 files, and at most 50 MB before the last one', () => {
    const sizes = (...mb: number[]) => mb.map((n) => ({ size: n * 1024 * 1024 }))
    const groups = (...mb: number[]) => inUploadGroups(sizes(...mb)).map((group) => group.map((f) => f.size / 1024 / 1024))
    expect(groups()).toEqual([])
    expect(groups(1, 2, 3)).toEqual([[1, 2, 3]])
    // recordings of a meeting: each alone, and small notes go with the one that comes after them
    expect(groups(480, 480, 1)).toEqual([[480], [480], [1]])
    expect(groups(1, 1, 480, 1, 480)).toEqual([[1, 1, 480], [1, 480]])
    expect(groups(50, 1, 1)).toEqual([[50, 1], [1]])
    expect(inUploadGroups(sizes(...Array.from({ length: 45 }, () => 1))).map((g) => g.length)).toEqual([20, 20, 5])
  })

  test('a failed PUT is checked by storage and does not strand the next file or report the first as sent', async () => {
    const calls: string[] = []
    const files = [picked('brief.md', 2253), picked('report.txt', 92)]
    const client = {
      call: async (id: string, input: { params: { objectId?: string } }) => {
        if (id === 'objects.complete') {
          calls.push(`verify ${input.params.objectId}`)
          return {}
        }
        return {
          files: files.map((f) => file({ id: f.name, name: f.name, status: 'uploading' })),
          uploads: files.map((f) => ({ fileId: f.name, objectId: f.name, url: 'https://store.test', headers: {} })),
        }
      },
    }
    const failed: string[] = []
    const added = await uploadKnowledgeFiles({
      client: client as never,
      hash: async () => '0'.repeat(64),
      put: async (_, __, f) => {
        calls.push(`put ${f.name}`)
        if (f === files[0]) throw new Error('network error')
      },
    }, { orgId: ORG, projectId: null }, files, { onUnconfirmed: (f) => failed.push(f.name) })
    expect(calls).toEqual(['put brief.md', 'verify brief.md', 'put report.txt', 'verify report.txt'])
    expect(failed).toEqual(['brief.md'])
    expect(added.map((f) => f.name)).toEqual(['report.txt'])
  })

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

  test('one file that cannot be sent does not hold up the others: it is named with its reason', () => {
    const good = picked('a.md', 1)
    const pdf = picked('b.pdf', 30 * 1024 * 1024, 'application/pdf')
    const sorted = sortPick([picked('empty.md', 0), good, picked('setup.exe', 10, 'application/x-msdownload'), pdf])
    expect(sorted.taken).toEqual([good, pdf])
    expect(sorted.refused.map(({ file: f, reason }) => [f.name, reason])).toEqual([['empty.md', 'empty'], ['setup.exe', 'type']])
    expect(() => sortPick(Array.from({ length: 21 }, (_, i) => picked(`${i}.md`, 1)))).toThrow(KnowledgePickError)

    // files dropped on the page while others are still uploading: refused with a sentence, never left out without a word
    const whileUploading = (files: PickedFile[]) => {
      try {
        return sortPick(files, { uploading: true })
      } catch (error) {
        return error instanceof KnowledgePickError ? error.reason : error
      }
    }
    expect(whileUploading([good, pdf])).toBe('busy')
    expect(whileUploading([picked('empty.md', 0)])).toBe('busy')
    expect(en(PICK_KEYS.busy)).toBe('These files were not added, because other files are still uploading. Add them again when those are done.')
    expect(sortPick([good], { uploading: false }).taken).toEqual([good])

    const problems = sorted.refused.map(({ file: f, reason }) => ({ key: PICK_KEYS[reason], values: { name: f.name } }))
    const words = textOf(render(<LeftOutFiles problems={problems} others />))
    expect(words).toContain(en('specs.knowledge.pick.leftOut', { count: 2 }))
    expect(words).toContain(en('specs.knowledge.pick.empty', { name: 'empty.md' }))
    expect(words).toContain('setup.exe is not a type')
    expect(words).toContain(en('specs.knowledge.pick.othersTaken'))
    const alone = textOf(render(<LeftOutFiles problems={problems.slice(0, 1)} others={false} />))
    expect(alone).toContain(en('specs.knowledge.pick.empty', { name: 'empty.md' }))
    expect(alone).not.toContain(en('specs.knowledge.pick.othersTaken'))
  })

  test('what was refused, failed or waits is named above the list, where its row stands far down by name', () => {
    const files = [file({ id: 'a', name: 'zebra 🎁.md', status: 'refused' }), file({ id: 'b', name: 'scan.pdf', status: 'failed' }), file({ id: 'c', name: 'people.csv', status: 'held' })]
    const html = render(<AddedWithoutText files={files} onShow={() => {}} />)
    const words = textOf(html)
    expect(words).toContain('3 files that you just added cannot be searched as they are:')
    for (const [name, status] of [['zebra 🎁.md', 'Refused'], ['scan.pdf', 'Failed'], ['people.csv', 'Waiting for a decision']] as const) {
      expect(words).toContain(name)
      expect(words).toContain(status)
      expect(html).toContain(`aria-label="See why: ${name}"`)
    }
    expect(textOf(render(<AddedWithoutText files={files.slice(0, 1)} onShow={() => {}} />))).toContain('1 file that you just added cannot be searched as it is:')
    expect(render(<AddedWithoutText files={[]} onShow={() => {}} />)).toBe('')
  })
})

describe('the list read again while files are on their way', () => {
  const page = (names: string[], nextCursor: string | null) => ({ items: names.map((id) => ({ id })), nextCursor })
  const before = ['a', 'b', 'new', 'shown', 'old'].map((id) => ({ id }))

  test('keeps the files that were just added and the one to be shown, though they stand on a later page', () => {
    expect(onLaterPages(page(['a', 'b', 'c'], 'next'), before, new Set(['new', 'shown']))).toEqual([{ id: 'new' }, { id: 'shown' }])
    expect(onLaterPages(page(['a', 'new'], 'next'), before, new Set(['new', 'shown']))).toEqual([{ id: 'shown' }])
  })

  test('keeps nothing that the whole list does not hold any more, and nothing else', () => {
    expect(onLaterPages(page(['a', 'b'], null), before, new Set(['new']))).toEqual([])
    expect(onLaterPages(page(['a'], 'next'), before, new Set(['never here']))).toEqual([])
  })
})

describe('a file the platform refuses for what it is', () => {
  const refusal = (code: string, status: number, details: object) => new PlatformApiError({ status, code, message: 'x', details } as never)
  /** A platform where a file may have 50 bytes, and which reads no .doc now. */
  function platform() {
    const asked: string[][] = []
    const keys: unknown[] = []
    const client = {
      call: async (id: string, input: { body: { files: { name: string; sizeBytes: number }[] } }, options: { idempotencyKey?: string }) => {
        if (id === 'objects.complete') return { object: {} }
        const { files } = input.body
        asked.push(files.map((f) => f.name))
        keys.push(options.idempotencyKey)
        const large = files.findIndex((f) => f.sizeBytes > 50)
        if (large >= 0) throw refusal('payload_too_large', 413, { maxBytes: 50, file: large })
        const old = files.findIndex((f) => f.name.endsWith('.doc'))
        if (old >= 0) throw refusal('unsupported_media_type', 415, { reason: 'cannot_read_here', file: old })
        return { files: files.map((f) => file({ name: f.name })), uploads: files.map((f, i) => ({ fileId: `f${i}`, objectId: f.name, version: 1, url: `https://store.test/${f.name}`, method: 'PUT', headers: {}, expiresAt: '2026-12-03T12:00:00.000Z' })) }
      },
    }
    const puts: [string, string][] = []
    let n = 0
    return { asked, keys, puts, deps: { client: client as never, hash: async () => '0'.repeat(64), put: async (url: string, _headers: object, f: { size: number }) => void puts.push([url, (f as PickedFile).name]), newKey: () => `key-${++n}` } }
  }
  const scope = { orgId: ORG, projectId: PROJECT }

  test('is left out with its name and its limit, and the others are sent to their own addresses', async () => {
    const { asked, keys, puts, deps } = platform()
    const refused: string[] = []
    const onRefused = (f: PickedFile, error: unknown) => {
      const problem = refusedFileProblem(error, f, 'en')
      refused.push(en(problem.key, problem.values))
    }
    const added = await uploadKnowledgeFiles(deps, scope, [picked('large.csv', 51), picked('a.md', 5), picked('old.doc', 5), picked('larger.csv', 900), picked('b.md', 50)], { onRefused })
    expect(added.map((f) => f.name)).toEqual(['a.md', 'b.md'])
    expect(puts).toEqual([['https://store.test/a.md', 'a.md'], ['https://store.test/b.md', 'b.md']])
    expect(asked.map((names) => names.length)).toEqual([5, 4, 3, 2])
    // another body is another request
    expect(new Set(keys).size).toBe(4)
    expect(refused).toEqual(['large.csv is larger than the 50 B a file of its type may be.', 'larger.csv is larger than the 50 B a file of its type may be.', expect.stringContaining('Old Office')])
  })

  test('with a name that is not free here it is named too, and the others are sent', async () => {
    const taken: Record<string, [string, number, object]> = { 'hidden.md': ['name_taken', 409, {}], 'synced.md': ['conflict', 409, { reason: 'file_has_source' }] }
    const { deps } = platform()
    const client = {
      call: async (id: string, input: { body: { files: { name: string }[] } }, options: object) => {
        const at = id === 'objects.complete' ? -1 : input.body.files.findIndex((f) => taken[f.name])
        if (at < 0) return (deps.client as unknown as { call: (...a: unknown[]) => Promise<unknown> }).call(id, input, options)
        const [code, status, details] = taken[input.body.files[at]!.name]!
        throw refusal(code, status, { ...details, file: at })
      },
    }
    const refused: string[] = []
    const onRefused = (f: PickedFile, error: unknown) => {
      const problem = refusedFileProblem(error, f, 'en')
      refused.push(en(problem.key, problem.values))
    }
    const added = await uploadKnowledgeFiles({ ...deps, client: client as never }, scope, [picked('hidden.md', 5), picked('a.md', 5), picked('synced.md', 5)], { onRefused })
    expect(added.map((f) => f.name)).toEqual(['a.md'])
    expect(refused).toEqual([expect.stringMatching(/^hidden\.md: this name is taken here/), expect.stringMatching(/^synced\.md: a file with this name comes from a source/)])
  })

  test('alone, nothing is sent; any other refusal ends the upload', async () => {
    const { puts, deps } = platform()
    const refused: string[] = []
    expect(await uploadKnowledgeFiles(deps, scope, [picked('large.csv', 51)], { onRefused: (f) => void refused.push(f.name) })).toEqual([])
    expect([refused, puts]).toEqual([['large.csv'], []])
    const full = { ...deps, client: { call: async () => Promise.reject(refusal('quota_exceeded', 402, {})) } as never }
    await expect(uploadKnowledgeFiles(full, scope, [picked('a.md', 5)], { onRefused: (f) => void refused.push(f.name) })).rejects.toBeInstanceOf(PlatformApiError)
    expect(refused).toEqual(['large.csv'])
  })
})

describe('the parts of the page', () => {
  test('a row: name, status, size, version, who and when; Delete asks once more inline; a viewer gets no change control', () => {
    const html = render(<FileRow {...rowProps()} />)
    const text = textOf(html)
    expect(text).toContain('rate-limits.pdf')
    expect(text).toContain('Ready')
    expect(text).toContain('3.0 MB · version 2 · Ann Editor')
    // the day of the version, not of the last move to another folder
    const filed = textOf(render(<FileRow {...rowProps({ file: file({ added: { by: null, at: '2026-03-02T09:00:00.000Z' }, updatedAt: '2026-11-20T09:00:00.000Z' }) })} />))
    expect(filed).toContain('Mar 2, 2026')
    expect(filed).not.toContain('Nov 20, 2026')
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
    expect(described).toContain('aria-label="Edit description of checkout.png"')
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
    expect(render(<StatusBadge file={file({ status: 'refused' })} />)).toContain('data-knowledge-status="refused"')
  })

  test('DRD-12: a long file says how far it was read, by pages of a PDF and by parts of anything else', () => {
    const badge = (over: Partial<KnowledgeFile>) => textOf(render(<StatusBadge file={file({ status: 'processing', ...over })} />)).trim()
    const reading = { part: 300, total: 900 }
    expect(badge({ contentType: 'application/pdf', reading })).toBe('Reading: page 300 of 900')
    expect(badge({ contentType: 'text/markdown', reading })).toBe('Reading: part 300 of 900')
    // a short file, and an API from before it
    expect([badge({ contentType: 'application/pdf', reading: null }), textOf(render(<StatusBadge file={{ status: 'processing', contentType: 'application/pdf' }} />)).trim()]).toEqual(['Processing', 'Processing'])
    expect(render(<StatusBadge file={file({ status: 'processing', reading })} />)).toContain('data-knowledge-status="processing"')
  })

  test('DRD-11: an email says how many files were attached to it, and an attached file which email it came with', () => {
    const row = (over: Partial<KnowledgeFile>) => render(<FileRow {...rowProps({ file: file(over), loadAttached: async () => [], onShowFile: () => undefined })} />)
    const email = row({ name: 'Offer.eml', attachedFiles: 2 })
    expect(textOf(email)).toContain('2 attached files')
    expect(email).toContain('aria-expanded="false"')
    expect(email).not.toContain('data-knowledge-attached-to=')
    const attached = row({ name: 'Offer - terms.pdf', attachedTo: { id: 'e1', name: SCRIPT } })
    expect(textOf(attached)).toContain('Attached to')
    expect(attached).toContain('&lt;script&gt;')
    expect(attached).not.toContain(SCRIPT)
    // an email that was itself attached to one says both
    const both = textOf(row({ attachedTo: { id: 'e1', name: 'Offer.eml' }, attachedFiles: 1 }))
    expect(both).toContain('Attached to Offer.eml')
    expect(both).toContain('1 attached file')
    expect(row({})).not.toContain('data-knowledge-attached')
  })

  test('versions, newest first, each with its download link through the session; one not stored has none', () => {
    const versions: KnowledgeVersion[] = [
      { version: 2, contentType: 'application/pdf', sizeBytes: 2048, sha256: 'a'.repeat(64), uploadedBy: null, uploadedAt: '2026-12-03T11:00:00.000Z', downloadable: true, comparable: true, personalData: null },
      { version: 1, contentType: 'application/pdf', sizeBytes: 1024, sha256: 'b'.repeat(64), uploadedBy: null, uploadedAt: '2026-12-02T11:00:00.000Z', downloadable: false, comparable: false, personalData: null },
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
      { fileId: FILE, name: 'rate-limits.pdf', version: 2, projectId: PROJECT, folderPath: [], headingPath: ['Limits', 'Per minute'], snippet: `Sixty requests ${SCRIPT}`, score: 0.5 },
      { fileId: 'f-org', name: 'glossary.md', version: 1, projectId: null, folderPath: [], headingPath: [], snippet: 'A word', score: 0.2 },
    ]
    const html = render(<SearchHits hits={hits} query="limits" />)
    expect(textOf(html)).toContain('Limits › Per minute')
    expect(textOf(html)).toContain('Organisation file')
    expect(html).not.toContain('<script>')
    expect(textOf(render(<SearchHits hits={[]} query="nothing" />))).toContain('Nothing matches “nothing”')
  })

  test('a question that is the name of a file finds the file', () => {
    expect(askedName(' Budget 2026 ')).toBe('Budget 2026')
    expect(askedName('"Tariffs 2026.xlsx"')).toBe('Tariffs 2026.xlsx')
    expect(askedName('x'.repeat(256))).toBe('')
    expect(render(<NamedFiles files={[]} />)).toBe('')
    const html = render(<NamedFiles files={[{ id: 'f1', name: 'Budget 2026.xlsx' }, { id: 'f2', name: '<b>.txt' }]} hrefOf={(id) => `/text/${id}`} />)
    expect(textOf(html)).toContain('Files with these words in their name')
    expect(html).toContain('href="/text/f1"')
    expect(html).toContain('&lt;b&gt;.txt')
  })

  test('a hit shows the words of its passage, without the marks of Markdown; a plain text file is shown as it is', () => {
    const snippet = '## Notice\n1\\. We tell the supplier **within one hour**.\nsnake\\_case, 2 \\* 3, `__init__`'
    expect(passageWords({ name: 'contract.docx', snippet })).toBe('Notice\n1. We tell the supplier within one hour.\nsnake_case, 2 * 3, `__init__`')
    expect(passageWords({ name: 'patterns.txt', snippet })).toBe(snippet)
  })

  test('SRC-6.3: the search names the sources that did not say who may open their files, and says nothing when all did', () => {
    const words = textOf(render(<NotChecked sources={['Rules of the clinic', 'Handbook']} />))
    expect(words).toContain('Files of Rules of the clinic and Handbook match too, but are not shown')
    expect(render(<NotChecked sources={['Rules of the clinic']} />)).toContain('role="status"')
    expect(render(<NotChecked sources={[]} />)).toBe('')
  })

  test('LNG-1: only a hit that no word of the question led to says that it was found by its meaning', () => {
    const hit = (fileId: string, match?: KnowledgeHit['match']): KnowledgeHit => ({ fileId, name: `${fileId}.md`, version: 1, projectId: PROJECT, folderPath: [], headingPath: [], snippet: 'A passage', score: 0.1, ...(match ? { match } : {}) })
    const labels = (hits: KnowledgeHit[]) => textOf(render(<SearchHits hits={hits} query="refund" />)).split('Found by its meaning').length - 1
    expect(labels([hit('a', 'meaning')])).toBe(1)
    expect(labels([hit('a', 'both'), hit('b', 'words'), hit('c')])).toBe(0)
    expect(labels([hit('a', 'meaning'), hit('b', 'words'), hit('c', 'meaning')])).toBe(2)
  })

  test('DRD-1: a file without text says so to a Viewer, in words with an icon and with its name for a screen reader; other files say nothing', () => {
    const scan = render(<FileRow {...rowProps({ canManage: false, file: file({ name: `scan${SCRIPT}.pdf`, readingReport: [{ code: 'no_text', count: 1, places: [] }] }) })} />)
    expect(textOf(scan)).toContain('No text was found in this file. It may be a scan.')
    expect(scan).toMatch(/data-knowledge-reading-note="no_text"><svg[^>]*aria-hidden="true"/)
    expect(scan).toMatch(/<span class="sr-only">scan&lt;script&gt;alert\(1\)&lt;\/script&gt;\.pdf: <\/span>No text was found/)
    expect(scan).toMatch(/<button[^>]*aria-expanded="false"[^>]*aria-label="Details of what was found in scan&lt;script&gt;/)
    expect(scan).not.toContain('data-knowledge-reading-list')
    expect(scan).not.toContain('<script>')
    expect(render(<FileRow {...rowProps()} />)).not.toContain('data-knowledge-reading')
    // an answer of an API without the field
    expect(render(<FileRow {...rowProps({ file: file({ readingReport: undefined as never }) })} />)).not.toContain('data-knowledge-reading')
  })

  test('DRD-1: the details list each note once with its places, at most 20, and how many more there are', () => {
    const list = (report: KnowledgeReadingNote[]) => render(<ReadingNoteList id="notes" name="plan.pdf" report={report} />)
    const several = list([
      { code: 'no_text', count: 1, places: [] },
      { code: 'little_text', count: 27, places: Array.from({ length: 20 }, (_, i) => `page ${i + 1}`) },
    ])
    expect(several.match(/<li/g)).toHaveLength(2)
    expect(several).toContain('aria-label="What was found in plan.pdf"')
    expect(textOf(several)).toContain('page 19, page 20. And 7 more.')
    expect(textOf(several)).toContain('This PDF has very little text for its number of pages. Some pages may be scans.')
    expect(several.match(/data-knowledge-reading-places/g)).toHaveLength(1)
    expect(textOf(list([{ code: 'little_text', count: 2, places: ['page 4', 'Sheet "Rates 2025"'] }]))).toContain('Where: page 4, Sheet "Rates 2025".')
    expect(textOf(list([{ code: 'little_text', count: 2, places: ['page 4', 'page 5'] }]))).not.toContain('more')
    const missing = textOf(list([{ code: 'pages_left_out', count: 101, places: ['page 7', 'pages 801 to 900'] }]))
    expect(missing).toContain('Part of this file is missing (101).')
    expect(missing).toContain('Where: page 7, pages 801 to 900.')
    // the line under the name counts the others
    expect(textOf(render(<ReadingNoteLine name="plan.pdf" report={[{ code: 'no_text', count: 1, places: [] }, { code: 'little_text', count: 1, places: [] }]} />))).toContain('It may be a scan. And 1 more note.')
  })

  test('DRD-11: attached files that are not here are counted, with their names in the list', () => {
    const report: KnowledgeReadingNote[] = [{ code: 'attachments_left_out', count: 2, places: ['song.mp3', 'the 3rd file'] }]
    expect(textOf(render(<ReadingNoteLine name="Offer.eml" report={report} />))).toContain('Files attached to this email are not here (2).')
    expect(textOf(render(<ReadingNoteList id="notes" name="Offer.eml" report={report} />))).toContain('Where: song.mp3, the 3rd file.')
  })

  test('DRD-8: pictures nobody read are counted, with their places in the list', () => {
    const report: KnowledgeReadingNote[] = [{ code: 'pictures', count: 2, places: ['picture 1 under "Refunds"', 'picture 2 on slide 5'] }]
    expect(textOf(render(<ReadingNoteLine name="deck.pptx" report={report} />))).toContain('This file has pictures that were not read (2).')
    expect(textOf(render(<ReadingNoteList id="notes" name="deck.pptx" report={report} />))).toContain('Where: picture 1 under "Refunds", picture 2 on slide 5.')
    // browsers know no type for a drawing, so its name decides
    expect(knowledgeContentTypeOf({ name: 'Flow.VSDX', type: '' })).toBe('application/vnd.ms-visio.drawing.main+xml')
    expect(knowledgeContentTypeOf({ name: 'orders.drawio', type: 'application/octet-stream' })).toBe('application/vnd.jgraph.mxfile')
  })

  test('DRD-2: struck-through text says how many passages there are, in the line and in the list', () => {
    const report: KnowledgeReadingNote[] = [{ code: 'struck_text', count: 3, places: [] }]
    expect(textOf(render(<ReadingNoteLine name="rules.docx" report={report} />))).toContain('This file has struck-through text (3).')
    expect(textOf(render(<ReadingNoteList id="notes" name="rules.docx" report={report} />))).toContain('This file has struck-through text (3).')
  })

  test('DRD-2: open changes and comments say how many there are and what to do', () => {
    const report: KnowledgeReadingNote[] = [{ code: 'open_changes', count: 2, places: [] }, { code: 'comments', count: 1, places: [] }]
    expect(textOf(render(<ReadingNoteLine name="rules.docx" report={report} />))).toContain('This file has open changes (2). And 1 more note.')
    const list = textOf(render(<ReadingNoteList id="notes" name="rules.docx" report={report} />))
    for (const text of ['This file has open changes (2).', 'Settle the changes in Word', 'This file has comments (1).', "without its author's name"]) expect(list).toContain(text)
  })

  test('DRD-3: a workbook says which sheets, rows and columns Excel hides, and where a large one was cut', () => {
    const report: KnowledgeReadingNote[] = [
      { code: 'cells_left_out', count: 1, places: ['Sheet "Rates" from row 10001 (12 cells)'] },
      { code: 'hidden_sheets', count: 2, places: ['Rates 2025', 'Lists'] },
      { code: 'hidden_cells', count: 1, places: ['Sheet "Rates": row 3; column C'] },
    ]
    const list = textOf(render(<ReadingNoteList id="notes" name="rates.xlsx" report={report} />))
    for (const text of ['This file has more rows than can be read. The rest was left out.', 'Where: Sheet "Rates" from row 10001 (12 cells).', 'This workbook has hidden sheets (2).', 'Where: Rates 2025, Lists.', 'This workbook has hidden rows or columns.', 'Where: Sheet "Rates": row 3; column C.']) expect(list).toContain(text)
  })

  test('DRD-6: a workbook with too many formulas names the sheets where some are missing', () => {
    const list = textOf(render(<ReadingNoteList id="notes" name="fees.xlsx" report={[{ code: 'formulas_left_out', count: 2, places: ['Sheet "Fees"', 'Named ranges'] }]} />))
    for (const text of ['This workbook has more formulas than can be read. Some were left out.', 'Their results are read', 'Where: Sheet "Fees", Named ranges.']) expect(list).toContain(text)
  })

  test('DRD-4: a web page says how much hidden text was left out, and which Confluence macros are not in it', () => {
    const report: KnowledgeReadingNote[] = [
      { code: 'hidden_text', count: 2, places: [] },
      { code: 'macros', count: 2, places: ['jira (3 times)', 'drawio'] },
    ]
    const list = textOf(render(<ReadingNoteList id="notes" name="travel.html" report={report} />))
    for (const text of ['This file has hidden text (2). It was left out.', 'only what a person sees on the page', 'This Confluence page has macros whose content is not in the file.', 'Where: jira (3 times), drawio.']) expect(list).toContain(text)
  })

  test('DRD-7: a presentation names its hidden slides', () => {
    const list = textOf(render(<ReadingNoteList id="notes" name="plan.pptx" report={[{ code: 'hidden_slides', count: 2, places: ['slide 3', 'slide 7'] }]} />))
    for (const text of ['This presentation has hidden slides (2).', 'marked as hidden', 'Where: slide 3, slide 7.']) expect(list).toContain(text)
  })

  test('DRD-10: a text file whose encoding was guessed names it, and says what to do when letters look wrong', () => {
    const list = textOf(render(<ReadingNoteList id="notes" name="returns.txt" report={[{ code: 'encoding_guessed', count: 1, places: ['Windows-1252'] }]} />))
    for (const text of ['This file does not say how its letters are stored. They were read in the most likely way.', 'save the file as UTF-8 and upload it again', 'Where: Windows-1252.']) expect(list).toContain(text)
  })

  test('DRD-1: a code of a newer API gets a general sentence, never an empty line or a catalogue key', () => {
    const report = [{ code: 'constructor', count: 3, places: ['page 2'] }] as unknown as KnowledgeReadingNote[]
    expect(textOf(render(<ReadingNoteLine name="a.pdf" report={report} />))).toContain('Part of this file could not be read.')
    const list = textOf(render(<ReadingNoteList id="notes" name="a.pdf" report={report} />))
    expect(list).toContain('Open the file and check that nothing important is missing')
    expect(list).toContain('Where: page 2. And 2 more.')
    for (const code of [...KNOWLEDGE_READING_NOTES, 'other']) for (const key of Object.values(readingNoteKeys(code))) expect(en(key)).not.toBe(key)
  })

  test("DRD-1: a search hit shows its file's note", () => {
    const hit: KnowledgeHit = { fileId: FILE, name: 'plan.pdf', version: 1, projectId: PROJECT, folderPath: [], headingPath: [], snippet: 'One line', score: 0.5, readingReport: [{ code: 'little_text', count: 1, places: [] }] }
    expect(textOf(render(<SearchHits hits={[hit]} query="line" />))).toContain('very little text for its number of pages')
    expect(render(<SearchHits hits={[{ ...hit, readingReport: undefined }]} query="line" />)).not.toContain('data-knowledge-reading-note')
  })

  describe('SRC-1: a file a source keeps', () => {
    const source = (overrides: Partial<KnowledgeFileSource> = {}): KnowledgeFileSource => ({
      id: '00000000-0000-4000-8000-000000000e01',
      name: 'Company handbook',
      kind: 'api',
      externalId: 'leave.md',
      url: 'https://docs.example.test/leave',
      state: 'current',
      deletesAt: null,
      connectionName: null,
      connectionAt: null,
      disconnected: false,
      version: '7',
      modifiedAt: '2026-12-01T08:30:00.000Z',
      modifiedBy: null,
      ...overrides,
    })
    const row = (overrides: Partial<KnowledgeFileSource> = {}, props: Partial<FileRowProps> = {}) => render(<FileRow {...rowProps({ file: file({ source: source(overrides) }), ...props })} />)

    test('says who changed the original, when the source and the day of it are known (SRC-3)', () => {
      expect(textOf(row({ modifiedBy: 'Mia Member' }))).toMatch(/From Company handbook, changed there on [^.]*2026.* by Mia Member/)
      expect(textOf(row({ modifiedBy: 'Mia Member', modifiedAt: null }))).not.toContain('Mia Member')
      expect(textOf(row({ modifiedBy: null }))).not.toContain(' by ')
      expect(row({ modifiedBy: '<img src=x onerror=alert(1)>' })).not.toContain('<img src=x')
    })

    test('a thread saved from a chat has one version, however often it was read again (SRC-13); other files have all of theirs', () => {
      const versions = (kind: string) => textOf(row({}, { file: file({ currentVersion: 12, source: source({ kind }) }) })).match(/\d+ versions?/)?.[0]
      expect(['slack', 'teams', 'sharepoint'].map(versions)).toEqual(['1 version', '1 version', '12 versions'])
    })

    test('the button counts the versions that are left, not the number of the newest: version 22 of a file that keeps 20', () => {
      const versions = (overrides: Partial<KnowledgeFile>) => textOf(render(<FileRow {...rowProps({ file: file({ currentVersion: 22, ...overrides }) })} />)).match(/\d+ versions?/)?.[0]
      expect(versions({ keptVersions: 20 })).toBe('20 versions')
      expect(versions({ keptVersions: 1 })).toBe('1 version')
      // an answer of a server that does not count them yet
      expect(versions({})).toBe('22 versions')
    })

    test('says the source, when the original was changed there, and links to it in a new tab without a referrer', () => {
      const html = row()
      expect(textOf(html)).toMatch(/From Company handbook, changed there on [^.]*2026/)
      const link = html.match(/<a [^>]*data-knowledge-original=""[^>]*>/)![0]
      expect(link).toContain('href="https://docs.example.test/leave"')
      expect(link).toContain('target="_blank" rel="noopener noreferrer nofollow"')
      expect(link.toLowerCase()).toContain('referrerpolicy="no-referrer"')
      expect(link).toContain('aria-label="Open the original of rate-limits.pdf in a new tab"')
      expect(textOf(html)).toContain('Open the original')
      expect(textOf(html)).not.toContain('No longer at the source')
      expect(textOf(row({ modifiedAt: null }))).toContain('From Company handbook')
      expect(textOf(row({ modifiedAt: null }))).not.toContain('changed there')
    })

    test('why it is not renamed or replaced here is said to people who may change files, and to nobody else', () => {
      expect(textOf(row())).toContain('Its name and content come from there. To rename or replace it, change the original.')
      expect(row({}, { canManage: false })).not.toContain('data-knowledge-source-managed')
      expect(row({}, { canManage: false })).toContain('data-knowledge-original')
    })

    test('one that is gone at its source says so in words, and is still read, previewed, downloaded and deleted', () => {
      const html = row({ state: 'withdrawn' })
      expect(textOf(html)).toContain('No longer at the source')
      expect(textOf(html)).toContain('This copy stays until someone deletes it.')
      for (const part of ['data-knowledge-preview-toggle', 'data-knowledge-versions-toggle', 'data-knowledge-delete', 'data-knowledge-original']) expect(html).toContain(part)
    })

    test('SRC-2: one that came through a connection names it; once that is removed it says so, and the copy stays', () => {
      expect(row()).not.toContain('data-knowledge-source-connection')
      const html = row({ kind: 'sharepoint', connectionName: `Company <b>SharePoint</b>` })
      expect(html).toContain('Read through Company &lt;b&gt;SharePoint&lt;/b&gt;')
      expect(html).not.toContain('data-knowledge-source-disconnected')
      const gone = row({ kind: 'sharepoint', disconnected: true })
      expect(textOf(gone)).toContain('No longer connected')
      expect(textOf(gone)).toContain('This copy stays until someone deletes it.')
      expect(textOf(gone)).not.toContain('To rename or replace it, change the original.')
      expect(gone).not.toContain('data-knowledge-source-connection')
      for (const part of ['data-knowledge-preview-toggle', 'data-knowledge-delete', 'data-knowledge-original']) expect(gone).toContain(part)
      // to a person who may not change files the state is said too
      expect(row({ disconnected: true }, { canManage: false })).toContain('data-knowledge-source-disconnected')
    })

    test('a kind of source this page does not know reads by its name', () => {
      const html = row({ kind: 'sharepoint_v9', name: `HR ${SCRIPT}` })
      expect(textOf(html)).toContain('From HR')
      expect(textOf(html)).not.toContain('sharepoint_v9')
      expect(html).not.toContain('<script>')
    })

    test('only an https address is a link', () => {
      for (const url of [null, 'http://docs.example.test/a', 'javascript:alert(1)', 'data:text/html,x', '//docs.example.test/a', 'not an address']) {
        expect(originalHref(url)).toBeNull()
        const html = row({ url })
        expect(html).not.toContain('data-knowledge-original')
        expect(textOf(html)).toContain('From Company handbook')
      }
      expect(originalHref('https://docs.example.test/a?b=1#c')).toBe('https://docs.example.test/a?b=1#c')
    })

    test('SRC-5: a file a connected source copied was added by the source, and not by a deleted person', () => {
      const names = new Map([['ann', 'Ann Editor'], ['nameless', '']])
      const by = (createdBy: string | null, from: KnowledgeFileSource | null) => addedByWords({ createdBy, source: from, documentId: null }, names, en)
      expect(by(null, source({ kind: 'sharepoint', name: 'Company site' }))).toBe('Company site')
      expect(by(null, source({ kind: 'api' }))).toBe('Deleted user')
      expect(by(null, null)).toBe('Deleted user')
      expect(by(null, undefined as never)).toBe('Deleted user')
      expect(by('ann', source({ kind: 'api' }))).toBe('Ann Editor')
      expect([by('gone', null), by('nameless', null)]).toEqual(['Someone', 'Someone'])
      // whoever added the version it has now, and of a note of the editor who wrote it
      const added = { by: 'ann', at: '2026-03-02T09:00:00.000Z' }
      expect(addedByWords({ createdBy: 'gone', source: null, documentId: null, added }, names, en)).toBe('Ann Editor')
      expect(addedByWords({ createdBy: 'gone', source: null, documentId: 'd1', added }, names, en)).toBe('Someone')
    })

    test('a file without a source says nothing, also with an answer of an API without the field', () => {
      expect(render(<FileRow {...rowProps()} />)).not.toContain('data-knowledge-source')
      expect(render(<FileRow {...rowProps({ file: file({ source: undefined as never }) })} />)).not.toContain('data-knowledge-source')
    })

    test('a search hit says it too, in one line', () => {
      const hit: KnowledgeHit = { fileId: FILE, name: 'leave.md', version: 1, projectId: PROJECT, folderPath: [], headingPath: [], snippet: '25 days', score: 0.5 }
      const html = render(<SearchHits hits={[{ ...hit, sourceName: 'Company handbook', sourceUrl: 'https://docs.example.test/leave', sourceState: 'withdrawn' }]} query="days" />)
      expect(textOf(html)).toContain('From Company handbook')
      expect(textOf(html)).toContain('No longer at the source')
      expect(html).toContain('href="https://docs.example.test/leave" target="_blank"')
      expect(render(<SearchHits hits={[hit]} query="days" />)).not.toContain('data-knowledge-hit-source')
    })

    test('an upload under its name is refused with what to do; a note under a file\'s name says that the two cannot share it', () => {
      const words = knowledgeProblem(new PlatformApiError({ status: 409, code: 'conflict', message: 'x', details: { reason: 'file_has_source' } }))
      expect(en(words.key)).toBe('A file with this name comes from a source, so it is changed there and not here. Give your file another name.')
      expect(en(knowledgeProblem(new PlatformApiError({ status: 409, code: 'name_taken', message: 'x' })).key)).toContain('This name is taken here')
    })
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

describe('notes in the editor (KB-3)', () => {
  test("a note's panels follow its project's event stream although it opens as shared; a shared document's do not", () => {
    expect(eventsProjectOf({ projectId: 'p1', shared: true, projectEvents: true })).toBe('p1')
    expect(eventsProjectOf({ projectId: 'p1', shared: true })).toBeNull()
    expect(eventsProjectOf({ projectId: 'p1' })).toBe('p1')
    expect(eventsProjectOf({ projectId: 'p1', projectEvents: true })).toBe('p1')
  })

  const DOC = '00000000-0000-4000-8000-000000000d01'
  const note = (overrides: Partial<KnowledgeFile> = {}) => file({ name: 'runbook.md', kind: 'note', contentType: 'text/markdown', sizeBytes: 900, ...overrides })

  test("a note with a document: Open is a link to its page, named for the note; when it was last changed instead of size and version; no Preview or versions", () => {
    const html = render(<FileRow {...rowProps({ file: note({ documentId: DOC }), orgSlug: 'acme-dev' })} />)
    expect(html).toContain(`href="/o/acme-dev/specs/knowledge/${DOC}"`)
    expect(html).toContain('aria-label="Open runbook.md in the editor"')
    expect(textOf(html)).toContain('Open')
    expect(html).not.toContain('data-knowledge-versions-toggle')
    expect(html).not.toContain('data-knowledge-preview-toggle')
    const meta = textOf(html.slice(html.indexOf('data-knowledge-meta')))
    expect(meta).toContain('Ann Editor')
    expect(meta).not.toContain('version 2')
    expect(meta).not.toContain('900 B')
    // a viewer opens it too (reading is enough); without the organisation's slug there is nowhere to go
    expect(render(<FileRow {...rowProps({ file: note({ documentId: DOC }), orgSlug: 'acme-dev', canManage: false })} />)).toContain('data-knowledge-open=""')
    expect(render(<FileRow {...rowProps({ file: note({ documentId: DOC }) })} />)).not.toContain('data-knowledge-open')
  })

  test('a note written before KB-3: Open is a button (its document is made first), disabled with Opening… while on its way; a file has none', () => {
    const none = () => undefined
    const before = render(<FileRow {...rowProps({ file: note(), orgSlug: 'acme-dev', onOpen: none })} />)
    expect(before).toMatch(/<button[^>]*data-knowledge-open=""/)
    expect(before).toContain('data-knowledge-versions-toggle')
    const opening = render(<FileRow {...rowProps({ file: note(), orgSlug: 'acme-dev', onOpen: none, opening: true })} />)
    expect(opening).toMatch(/<button[^>]*disabled=""[^>]*data-knowledge-open=""|<button[^>]*data-knowledge-open=""[^>]*disabled=""/)
    expect(textOf(opening)).toContain('Opening…')
    expect(render(<FileRow {...rowProps({ file: file(), orgSlug: 'acme-dev', onOpen: none })} />)).not.toContain('data-knowledge-open')
    expect(render(<FileRow {...rowProps({ file: note(), orgSlug: 'acme-dev' })} />)).not.toContain('data-knowledge-open')
    // names are text, never HTML
    expect(render(<FileRow {...rowProps({ file: note({ name: `${SCRIPT}.md`, documentId: DOC }), orgSlug: 'acme-dev' })} />)).not.toContain('<script>')
  })

  test("each refusal of an open, a move or a new note has its own sentence; the switch names notes in the editor", () => {
    const words = (code: 'name_taken' | 'feature_disabled', details?: Record<string, unknown>, status = 409) => en(knowledgeProblem(new PlatformApiError({ status, code, message: 'x', ...(details ? { details } : {}) })).key)
    const keys = new Set<string>()
    for (const reason of ['not_a_note', 'not_stored', 'too_large', 'changed', 'note_is_document']) {
      const key = knowledgeProblem(new PlatformApiError({ status: 409, code: 'conflict', message: 'x', details: { reason } })).key
      expect(key).toStartWith('specs.knowledge.errors.')
      expect(en(key)).not.toBe(key)
      keys.add(key)
    }
    expect(keys.size).toBe(5)
    expect(words('name_taken', { fileId: FILE })).toContain('editor')
    expect(words('feature_disabled', { flag: 'specs.knowledge_documents' }, 403)).not.toBe(words('feature_disabled', { flag: 'specs.knowledge' }, 403))
    // another conflict, or a name taken by a file, keeps the Specs pages' words
    expect(knowledgeProblem(new PlatformApiError({ status: 409, code: 'conflict', message: 'x', details: { reason: 'toString' } })).key).not.toStartWith('specs.knowledge.errors.note')
    expect(knowledgeProblem(new PlatformApiError({ status: 409, code: 'name_taken', message: 'x' })).key).not.toBe('specs.knowledge.errors.noteInEditor')
  })

  test("the note's file name for Download: its name, with .md when it has none", () => {
    expect([noteFileName('runbook.md'), noteFileName('Notes.MARKDOWN'), noteFileName('Glossary'), noteFileName('a.txt')]).toEqual(['runbook.md', 'Notes.MARKDOWN', 'Glossary.md', 'a.txt.md'])
  })
})

describe('previews (KB-1.3)', () => {
  const bytes = (text: string) => new TextEncoder().encode(text)
  const body = (kind: 'markdown' | 'html' | 'image' | 'pdf', data: Uint8Array, overrides: Partial<KnowledgeFile> = {}) =>
    render(<PreviewBody kind={kind} bytes={data} file={file(overrides)} downloadHref={knowledgeDownloadPath(ORG, FILE, 2)} locale="en" />)

  test('a PDF, an image, Markdown and HTML have a preview; Office files, CSV and text do not', () => {
    expect(['application/pdf', 'image/png', 'image/jpeg', 'image/gif', 'image/webp', 'text/markdown', 'text/html'].map(knowledgePreviewKind)).toEqual(['pdf', 'image', 'image', 'image', 'image', 'markdown', 'html'])
    for (const type of ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'text/csv', 'text/plain', 'image/svg+xml', '']) expect(knowledgePreviewKind(type)).toBeNull()
  })

  test('only a Ready file of such a type offers Preview, which opens under the row', () => {
    expect(previewOffered(file())).toBe(true)
    for (const status of ['uploading', 'processing', 'refused', 'failed'] as const) expect(previewOffered(file({ status }))).toBe(false)
    expect(previewOffered(file({ contentType: 'text/csv' }))).toBe(false)
    const html = render(<FileRow {...rowProps({ canManage: false })} />)
    expect(html).toContain('data-knowledge-preview-toggle=""')
    expect(html).toContain('aria-label="Preview rate-limits.pdf"')
    expect(html).toContain('aria-expanded="false"')
    expect(html).not.toContain('data-knowledge-preview=')
    expect(render(<FileRow {...rowProps({ file: file({ contentType: 'text/csv', name: 'regions.csv' }) })} />)).not.toContain('data-knowledge-preview-toggle')
    expect(render(<FileRow {...rowProps({ file: file({ status: 'processing' }) })} />)).not.toContain('data-knowledge-preview-toggle')
  })

  test("the bytes are the version's preview, read by the platform client; each refusal becomes its problem; an abort is thrown", async () => {
    const asked: unknown[] = []
    const answering = (answer: () => Promise<Response>) => ({
      download: ((id: string, input: unknown, opts: unknown) => {
        asked.push({ id, input, signal: (opts as { signal?: AbortSignal }).signal instanceof AbortSignal })
        return answer()
      }) as never,
    })
    const signal = new AbortController().signal
    const ok = await loadPreview(answering(async () => new Response(new Uint8Array([1, 2, 3]))), ORG, FILE, 2, signal)
    expect(ok).toEqual({ state: 'ready', bytes: new Uint8Array([1, 2, 3]) })
    expect(asked).toEqual([{ id: 'specs.knowledge.preview', input: { params: { orgId: ORG, fileId: FILE, version: 2 } }, signal: true }])
    const refused = (status: number, code: string) => answering(async () => { throw new PlatformApiError({ status, code: code as never, message: code, routeId: 'specs.knowledge.preview' }) })
    expect(await loadPreview(refused(413, 'payload_too_large'), ORG, FILE, 2, signal)).toEqual({ state: 'problem', problem: 'too_large' })
    expect(await loadPreview(refused(403, 'feature_disabled'), ORG, FILE, 2, signal)).toEqual({ state: 'problem', problem: 'disabled' })
    expect(await loadPreview(refused(404, 'not_found'), ORG, FILE, 2, signal)).toEqual({ state: 'problem', problem: 'gone' })
    expect(await loadPreview(refused(0, 'network'), ORG, FILE, 2, signal)).toEqual({ state: 'problem', problem: 'failed' })
    expect(await loadPreview(answering(async () => { throw new TypeError('boom') }), ORG, FILE, 2, signal)).toEqual({ state: 'problem', problem: 'failed' })
    const abort = new AbortController()
    abort.abort()
    await expect(loadPreview(answering(async () => { throw new DOMException('aborted', 'AbortError') }), ORG, FILE, 2, abort.signal)).rejects.toThrow('aborted')
    expect([previewProblemOf(413, 'payload_too_large'), previewProblemOf(403, 'feature_disabled'), previewProblemOf(404, 'not_found'), previewProblemOf(403, 'forbidden'), previewProblemOf(500, undefined), previewProblemOf(415, 'unsupported_media_type')]).toEqual(['too_large', 'disabled', 'gone', 'failed', 'failed', 'failed'])
    for (const key of ['tooLarge', 'off', 'gone', 'failed', 'retry', 'pdfFailed', 'pdfPage', 'cut', 'frameTitle']) expect(en(`specs.knowledge.preview.${key}`), key).not.toBe(`specs.knowledge.preview.${key}`)
    expect(KNOWLEDGE_PREVIEW_MAX_BYTES).toBe(20 * 1024 * 1024)
  })

  test('a file over the limit says so with its download, without asking for its bytes; one under it shows Loading', () => {
    const href = knowledgeDownloadPath(ORG, FILE, 2)
    const big = render(<KnowledgePreview orgId={ORG} file={file({ sizeBytes: KNOWLEDGE_PREVIEW_MAX_BYTES + 1 })} downloadHref={href} locale="en" />)
    expect(big).toContain('data-knowledge-preview-state="problem"')
    expect(big).toContain('data-knowledge-preview-problem="too_large"')
    expect(textOf(big)).toContain(en('specs.knowledge.preview.tooLarge'))
    expect(big).toContain(`href="${href}"`)
    expect(big).not.toContain('data-knowledge-preview-retry')
    const atLimit = render(<KnowledgePreview orgId={ORG} file={file({ sizeBytes: KNOWLEDGE_PREVIEW_MAX_BYTES })} downloadHref={href} locale="en" />)
    expect(atLimit).toContain('data-knowledge-preview-state="loading"')
    expect(atLimit).toContain('aria-label="Preview of rate-limits.pdf"')
  })

  test('Markdown is drawn as elements: raw HTML is text, an image only its alt text, a javascript: link no link', () => {
    const html = body('markdown', bytes(`# Lockout rules\n\nSeven **failed** sign-ins lock the account.\n\n${SCRIPT}\n\n![leak](https://attacker.example/x.png)\n\n[click](javascript:alert(1))\n\n- one\n- two\n`), { contentType: 'text/markdown', name: 'rules.md' })
    expect(html).toContain('data-knowledge-preview-markdown=""')
    expect(html).toContain('role="heading" aria-level="4"><span>Lockout rules</span>')
    expect(html).toContain('<strong>failed</strong>')
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(html).not.toContain('<script>')
    expect(html).not.toContain('<img')
    expect(html).not.toContain('attacker.example/x.png"')
    expect(html).not.toContain('href="javascript:')
    expect(html).toContain('data-answer-unsafe-link="">click</span>')
    expect(html).toContain('<li')
  })

  test('a long text shows its first 200,000 characters and says so, with the download', () => {
    const long = 'a'.repeat(PREVIEW_TEXT_MAX_CHARS + 5)
    expect(previewText(bytes(long))).toEqual({ text: 'a'.repeat(PREVIEW_TEXT_MAX_CHARS), cut: true })
    expect(previewText(bytes('short'))).toEqual({ text: 'short', cut: false })
    const html = body('markdown', bytes(long), { contentType: 'text/markdown' })
    expect(textOf(html)).toContain('The preview shows the first 200,000 characters.')
    expect(html).toContain(`href="${knowledgeDownloadPath(ORG, FILE, 2)}"`)
  })

  test('DRD-10: an old text is shown in the encoding it was read in', () => {
    const text = (data: number[], report?: KnowledgeReadingNote[]) => previewText(new Uint8Array(data), report).text
    const guessed: KnowledgeReadingNote[] = [{ code: 'encoding_guessed', count: 1, places: ['Windows-1252'] }]
    expect(text([0x47, 0x72, 0xf6, 0xdf, 0x65, 0x20, 0x80], guessed)).toBe('Größe €')
    expect(text([0xff, 0xfe, 0xdf, 0x00])).toBe('ß')
    expect(text([0xfe, 0xff, 0x00, 0xdf])).toBe('ß')
    expect(text([...bytes('<meta charset="windows-1251"><p>'), 0xc4, 0xe0])).toBe('<meta charset="windows-1251"><p>Да')
    // valid UTF-8 whatever an earlier version was, and a name nobody knows
    expect(text([...bytes('Größe')], guessed)).toBe('Größe')
    expect(text([0xf6], [{ code: 'encoding_guessed', count: 1, places: ['x-nothing'] }])).toBe('\uFFFD')
  })

  test('HTML goes into the isolated frame on the frames origin, with no sandbox token of its own (no forms, popups or top navigation)', () => {
    // A Specs page has no frames host until the shared app mounts: the preview installs it, so the frame is never a srcdoc one
    setIsolatedFrameHost(null)
    try {
      const html = body('html', bytes(`<h1>Glossary</h1>${SCRIPT}`), { contentType: 'text/html', name: 'glossary.html' })
      expect(isolatedFrameHost()?.framesOrigin).toBe(DEV_FRAMES_ORIGIN)
      expect(html).toContain('<iframe')
      expect(html).toMatch(new RegExp(`src="${DEV_FRAMES_ORIGIN.replace(/[.]/g, '\\.')}/frame\\.html#id=`))
      expect(html).not.toContain('srcdoc')
      expect(html).not.toContain('Glossary')
      // only what the frames host needs to run; never allow-same-origin, forms, popups or top navigation
      expect(html).toContain('sandbox="allow-scripts"')
      expect(html).toContain('title="glossary.html, shown without its scripts"')
      // a host already installed (the shared app's) is kept
      setIsolatedFrameHost({ framesOrigin: 'https://frames.example.test' })
      expect(body('html', bytes('<p>x</p>'), { contentType: 'text/html' })).toContain('src="https://frames.example.test/frame.html#id=')
    } finally {
      // Everything installing the frames set (#818): the kit origins too, or the desktop's preview tests that run
      // after this file in the same process see `<frames origin>/kit/` where they expect `kit:`
      setIsolatedFrameHost(null)
      setArtifactFrameKitOrigin(null)
      setArtifactDocumentKitOrigin(null)
    }
  })

  test("an image is shown from a blob: address with its description as alt text; a PDF waits for pdf.js", () => {
    const png = body('image', new Uint8Array([0x89, 0x50, 0x4e, 0x47]), { contentType: 'image/png', name: 'checkout-screen.png', description: 'The checkout screen' })
    expect(png).toMatch(/<img src="blob:[^"]+" alt="The checkout screen"/)
    expect(body('image', new Uint8Array([1]), { contentType: 'image/png', name: 'plain.png' })).toContain('alt="plain.png"')
    expect(textOf(body('pdf', bytes('%PDF-1.4')))).toContain('Loading the preview…')
  })
})

describe('the list read again while somebody looks at a later page', () => {
  const pages: Record<string, { items: number[]; nextCursor: string | null }> = { '': { items: [1, 2], nextCursor: 'b' }, b: { items: [3, 4], nextCursor: 'c' }, c: { items: [5], nextCursor: null } }
  const read = async (cursor = '') => pages[cursor]!

  test('as many pages as hold the files that are shown, and not more', async () => {
    expect(await readAgain(read, () => 2)).toEqual({ items: [1, 2], nextCursor: 'b' })
    expect(await readAgain(read, () => 4)).toEqual({ items: [1, 2, 3, 4], nextCursor: 'c' })
    // a file is gone meanwhile: the list ends sooner
    expect(await readAgain(read, () => 6)).toEqual({ items: [1, 2, 3, 4, 5], nextCursor: null })
    expect(await readAgain(read, () => 0)).toEqual({ items: [1, 2], nextCursor: 'b' })
  })

  test('"Show more" pressed while it is read: what came with it stays', async () => {
    let shown = 2
    const slow = async (cursor?: string) => {
      shown = 4
      return read(cursor)
    }
    expect((await readAgain(slow, () => shown)).items).toEqual([1, 2, 3, 4])
  })
})

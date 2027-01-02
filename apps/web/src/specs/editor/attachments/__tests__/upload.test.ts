/**
 * SPC-17: one attachment upload from the browser (`../upload.ts`) with a stand-in platform client, hash and PUT.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ATTACHMENT_LIMITS, PlatformApiError, type AttachmentSummary, type PlatformErrorCode } from '@nexgile/platform-client'
import en from '@nexgile/shared/i18n/locales/en.json' with { type: 'json' }
import { madeUpPhoto } from '@nexgile/shared/utils/photo-testing'
import { SignedPutError, type UploadFile } from '../../../../host/files/signed-request'
import { isPickTooLarge, pickedType } from '../picked'
import {
  attachmentFailure,
  attachmentFailureKey,
  attachmentName,
  AttachmentUploadError,
  uploadAttachment,
  type AttachmentFailure,
  type AttachmentUploadDeps,
  type UploadProgressEvent,
  type UploadTarget,
} from '../upload'

const HEIC = readFileSync(join(import.meta.dir, '../../../../../../../packages/text-recognition/src/__tests__/fixtures/photo.heic'))
const ORG = '11111111-1111-4111-8111-111111111111'
const PROJECT = '22222222-2222-4222-8222-222222222222'
const DOC = '33333333-3333-4333-8333-333333333333'
const ITEM = '44444444-4444-4444-8444-444444444444'
const ATT = '55555555-5555-4555-8555-555555555555'
const OBJ = '66666666-6666-4666-8666-666666666666'

const docTarget: UploadTarget = { orgId: ORG, projectId: PROJECT, targetType: 'document', targetId: DOC }
const itemTarget: UploadTarget = { orgId: ORG, projectId: PROJECT, targetType: 'work_item', targetId: ITEM }
const evidenceTarget: UploadTarget = { orgId: ORG, projectId: PROJECT, targetType: 'test_execution', targetId: ITEM }

function file(name: string, size: number, type?: string): UploadFile {
  return { name, size, ...(type !== undefined ? { type } : {}), slice: () => new Blob([new Uint8Array(size)]) }
}

function summary(status: AttachmentSummary['status'], extra: Partial<AttachmentSummary> = {}): AttachmentSummary {
  return {
    id: ATT,
    projectId: PROJECT,
    targetType: 'document',
    targetId: DOC,
    documentId: DOC,
    name: 'shot.png',
    contentType: 'image/png',
    sizeBytes: 2048,
    status,
    width: status === 'ready' ? 640 : null,
    height: status === 'ready' ? 480 : null,
    url: `/api/v1/orgs/${ORG}/attachments/${ATT}`,
    createdBy: null,
    createdByName: null,
    createdAt: '2026-12-03T10:00:00.000Z',
    ...extra,
  }
}

function apiError(status: number, code: PlatformErrorCode, extra: Record<string, unknown> = {}) {
  return new PlatformApiError({ status, code, message: `${code} (test)`, requestId: 'req-1', ...extra })
}

interface Call {
  route: string
  input: Record<string, unknown>
  options: Record<string, unknown>
}

/** A platform client answering create, complete and info; `infos` is the sequence of statuses info answers. */
function world(opts: { infos?: Array<AttachmentSummary['status'] | Error>; create?: Error; complete?: Error; put?: Error } = {}) {
  const calls: Call[] = []
  const puts: Array<{ url: string; headers: Record<string, string>; size: number }> = []
  const infos = [...(opts.infos ?? ['ready'])]
  let clock = 0
  const sleeps: number[] = []
  const deps: AttachmentUploadDeps = {
    client: {
      call: (async (route: string, input: Record<string, unknown>, options: Record<string, unknown> = {}) => {
        calls.push({ route, input, options })
        if (route === 'specs.attachments.create') {
          if (opts.create) throw opts.create
          return { attachment: summary('uploading'), upload: { url: 'https://storage.test/put?sig=1', method: 'PUT', headers: { 'Content-Type': 'image/png' }, expiresAt: '2026-12-03T10:15:00.000Z' }, objectId: OBJ, url: `/api/v1/orgs/${ORG}/attachments/${ATT}` }
        }
        if (route === 'objects.complete') {
          if (opts.complete) throw opts.complete
          return { id: OBJ, state: 'ready' }
        }
        if (route === 'specs.attachments.info') {
          const next = infos.length > 1 ? infos.shift()! : infos[0]!
          if (next instanceof Error) throw next
          return summary(next)
        }
        throw new Error(`unexpected route ${route}`)
      }) as unknown as AttachmentUploadDeps['client']['call'],
    },
    hash: async () => 'a'.repeat(64),
    put: async (url, headers, f, options = {}) => {
      if (opts.put) throw opts.put
      puts.push({ url, headers, size: f.size })
      options.onProgress?.(f.size / 2, f.size)
      options.onProgress?.(f.size, f.size)
    },
    sleep: async (ms) => {
      sleeps.push(ms)
      clock += ms
    },
    now: () => clock,
  }
  return { deps, calls, puts, sleeps }
}

async function failure(promise: Promise<unknown>): Promise<AttachmentUploadError> {
  try {
    await promise
  } catch (error) {
    expect(error).toBeInstanceOf(AttachmentUploadError)
    return error as AttachmentUploadError
  }
  throw new Error('expected the upload to fail')
}

describe('the photo of a telephone', () => {
  test('goes without the place where it was taken, and its size and hash are those of what goes', async () => {
    const w = world()
    const hashed: number[] = []
    const photo = await madeUpPhoto({ tells: true, turn: 6 })
    await uploadAttachment({ ...w.deps, hash: async (f) => (hashed.push(f.size), 'b'.repeat(64)) }, itemTarget, new File([photo], 'IMG_0006.JPG', { type: 'image/jpeg' }))
    const { sizeBytes, name, contentType } = w.calls[0]!.input.body as Record<string, unknown>
    expect([name, contentType]).toEqual(['IMG_0006.JPG', 'image/jpeg'])
    expect(sizeBytes).toBeLessThan(photo.length)
    expect([w.puts[0]!.size, hashed]).toEqual([sizeBytes as number, [sizeBytes as number]])
  })

  test('of an iPhone that the browser cannot open is not sent, and says what helps', async () => {
    const w = world()
    const error = await failure(uploadAttachment(w.deps, docTarget, new File([HEIC], 'IMG_0001.HEIC')))
    expect([error.reason, error.retryable, w.calls]).toEqual(['photoUnreadable', false, []])
    expect((en as Record<string, string>)[attachmentFailureKey(error.reason)]).toBe('This photo could not be opened. Choose it again, or save it as a JPEG and choose that.')
  })

  test('is known before it is read, so a picker and a place take it', () => {
    expect([pickedType({ name: 'IMG_0001.HEIC', type: '' }), pickedType({ name: 'notes.md', type: '' })]).toEqual(['image/jpeg', 'text/markdown'])
    const size = ATTACHMENT_LIMITS.maxBytes + 1
    expect(isPickTooLarge({ name: 'IMG_0048.JPG', type: 'image/jpeg', size })).toBe(false)
    expect(isPickTooLarge({ name: 'report.pdf', type: 'application/pdf', size })).toBe(true)
    expect(isPickTooLarge({ name: 'IMG_0048.JPG', type: 'image/jpeg', size: 20 * size })).toBe(true)
  })
})

describe('uploadAttachment', () => {
  test('hashes, creates, puts, completes and polls until ready; progress in order', async () => {
    const w = world({ infos: ['uploading', 'uploading', 'ready'] })
    const events: UploadProgressEvent[] = []
    const result = await uploadAttachment(w.deps, docTarget, file('shot.png', 2048, 'image/png'), { onProgress: (e) => events.push(e), idempotencyKey: 'key-1' })
    expect(result.status).toBe('ready')
    expect(result.width).toBe(640)
    expect(w.calls.map((c) => c.route)).toEqual(['specs.attachments.create', 'objects.complete', 'specs.attachments.info', 'specs.attachments.info', 'specs.attachments.info'])
    const create = w.calls[0]!
    expect(create.input).toEqual({
      params: { orgId: ORG, projectId: PROJECT },
      body: { targetType: 'document', targetId: DOC, name: 'shot.png', contentType: 'image/png', sizeBytes: 2048, sha256: 'a'.repeat(64) },
    })
    expect(create.options.idempotencyKey).toBe('key-1')
    expect(w.calls[1]!.input).toEqual({ params: { orgId: ORG, objectId: OBJ } })
    expect(w.calls[2]!.input).toEqual({ params: { orgId: ORG, attachmentId: ATT } })
    expect(w.puts).toEqual([{ url: 'https://storage.test/put?sig=1', headers: { 'Content-Type': 'image/png' }, size: 2048 }])
    expect(w.sleeps).toEqual([1000, 1000])
    expect(events).toEqual([
      { phase: 'hashing' },
      { phase: 'uploading', percent: 0 },
      { phase: 'uploading', percent: 50 },
      { phase: 'uploading', percent: 100 },
      { phase: 'checking' },
    ])
  })

  test('a fresh Idempotency-Key per upload unless one is kept for retries', async () => {
    const w = world()
    await uploadAttachment(w.deps, docTarget, file('a.png', 10, 'image/png'))
    await uploadAttachment(w.deps, docTarget, file('a.png', 10, 'image/png'))
    const keys = w.calls.filter((c) => c.route === 'specs.attachments.create').map((c) => c.options.idempotencyKey)
    expect(keys).toHaveLength(2)
    expect(typeof keys[0]).toBe('string')
    expect(keys[0]).not.toBe(keys[1])
  })

  test('refused before any request: too large, empty, and a non-image to a document', async () => {
    const w = world()
    expect((await failure(uploadAttachment(w.deps, docTarget, file('big.png', ATTACHMENT_LIMITS.maxBytes + 1, 'image/png')))).reason).toBe('tooLarge')
    expect((await failure(uploadAttachment(w.deps, itemTarget, file('empty.log', 0, '')))).reason).toBe('empty')
    expect((await failure(uploadAttachment(w.deps, docTarget, file('notes.pdf', 10, 'application/pdf')))).reason).toBe('typeNotAllowed')
    expect(w.calls).toEqual([])
    // exactly the limit goes through; a PDF to a work item too
    await uploadAttachment(w.deps, docTarget, file('max.png', ATTACHMENT_LIMITS.maxBytes, 'image/png'))
    await uploadAttachment(w.deps, itemTarget, file('notes.pdf', 10, 'application/pdf'))
    expect(w.calls.filter((c) => c.route === 'specs.attachments.create')).toHaveLength(2)
  })

  test("TST-3.3: an execution's evidence takes MP4 and WebM up to the video limit; a prototype, and a video anywhere but a document, never", async () => {
    const w = world()
    expect((await failure(uploadAttachment(w.deps, evidenceTarget, file('page.html', 10, 'text/html')))).reason).toBe('typeNotAllowed')
    expect((await failure(uploadAttachment(w.deps, itemTarget, file('rec.webm', 10, 'video/webm')))).reason).toBe('typeNotAllowed')
    expect((await failure(uploadAttachment(w.deps, evidenceTarget, file('rec.webm', ATTACHMENT_LIMITS.maxVideoBytes + 1, 'video/webm')))).reason).toBe('tooLarge')
    expect(w.calls).toEqual([])
    await uploadAttachment(w.deps, evidenceTarget, file('rec.webm', ATTACHMENT_LIMITS.maxVideoBytes, 'video/webm'))
    // a phone's recording the browser gives no type: the name says MP4
    await uploadAttachment(w.deps, evidenceTarget, file('phone.mp4', 10, ''))
    await uploadAttachment(w.deps, evidenceTarget, file('shot.png', 10, 'image/png'))
    const bodies = w.calls.filter((c) => c.route === 'specs.attachments.create').map((c) => (c.input as { body: { targetType: string; contentType: string } }).body)
    expect(bodies.map((b) => [b.targetType, b.contentType])).toEqual([
      ['test_execution', 'video/webm'],
      ['test_execution', 'video/mp4'],
      ['test_execution', 'image/png'],
    ])
  })

  test('the content type comes from the name when the browser gives none (a .log is text)', async () => {
    const w = world()
    await uploadAttachment(w.deps, itemTarget, file('server.log', 10, ''))
    const body = (w.calls[0]!.input as { body: { contentType: string; name: string } }).body
    expect(body.contentType).toBe('text/plain')
    expect(body.name).toBe('server.log')
  })

  test('the server refusing the inspection names the reason and keeps the attachment id', async () => {
    const w = world({ infos: ['uploading', apiError(422, 'secret_in_attachment', { details: { rule: 'secret.aws-access-key', attachmentId: ATT } })] })
    const error = await failure(uploadAttachment(w.deps, itemTarget, file('server.log', 10, 'text/plain')))
    expect(error.reason).toBe('secretFound')
    expect(error.detail).toMatchObject({ code: 'secret_in_attachment', rule: 'secret.aws-access-key', attachmentId: ATT, requestId: 'req-1' })
    expect(error.retryable).toBe(false)
  })

  test('still uploading after the poll window: stillChecking, retryable, with the attachment id', async () => {
    const w = world({ infos: ['uploading'] })
    const error = await failure(uploadAttachment(w.deps, docTarget, file('a.png', 10, 'image/png')))
    expect(error.reason).toBe('stillChecking')
    expect(error.retryable).toBe(true)
    expect(error.detail.attachmentId).toBe(ATT)
    expect(w.sleeps.reduce((a, b) => a + b, 0)).toBe(ATTACHMENT_LIMITS.pollSeconds * 1000)
  })

  test('storage failing the PUT: uploadFailed with its status, nothing completed', async () => {
    const w = world({ put: new SignedPutError(503) })
    const error = await failure(uploadAttachment(w.deps, docTarget, file('a.png', 10, 'image/png')))
    expect(error.reason).toBe('uploadFailed')
    expect(error.retryable).toBe(true)
    expect(error.detail).toMatchObject({ code: 'storage_503', attachmentId: ATT })
    expect(w.calls.map((c) => c.route)).toEqual(['specs.attachments.create'])
  })

  test('the create refused: the reason of each code', async () => {
    const cases: Array<[PlatformApiError, AttachmentFailure]> = [
      [apiError(402, 'quota_exceeded'), 'quotaExceeded'],
      [apiError(403, 'feature_disabled'), 'uploadsPaused'],
      [apiError(413, 'payload_too_large'), 'tooLarge'],
      [apiError(415, 'unsupported_media_type'), 'typeNotAllowed'],
      [apiError(422, 'limit_reached'), 'limitReached'],
      [apiError(429, 'rate_limited', { retryAfterSeconds: 120 }), 'rateLimited'],
      [apiError(403, 'forbidden'), 'noAccess'],
      [apiError(404, 'not_found'), 'noAccess'],
      // TST-3.3: the run ended while the evidence was being added
      [apiError(409, 'run_completed'), 'runCompleted'],
      [apiError(500, 'internal'), 'uploadFailed'],
    ]
    for (const [error, reason] of cases) {
      const w = world({ create: error })
      const failed = await failure(uploadAttachment(w.deps, docTarget, file('a.png', 10, 'image/png')))
      expect(failed.reason).toBe(reason)
      expect(failed.detail.attachmentId).toBeUndefined()
      expect(w.puts).toEqual([])
    }
    const limited = await failure(uploadAttachment(world({ create: apiError(429, 'rate_limited', { retryAfterSeconds: 120 }) }).deps, docTarget, file('a.png', 10, 'image/png')))
    expect(limited.detail.retryAfterSeconds).toBe(120)
  })

  test('the stored copy is not the file (complete answers conflict): uploadFailed', async () => {
    const w = world({ complete: apiError(409, 'conflict', { details: { reason: 'upload_rejected' } }) })
    const error = await failure(uploadAttachment(w.deps, docTarget, file('a.png', 10, 'image/png')))
    expect(error.reason).toBe('uploadFailed')
    expect(error.detail).toMatchObject({ code: 'conflict', attachmentId: ATT })
  })

  test('cancelled: an aborted signal stops the upload and is never retryable', async () => {
    const controller = new AbortController()
    const w = world()
    w.deps.put = async () => {
      controller.abort()
      throw new DOMException('The operation was aborted.', 'AbortError')
    }
    const error = await failure(uploadAttachment(w.deps, docTarget, file('a.png', 10, 'image/png'), { signal: controller.signal }))
    expect(error.reason).toBe('cancelled')
    expect(error.retryable).toBe(false)
    expect(w.calls.map((c) => c.route)).toEqual(['specs.attachments.create'])
    expect(w.calls[0]!.options.signal).toBe(controller.signal)
  })

  test('the default sleep stops at once on abort', async () => {
    const controller = new AbortController()
    const w = world({ infos: ['uploading'] })
    delete w.deps.sleep
    delete w.deps.now
    const started = Date.now()
    const pending = uploadAttachment(w.deps, docTarget, file('a.png', 10, 'image/png'), { signal: controller.signal })
    setTimeout(() => controller.abort(), 20)
    const error = await failure(pending)
    expect(error.reason).toBe('cancelled')
    expect(Date.now() - started).toBeLessThan(900)
  })
})

describe('attachmentFailure', () => {
  test('anything that is not an API error is uploadFailed; an error of this module is kept', () => {
    expect(attachmentFailure(new TypeError('Failed to fetch')).reason).toBe('uploadFailed')
    const own = new AttachmentUploadError('limitReached')
    expect(attachmentFailure(own)).toBe(own)
    expect(attachmentFailure(apiError(422, 'image_too_large')).reason).toBe('imageTooLarge')
    expect(attachmentFailure(apiError(422, 'type_not_allowed')).reason).toBe('typeNotAllowed')
  })

  test('the message names the reason and code, never a file name', () => {
    const error = attachmentFailure(apiError(422, 'secret_in_attachment', { details: { rule: 'secret.private-key' } }))
    expect(error.message).toBe('attachment upload failed: secretFound (secret_in_attachment)')
    expect(error.detail.rule).toBe('secret.private-key')
  })

  test('every reason has an English sentence', () => {
    const reasons: AttachmentFailure[] = ['quotaExceeded', 'uploadsPaused', 'tooLarge', 'typeNotAllowed', 'secretFound', 'imageTooLarge', 'limitReached', 'rateLimited', 'noAccess', 'stillChecking', 'uploadFailed', 'cancelled']
    const messages = en as Record<string, string>
    for (const reason of reasons) {
      const key = attachmentFailureKey(reason)
      expect(key).toBe(`specs.editor.attachments.${reason}`)
      expect(typeof messages[key]).toBe('string')
    }
    expect(messages['specs.editor.attachments.quotaExceeded']).toBe("Your organisation's storage has too little space left")
    expect(messages['specs.editor.attachments.uploadsPaused']).toBe('Uploads are paused for now. Try again later.')
    expect(messages['specs.editor.attachments.stillChecking']).toBe('Still checking this file')
    expect(messages['specs.editor.attachments.uploadFailed']).toBe('Upload failed')
  })
})

describe('attachmentName', () => {
  test('control characters and line breaks become spaces', () => {
    expect(attachmentName('a\nb\tc d.png', 'image/png')).toBe('a b c d.png')
    expect(attachmentName('  shot.png  ', 'image/png')).toBe('shot.png')
    // it would show as "invoice_exe.png" (SEC-013)
    expect(attachmentName('invoice_\u202Egnp.exe', 'image/png')).toBe('invoice_gnp.exe')
  })

  test('an unnamed paste is image.<ext>; an unnamed file file.<ext>', () => {
    expect(attachmentName('', 'image/png')).toBe('image.png')
    expect(attachmentName('\n', 'image/jpeg')).toBe('image.jpg')
    expect(attachmentName('', 'application/pdf')).toBe('file.pdf')
    expect(attachmentName('', 'application/x-unknown')).toBe('file.bin')
  })

  test('a long name is cut to the limit keeping its extension', () => {
    const cut = attachmentName(`${'x'.repeat(300)}.png`, 'image/png')
    expect(cut).toHaveLength(ATTACHMENT_LIMITS.nameChars)
    expect(cut.endsWith('.png')).toBe(true)
    expect(attachmentName('y'.repeat(300), 'text/plain')).toHaveLength(ATTACHMENT_LIMITS.nameChars)
    const exact = `${'z'.repeat(ATTACHMENT_LIMITS.nameChars - 4)}.png`
    expect(attachmentName(exact, 'image/png')).toBe(exact)
  })
})

/**
 * Files of a feedback item (SAG-05): who gets **Add files**, the types an item takes, the upload's steps and what the
 * server's look at the file ends in, and the list with its reasons.
 */
import { describe, expect, test } from 'bun:test'
import { FEEDBACK_ATTACHMENT_LIMITS, PlatformApiError, type FeedbackAttachment } from '@nexgile/platform-client'
import { madeUpPhoto } from '@nexgile/shared/utils/photo-testing'
import { render, textOf } from '../../__tests__/fixtures'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import { attachmentFailure } from '../../editor/attachments/upload'
import { FeedbackFiles } from '../FeedbackFiles'
import { feedbackFileType, fileFailureKey, mayAddFiles, uploadFeedbackFile } from '../files'
import { item, ORG } from './fixtures'

const ME = '01a2273d-97a2-7000-9e62-918f72541c91'
const HOUR = 3_600_000

const attachment = (over: Partial<FeedbackAttachment> = {}): FeedbackAttachment => ({
  id: '01a2273d-97a2-7000-9e62-918f72541c94',
  itemId: item(1).id,
  name: 'refund list.png',
  contentType: 'image/png',
  sizeBytes: 4,
  status: 'ready',
  refuseReason: null,
  width: 10,
  height: 10,
  url: '/files/1',
  createdBy: ME,
  createdAt: '2026-12-06T08:00:00.000Z',
  ...over,
})

const file = (name: string, type: string, bytes = 'data') => new File([bytes], name, { type })

/** A client that answers the upload's routes; `looks` are the item's files at each read. */
function fakeClient(looks: FeedbackAttachment[][], refuse?: unknown) {
  const calls: { route: string; input: unknown }[] = []
  const client = {
    call: async (route: string, input: unknown) => {
      calls.push({ route, input })
      if (route === 'specs.feedback.addAttachment') {
        if (refuse) throw refuse
        return { attachment: attachment({ status: 'uploading' }), upload: { url: 'https://storage.test/put', method: 'PUT', headers: { a: 'b' }, expiresAt: '' }, objectId: ORG }
      }
      if (route === 'specs.feedback.get') return { item: item(1, { attachments: looks.length > 1 ? looks.shift()! : looks[0]! }) }
      return { attachment: attachment({ status: 'uploading' }) }
    },
  } as unknown as SpecsClient
  return { client, calls }
}

const steps = { hash: async () => 'f'.repeat(64), put: async () => {}, sleep: async () => {} }
const send = (client: SpecsClient, f: File) => uploadFeedbackFile({ ...steps, client }, { orgId: ORG, itemId: item(1).id }, f, { idempotencyKey: 'k', signal: new AbortController().signal })
const reasonOf = async (work: Promise<unknown>) => attachmentFailure(await work.then(() => null, (error: unknown) => error)).reason

describe('who may add files', () => {
  const sent = Date.parse('2026-12-06T08:00:00.000Z')
  const mine = item(1, { createdAt: '2026-12-06T08:00:00.000Z', submitter: { kind: 'member', userId: ME, displayName: 'Vic', deleted: false } })

  test('the sender for an hour, people who may triage at any time, nobody else', () => {
    expect(mayAddFiles(mine, ME, false, sent + HOUR - 1)).toBe(true)
    expect(mayAddFiles(mine, ME, false, sent + HOUR + 1)).toBe(false)
    expect(mayAddFiles(mine, ORG, false, sent)).toBe(false)
    expect(mayAddFiles(mine, ORG, true, sent + 48 * HOUR)).toBe(true)
  })

  test('an outsider’s item belongs to nobody who is signed in, also when the session is not known yet', () => {
    expect(mayAddFiles(item(1, { submitter: { kind: 'external' } }), '', false, sent)).toBe(false)
    expect(mayAddFiles(item(1, { submitter: { kind: 'member', userId: null, displayName: null, deleted: true } }), '', false, sent)).toBe(false)
  })
})

describe('the upload', () => {
  test('a log and a CSV file go as plain text; an image keeps its type', () => {
    expect(feedbackFileType({ name: 'payouts.csv', type: 'text/csv' })).toBe('text/plain')
    expect(feedbackFileType({ name: 'app.log', type: '' })).toBe('text/plain')
    expect(feedbackFileType({ name: 'a.png', type: 'image/png' })).toBe('image/png')
  })

  test('is created, stored, completed and read until the server looked at it', async () => {
    const { client, calls } = fakeClient([[attachment({ status: 'uploading' })], [attachment()]])
    expect((await send(client, file('refund list.png', 'image/png'))).map((a) => a.status)).toEqual(['ready'])
    expect(calls.map((c) => c.route)).toEqual(['specs.feedback.addAttachment', 'specs.feedback.completeAttachment', 'specs.feedback.get', 'specs.feedback.get'])
    expect(calls[0]!.input).toMatchObject({ body: { name: 'refund list.png', contentType: 'image/png', sizeBytes: 4 } })
  })

  test('a photo goes without the place where it was taken', async () => {
    const { client, calls } = fakeClient([[attachment()]])
    const photo = await madeUpPhoto({ tells: true })
    await send(client, new File([photo], 'IMG_1.JPG', { type: 'image/jpeg' }))
    const { body } = calls[0]!.input as { body: { name: string; sizeBytes: number } }
    expect(body.name).toBe('IMG_1.JPG')
    expect(body.sizeBytes).toBeLessThan(photo.length)
    expect(feedbackFileType({ name: 'IMG_0001.HEIC', type: '' })).toBe('image/jpeg')
  })

  test('a file that is not what it says, one with a credential and one the server does not take end with their reason', async () => {
    const refused = (refuseReason: FeedbackAttachment['refuseReason']) => fakeClient([[attachment({ status: 'refused', refuseReason })]]).client
    expect(await reasonOf(send(refused('type_not_allowed'), file('a.png', 'image/png')))).toBe('typeNotAllowed')
    expect(await reasonOf(send(refused('secret_in_attachment'), file('a.txt', 'text/plain')))).toBe('secretFound')
    const late = new PlatformApiError({ status: 403, code: 'forbidden', message: 'An hour is over' })
    expect(await reasonOf(send(fakeClient([[]], late).client, file('a.txt', 'text/plain')))).toBe('noAccess')
    expect(fileFailureKey('noAccess')).toBe('specs.feedback.files.notAllowed')
  })

  test('a file an item does not take, an empty one and one over 10 MB are refused before anything is sent', async () => {
    const { client, calls } = fakeClient([[]])
    expect(await reasonOf(send(client, file('page.html', 'text/html')))).toBe('typeNotAllowed')
    expect(await reasonOf(send(client, file('empty.txt', 'text/plain', '')))).toBe('empty')
    const big = { name: 'big.txt', type: 'text/plain', size: FEEDBACK_ATTACHMENT_LIMITS.maxBytes + 1, slice: () => new Blob() } as unknown as File
    expect(await reasonOf(send(client, big))).toBe('tooLarge')
    expect(calls).toEqual([])
  })
})

describe('the Files section', () => {
  const { client } = fakeClient([[]])
  const files = (list: FeedbackAttachment[], canAdd: boolean) => render(<FeedbackFiles client={client} orgId={ORG} itemId={item(1).id} files={list} canAdd={canAdd} onFiles={() => {}} />)

  test('Add files only for people who may; nothing at all without files for the others', () => {
    expect(files([], true)).toContain('data-feedback-add-files')
    expect(files([], false)).toBe('')
    expect(files([attachment()], false)).not.toContain('data-feedback-add-files')
    expect(files([attachment()], false)).toContain('<img')
  })

  test('at five files the button is off and says so', () => {
    const five = Array.from({ length: 5 }, (_, i) => attachment({ id: `01a2273d-97a2-7000-9e62-918f72541c9${i}`, contentType: 'text/plain' }))
    const html = files(five, true)
    expect(html).toMatch(/disabled=""[^>]*data-feedback-add-files/)
    expect(textOf(html)).toContain('An item takes at most 5 files.')
  })

  test('a refused file says why', () => {
    const words = textOf(files([attachment({ status: 'refused', refuseReason: 'secret_in_attachment', name: 'env.txt' })], true))
    expect(words).toContain('env.txt was refused. This file looks like it holds a credential')
  })
})

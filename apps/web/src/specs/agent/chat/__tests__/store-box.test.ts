/**
 * AGT-4.3: the chat store's box: chips the picker and Add to chat add, files that upload (hash, createAttachment, the
 * signed PUT with progress, objects.complete) one at a time and are read again until ready, the question that takes
 * them, and every refusal on the way (in the box, by createAttachment, by the send).
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AgentChat, AgentChatAttachment, AgentChatMessage } from '@nexgile/platform-client'
import { SPECS_MCP_LIMITS } from '@nexgile/platform-client/mcp-tools'
import { madeUpPhoto } from '@nexgile/shared/utils/photo-testing'
import { fileRefusal, refOfItem, refOfPassage } from '../references'
import { createChatStore, FILE_POLL_MS, SHOWN, type ChatClient, type PickedFile } from '../store'

const ORG = '01a2273d-97a2-7000-9e62-000000000001'
const PROJECT = '01a2273d-97a2-7000-9e62-000000000002'
const CHAT = '01a2273d-97a2-7000-9e62-0000000000a1'
const Q = '01a2273d-97a2-7000-9e62-0000000000b1'
const A = '01a2273d-97a2-7000-9e62-0000000000b2'
const ID = (n: number) => `01a2273d-97a2-7000-9e62-${String(n).padStart(12, '0')}`
const AT = '2026-12-19T10:00:00.000Z'
const MB = 1024 * 1024
const HEIC = readFileSync(join(import.meta.dir, '../../../../../../../packages/text-recognition/src/__tests__/fixtures/photo.heic'))

const chat = (over: Partial<AgentChat> = {}): AgentChat => ({ id: CHAT, projectId: PROJECT, title: '', context: null, automation: null, messageCount: 0, streaming: false, needsInput: false, unread: false, pinnedAt: null, archivedAt: null, model: null, createdAt: AT, updatedAt: AT, ...over })
const message = (over: Partial<AgentChatMessage> = {}): AgentChatMessage => ({
  id: A,
  chatId: CHAT,
  role: 'agent',
  text: '',
  status: 'streaming',
  errorCode: null,
  seq: 0,
  citations: [],
  proposals: [],
  toolsUnreachable: false,
  costUsd: null,
  model: null,
  createdAt: AT,
  finishedAt: null,
  ...over,
})
const attachment = (n: number, over: Partial<AgentChatAttachment> = {}): AgentChatAttachment => ({
  id: ID(n),
  chatId: CHAT,
  name: `file-${n}.pdf`,
  contentType: 'application/pdf',
  sizeBytes: 1000,
  status: 'uploading',
  reason: null,
  width: null,
  height: null,
  messageId: null,
  createdAt: AT,
  readingReport: [],
  ...over,
})
const file = (name: string, size = 1000, type = 'application/pdf'): PickedFile => ({ name, type, size, slice: () => new Blob([]) }) as unknown as PickedFile
const apiError = (status: number, code: string, details?: Record<string, unknown>) => Object.assign(new Error(code), { status, code, ...(details ? { details } : {}) })
const settle = async () => {
  for (let i = 0; i < 12; i++) await new Promise((r) => setTimeout(r, 0))
}

type Answer = (input: { params?: Record<string, string>; body?: Record<string, unknown>; query?: unknown }, opts?: { idempotencyKey?: string; signal?: AbortSignal }) => unknown

function setup(answers: Record<string, Answer> = {}, options: { filesOn?: boolean; network?: EventTarget; put?: (url: string, onProgress: (sent: number, total: number) => void, signal?: AbortSignal) => Promise<void> } = {}) {
  const calls: Array<{ route: string; input: { params?: Record<string, string>; body?: Record<string, unknown> }; opts?: { idempotencyKey?: string; signal?: AbortSignal } }> = []
  const timers: Array<{ fn: () => void; ms: number; done: boolean }> = []
  const puts: string[] = []
  let key = 0
  let made = 0
  const client = {
    async call(route: string, input: never, opts?: { idempotencyKey?: string; signal?: AbortSignal }) {
      calls.push({ route, input, ...(opts ? { opts } : {}) })
      const answer = answers[route]
      if (!answer) throw new Error(`no answer for ${route}`)
      const out = await answer(input as never, opts)
      if (out instanceof Error) throw out
      return out
    },
    async events() {
      return new Response(new ReadableStream())
    },
  } as unknown as ChatClient
  const defaults: Record<string, Answer> = {
    'specs.agentChats.create': () => ({ chat: chat() }),
    'specs.agentChats.createAttachment': (input) => {
      made++
      return { attachment: attachment(made, { name: String(input.body!.name) }), upload: { url: `https://store.test/put/${made}`, method: 'PUT', headers: { 'content-type': 'application/pdf' }, expiresAt: AT }, objectId: ID(100 + made) }
    },
    'objects.complete': () => ({}),
    'specs.agentChats.deleteAttachment': () => undefined,
  }
  for (const [route, answer] of Object.entries(defaults)) answers[route] ??= answer
  const store = createChatStore({
    client,
    orgId: ORG,
    projectId: PROJECT,
    newKey: () => `key-${++key}`,
    setTimer: (fn, ms) => {
      timers.push({ fn, ms, done: false })
      return timers.length
    },
    clearTimer: (h) => {
      const t = timers[(h as number) - 1]
      if (t) t.done = true
    },
    filesOn: () => options.filesOn ?? true,
    ...(options.network ? { network: options.network } : {}),
    hash: async () => 'a'.repeat(64),
    put: async (url, _headers, _file, o) => {
      puts.push(url)
      if (options.put) return options.put(url, (s, t) => o.onProgress?.(s, t), o.signal)
      o.onProgress?.(500, 1000)
      o.onProgress?.(1000, 1000)
    },
  })
  /** Runs the timers due now (the polls), as the clock would. */
  const runTimers = async () => {
    const due = timers.filter((t) => !t.done)
    for (const t of due) {
      t.done = true
      t.fn()
    }
    await settle()
    return due.map((t) => t.ms)
  }
  return { store, calls, timers, puts, runTimers }
}

const routes = (calls: Array<{ route: string }>) => calls.map((c) => c.route)

describe('chips', () => {
  test('each item once; a refusal is a sentence naming it, the others are added', () => {
    const { store } = setup()
    const a = refOfItem('workItem', { id: ID(1), key: 'NEX-1', title: 'One' })
    expect(store.addReferences([a])).toBe(1)
    expect(store.snapshot().notices).toEqual([])
    expect(store.addReferences([a, refOfItem('theme', { id: ID(2), key: 'THM-2', title: 'Speed' })])).toBe(1)
    expect(store.snapshot().notices).toEqual([{ key: 'specs.agent.chat.refs.refused.duplicate', values: { count: 1, label: 'NEX-1 One', max: 64 } }])
    expect(store.snapshot().references.map((r) => r.label)).toEqual(['NEX-1 One', 'THM-2 Speed'])
    store.removeReference(a.key)
    expect(store.snapshot().references.map((r) => r.label)).toEqual(['THM-2 Speed'])
  })

  test('31 work items from the selection bar: 30 are added and one sentence says how many were not', () => {
    const { store } = setup()
    const items = Array.from({ length: 31 }, (_, i) => refOfItem('workItem', { id: ID(i + 1), key: `NEX-${i + 1}`, title: `Item ${i + 1}` }))
    expect(store.addReferences(items)).toBe(30)
    expect(store.snapshot().notices).toEqual([{ key: 'specs.agent.chat.refs.refused.tooMany', values: { count: 1, label: 'NEX-31 Item 31', max: 30 } }])
  })

  test('the question sends them by id, with its passage; then the box is empty', async () => {
    const { store, calls } = setup({ 'specs.agentChats.send': () => ({ messageId: A, question: message({ id: Q, role: 'person', status: 'done' }), answer: message() }) })
    const passage = refOfPassage(ID(20), 'Requirements', 'x'.repeat(5000))!
    store.addReferences([passage, refOfItem('feedbackItem', { id: ID(7), key: 'FB-7', title: 'Slow' })])
    store.setDraft('Draft requirements from these')
    expect(await store.send()).toBe(true)
    const sent = calls.find((c) => c.route === 'specs.agentChats.send')!
    expect(sent.input.body).toEqual({ text: 'Draft requirements from these', references: [{ kind: 'document', id: ID(20), passage: 'x'.repeat(5000) }, { kind: 'feedbackItem', id: ID(7) }] })
    expect(store.snapshot().references).toEqual([])
    expect(store.snapshot().draft).toBe('')
  })

  test('what is written while a question is sent stays in the box for the next one', async () => {
    const answered = Promise.withResolvers<void>()
    const { store } = setup({
      'specs.agentChats.send': async () => {
        await answered.promise
        return { messageId: A, question: message({ id: Q, role: 'person', status: 'done' }), answer: message() }
      },
    })
    store.setDraft('Why 30 days?')
    const sent = store.send()
    store.setDraft('Why 30 days?And who decided it?')
    answered.resolve()
    expect(await sent).toBe(true)
    expect(store.snapshot().draft).toBe('And who decided it?')
  })

  test('an item gone meanwhile: the question stays, its chip is marked, and Ask waits until it is removed', async () => {
    const { store, calls } = setup({ 'specs.agentChats.send': () => apiError(404, 'not_found', { reason: 'reference_not_found', index: 1 }) })
    const keep = refOfItem('workItem', { id: ID(1), key: 'NEX-1', title: 'One' })
    const gone = refOfItem('workItem', { id: ID(2), key: 'NEX-2', title: 'Two' })
    store.addReferences([keep, gone])
    store.setDraft('Why?')
    expect(await store.send()).toBe(false)
    const s = store.snapshot()
    expect(s.problem?.key).toBe('specs.agent.chat.errors.referenceGone')
    expect(s.references.map((r) => [r.label, r.gone ?? false])).toEqual([
      ['NEX-1 One', false],
      ['NEX-2 Two', true],
    ])
    expect(s.draft).toBe('Why?')
    const sends = routes(calls).filter((r) => r === 'specs.agentChats.send').length
    expect(await store.send()).toBe(false)
    expect(routes(calls).filter((r) => r === 'specs.agentChats.send').length).toBe(sends)
    store.removeReference(gone.key)
    expect(store.snapshot().references.some((r) => r.gone)).toBe(false)
  })

  test('the references’ kill switch words its own sentence', async () => {
    const { store } = setup({ 'specs.agentChats.send': () => apiError(403, 'feature_disabled', { flag: 'specs.agent_chat_references' }) })
    store.addReferences([refOfItem('workItem', { id: ID(1), key: 'NEX-1', title: 'One' })])
    store.setDraft('Why?')
    await store.send()
    expect(store.snapshot().problem?.key).toBe('specs.agent.chat.errors.referencesDisabled')
  })
})

describe('files', () => {
  test('the first file starts the chat; each uploads in turn with its progress, then is read until ready', async () => {
    let listed: AgentChatAttachment[] = []
    const progress: number[] = []
    const { store, calls, puts, runTimers } = setup({ 'specs.agentChats.attachments': () => ({ attachments: listed }) })
    store.subscribe(() => {
      const f = store.snapshot().files[0]
      if (f?.status === 'uploading') progress.push(f.percent)
    })
    await store.addFiles([file('brief.pdf', 2 * MB), file('shot.png', 1000, 'image/png')])
    expect(routes(calls)).toEqual(['specs.agentChats.create', 'specs.agentChats.createAttachment', 'objects.complete', 'specs.agentChats.createAttachment', 'objects.complete'])
    expect(store.snapshot().chatId).toBe(CHAT)
    expect(calls[1]!.input.body).toEqual({ name: 'brief.pdf', contentType: 'application/pdf', sizeBytes: 2 * MB, sha256: 'a'.repeat(64) })
    expect(calls[3]!.input.body!.contentType).toBe('image/png')
    // each create has its own key; the PUTs went to the signed URLs, in order
    expect(calls[1]!.opts?.idempotencyKey).not.toBe(calls[3]!.opts?.idempotencyKey)
    expect(puts).toEqual(['https://store.test/put/1', 'https://store.test/put/2'])
    expect(progress).toEqual([0, 50, 99])
    expect(calls[2]!.input.params).toEqual({ orgId: ORG, objectId: ID(101) })
    expect(store.snapshot().files.map((f) => [f.name, f.status, f.attachmentId])).toEqual([
      ['brief.pdf', 'processing', ID(1)],
      ['shot.png', 'processing', ID(2)],
    ])

    // converted: one ready, the other still processing, then refused for a secret
    listed = [attachment(1, { status: 'ready' }), attachment(2, { status: 'processing' })]
    expect(await runTimers()).toEqual([FILE_POLL_MS])
    expect(store.snapshot().files.map((f) => f.status)).toEqual(['ready', 'processing'])
    listed = [attachment(1, { status: 'ready' }), attachment(2, { status: 'refused', reason: 'secret_in_attachment:aws-key:3' })]
    // a little longer each time
    expect(await runTimers()).toEqual([1500])
    expect(store.snapshot().files.map((f) => [f.status, f.reason])).toEqual([
      ['ready', null],
      ['refused', 'secret_in_attachment'],
    ])
    // nothing more to wait for
    expect(await runTimers()).toEqual([])
  })

  test('a photo goes without the place where it was taken; one of an iPhone that cannot be opened leaves the box and says so', async () => {
    const { store, calls } = setup()
    const photo = await madeUpPhoto({ tells: true })
    await store.addFiles([new File([photo], 'IMG_1.JPG', { type: 'image/jpeg' }), new File([HEIC], 'IMG_0002.HEIC')])
    const sent = calls.filter((c) => c.route === 'specs.agentChats.createAttachment')
    expect(sent.map((c) => [c.input.body!.name, c.input.body!.contentType])).toEqual([['IMG_1.JPG', 'image/jpeg']])
    expect(sent[0]!.input.body!.sizeBytes).toBeLessThan(photo.length)
    expect(store.snapshot().files.map((f) => [f.name, f.sizeBytes])).toEqual([['IMG_1.JPG', sent[0]!.input.body!.sizeBytes as number]])
    expect(store.snapshot().notices).toEqual([{ key: 'specs.project.errors.photoUnreadable', values: { name: 'IMG_0002.jpg', max: 25 } }])
    expect([SHOWN.bytes, SHOWN.side]).toEqual([SPECS_MCP_LIMITS.imageModelBytes, SPECS_MCP_LIMITS.imageModelPixels])
    expect([fileRefusal({ name: 'IMG.JPG', type: '', size: 40 * MB }, 0), fileRefusal({ name: 'IMG.JPG', type: '', size: 90 * MB }, 0)]).toEqual([null, 'tooLarge'])
  })

  test('the box refuses a wrong type, an empty file, one over 25 MB and the 21st, a sentence each; nothing is sent for them', async () => {
    const { store, calls } = setup()
    await store.addFiles([file('app.exe', 10, 'application/x-msdownload'), file('empty.txt', 0, 'text/plain'), file('big.pdf', 26 * MB)])
    expect(calls).toEqual([])
    expect(store.snapshot().notices).toEqual([
      { key: 'specs.agent.chat.files.refused.type', values: { name: 'app.exe', max: 25 } },
      { key: 'specs.agent.chat.files.refused.empty', values: { name: 'empty.txt', max: 25 } },
      { key: 'specs.agent.chat.files.refused.tooLarge', values: { name: 'big.pdf', max: 25 } },
    ])
    await store.addFiles(Array.from({ length: 21 }, (_, i) => file(`f${i + 1}.pdf`)))
    expect(store.snapshot().files).toHaveLength(20)
    expect(store.snapshot().notices).toEqual([{ key: 'specs.agent.chat.files.refused.tooMany', values: { name: 'f21.pdf', max: 20 } }])
    expect(routes(calls).filter((r) => r === 'specs.agentChats.createAttachment')).toHaveLength(20)
  })

  test('refused and failed files do not count against the 20', async () => {
    let listed: AgentChatAttachment[] = []
    const { store, runTimers } = setup({ 'specs.agentChats.attachments': () => ({ attachments: listed }) })
    await store.addFiles(Array.from({ length: 20 }, (_, i) => file(`f${i + 1}.pdf`)))
    listed = Array.from({ length: 20 }, (_, i) => attachment(i + 1, { status: i === 0 ? 'refused' : 'ready', reason: i === 0 ? 'convert_error' : null }))
    await runTimers()
    await store.addFiles([file('one-more.pdf')])
    expect(store.snapshot().notices).toEqual([])
    expect(store.snapshot().files).toHaveLength(21)
  })

  test('the platform refuses at create (413, 415, 422): the file leaves the box with the same sentence', async () => {
    let n = 0
    const { store } = setup({
      'specs.agentChats.createAttachment': () => [apiError(413, 'payload_too_large', { maxBytes: 25 * MB }), apiError(415, 'unsupported_media_type'), apiError(422, 'limit_reached'), apiError(415, 'unsupported_media_type', { reason: 'cannot_read_here' })][n++]!,
    })
    await store.addFiles([file('a.pdf'), file('b.pdf'), file('c.pdf'), file('old.doc')])
    expect(store.snapshot().files).toEqual([])
    expect(store.snapshot().notices.map((n) => [n.key, n.values?.name])).toEqual([
      ['specs.agent.chat.files.refused.tooLarge', 'a.pdf'],
      ['specs.agent.chat.files.refused.type', 'b.pdf'],
      ['specs.agent.chat.files.refused.tooMany', 'c.pdf'],
      // DRD-11: a type a chat takes, but this server has nothing that reads it
      ['specs.agent.chat.files.refused.cannotReadHere', 'old.doc'],
    ])
  })

  test('an upload that breaks fails with its reason, and the attachment made for it is deleted', async () => {
    const { store, calls } = setup({}, { put: async () => Promise.reject(new Error('network')) })
    await store.addFiles([file('a.pdf')])
    expect(store.snapshot().files.map((f) => [f.status, f.reason, f.attachmentId])).toEqual([['failed', 'upload', null]])
    await new Promise((r) => setTimeout(r, 0))
    expect(calls.find((c) => c.route === 'specs.agentChats.deleteAttachment')?.input.params).toEqual({ orgId: ORG, chatId: CHAT, attachmentId: ID(1) })
  })

  test('kill switch, storage full and too fast are words of their own', async () => {
    let n = 0
    const { store } = setup({ 'specs.agentChats.createAttachment': () => [apiError(403, 'feature_disabled', { flag: 'specs.agent_chat_attachments' }), apiError(402, 'quota_exceeded'), apiError(429, 'rate_limited')][n++]! })
    await store.addFiles([file('a.pdf'), file('b.pdf'), file('c.pdf')])
    expect(store.snapshot().files.map((f) => f.reason)).toEqual(['disabled', 'quota', 'tooFast'])
  })

  test('Ask waits while a file is on its way; the question takes the ready ones, then they leave the box', async () => {
    let listed: AgentChatAttachment[] = []
    const { store, calls, runTimers } = setup({
      'specs.agentChats.attachments': () => ({ attachments: listed }),
      'specs.agentChats.send': () => ({ messageId: A, question: message({ id: Q, role: 'person', status: 'done' }), answer: message() }),
    })
    await store.addFiles([file('a.pdf'), file('b.pdf')])
    store.setDraft('Draft requirements from these')
    expect(await store.send()).toBe(false)
    expect(routes(calls)).not.toContain('specs.agentChats.send')
    listed = [attachment(1, { status: 'ready' }), attachment(2, { status: 'failed', reason: 'timeout' })]
    await runTimers()
    // #1111: b.pdf did not arrive: the question does not go without it until the person takes it out
    expect(await store.send()).toBe(false)
    expect(routes(calls)).not.toContain('specs.agentChats.send')
    await store.removeFile(store.snapshot().files.find((f) => f.status === 'failed')!.key)
    expect(await store.send()).toBe(true)
    expect(calls.find((c) => c.route === 'specs.agentChats.send')!.input.body).toEqual({ text: 'Draft requirements from these', attachmentIds: [ID(1)] })
    expect(store.snapshot().files).toEqual([])
  })

  test('removing a chip stops its upload and deletes its attachment', async () => {
    let release!: () => void
    const { store, calls } = setup({}, { put: (_url, _p, signal) => new Promise<void>((resolve, reject) => {
      release = resolve
      signal?.addEventListener('abort', () => reject(new Error('aborted')))
    }) })
    const adding = store.addFiles([file('a.pdf'), file('b.pdf')])
    await new Promise((r) => setTimeout(r, 5))
    const [first, second] = store.snapshot().files
    expect(first!.status).toBe('uploading')
    expect(second!.status).toBe('waiting')
    await store.removeFile(first!.key)
    expect(calls.filter((c) => c.route === 'specs.agentChats.deleteAttachment').map((c) => c.input.params!.attachmentId)).toEqual([ID(1)])
    // the next one starts; removed before its turn, it is never created
    await store.removeFile(second!.key)
    release()
    await adding
    expect(routes(calls).filter((r) => r === 'specs.agentChats.createAttachment')).toHaveLength(1)
    expect(store.snapshot().files).toEqual([])
  })

  test('a file that is taken off without a network goes when the network is back, and nothing is said', async () => {
    const network = new EventTarget()
    let isAway = true
    const { store, calls } = setup({ 'specs.agentChats.deleteAttachment': () => (isAway ? Object.assign(new Error('no network'), { status: 0, code: 'network' }) : undefined) }, { network })
    const deleted = () => calls.filter((c) => c.route === 'specs.agentChats.deleteAttachment').map((c) => c.input.params!.attachmentId)
    await store.addFiles([file('a.pdf'), file('b.pdf')])
    await store.removeFile(store.snapshot().files[0]!.key)
    expect(store.snapshot().files.map((f) => f.name)).toEqual(['b.pdf'])
    expect(store.snapshot().problem).toBeNull()
    isAway = false
    network.dispatchEvent(new Event('online'))
    await new Promise((r) => setTimeout(r, 5))
    expect(deleted()).toEqual([ID(1), ID(1)])
    // once: the next time there is nothing left to take off
    network.dispatchEvent(new Event('online'))
    expect(deleted()).toHaveLength(2)
  })

  test('a chat’s unsent files come back when it opens; an upload that never ended reads as interrupted', async () => {
    const { store, calls } = setup({
      'specs.agentChats.get': () => ({ chat: chat({ title: 'Earlier' }), messages: [] }),
      'specs.agentChats.attachments': () => ({ attachments: [attachment(1, { status: 'ready' }), attachment(2, { status: 'uploading' }), attachment(3, { status: 'failed', reason: 'convert_error' })] }),
    })
    await store.open(CHAT)
    await new Promise((r) => setTimeout(r, 0))
    expect(store.snapshot().files.map((f) => [f.name, f.status, f.reason])).toEqual([
      ['file-1.pdf', 'ready', null],
      ['file-2.pdf', 'interrupted', null],
      ['file-3.pdf', 'failed', 'convert_error'],
    ])
    // a new chat has none; back on the first, they are known without reading again
    await store.open(null)
    expect(store.snapshot().files).toEqual([])
    await store.open(CHAT)
    expect(store.snapshot().files).toHaveLength(3)
    expect(routes(calls).filter((r) => r === 'specs.agentChats.attachments')).toHaveLength(1)
  })

  test('without files on, opening a chat reads no files', async () => {
    const { store, calls } = setup({ 'specs.agentChats.get': () => ({ chat: chat(), messages: [] }) }, { filesOn: false })
    await store.open(CHAT)
    expect(routes(calls)).toEqual(['specs.agentChats.get'])
  })

  test('a file sent meanwhile (another tab) leaves the box; one not found is marked', async () => {
    let listed: AgentChatAttachment[] = []
    let n = 0
    const { store, runTimers } = setup({
      'specs.agentChats.attachments': () => ({ attachments: listed }),
      'specs.agentChats.send': () => [apiError(409, 'conflict', { reason: 'attachment_sent', index: 0, attachmentId: ID(1) }), apiError(404, 'not_found', { reason: 'attachment_not_found', index: 0, attachmentId: ID(2) })][n++]!,
    })
    await store.addFiles([file('a.pdf'), file('b.pdf')])
    listed = [attachment(1, { status: 'ready' }), attachment(2, { status: 'ready' })]
    await runTimers()
    store.setDraft('Q')
    await store.send()
    expect(store.snapshot().problem?.key).toBe('specs.agent.chat.errors.attachmentSent')
    expect(store.snapshot().files.map((f) => f.name)).toEqual(['b.pdf'])
    await store.send()
    expect(store.snapshot().problem?.key).toBe('specs.agent.chat.errors.attachmentGone')
    expect(store.snapshot().files.map((f) => [f.status, f.reason])).toEqual([['failed', 'gone']])
  })

  test('Delete chat forgets its files', async () => {
    let listed: AgentChatAttachment[] = []
    const { store, runTimers } = setup({ 'specs.agentChats.attachments': () => ({ attachments: listed }), 'specs.agentChats.delete': () => undefined, 'specs.agentChats.list': () => ({ items: [chat()], nextCursor: null }) })
    await store.load()
    await store.addFiles([file('a.pdf')])
    listed = [attachment(1, { status: 'ready' })]
    await runTimers()
    expect(await store.remove(CHAT)).toBe(true)
    expect(store.snapshot().files).toEqual([])
    expect(store.snapshot().chatId).toBeNull()
  })
})

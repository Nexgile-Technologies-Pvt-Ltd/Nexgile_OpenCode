/** Files that go on while the person looks at something else (`file-uploads.ts`). */
import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import i18n from 'i18next'
import { LOCALE_REGISTRY } from '@nexgile/shared/i18n'
import { toast } from '@/lib/host-toast'
import { sessionStore } from '../../../shell/session'
import { AttachmentUploadError } from '../../editor/attachments/upload'
import { uploadsAt, type Sender } from '../file-uploads'

type Options = Parameters<Sender<string>['send']>[1]
interface Sent extends Options {
  file: string
  done(what: string): void
  fail(error: unknown): void
}

const file = (name: string) => new File(['x'], name)
const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

const words = LOCALE_REGISTRY.en.messages as Record<string, string>
let sent: Sent[] = []
let back: string[] = []
const sender = (place: string): Sender<string> => ({
  orgId: 'org-1',
  place,
  send: (one, options) => new Promise((done, fail) => sent.push({ ...options, file: one.name, done, fail })),
  takeBack: async (id) => back.push(id),
  failureKey: (reason) => `specs.editor.attachments.${reason}`,
})
/** A list on the screen: what it heard. */
function listAt(place: string) {
  const heard: string[] = []
  const leave = uploadsAt<string>(place).listen({ changed: () => {}, ready: (_id, done) => heard.push(done) })
  return { heard, leave, shown: () => uploadsAt(place).list().map((u) => `${u.name} ${u.state.phase}${u.state.phase === 'uploading' ? ` ${u.state.percent}` : ''}`) }
}
let said: ReturnType<typeof spyOn<typeof toast, 'error'>>
let texts: ReturnType<typeof spyOn<typeof i18n, 't'>>

beforeEach(() => {
  sent = []
  back = []
  said = spyOn(toast, 'error').mockImplementation(() => 1)
  texts = spyOn(i18n, 't').mockImplementation(((key: string, values: Record<string, string> = {}) => words[key]!.replace(/\{\{(\w+)\}\}/g, (_, name: string) => values[name]!)) as never)
})
afterEach(() => {
  said.mockRestore()
  texts.mockRestore()
})

describe('files that are added to something that is stored', () => {
  test('one goes on while nobody shows its list, stands there again for who comes back, and arrives', async () => {
    const first = listAt('a')
    uploadsAt<string>('a').start(sender('a'), [file('plan.pdf'), file('log.txt')])
    sent[0]!.onProgress({ phase: 'uploading', percent: 40 })
    expect(first.shown()).toEqual(['plan.pdf uploading 40', 'log.txt uploading 0'])
    first.leave()
    // another item has its own list
    expect(listAt('b').shown()).toEqual([])
    sent[1]!.done('log')
    await flush()
    expect(sent.map((s) => s.signal.aborted)).toEqual([false, false])
    sent[0]!.onProgress({ phase: 'checking' })
    const again = listAt('a')
    expect(again.shown()).toEqual(['plan.pdf checking'])
    sent[0]!.done('plan')
    await flush()
    expect([first.heard, again.heard, again.shown(), said.mock.calls]).toEqual([[], ['plan'], [], []])
  })

  test('two lists of one place show the same', async () => {
    const [one, other] = [listAt('two'), listAt('two')]
    uploadsAt<string>('two').start(sender('two'), [file('a.txt')])
    expect(one.shown()).toEqual(other.shown())
    one.leave()
    sent[0]!.done('a')
    await flush()
    expect([one.heard, other.heard, other.shown()]).toEqual([[], ['a'], []])
  })

  test('one that is refused is said when nobody sees its list, and stands there for who comes back, to be tried again as the same file', async () => {
    const list = listAt('c')
    uploadsAt<string>('c').start(sender('c'), [file('big.txt')])
    list.leave()
    sent[0]!.fail(new AttachmentUploadError('uploadFailed'))
    await flush()
    expect(said.mock.calls.map(([words]) => words)).toEqual(['big.txt: Upload failed'])
    const again = listAt('c')
    expect(again.shown()).toEqual(['big.txt failed'])
    uploadsAt('c').retry(uploadsAt('c').list()[0]!.id)
    expect(sent[1]!.idempotencyKey).toBe(sent[0]!.idempotencyKey)
    // who sees the row needs no message
    sent[1]!.fail(new AttachmentUploadError('uploadFailed', { code: 'upload_rejected' }))
    await flush()
    expect(said).toHaveBeenCalledTimes(1)
    // the copy that was stored is not the file: another key
    uploadsAt('c').retry(uploadsAt('c').list()[0]!.id)
    expect(sent[2]!.idempotencyKey).not.toBe(sent[0]!.idempotencyKey)
  })

  test('one that is taken away stops, and what the platform has of it is deleted', async () => {
    const list = listAt('d')
    const [id] = uploadsAt<string>('d').start(sender('d'), [file('a.txt'), file('b.txt')])
    sent[0]!.onStarted('attachment-1')
    uploadsAt('d').remove(id!)
    sent[0]!.done('a')
    await flush()
    expect([sent.map((s) => s.signal.aborted), back, list.shown(), list.heard]).toEqual([[true, false], ['attachment-1'], ['b.txt uploading 0'], []])
  })

  test('who signs out takes nothing further along; a session that ended by itself keeps what failed', () => {
    const list = listAt('e')
    const state = spyOn(sessionStore, 'snapshot')
    const tell = (ended: boolean) => {
      state.mockReturnValue({ ...sessionStore.snapshot(), state: 'signed-out', ended } as never)
      for (const listener of (sessionStore as unknown as { listeners: Set<() => void> }).listeners) listener()
    }
    uploadsAt<string>('e').start(sender('e'), [file('a.txt')])
    tell(true)
    expect([list.shown(), sent[0]!.signal.aborted]).toEqual([['a.txt uploading 0'], false])
    tell(false)
    expect([list.shown(), sent[0]!.signal.aborted]).toEqual([[], true])
    state.mockRestore()
  })
})

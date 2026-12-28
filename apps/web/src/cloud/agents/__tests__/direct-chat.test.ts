import { expect, test } from 'bun:test'
import { allowAnswersInWorkspace, ANSWERS_IN_WORKSPACE, ChatBook, contextFor, mayAnswerInWorkspace, messageFor, receive } from '../direct-chat'

const draft = (text: string) => ({ text, files: [] })
const ok = () => new Response('{"model":"test"}\n{"text":"Hello"}\n{"done":true}\n')

test('ordinary sends are single-flight, follow-ups retain context, and Home starts a separate thread', async () => {
  const calls: unknown[] = []
  const book = new ChatBook('a/b', async input => { calls.push(input); return ok() })
  const first = book.ask(draft('one'))
  await book.ask(draft('duplicate'))
  await first
  await book.ask(draft('two'))
  await book.ask(draft('new'), true)
  expect(calls).toEqual([
    { message: 'one', turns: [] },
    { message: 'two', turns: [{ question: 'one', answer: 'Hello' }] },
    { message: 'new', turns: [] },
  ])
  expect(book.snapshot().threads).toHaveLength(2)
  book.select(null)
  expect(book.current()).toBeUndefined()
})

test('the composer sends only an explicit model selection and supports returning to the default', async () => {
  const calls: (string | undefined)[] = []
  const book = new ChatBook('member/org', async input => { calls.push(input.modelId); return ok() })
  book.chooseModel('deepseek-v4-flash')
  await book.ask(draft('one'))
  book.chooseModel()
  await book.ask(draft('two'))
  expect(calls).toEqual(['deepseek-v4-flash', undefined])
})

test('stopping a chat keeps the draft and ignores a late answer', async () => {
  let finish!: (response: Response) => void
  const waiting = new Promise<Response>(resolve => { finish = resolve })
  let started!: () => void
  const sent = new Promise<void>(resolve => { started = resolve })
  const book = new ChatBook('a/b', async () => { started(); return waiting })
  const task = book.ask(draft('unsent'))
  await sent
  book.stop()
  finish(ok())
  await task
  expect(book.current()).toBeUndefined()
  expect(book.snapshot().draft.text).toBe('unsent')
  expect(book.snapshot().pending).toBeNull()
})

test('an explicit Home send while busy gets its own conversation', async () => {
  const book = new ChatBook('a/b', async () => ok())
  const first = book.ask(draft('active'))
  await book.ask(draft('queued'), true)
  await first
  await new Promise(resolve => setTimeout(resolve, 1))
  expect(book.current()?.turns.map(x => x.question)).toEqual(['queued'])
  expect(book.snapshot().threads).toHaveLength(2)
})

test('Home repository and file-only drafts wait for confirmation even when queued behind a reply', async () => {
  const calls: string[] = []
  const book = new ChatBook('member/org', async input => { calls.push(input.message); return ok() })
  const first = book.ask(draft('active'))
  await book.ask({ ...draft('review the code'), pickRepository: true }, true)
  await first
  expect(book.snapshot().draft.text).toBe('review the code')
  expect(book.snapshot().active).toBeNull()
  const file = new File(['example'], 'example.txt')
  await book.ask({ text: '', files: [file] }, true)
  expect(book.snapshot().draft.files).toEqual([file])
  expect(calls).toEqual(['active'])
})

test('provider failures, missing models, and broken streams preserve the question', async () => {
  const named: Record<string, string> = { no_model: 'noModel', workspace: 'workspaceAnswers', model: 'modelGone', too_long: 'tooLong', of_tomorrow: 'provider' }
  for (const code of ['no_model', 'workspace', 'model', 'too_long', 'filtered', 'credentials', 'limited', 'balance', 'timeout', 'provider', 'of_tomorrow']) {
    const book = new ChatBook('a/b', async () => new Response(JSON.stringify({ error: code }) + '\n'))
    await book.ask(draft('try again'))
    expect(book.snapshot().error?.key).toBe('cloud.cowork.direct.' + (named[code] ?? code))
    expect(book.snapshot().draft.text).toBe('try again')
    expect(book.current()).toBeUndefined()
  }
  await expect(receive(new Response('{"text":"partial"}\n'), () => {})).rejects.toThrow()
  await expect(receive(new Response('{"done":true}\n'), () => {})).rejects.toThrow()
})

test('an answer that reached the greatest length is kept, and is known not to be whole', async () => {
  const book = new ChatBook('a/b', async () => new Response('\n{"text":"The first half"}\n\n{"done":true,"scope":null,"cut":true}\n'))
  await book.ask(draft('tell me everything'))
  expect(book.current()?.turns).toEqual([expect.objectContaining({ answer: 'The first half', cut: true })])
  await new ChatBook('a/c', async () => ok()).ask(draft('hi'))
  expect(contextFor(book.current())).toEqual([{ question: 'tell me everything', answer: 'The first half' }])
})

test('a workspace starts for a message by itself only after its person allowed it once in this browser', () => {
  const kept = new Map<string, string>()
  const before = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) } })
  try {
    expect(ANSWERS_IN_WORKSPACE).toBe('cloud.cowork.direct.workspaceAnswers')
    expect(mayAnswerInWorkspace('ada/acme')).toBe(false)
    allowAnswersInWorkspace('ada/acme')
    expect(mayAnswerInWorkspace('ada/acme')).toBe(true)
    expect(mayAnswerInWorkspace('ada/globex')).toBe(false)
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, get: () => { throw new Error('No storage') } })
    allowAnswersInWorkspace('ada/acme')
    expect(mayAnswerInWorkspace('ada/acme')).toBe(false)
  } finally {
    // as it was, or not there at all: a value that stays read-only breaks every later test that brings a storage of its own
    if (before) Object.defineProperty(globalThis, 'localStorage', before)
    else Reflect.deleteProperty(globalThis, 'localStorage')
  }
})

test('small text documents can be read directly, binary and oversized documents stay unsent', async () => {
  const ask = (file: File) => messageFor({ text: 'read', files: [file] })
  expect(await ask(new File(['line one'], 'notes.txt'))).toContain('line one')
  expect(await ask(new File(['x'], 'image.pdf'))).toBeNull()
  expect(await ask(new File(['x\0y'], 'notes.txt'))).toBeNull()
  expect(await ask(new File(['x'.repeat(64001)], 'notes.txt'))).toBeNull()
})

test('a model can only propose execution, a successful execution becomes context without its address', async () => {
  const book = new ChatBook('a/b', async () => new Response('{"done":true,"scope":"personal"}\n'))
  await book.ask(draft('run'))
  const offer = book.current()!.turns[0]!
  expect(offer.scope).toBe('personal')
  expect(contextFor(book.current())).toEqual([])
  await book.run(draft('run'), async () => ({ session: '/private', reply: Promise.resolve({ answer: 'done' }) }), offer)
  expect(book.current()?.turns).toHaveLength(1)
  expect(contextFor(book.current())).toEqual([{ question: 'run', answer: 'done' }])
  expect(book.current()?.turns[0]?.session).toBe('/private')
})

test('only the linked workspace session can fill a waiting approval, exactly once', async () => {
  const book = new ChatBook('a/b', async () => ok())
  await book.run(draft('print 217'), async () => ({
    session: '/task', reply: Promise.resolve({ answer: '', needsApproval: true }),
  }))
  expect(book.current()?.turns[0]?.needsApproval).toBe(true)
  await book.finishTask('/other', 'wrong')
  expect(await book.unfinishedTask()).toBe('/task')
  await book.finishTask('/task', '217')
  await book.finishTask('/task', 'later answer')
  expect(await book.unfinishedTask()).toBeUndefined()
  expect(contextFor(book.current())).toEqual([{ question: 'print 217', answer: '217' }])
})

test('only the most recent bounded history is sent', () => {
  const turns = Array.from({ length: 30 }, (_, i) => ({ question: String(i), answer: 'ok' }))
  expect(contextFor({ id: 't', updated: 0, turns })).toEqual(turns.slice(-20))
  turns.at(-1)!.answer = 'x'.repeat(64000)
  turns.at(-2)!.answer = 'x'.repeat(20000)
  expect(contextFor({ id: 't', updated: 0, turns })).toHaveLength(1)
})

import { describe, expect, test } from 'bun:test'
import { allowAnswersInWorkspace, ANSWERS_IN_WORKSPACE, ChatBook, contextFor, contextForWorkspace, mayAnswerInWorkspace, messageFor, receive } from '../direct-chat'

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

test('a talk stands with the chats, once however often it grows, and the chat that is open stays open (EVR-4)', async () => {
  const book = new ChatBook('a/talks', async () => ok())
  await book.ask(draft('hi'))
  const open = book.snapshot().active
  await book.keepTalk('talk-1', [{ question: 'What waits for me?', answer: 'Two things.' }])
  await book.keepTalk('talk-1', [{ question: 'What waits for me?', answer: 'Two things.' }, { question: 'Yes.', answer: 'Done.' }])
  const { threads } = book.snapshot()
  expect(threads.map(({ id, turns }) => [id === 'talk-1', turns.length])).toEqual([[true, 2], [false, 1]])
  expect(book.snapshot().active).toBe(open!)
})

describe('questions about code (WIS-2)', () => {
  const place = { at: 'shop/src/a.ts:5', repositoryId: '1', provider: 'github', repository: 'acme/shop', path: 'src/a.ts', line: 5, commit: 'c'.repeat(40), branch: 'main', url: null, from: 1, text: 'x' }
  const code = { pieces: 1, repositories: 1, seconds: 1, usd: null, places: [place], lost: [], missing: [], missingCount: 0, gone: [], old: [], heldBack: 0, problem: null }
  const lines = (...all: object[]) => new Response(all.map(one => JSON.stringify(one)).join('\n') + '\n')
  const answer = () => lines({ model: 'demo' }, { text: 'I look.' }, { step: { do: 'search', of: 'mail' } }, { step: { do: 'read', of: 'src/a.ts', repository: 'shop' } }, { text: 'In `shop/src/a.ts:5`.' }, { done: true, scope: null, code })

  test('what was said before a step is no answer; the end keeps what it rests on', async () => {
    const seen: Array<[string, number]> = []
    const got = await receive(answer(), ({ answer, steps }) => { seen.push([answer, steps.length]) })
    expect(seen).toEqual([['', 0], ['I look.', 0], ['', 1], ['', 2], ['In `shop/src/a.ts:5`.', 2]])
    expect(got).toMatchObject({ answer: 'In `shop/src/a.ts:5`.', code, steps: [{ do: 'search' }, { do: 'read' }] })
  })

  test('nothing about code is sent where the switch is off', async () => {
    const sent: object[] = []
    const send = async (input: object) => { sent.push(input); return ok() }
    await new ChatBook('a/off', send).ask(draft('hi'))
    await new ChatBook('a/on', send, async () => true).ask(draft('hi'))
    expect(sent).toEqual([{ message: 'hi', turns: [] }, { message: 'hi', turns: [], code: { depth: 'quick' } }])
  })

  test('each chat keeps where it looks, a new one looks in all; how deep stays', async () => {
    const sent: Array<{ code?: object }> = []
    const book = new ChatBook('a/look', async input => { sent.push(input); return answer() }, () => true)
    book.chooseLook({ repositories: [{ id: '1', fullName: 'acme/shop' }] })
    book.chooseLook({ depth: 'thorough' })
    await book.ask(draft('Where?'))
    const first = book.snapshot().active
    expect(sent[0]!.code).toEqual({ depth: 'thorough', repositoryIds: ['1'] })
    expect(book.current()!.turns[0]).toMatchObject({ code, depth: 'thorough', steps: { length: 2 } })
    expect(contextForWorkspace(book.current())).toEqual([{ question: 'Where?', answer: 'In `shop/src/a.ts:5`.', found: ['src/a.ts:5 in acme/shop at cccccccccc'] }])
    // The model gets the words of the chat, not what the browser keeps of them
    expect(contextFor(book.current())).toEqual([{ question: 'Where?', answer: 'In `shop/src/a.ts:5`.' }])
    book.select(null)
    expect(book.snapshot().look).toEqual({ depth: 'thorough', repositories: null })
    book.select(first)
    expect(book.snapshot().look.repositories).toEqual([{ id: '1', fullName: 'acme/shop' }])
  })

  test('while it answers nothing is chosen, and an error says what it is', async () => {
    let answers!: (value: Response) => void
    const book = new ChatBook('a/busy', () => new Promise(resolve => { answers = resolve }), () => true)
    const asking = book.ask(draft('Where?'))
    book.chooseLook({ depth: 'thorough' })
    expect(book.snapshot().look.depth).toBe('quick')
    await new Promise(resolve => setTimeout(resolve, 5))
    answers(lines({ step: { do: 'search', of: 'mail' } }, { error: 'access' }))
    await asking
    expect(book.snapshot().error).toEqual({ key: 'cloud.cowork.code.noAccess' })
    expect(book.snapshot().draft.text).toBe('Where?')
    for (const [error, key] of [['steps', 'cloud.cowork.code.noAnswer'], ['budget', 'cloud.cowork.direct.provider']]) {
      const other = new ChatBook('a/' + error, async () => lines({ error }))
      await other.ask(draft('Where?'))
      expect(other.snapshot().error?.key).toBe(key!)
    }
    const end = { limitKey: 'budget', scope: 'person', work: 'all', period: 'month', amountUsd: 1, resetsAt: '2027-01-01T00:00:00Z', timeZone: 'UTC' }
    const spent = new ChatBook('a/spent', async () => lines({ error: 'budget', end }))
    await spent.ask(draft('Where?'))
    expect(spent.snapshot().error?.key).toStartWith('web.budgets.ended.person')
  })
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

const lines = (...events: object[]) => new Response(events.map(event => JSON.stringify(event) + '\n').join(''))
const answered = [{ model: 'test' }, { text: 'Hello' }, { done: true }]
const [KEY, NAME] = ['k'.repeat(43), 'n'.repeat(22)]

test('what a rule hid stands in the chat as the model got it, and the next message brings what the server has to know again', async () => {
  const calls: { rules?: unknown; turns: unknown }[] = []
  const answers = [
    lines({ ruled: 'kept', did: 'hid', rules: ['Addresses'], contact: 'Ask Petra', message: 'to [email 1 kfzqt]\n\nAttached document "a.txt":\n[email 2 bcdfg]', key: KEY, through: [] }, ...answered),
    lines(...answered), lines(...answered),
  ]
  const book = new ChatBook('rules/kept', async input => { calls.push(input); return answers.shift()! })
  const seen: (string | undefined)[] = []
  book.subscribe(() => seen.push(book.snapshot().pending?.text))
  await book.ask(draft('to eva@acme.test'))
  expect(seen).toContain('to [email 1 kfzqt]')
  expect(book.current()?.turns[0]).toMatchObject({ question: 'to [email 1 kfzqt]\n\nAttached document "a.txt":\n[email 2 bcdfg]', answer: 'Hello', underRules: { did: 'hid', rules: ['Addresses'], contact: 'Ask Petra' } })
  expect(JSON.stringify(book.current())).not.toContain('eva@')
  await book.ask(draft('and now?'))
  await book.ask(draft('last'))
  expect(book.current()?.turns.map(turn => turn.underRules)).toEqual([expect.anything(), undefined, undefined])
  // A server without the rules, and a chat with which none had to do, never see the field
  expect(calls.map(call => call.rules)).toEqual([undefined, { key: KEY, through: [] }, { key: KEY, through: [] }])
  expect(book.current()?.rules).toEqual({ key: KEY, through: [] })
})

test('a rule that asks: nothing is kept until the person answers, and what went on as it is may do so for the rest of the chat', async () => {
  const asks = { ruled: 'asks', rules: ['Heron'], of: '0197a000-0000-7000-8000-000000000001', asked: [NAME], key: KEY }
  const calls: { message: string; rules?: unknown }[] = []
  const THROUGH = 't'.repeat(22)
  let answers = [lines(asks), lines({ ruled: 'kept', did: 'let_through', rules: ['Heron'], message: 'Project Heron', key: KEY, through: [THROUGH] }, ...answered), lines(...answered)]
  const book = new ChatBook('rules/asks', async ({ message, rules }) => { calls.push({ message, rules }); return answers.shift()! })
  await book.ask(draft('Project Heron'))
  expect(book.snapshot()).toMatchObject({ asks: { rules: ['Heron'] }, draft: { text: 'Project Heron' }, pending: null, error: null, threads: [] })
  await book.answerRule(true)
  expect(book.snapshot()).toMatchObject({ asks: null, draft: { text: '' } })
  expect(book.current()?.turns).toMatchObject([{ question: 'Project Heron', underRules: { did: 'let_through', rules: ['Heron'] } }])
  await book.ask(draft('Heron again'))
  expect(calls).toEqual([{ message: 'Project Heron', rules: undefined }, { message: 'Project Heron', rules: { key: KEY, through: [], said: { of: asks.of, goesOn: true, asked: [NAME] } } }, { message: 'Heron again', rules: { key: KEY, through: [THROUGH] } }])

  // Kept hidden: what was let through before stays so, and the new one is not among it
  const other = 'o'.repeat(22)
  answers = [lines({ ...asks, asked: [other] }), lines({ ruled: 'kept', did: 'hid', rules: ['Heron'], message: '[own 1 kfzqt]', key: KEY, through: [] }, ...answered)]
  await book.ask(draft('Project Egret'))
  await book.answerRule(false)
  expect(calls.at(-1)).toEqual({ message: 'Project Egret', rules: { key: KEY, through: [THROUGH], said: { of: asks.of, goesOn: false, asked: [other] } } })
  expect(book.current()?.turns.at(-1)).toMatchObject({ question: '[own 1 kfzqt]', underRules: { did: 'hid' } })
  expect(book.current()?.rules).toEqual({ key: KEY, through: [THROUGH] })
})

test('the question of a rule goes when the person writes on, takes it back or opens another chat; the words stay in their box', async () => {
  const asks = { ruled: 'asks', rules: ['Heron'], of: '0197a000-0000-7000-8000-000000000001', asked: [NAME], key: KEY }
  const book = new ChatBook('rules/gone', async () => lines(asks))
  for (const [go, text] of [[() => book.letRuleGo(), 'Heron'], [() => book.edit(draft('Heron, or')), 'Heron, or'], [() => book.select(null), '']] as const) {
    await book.ask(draft('Heron'))
    expect(book.snapshot().asks).not.toBeNull()
    go()
    expect([book.snapshot().asks, book.snapshot().draft.text]).toEqual([null, text])
    // Nobody asks any more, so an answer that comes late sends nothing
    await book.answerRule(true)
    expect(book.snapshot().pending).toBeNull()
  }
})

test('a message that a rule refuses stays in its box, with the rule and whom to ask; one that nobody could check may be tried again', async () => {
  let said: object = {}
  const book = new ChatBook('rules/refused', async () => lines(said))
  for (const [line, error] of [
    [{ rules: ['Keys', 'Own words'], contact: 'Ask Petra' }, { key: 'cloud.cowork.direct.refused', values: { count: 2, names: '“Keys”, “Own words”' }, contact: 'Ask Petra', isFinal: true }],
    [{ rules: ['Ours'], isUnchecked: true }, { key: 'cloud.cowork.direct.unchecked', values: { count: 1, names: '“Ours”' } }],
    [{ rules: [], isUnchecked: true }, { key: 'cloud.cowork.direct.uncheckedAll' }],
  ] as const) {
    said = { ruled: 'refused', ...line }
    await book.ask(draft('the key is …'))
    expect(book.snapshot().error).toEqual(error as never)
    expect([book.snapshot().draft.text, book.snapshot().threads, book.snapshot().pending]).toEqual(['the key is …', [], null])
  }
})

test('a task for a workspace stands in this browser as the workspace keeps it, also when its rules are done only with the answer', async () => {
  const book = new ChatBook('rules/run', async () => ok())
  const kept = { question: 'to [email 1 kfzqt]', underRules: { did: 'hid' as const, rules: ['Addresses'] } }
  await book.run(draft('to eva@acme.test'), async () => ({ session: '/one', kept, reply: Promise.resolve({ answer: 'done', kept }) }))
  await book.run(draft('to tom@acme.test'), async () => ({ session: '/two', reply: Promise.resolve({ answer: 'done', kept }) }))
  await book.run(draft('nothing in it'), async () => ({ session: '/three', reply: Promise.resolve({ answer: 'done' }) }))
  expect(book.current()?.turns.map(({ question, answer, session, underRules }) => [question, answer, session, underRules?.did])).toEqual([
    [kept.question, 'done', '/one', 'hid'], [kept.question, 'done', '/two', 'hid'], ['nothing in it', 'done', '/three', undefined],
  ])
})

describe('a question for a number, which the company map answers (USE-10)', () => {
  const forMap = () => new Response('{"model":"test"}\n{"text":"I look"}\n{"done":true,"scope":null,"data":true}\n')
  const mayAsk = (send: ConstructorParameters<typeof ChatBook>[1], may = true) => new ChatBook('member/org', send, () => false, () => may)

  test('the chat keeps its id and no number, and the model of the next one is told of a card that it does not see', async () => {
    const calls: Array<Parameters<ConstructorParameters<typeof ChatBook>[1]>[0]> = []
    const answers = [forMap, ok, forMap]
    const book = mayAsk(async input => { calls.push(input); return answers.shift()!() })
    await book.ask(draft('How many customers do we have?'))
    const [turn] = book.current()!.turns
    expect(turn).toEqual({ question: 'How many customers do we have?', answer: '', asked: { id: expect.any(String), follows: null } })
    expect(book.isNewlyAsked(turn!.asked!.id)).toBe(true)
    expect(book.snapshot()).toMatchObject({ pending: null, error: null, draft: { text: '' } })
    await book.ask(draft('Thank you'))
    expect(calls[1]!.turns).toEqual([{ question: 'How many customers do we have?', answer: expect.stringContaining('which you cannot see'), byMap: true }])
    // a later one goes on from the last one that the map answered
    await book.ask(draft('And in France?'))
    expect(book.current()!.turns.at(-1)!.asked!.follows).toBe(turn!.asked!.id)
    expect(calls.every(call => call.data === true)).toBe(true)
  })
  test('what a rule hid stays hidden in the words that the map gets', async () => {
    const kept = '{"ruled":"kept","did":"hid","message":"Is [email 1] a customer?","key":"k","through":[],"rules":["Addresses"]}\n'
    const book = mayAsk(async () => new Response(`${kept}{"done":true,"scope":null,"data":true}\n`))
    await book.ask(draft('Is ana@lumina.test a customer?'))
    expect(book.current()).toMatchObject({ turns: [{ question: 'Is [email 1] a customer?', underRules: { did: 'hid' } }], rules: { key: 'k' } })
  })
  test('without the switch, with a file, and with a text that is too long for it, nothing of it is sent', async () => {
    const calls: unknown[] = []
    const send = async (input: unknown) => { calls.push(input); return ok() }
    await mayAsk(send, false).ask(draft('How many?'))
    await mayAsk(send).ask({ text: 'How many?', files: [new File(['a,b'], 'a.csv')] })
    await mayAsk(send).ask(draft('x'.repeat(4_001)))
    expect(calls.map(call => 'data' in (call as object))).toEqual([false, false, false])
  })
  test('what a card offers is the next question, and the words in the box stay', async () => {
    const book = mayAsk(async () => ok())
    book.edit(draft('half a sent'))
    await book.askMap(' In euros ', 'before')
    await book.askMap('  ', null)
    expect(book.current()!.turns).toEqual([{ question: 'In euros', answer: '', asked: { id: expect.any(String), follows: 'before' } }])
    expect(book.snapshot().draft.text).toBe('half a sent')
  })
  test('a chat begins with what was answered in Ask: one of its own, which goes on from there', async () => {
    const calls: unknown[] = []
    const book = mayAsk(async input => { calls.push(input); return ok() })
    await book.ask(draft('Hello'))
    book.edit(draft('half a sent'))
    const begun = { question: 'How many customers?', answer: '**200 customers**', asked: { id: 'in-ask', follows: null } }
    await book.begin(begun)
    expect(book.snapshot().threads).toHaveLength(2)
    expect(book.current()!.turns).toEqual([begun])
    // the card of Ask stands there; it is not asked once more
    expect(book.isNewlyAsked('in-ask')).toBe(false)
    expect(book.snapshot().draft.text).toBe('half a sent')
    await book.ask(draft('Why?'))
    // the model gets its words, and that they are none of its own
    expect(calls.at(-1)).toMatchObject({ turns: [{ question: 'How many customers?', answer: '**200 customers**', byMap: true }] })
    expect(contextForWorkspace(book.current())[0]).toEqual({ question: 'How many customers?', answer: '**200 customers**', answeredBy: expect.stringContaining('company map') })
  })
  test('the next question for a number goes on from the one of Ask', async () => {
    const book = mayAsk(async () => forMap())
    await book.begin({ question: 'How many customers?', answer: '**200 customers**', asked: { id: 'in-ask', follows: null } })
    await book.ask(draft('And in France?'))
    expect(book.current()!.turns.at(-1)).toEqual({ question: 'And in France?', answer: '', asked: { id: expect.any(String), follows: 'in-ask' } })
  })
})

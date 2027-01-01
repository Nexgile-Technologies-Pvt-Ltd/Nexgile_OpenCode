/**
 * RPO-5.1 in the chat panel: which repositories the agent reads (the line above the question box and its list), what an
 * answer opened, was still opening or could not open, and the source behind them, which reads one at a time.
 */
import { beforeEach, describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { CODE_RELEASE_ERRORS, CODE_REPOSITORY_NOT_READ_REASONS, CODE_REPOSITORY_VIEW_STATES, PlatformApiError, type AgentChatCodeRead, type AgentChatMessage, type CodeRepositories, type CodeRepositoryView } from '@nexgile/platform-client'
import { en, render, textOf } from '../../../__tests__/fixtures'
import { AnswerCode, CodeRepositoriesLine } from '../CodeRepositories'
import { ASKED_MS, answerCodeLines, codeCounts, codeErrorKey, codeLine, codeMoves, codeReadKey, codeRepositoriesSourceFor, codeSections, createCodeRepositoriesSource, namesInSentence, openingLiveWords, repositoryStateWords, resetCodeRepositories, type CodeRepositoriesClient } from '../code-repositories'

const ID = (n: number) => `01a2273d-97a2-7000-9e62-${String(n).padStart(12, '0')}`
const repo = (n: number, over: Partial<CodeRepositoryView> = {}): CodeRepositoryView => ({ repositoryId: ID(n), fullName: `acme/service-${n}`, place: 'on_demand', state: 'on_demand', reason: null, step: null, percent: null, error: null, files: null, total: null, partly: false, leftOut: null, submodules: [], waits: null, branch: 'main', commit: null, readAt: null, triedAt: null, bytes: null, openMs: null, ...over })
const main = (n: number, over: Partial<CodeRepositoryView> = {}) => repo(n, { place: 'main', state: 'ready', files: 1200, ...over })
const twelve = [1, 2, 3, 4, 5].map((n) => main(n)).concat([6, 7, 8, 9, 10, 11].map((n) => repo(n)), repo(12, { state: 'failed', error: 'low_disk' }))
const opened = (n: number, over: Partial<AgentChatCodeRead['opened'][number]> = {}): AgentChatCodeRead['opened'][number] => ({ id: ID(n), fullName: `acme/service-${n}`, state: 'open', step: null, percent: null, error: null, ...over })
const answer = (over: Partial<AgentChatMessage> = {}): AgentChatMessage => ({ id: ID(90), chatId: ID(91), role: 'agent', text: 'It retries twice.', status: 'done', errorCode: null, seq: 2, citations: [], proposals: [], toolsUnreachable: false, costUsd: 0.01, model: null, createdAt: '2026-12-22T10:00:00.000Z', finishedAt: null, ...over })
const line = (code: CodeRepositories | null, status: 'ready' | 'loading' | 'failed' = 'ready', onRetry?: () => void) => render(createElement(CodeRepositoriesLine, { state: { status, code }, locale: 'en', onRetry }))

beforeEach(() => resetCodeRepositories())

describe('before a question', () => {
  test('twelve repositories: which are ready, which are opened when needed and which failed, in one line', () => {
    expect(codeLine(twelve, en, 'en')).toBe('Code the agent reads: 5 ready, 6 opened when needed, and 1 failed')
    const html = line({ repositories: twelve, cached: false, mayRead: false })
    expect(html).toContain('data-chat-code-line')
    expect(textOf(html)).toContain('Code the agent reads: 5 ready, 6 opened when needed, and 1 failed')
    expect(html.match(/data-chat-code-repository=/g)).toHaveLength(12)
    expect(textOf(html)).toContain("acme/service-12 : could not be opened last time: the agent's disk has less than 2 GB free. The next question that needs it tries again.")
    expect(html).not.toContain('data-chat-code-cached')
  })

  test('every state is counted once, in a fixed order; none is left out of the line', () => {
    const states = CODE_REPOSITORY_VIEW_STATES.map((state, i) => repo(i + 1, { state }))
    expect(codeCounts(states)).toEqual([
      { group: 'ready', count: 1 },
      { group: 'open', count: 1 },
      { group: 'opening', count: 1 },
      { group: 'indexing', count: 1 },
      { group: 'notIndexed', count: 1 },
      { group: 'onDemand', count: 2 },
      { group: 'failed', count: 1 },
      { group: 'notRead', count: 1 },
    ])
  })

  test('each state, step, failure and reason has its own words', () => {
    const words = (over: Partial<CodeRepositoryView>) => repositoryStateWords(repo(1, over), en, 'en')
    expect(repositoryStateWords(main(1), en, 'en')).toBe('ready, 1,200 files')
    expect(repositoryStateWords(main(1, { files: 1 }), en, 'en')).toBe('ready, 1 file')
    expect(repositoryStateWords(main(1, { state: 'failed', error: 'fetch_failed' }), en, 'en')).toBe('its index could not be made; the agent tries again when it next works')
    expect(words({ state: 'opening', step: 'cloning', percent: 45 })).toBe('being opened: copying it from the Git host, 45%')
    expect(words({ state: 'opening', step: 'cloning' })).toBe('being opened: copying it from the Git host')
    expect(words({ state: 'opening', step: 'waiting' })).toBe('being opened: waiting for its turn')
    expect(words({ state: 'opening', step: 'indexing' })).toBe('being opened: indexing its files')
    const said = [...CODE_REPOSITORY_VIEW_STATES.filter((s) => s !== 'not_read').map((state) => words({ state })), ...CODE_REPOSITORY_NOT_READ_REASONS.map((reason) => words({ state: 'not_read', place: 'not_read', reason }))]
    expect(new Set(said).size).toBe(said.length)
    for (const text of said) expect(text).not.toContain('specs.agent')
    const errors = CODE_RELEASE_ERRORS.map((e) => en(codeErrorKey(e)))
    expect(new Set(errors).size).toBe(CODE_RELEASE_ERRORS.length)
    expect(codeErrorKey('a_newer_code')).toBe(codeErrorKey('git_error'))
    expect(codeErrorKey(null)).toBe(codeErrorKey('git_error'))
  })

  test('the list says what is kept open, opened when needed and not read; a failure and what is on its way come first', () => {
    const list = [main(1), repo(2), repo(3, { state: 'open' }), repo(4, { state: 'opening', step: 'waiting' }), repo(5, { state: 'failed', error: 'auth_failed' }), repo(6, { place: 'not_read', state: 'not_read', reason: 'not_linked' })]
    expect(codeSections(list).map((s) => [s.place, s.repositories.map((r) => r.fullName)])).toEqual([
      ['main', ['acme/service-1']],
      ['on_demand', ['acme/service-5', 'acme/service-4', 'acme/service-3', 'acme/service-2']],
      ['not_read', ['acme/service-6']],
    ])
    const html = line({ repositories: list, cached: true, mayRead: false })
    expect(html).toContain('data-chat-code-cached')
    expect(html).toContain('href="/account/git-accounts"')
    expect(line({ repositories: twelve, cached: false, mayRead: false })).not.toContain('git-accounts')
  })

  test('nothing for a project without a repository or while it is first read; a failure says so and offers another try', () => {
    expect(line({ repositories: [], cached: true, mayRead: false })).toBe('')
    // an empty place, for which what stands below it waits (`@nexgile/ui/from-above`)
    expect(line(null, 'loading')).toBe('<div data-answer-waits=""></div>')
    const failed = line(null, 'failed', () => {})
    expect(textOf(failed)).toContain('Which repositories the agent reads could not be loaded.')
    expect(failed).toContain('data-chat-code-retry')
    // a later read that failed keeps what is shown
    expect(line({ repositories: twelve, cached: false, mayRead: false }, 'failed')).toContain('data-chat-code-line')
  })

  test('a name is text, never markup', () => {
    const html = line({ repositories: [repo(1, { fullName: 'acme/<img src=x onerror=alert(1)>' }), repo(2, { fullName: 'acme/ドキュメント' })], cached: false, mayRead: false })
    expect(html).not.toContain('<img')
    expect(html).toContain('acme/ドキュメント')
  })
})

describe('under an answer', () => {
  const lines = (read: AgentChatCodeRead | null | undefined, streaming = false) => answerCodeLines(read, streaming, en, 'en').map((l) => [l.kind, l.text])

  test('while it streams: what is being opened and how far; at its end: what was opened, what was not read and why, and how many were left alone', () => {
    const read: AgentChatCodeRead = { main: 5, onDemand: 7, opened: [opened(9), opened(10, { state: 'opening', step: 'cloning', percent: 45 }), opened(11, { state: 'failed', error: 'auth_failed' })] }
    expect(lines(read, true)).toEqual([
      ['opened', 'Opened for this answer: acme/service-9.'],
      ['opening', 'Opening acme/service-10: copying it from the Git host, 45%.'],
      ['failed', 'Not read: acme/service-11 could not be opened, because the Git host refused access.'],
    ])
    expect(lines(read)).toEqual([
      ['opened', 'Opened for this answer: acme/service-9.'],
      ['stillOpening', 'Not read: acme/service-10 was still being opened when the answer ended. Ask again in a few minutes.'],
      ['failed', 'Not read: acme/service-11 could not be opened, because the Git host refused access.'],
      ['notOpened', '4 more repositories of the project were not opened for this answer.'],
    ])
    expect(lines({ main: 5, onDemand: 1, opened: [] })).toEqual([['notOpened', '1 more repository of the project was not opened for this answer.']])
    expect(lines({ main: 5, onDemand: 1, opened: [opened(6)] })).toEqual([['opened', 'Opened for this answer: acme/service-6.']])
  })

  test('RPO-5.2: how many repositories were searched, how many are being read for the first time, and which could not be', () => {
    const search = (over: Partial<NonNullable<AgentChatCodeRead['search']>> = {}): AgentChatCodeRead => ({ main: 5, onDemand: 7, opened: [], search: { state: 'done', repositories: 12, searched: 12, reading: 0, failed: 0, failedNames: [], ...over } })
    const left = ['notOpened', '7 more repositories of the project were not opened for this answer.']
    expect(lines(search({ state: 'running', searched: 0 }), true)).toEqual([['searching', 'Searching the code of all 12 repositories.']])
    // stopped before it came back: it searched nothing, and says nothing
    expect(lines(search({ state: 'running', searched: 0 }))).toEqual([left])
    expect(lines(search())).toEqual([['searched', 'Searched the code of all 12 repositories.'], left])
    expect(lines(search({ searched: 7, reading: 1, failed: 4, failedNames: ['acme/a', 'acme/b', 'acme/c', 'acme/d'] }), true)).toEqual([
      ['searched', 'Searched the code of 7 of 12 repositories.'],
      ['searchReading', 'Not searched yet: 1 repository is being read for the first time. Ask again in a few minutes.'],
      ['searchFailed', 'Could not be searched: acme/a, acme/b, acme/c, and 1 more.'],
    ])
    expect(lines(search({ searched: 100, repositories: 200, reading: 60, failed: 40, failedNames: Array.from({ length: 20 }, (_, i) => `acme/r${i}`) }))[2]).toEqual(['searchFailed', 'Could not be searched: acme/r0, acme/r1, acme/r2, and 37 more.'])
    expect(lines(search({ repositories: 1, searched: 1 }))[0]).toEqual(['searched', 'Searched the code of 1 repository.'])
    // it comes before what was opened for it
    expect(lines({ ...search(), opened: [opened(9)] }).map(([kind]) => kind)).toEqual(['searched', 'opened', 'notOpened'])
  })

  test('RPO-10: the releases it read, each with its commit, also in a project that keeps every repository open', () => {
    const release = (over: Partial<NonNullable<AgentChatCodeRead['releases']>[number]> = {}) => ({ releaseId: ID(50), release: 'Release 5', repositoryId: ID(1), fullName: 'acme/shop', name: 'acme/shop@Release-5', state: 'open' as const, step: null, commit: 'abc1234def0000000000000000000000000000ab', error: null, ...over })
    const read = (...releases: NonNullable<AgentChatCodeRead['releases']>): AgentChatCodeRead => ({ main: 1, onDemand: 0, opened: [], releases })
    const opening = release({ state: 'opening', step: 'cloning', commit: null })
    const gone = release({ release: 'Release 4', state: 'failed', commit: null, error: 'release_not_found' })
    expect(lines(read(release(), opening, gone), true)).toEqual([
      ['release', 'Read for this answer: the code of release Release 5 in acme/shop, at commit abc1234.'],
      ['releaseOpening', 'Opening the code of release Release 5 in acme/shop: copying it from the Git host.'],
      ['releaseFailed', 'Not read: the code of release Release 4 in acme/shop could not be opened, because the branch, tag or commit that the release names is not in the repository.'],
    ])
    expect(lines(read(opening))).toEqual([['releaseStillOpening', 'Not read: the code of release Release 5 in acme/shop was still being opened when the answer ended. Ask again in a few minutes.']])
    // beside the repositories opened on demand, the releases first
    expect(lines({ ...read(release()), onDemand: 7, opened: [opened(9)] }).map(([kind]) => kind)).toEqual(['release', 'opened', 'notOpened'])
    expect(openingLiveWords([answer({ status: 'streaming', codeRead: read(opening) })], en)).toBe('Opening the code of release Release 5 in acme/shop')
    expect(openingLiveWords([answer({ codeRead: read(opening) })], en)).toBe('')
    // a release's name is a person's text
    expect(render(createElement(AnswerCode, { message: answer({ codeRead: read(release({ release: '<img src=x>' })) }), locale: 'en' }))).not.toContain('<img')
  })

  test('nothing on an answer of a project that keeps every repository open, or of before', () => {
    expect(lines(null)).toEqual([])
    expect(lines(undefined)).toEqual([])
    expect(lines({ main: 5, onDemand: 0, opened: [] })).toEqual([])
    expect(render(createElement(AnswerCode, { message: answer(), locale: 'en' }))).toBe('')
    // one that opened a repository shows it, in a named list
    const html = render(createElement(AnswerCode, { message: answer({ codeRead: { main: 5, onDemand: 7, opened: [opened(9)] } }), locale: 'en' }))
    expect(html).toContain(`aria-label="${en('specs.agent.chat.code.answer.label')}"`)
    expect(textOf(html)).toContain('Opened for this answer: ')
  })

  test('twenty opened: three named, the others counted', () => {
    const names = Array.from({ length: 20 }, (_, i) => `acme/r${i + 1}`)
    expect(namesInSentence(names, en, 'en')).toBe('acme/r1, acme/r2, acme/r3, and 17 more')
    expect(namesInSentence(names.slice(0, 4), en, 'en')).toBe('acme/r1, acme/r2, acme/r3, and acme/r4')
    expect(namesInSentence(['a'], en, 'en')).toBe('a')
  })

  test('while the workspace gets the code: only that, to the eye and to a screen reader, until it is there', () => {
    const read = (state: 'getting' | 'over', main = 1): AgentChatCodeRead => ({ main, onDemand: 0, opened: [], wait: { state, at: '2026-12-24T06:00:00.000Z' } })
    const one = "Getting the project's code ready. For a large repository this takes a few minutes the first time, then the answer starts."
    expect(lines(read('getting'), true)).toEqual([['getting', one]])
    expect(lines(read('getting', 3), true)).toEqual([['getting', "Getting the code of the project's 3 repositories ready. For large ones this takes a few minutes the first time, then the answer starts."]])
    expect(lines(read('getting', 0), true)).toEqual([['getting', 'The agent is starting. This can take a minute, then the answer starts.']])
    expect(lines(read('over'), true)).toEqual([])
    expect(lines(read('getting'))).toEqual([])
    expect(openingLiveWords([answer({ status: 'streaming', codeRead: read('getting') })], en)).toBe(one)
    expect(openingLiveWords([answer({ status: 'streaming', codeRead: read('over') })], en)).toBe('')
    expect(openingLiveWords([answer({ status: 'failed', codeRead: read('getting') })], en)).toBe('')
  })

  test('while the answers before it take the memory of the workspace: that, and not that the code is missing', () => {
    const read = (state: 'getting' | 'over'): AgentChatCodeRead => ({ main: 3, onDemand: 0, opened: [], wait: { state, at: '2026-12-26T06:00:00.000Z', for: 'memory' } })
    const words = 'The agent works on other answers now. This one starts as soon as one of them is done.'
    expect(lines(read('getting'), true)).toEqual([['getting', words]])
    expect(openingLiveWords([answer({ status: 'streaming', codeRead: read('getting') })], en)).toBe(words)
    expect(lines(read('over'), true)).toEqual([])
  })

  test('a screen reader hears which one is being opened once, without the per cents, and nothing after the answer', () => {
    const at = (percent: number, status: AgentChatMessage['status'] = 'streaming') => openingLiveWords([answer({ status, codeRead: { main: 5, onDemand: 7, opened: [opened(9, { state: 'opening', step: 'cloning', percent })] } })], en)
    expect(at(10)).toBe('Opening acme/service-9')
    expect(at(80)).toBe(at(10))
    expect(at(80, 'done')).toBe('')
    const searching = (status: AgentChatMessage['status']) => openingLiveWords([answer({ status, codeRead: { main: 5, onDemand: 7, opened: [], search: { state: 'running', repositories: 12, searched: 0, reading: 0, failed: 0, failedNames: [] } } })], en)
    expect(searching('streaming')).toBe('Searching the code of all 12 repositories.')
    expect(searching('done')).toBe('')
    expect(openingLiveWords([], en)).toBe('')
  })
})

describe('the source', () => {
  const code = (state: CodeRepositoryView['state']): CodeRepositories => ({ repositories: [repo(1, { state })], cached: false, mayRead: false })
  const refusal = (status: number) => new PlatformApiError({ status, code: 'x' as never, message: 'x', requestId: 'r' })

  test('one read at a time, and once more when it was asked for meanwhile', async () => {
    const waiting: Array<(v: CodeRepositories) => void> = []
    const client = { call: () => new Promise<CodeRepositories>((r) => waiting.push(r)) } as unknown as CodeRepositoriesClient
    const source = createCodeRepositoriesSource(client, 'o', 'p')
    const first = source.refresh()
    void source.refresh()
    void source.refresh()
    expect(waiting).toHaveLength(1)
    waiting[0]!(code('opening'))
    await Bun.sleep(0)
    expect(waiting).toHaveLength(2)
    waiting[1]!(code('open'))
    await first
    expect(waiting).toHaveLength(2)
    expect(source.snapshot()).toEqual({ status: 'ready', code: code('open') })
  })

  test('a failed read keeps what was shown; a project that is gone, or not theirs any more, shows nothing', async () => {
    let next: CodeRepositories | Error = code('open')
    const client = { call: () => (next instanceof Error ? Promise.reject(next) : Promise.resolve(next)) } as unknown as CodeRepositoriesClient
    const source = createCodeRepositoriesSource(client, 'o', 'p')
    await source.refresh()
    next = refusal(503)
    await source.refresh()
    expect(source.snapshot()).toEqual({ status: 'failed', code: code('open') })
    next = refusal(404)
    await source.refresh()
    expect(source.snapshot()).toEqual({ status: 'failed', code: null })
  })

  test('the drawer and the page share one; it is read again when an answer starts, opens one or ends, not at each per cent', () => {
    const client = { call: () => Promise.reject(new Error('not read')) } as unknown as CodeRepositoriesClient
    expect(codeRepositoriesSourceFor(client, 'o', 'p')).toBe(codeRepositoriesSourceFor(client, 'o', 'p'))
    expect(codeRepositoriesSourceFor(client, 'o', 'p')).not.toBe(codeRepositoriesSourceFor(client, 'o', 'q'))
    const read = (state: 'opening' | 'open', percent: number | null): AgentChatCodeRead => ({ main: 5, onDemand: 7, opened: [opened(9, { state, percent })] })
    const key = (over: Partial<AgentChatMessage>) => codeReadKey([answer(over)])
    expect(codeReadKey([])).toBe('')
    expect(key({ status: 'streaming' })).not.toBe(key({ status: 'done' }))
    expect(key({ codeRead: read('opening', 10) })).toBe(key({ codeRead: read('opening', 90) }))
    expect(key({ codeRead: read('opening', 90) })).not.toBe(key({ codeRead: read('open', null) }))
    expect([codeMoves(null), codeMoves(code('open')), codeMoves(code('opening')), codeMoves(code('indexing'))]).toEqual([false, false, true, true])
  })

  test('HLP-4: a press is remembered until something comes of it, or until it was waited for long enough', async () => {
    let time = 0
    let repositories = [main(1, { state: 'not_indexed', files: null, waits: 'question' }), main(2, { state: 'not_indexed', files: null, waits: 'question' }), main(3)]
    let refused: Error | null = null
    const sent: unknown[] = []
    const client = {
      call: (route: string, request: { body?: unknown }) => {
        if (!route.endsWith('.read')) return Promise.resolve({ repositories, cached: false, mayRead: true })
        sent.push(request.body)
        return refused ? Promise.reject(refused) : Promise.resolve({ state: 'starting' })
      },
    } as unknown as CodeRepositoriesClient
    const source = createCodeRepositoriesSource(client, 'o', 'p', () => time)
    const asked = () => [...(source.snapshot().asked ?? [])]
    await source.refresh()

    // without a repository: all that wait for a question, not the one that is read
    await source.read()
    expect([sent, asked()]).toEqual([[{}], [ID(1), ID(2)]])
    // something comes of it at one of them
    repositories = [main(1, { state: 'indexing', files: 0, total: 40 }), ...repositories.slice(1)]
    await source.refresh()
    expect(asked()).toEqual([ID(2)])
    // nothing comes of the other: its button is there again
    time = ASKED_MS - 1
    await source.refresh()
    expect(asked()).toEqual([ID(2)])
    time = ASKED_MS
    await source.refresh()
    expect(source.snapshot().asked).toBeUndefined()

    // one alone; and a press that is refused is not waited for
    await source.read(ID(2))
    expect([sent.at(-1), asked()]).toEqual([{ repositoryId: ID(2) }, [ID(2)]])
    refused = refusal(429)
    expect(await source.read(ID(1)).catch((error: unknown) => error)).toBe(refused)
    expect(asked()).toEqual([ID(2)])
  })

  test('one that is not indexed yet moves only while an answer is written: the workspace the answer wakes indexes it', () => {
    expect([codeMoves(code('not_indexed')), codeMoves(code('not_indexed'), true)]).toEqual([false, true])
    expect(codeMoves(code('ready'), true)).toBe(false)
  })
})

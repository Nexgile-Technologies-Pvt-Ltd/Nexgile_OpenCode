/** HLP-4: how much of the code is read, in words and numbers, for each state a repository can be in, and what a person can do about it. */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { CODE_REPOSITORY_ERRORS, CODE_REPOSITORY_NOT_READ_REASONS, CODE_REPOSITORY_VIEW_STATES, PlatformApiError, type AgentChatCodeRead, type CodeRepositories, type CodeRepositoryView, type PlatformErrorCode, type ReadCodeRepositoriesAnswer } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { CodeRepositoriesLine } from '../../agent/chat/CodeRepositories'
import { answerCodeLines, ASKED_MS, codeMoves, createCodeRepositoriesSource, type CodeRepositoriesClient } from '../../agent/chat/code-repositories'
import { CODE_READ_KINDS, codeReadKind, codeReadLine, codeReadNameKey, codeReadNumbers, codeReadSentence, codeReadVersion, FAILURE_KEYS, failureKind, wantsALook } from '../code-read'
import { CodeReadCell, CodeReadList, CodeReadState, type CodeReads } from '../CodeReadState'
import { readProblem } from '../use-code-reads'

const ID = (n: number) => `01a2273d-97a2-7000-9e62-${String(n).padStart(12, '0')}`
const COMMIT = '3f2a91c0'.repeat(5)
const HOUR_AGO = new Date(Date.now() - 3_600_000).toISOString()
const EMPTY: CodeRepositoryView = { repositoryId: ID(1), fullName: 'acme/shop-web', place: 'main', state: 'not_indexed', reason: null, step: null, percent: null, error: null, files: null, total: null, partly: false, leftOut: null, submodules: [], waits: null, branch: 'main', commit: null, readAt: null, triedAt: null, bytes: null, openMs: null }
const waiting: CodeRepositoryView = { ...EMPTY, waits: 'question' }
const reading: CodeRepositoryView = { ...EMPTY, state: 'indexing', files: 214, total: 542 }
const ready: CodeRepositoryView = { ...EMPTY, state: 'ready', files: 542, total: 542, commit: COMMIT, readAt: HOUR_AGO, leftOut: { files: 5, groups: [{ reason: 'binary', label: '.png', files: 5 }], asText: [] } }
const partly: CodeRepositoryView = { ...ready, files: 50_000, total: 60_000, partly: true, leftOut: { files: 10_003, groups: [{ reason: 'over_limit', label: null, files: 10_000 }, { reason: 'too_large', label: null, files: 3 }], asText: [] } }
const failed: CodeRepositoryView = { ...EMPTY, state: 'failed', error: 'auth_failed', files: 0, triedAt: HOUR_AGO }
const FIVE = { waiting, reading, ready, partly, failed }

const says = (r: CodeRepositoryView, mayRead = true) => codeReadSentence(r, { mayRead }, en, 'en')?.text ?? null
const numbers = (r: CodeRepositoryView) => codeReadNumbers(r, en, 'en')
const readsWith = (over: Partial<CodeReads> = {}): CodeReads => ({ mayRead: true, asked: new Set(), read: async () => {}, problem: readProblem, gitHref: null, connectHref: null, ...over })
const drawn = (r: CodeRepositoryView, reads: CodeReads | null = readsWith(), size: 'full' | 'line' = 'full') => render(createElement(CodeReadState, { repository: r, reads, size }))
/** What the buttons of `html` say to a screen reader. */
const buttons = (html: string) => [...html.matchAll(/<button[^>]*>/g)].map(([tag]) => /aria-label="([^"]*)"/.exec(tag)?.[1] ?? '')

describe('the words of a state', () => {
  test('waiting, reading 214 of 542 files, ready, partly read and failed are five different words, with their numbers', () => {
    expect(Object.fromEntries(Object.entries(FIVE).map(([name, r]) => [name, [en(codeReadNameKey(codeReadKind(r))), numbers(r)]]))).toEqual({
      waiting: ['Waiting', null],
      reading: ['Reading', '214 of 542 files'],
      ready: ['Ready', '542 files'],
      partly: ['Partly read', '50,000 of 60,000 files'],
      failed: ['Failed', null],
    })
    const words = CODE_READ_KINDS.map((kind) => en(codeReadNameKey(kind)))
    expect(new Set(words).size).toBe(CODE_READ_KINDS.length)
    for (const word of words) expect(word).not.toContain('specs.')
  })

  test('every state of the server has a word, and one that the agent opens when needed too', () => {
    expect(CODE_REPOSITORY_VIEW_STATES.map((state) => codeReadKind({ ...EMPTY, state }))).toEqual(['ready', 'reading', 'waiting', 'when_needed', 'when_needed', 'reading', 'ready', 'failed', 'not_read'])
    // open for an answer, but larger than there is room for
    expect(codeReadKind({ ...EMPTY, place: 'on_demand', state: 'open', files: 10, total: 12, partly: true })).toBe('partly')
  })

  test('one file, 60,000 files, an empty repository, and one with only pictures', () => {
    expect(numbers({ ...ready, files: 1, total: 1 })).toBe('1 file')
    expect(numbers({ ...ready, files: 60_000, total: 60_000 })).toBe('60,000 files')
    expect(numbers({ ...EMPTY, state: 'indexing', files: 0, total: 1 })).toBe('0 of 1 file')
    const empty = { ...EMPTY, waits: 'first_commit' as const }
    expect([codeReadKind(empty), says(empty)]).toEqual(['waiting', 'It is empty. The agent reads it after its first commit.'])
    const pictures = { ...ready, files: 0, total: 0 }
    expect([codeReadKind(pictures), numbers(pictures), says(pictures)]).toEqual(['ready', '0 files', 'Nothing in it is code or text.'])
  })

  test('while its files are fetched and counted there is no number that says nothing', () => {
    expect([numbers({ ...reading, files: 0, total: null }), says({ ...reading, files: 0, total: null })]).toEqual([null, 'The agent is getting its files.'])
    expect(numbers({ ...reading, files: 12, total: null })).toBe('12 files')
    const opening = { ...EMPTY, place: 'on_demand' as const, state: 'opening' as const }
    expect([numbers({ ...opening, step: 'cloning', percent: 45 }), says({ ...opening, step: 'cloning', percent: 45 })]).toEqual(['45% copied', 'The agent is getting its files.'])
    expect(says({ ...opening, step: 'waiting' })).toBe('The agent gets to it next. You can go on meanwhile.')
    expect(says(reading)).toBeNull()
  })

  test('what a waiting one waits for: a question, or its turn', () => {
    expect(says(waiting)).toBe('The agent reads it with the next question that somebody asks.')
    expect(says({ ...EMPTY, waits: 'turn' })).toBe('The agent gets to it next. You can go on meanwhile.')
  })

  test('while it is brought to a newer commit it stays ready, or partly read, and says so', () => {
    expect([codeReadKind({ ...ready, state: 'indexing' }), numbers({ ...ready, state: 'indexing' }), says({ ...ready, state: 'indexing' })]).toEqual(['ready', '542 files', 'The agent is reading what changed since then.'])
    expect(codeReadKind({ ...partly, state: 'indexing' })).toBe('partly')
    // the update before failed: this one runs, so nothing has to be pressed
    const again = { ...ready, state: 'indexing' as const, error: 'auth_failed', triedAt: HOUR_AGO }
    expect(says(again)).toBe('The agent is reading what changed since then.')
    expect(buttons(drawn(again))).toEqual([])
  })

  test('the branch and the commit in short, and when it was read', () => {
    expect(codeReadVersion(ready, en)).toBe('Branch main, commit 3f2a91c')
    expect(codeReadVersion({ branch: null, commit: COMMIT }, en)).toBe('Commit 3f2a91c')
    expect(codeReadVersion({ branch: 'main', commit: null }, en)).toBe('Branch main')
    expect(codeReadVersion({ branch: null, commit: null }, en)).toBe('')
    expect(textOf(drawn(ready))).toContain('Branch main, commit 3f2a91c. Last read: 1 hour ago')
    expect(textOf(drawn(ready, readsWith(), 'line'))).not.toContain('Branch main')
  })
})

describe('partly read', () => {
  test('says what is missing and why; what is no code is only in the list', () => {
    expect(says(partly)).toBe('Not read: 10,000 files that there is no room for and 3 files that are too large.')
    const languages = { ...ready, partly: true, leftOut: { files: 260, groups: [{ reason: 'unknown_type' as const, label: '.pli', files: 214 }, { reason: 'unknown_type' as const, label: '.rexx', files: 1 }, { reason: 'unknown_type' as const, label: '', files: 5 }, { reason: 'generated' as const, label: 'gen', files: 40 }], asText: [] } }
    expect(says(languages)).toBe('Not read: 215 files of types that the agent does not know (.pli and .rexx).')
    // the first three are named, and the others counted
    const many = { ...ready, partly: true, leftOut: { files: 6, groups: ['.pli', '.rexx', '.clist', '.sas', '.jcl'].map((label) => ({ reason: 'unknown_type' as const, label, files: 1 })), asText: [] } }
    expect(says(many)).toBe('Not read: 5 files of types that the agent does not know (.pli, .rexx, .clist, and 2 more).')
    expect(says({ ...languages, leftOut: { files: 9, groups: [{ reason: 'unknown_type', label: null, files: 9 }], asText: [] } })).toBe('Not read: 9 files of types that the agent does not know.')
    expect(says({ ...ready, partly: true, leftOut: null, submodules: [{ path: 'libs/tax', repository: 'acme/tax', host: null, state: 'not_connected' }] })).toBe('Not read: 1 submodule.')
    // what Git LFS keeps is no code, and is only in the list
    expect(says({ ...partly, leftOut: { files: 10_004, groups: [{ reason: 'over_limit', label: null, files: 10_000 }, { reason: 'too_large', label: 'Git LFS', files: 4 }], asText: [] } })).toBe('Not read: 10,000 files that there is no room for.')
    // one that is opened when needed has no list: its numbers say it
    expect(says({ ...EMPTY, place: 'on_demand', state: 'open', files: 10, total: 12, partly: true })).toBe('Not read: 2 files that there is no room for.')
  })

  test('opens the list of what was left out, with every reason; a ready one has it where there is room', () => {
    const html = drawn(partly)
    expect(html).toContain('data-code-read-left-out="10003"')
    expect(textOf(html)).toContain('What was left out: 10,003 files')
    expect(textOf(html)).toContain('10,000 more than the index has room for')
    expect(textOf(html)).toContain('3 over the size limit')
    expect(drawn(partly, null, 'line')).toContain('data-code-read-left-out')
    expect(textOf(drawn(ready))).toContain('What was left out: 5 files')
    expect(drawn(ready, null, 'line')).not.toContain('data-code-read-left-out')
    expect(drawn({ ...ready, leftOut: { files: 0, groups: [], asText: [] } })).not.toContain('data-code-read-left-out')
    const damaged = drawn({ ...ready, leftOut: { files: 0, groups: [], asText: [{ label: 'BPMN', files: 1 }] } })
    expect(textOf(damaged)).toContain('What was not read in full')
    expect(textOf(damaged)).toContain('1 file is searched as plain text only')
  })

  test('a submodule that is not connected leads to the setting for who may connect it', () => {
    const sub = { ...ready, partly: true, submodules: [{ path: 'libs/tax', repository: 'acme/tax', host: null, state: 'not_connected' as const }] }
    expect(drawn(sub, readsWith({ connectHref: '/o/acme/specs/SHOP/settings/repositories' }))).toContain('href="/o/acme/specs/SHOP/settings/repositories"')
    expect(drawn(sub, readsWith({ mayRead: false, connectHref: null }))).not.toContain('href=')
  })
})

describe('when it did not work', () => {
  test('one sentence for each failure says what the person can do, and another one for who may not', () => {
    expect(says(failed)).toBe('The Git host refused access. Sign in to it again, or give access to this repository there, then try again.')
    expect(says(failed, false)).toBe('The Git host refused access. An owner or admin of the project can give access again.')
    expect(CODE_REPOSITORY_ERRORS.map(failureKind)).toEqual(['gone', 'gone', 'access', 'wait', 'wait', 'other', 'space', 'size', 'space'])
    expect([failureKind('fetch_failed'), failureKind(null), failureKind('constructor')]).toEqual(['other', 'other', 'other'])
    const all = Object.values(FAILURE_KEYS).flatMap((keys) => Object.values(keys)).map((key) => en(key))
    expect(new Set(all).size).toBe(all.length)
    for (const text of all) expect(text).not.toContain('specs.')
  })

  test('Try again stands only where the person may, with the repository in its name; a refusal leads to the Git connections', () => {
    expect(buttons(drawn(failed))).toEqual(['Try again: acme/shop-web'])
    expect(buttons(drawn(failed, readsWith({ mayRead: false })))).toEqual([])
    expect(buttons(drawn(failed, null))).toEqual([])
    expect(drawn(failed, readsWith({ gitHref: '/o/acme/settings/git' }))).toContain('href="/o/acme/settings/git"')
    expect(drawn({ ...failed, error: 'clone_timeout' }, readsWith({ gitHref: '/o/acme/settings/git' }))).not.toContain('href=')
    expect(textOf(drawn(failed))).toContain('Last try: 1 hour ago.')
  })

  test('an update that failed: the older code is read, which is said, and it can be tried again', () => {
    const older = { ...ready, error: 'platform_unavailable', triedAt: HOUR_AGO }
    expect([codeReadKind(older), says(older)]).toEqual(['ready', 'The Git host did not answer when the agent looked for changes, so it answers from the older code.'])
    expect(buttons(drawn(older))).toEqual(['Try again: acme/shop-web'])
    // also where code is missing: both are there, one as the sentence and one as the list
    expect(drawn({ ...partly, error: 'auth_failed', triedAt: HOUR_AGO })).toContain('data-code-read-left-out')
  })

  test('asked for: the button is locked and says that it runs, in every place', () => {
    const html = drawn(failed, readsWith({ asked: new Set([failed.repositoryId]) }))
    expect(html).toMatch(/<button[^>]*disabled/)
    expect(textOf(html)).toContain('The agent starts and tries it now.')
    expect(textOf(html)).not.toContain('refused access')
  })

  test('one that is not read says why, and a person who can change that gets the way', () => {
    const why = CODE_REPOSITORY_NOT_READ_REASONS.map((reason) => says({ ...EMPTY, place: 'not_read', state: 'not_read', reason }))
    expect(new Set(why).size).toBe(CODE_REPOSITORY_NOT_READ_REASONS.length)
    expect(drawn({ ...EMPTY, place: 'not_read', state: 'not_read', reason: 'not_linked' }, readsWith({ mayRead: false }))).toContain('href="/account/git-accounts"')
  })

  test('what the server refuses is said in words about the reading', () => {
    const refused = (status: number, code: PlatformErrorCode, details?: Record<string, unknown>) => readProblem(new PlatformApiError({ status, code, message: 'x', ...(details ? { details } : {}) }))
    expect(en(refused(409, 'conflict', { reason: 'no_project_owner' }).key)).toContain('The project has no owner')
    expect(en(refused(402, 'quota_exceeded').key)).toContain('plan does not allow')
    expect(en(refused(503, 'runner_provider_not_configured' as PlatformErrorCode).key)).toBe('No agent can run here, so the code cannot be read.')
    expect(refused(503, 'capacity_full')).toMatchObject({ retryable: true })
    expect(refused(429, 'rate_limited')).toMatchObject({ key: 'specs.project.errors.rateLimited' })
  })
})

describe('several repositories', () => {
  test('one ready and one failed: each says its own state, and only the failed one has a button', () => {
    const html = render(createElement(CodeReadList, { repositories: [ready, { ...failed, repositoryId: ID(2), fullName: 'acme/billing' }], reads: readsWith() }))
    expect([...html.matchAll(/data-code-read-state="(\w+)"/g)].map((m) => m[1])).toEqual(['ready', 'failed'])
    expect(buttons(html)).toEqual(['Try again: acme/billing'])
  })

  test('those that nobody read yet share one button', () => {
    const list = [waiting, ready, { ...waiting, repositoryId: ID(2), fullName: 'acme/billing' }].map((r, i) => ({ ...r, repositoryId: ID(i + 1) }))
    const html = render(createElement(CodeReadList, { repositories: list, reads: readsWith() }))
    expect(html.match(/<button/g)).toHaveLength(1)
    expect(textOf(html)).toContain('Read them now')
    expect(buttons(render(createElement(CodeReadList, { repositories: [waiting], reads: readsWith() })))).toEqual(['Read it now: acme/shop-web'])
    expect(render(createElement(CodeReadList, { repositories: [], reads: readsWith() }))).toBe('')
  })

  test('the line of the chat: one with its numbers, several by how far they are', () => {
    expect(codeReadLine([reading], en, 'en')).toBe('Code the agent reads: acme/shop-web (Reading, 214 of 542 files)')
    expect(codeReadLine([waiting], en, 'en')).toBe('Code the agent reads: acme/shop-web (Waiting)')
    expect(codeReadLine([failed, ready, ready, partly, reading, waiting, { ...EMPTY, state: 'on_demand' }], en, 'en')).toBe('Code the agent reads: 2 ready, 1 partly read, 1 being read, 1 waiting, 1 read when needed, and 1 failed')
  })

  test('a name is text, never markup', () => {
    const html = drawn({ ...failed, fullName: 'acme/<img src=x onerror=alert(1)>', branch: '<b>x</b>' })
    expect(html).not.toContain('<img')
    expect(html).not.toContain('<b>x')
  })

  test('in a table: nothing for a repository that has no state yet, a word while the states are read, and no name twice', () => {
    const cell = (state: Parameters<typeof CodeReadCell>[0]['state'], repositoryId = ready.repositoryId) => render(createElement(CodeReadCell, { state, reads: readsWith(), repositoryId }))
    const code: CodeRepositories = { repositories: [ready], cached: false, mayRead: true }
    expect(cell({ status: 'ready', code })).toContain('data-code-read-state="ready"')
    expect(cell({ status: 'ready', code })).not.toContain('data-code-read-name')
    expect(cell({ status: 'ready', code }, ID(9))).toBe('')
    expect(textOf(cell({ status: 'loading', code: null }))).toBe('Looking how much of the code is read…')
    expect(cell({ status: 'failed', code: null })).toBe('')
  })
})

describe('in the chat', () => {
  const line = (repositories: CodeRepositoryView[], status: 'ready' | 'loading' = 'ready') =>
    render(createElement(CodeRepositoriesLine, { state: { status, code: status === 'loading' ? null : { repositories, cached: false, mayRead: true } }, reads: readsWith(), locale: 'en' }))

  test('opens by itself while a repository that every answer needs is read, or could not be; not for one opened when needed', () => {
    expect([waiting, reading, ready, partly, failed].map(wantsALook)).toEqual([false, true, false, false, true])
    expect(line([ready, failed])).toMatch(/<details[^>]* open=""/)
    expect(line([ready, partly])).not.toMatch(/<details[^>]* open=""/)
    expect(line([ready, { ...failed, place: 'on_demand' }])).not.toMatch(/<details[^>]* open=""/)
  })

  test('the same words as everywhere, with a word while the states are read for the first time', () => {
    const html = line([partly])
    expect(textOf(html)).toContain('Code the agent reads: acme/shop-web (Partly read, 50,000 of 60,000 files)')
    expect(html).toContain('data-code-read-state="partly"')
    expect(textOf(line([], 'loading'))).toBe('Looking how much of the code is read…')
    expect(line([])).toBe('')
  })
})

describe('under an answer', () => {
  test('which repositories were not read whole when it began, and how much of them was', () => {
    const read: AgentChatCodeRead = { main: 4, onDemand: 0, opened: [], notWhole: [{ fullName: 'acme/legacy', state: 'partly', files: 50_000, total: 60_000 }, { fullName: 'acme/shop', state: 'reading', files: 214, total: 542 }, { fullName: 'acme/new', state: 'reading', files: 0, total: null }, { fullName: 'acme/gone', state: 'failed', files: null, total: null }, { fullName: 'acme/next', state: 'waiting', files: null, total: null }] }
    expect(answerCodeLines(read, false, en, 'en').map((l) => [l.kind, l.text])).toEqual([
      ['notWhole', 'Read only in part: acme/legacy (50,000 of 60,000 files).'],
      ['notWhole', 'Still being read when this answer began: acme/shop (214 of 542 files) and acme/new.'],
      ['notWhole', 'Not read yet when this answer began: acme/next.'],
      ['notWhole', 'Not read, because the files could not be fetched: acme/gone.'],
    ])
    expect(answerCodeLines({ main: 4, onDemand: 0, opened: [] }, false, en, 'en')).toEqual([])
  })
})

describe('Read it now and Try again', () => {
  /** A server whose answers the test sets, and what it was asked. */
  function server(first: CodeRepositoryView[]) {
    let clock = 1_000_000
    let repositories = first
    let refuses: Error | null = null
    const asked: unknown[] = []
    let gets = 0
    const client = {
      call: async (id: string, { body }: { body?: unknown }) => {
        if (id === 'specs.codeRepositories.get') {
          gets++
          return { repositories, cached: false, mayRead: true } satisfies CodeRepositories
        }
        if (refuses) throw refuses
        asked.push(body)
        return { state: 'starting' } satisfies ReadCodeRepositoriesAnswer
      },
    } as unknown as CodeRepositoriesClient
    return { source: createCodeRepositoriesSource(client, ID(50), ID(51), () => clock), asked, gets: () => gets, later: (ms: number) => { clock += ms }, answers: (next: CodeRepositoryView[]) => { repositories = next }, refuse: (error: Error) => { refuses = error } }
  }
  const askedFor = (s: ReturnType<typeof server>) => [...(s.source.snapshot().asked ?? [])]

  test('one repository is asked for until something came of it, and its state is read at once', async () => {
    const s = server([ready, { ...failed, repositoryId: ID(2) }])
    await s.source.refresh()
    await s.source.read(ID(2))
    expect(s.asked).toEqual([{ repositoryId: ID(2) }])
    expect(askedFor(s)).toEqual([ID(2)])
    await s.source.refresh()
    // nothing changed yet
    expect(askedFor(s)).toEqual([ID(2)])
    s.answers([ready, { ...failed, repositoryId: ID(2), triedAt: new Date().toISOString() }])
    await s.source.refresh()
    expect(s.source.snapshot().asked).toBeUndefined()
  })

  test('all that nobody read yet are asked for together; after some minutes without anything the button is there again', async () => {
    const s = server([waiting, ready, { ...waiting, repositoryId: ID(3) }].map((r, i) => ({ ...r, repositoryId: ID(i + 1) })))
    await s.source.refresh()
    await s.source.read()
    expect(s.asked).toEqual([{}])
    expect(askedFor(s)).toEqual([ID(1), ID(3)])
    s.later(ASKED_MS)
    await s.source.refresh()
    expect(askedFor(s)).toEqual([])
  })

  test('a refusal is handed on, nothing is asked for, and the states are read again', async () => {
    const s = server([failed])
    await s.source.refresh()
    s.refuse(new PlatformApiError({ status: 404, code: 'not_found', message: 'gone' }))
    const before = s.gets()
    await expect(s.source.read(ID(1))).rejects.toThrow('gone')
    expect(askedFor(s)).toEqual([])
    expect(s.gets()).toBe(before + 1)
  })

  test('several places of a page read once, and one that waits for its turn is looked at often', async () => {
    const s = server([ready])
    await s.source.refreshAfter(4_000)
    await s.source.refreshAfter(4_000)
    expect(s.gets()).toBe(1)
    s.later(4_000)
    await s.source.refreshAfter(4_000)
    expect(s.gets()).toBe(2)
    const code = (r: CodeRepositoryView): CodeRepositories => ({ repositories: [r], cached: false, mayRead: true })
    expect([codeMoves(code({ ...EMPTY, waits: 'turn' })), codeMoves(code(waiting)), codeMoves(code(reading)), codeMoves(code(ready))]).toEqual([true, false, true, false])
  })
})

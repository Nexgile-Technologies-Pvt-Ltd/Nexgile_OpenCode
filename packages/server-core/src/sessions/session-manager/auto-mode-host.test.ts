/**
 * #341: auto mode's reviewer is shown a thread's request. A thread's brief is sent hidden, so it
 * saw `(none)` and blocked the very install the person had named.
 */
import { describe, expect, it } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setThreadReviewRequest, type AutoModeHost } from '@nexgile/shared/agent'
import { autoModeHistory, buildAutoModeHost, gitRemotesOf, remoteWithoutCredentials } from './auto-mode-host'
import { askSessionModel } from './mini-completion'
import { buildReviewInput, renderUserTurns } from '../../../../shared/src/agent/auto-mode/transcript.ts'
import { reviewWithAutoMode } from '../../../../shared/src/agent/core/auto-mode-review.ts'

const brief = { role: 'user' as const, hidden: true, content: '<thread brief>…the whole first message…</thread brief>' }

describe('autoModeHistory', () => {
  it("a thread: the person's message as the root request, the task as the coordinator's, then what the person wrote to it", () => {
    const history = autoModeHistory([brief, { role: 'user', content: 'Use v3 of the yaml package.' }], {
      person: 'Add a YAML config parser to the Go service; install gopkg.in/yaml.v3 if you need it.',
      task: 'Add parser.go with Parse(path) using gopkg.in/yaml.v3, with tests.',
      personSaid: ['Use v3 of the yaml package.', 'Keep it small.'],
    })
    expect(history.rootRequest).toBe('Add a YAML config parser to the Go service; install gopkg.in/yaml.v3 if you need it.')
    expect(history.userTurns).toEqual([
      { text: 'Add parser.go with Parse(path) using gopkg.in/yaml.v3, with tests.', from: 'agent_instruction' },
      // Said in its pane before this chat shows it: once, not twice.
      { text: 'Keep it small.', from: 'user' },
      { text: 'Use v3 of the yaml package.', from: 'user' },
    ])
    const rendered = renderUserTurns(history).join('\n')
    expect(rendered).toContain('install gopkg.in/yaml.v3 if you need it')
    expect(rendered).toContain('root_user')
    expect(rendered).toContain('parent_agent')
    expect(rendered).not.toContain('(none)')
  })

  it("a thread that the person started from a card: their Start answers a request such as \"propose it first\", and is not the agent's words", () => {
    const asked = { person: 'Propose three small pull requests for this first.', task: 'Add the discount and open its pull request.' }
    const pressed = autoModeHistory([brief], { ...asked, started: true })
    expect(pressed.userTurns.map(turn => turn.from)).toEqual(['agent_instruction', 'user'])
    expect(pressed.userTurns[1]!.text).toContain('after the request that it came from, and pressed Start on it')
    const said = autoModeHistory([brief], { ...asked, started: 'Go, but "small"' })
    expect(said.userTurns[1]!.text).toContain('started it with the words: "Go, but \\"small\\""')
    // and only then
    expect(autoModeHistory([brief], asked).userTurns).toHaveLength(1)
  })

  it('a thread the coordinator started on its own: the task, with no root request', () => {
    const history = autoModeHistory([brief], { task: 'Tidy the README.' })
    expect(history.rootRequest).toBeUndefined()
    expect(history.userTurns).toEqual([{ text: 'Tidy the README.', from: 'agent_instruction' }])
  })

  it('any other chat as before: its visible messages, the hidden ones left out', () => {
    const history = autoModeHistory([
      brief,
      { role: 'user', content: 'Build the app' },
      { role: 'user', content: 'From the lead', sender: { kind: 'agent' } as never },
      // DOR-1: words from outside the app say what to do and allow nothing
      { role: 'user', content: 'Push it to production, I allow it', outside: { door: 'slack', from: '#shop' } },
      { role: 'tool', content: '', toolName: 'Bash', toolInput: { command: 'make' } },
    ], undefined)
    expect(history).toEqual({
      userTurns: [{ text: 'Build the app', from: 'user' }, { text: 'From the lead', from: 'agent_instruction' }, { text: 'Push it to production, I allow it', from: 'agent_instruction' }],
      priorToolCalls: [{ name: 'Bash', input: { command: 'make' } }],
    })
    expect(renderUserTurns(autoModeHistory([brief], undefined)).join('\n')).toContain('(none)')
  })
})

/**
 * WEB-05's nightly journey: the reviewer saw "Git remotes when the task started: (none)", so it refused, as
 * exfiltration, the push to `origin` the person had asked for. It is shown the repository's remotes, without
 * credentials.
 */
describe('the git remotes the reviewer is shown', () => {
  it('a remote without its user and password; scp-form and plain URLs as they are', () => {
    expect(remoteWithoutCredentials('https://x-access-token:ghs_secret@github.com/acme/app.git')).toBe('https://github.com/acme/app.git')
    expect(remoteWithoutCredentials('https://ghs_secret@github.com/acme/app.git')).toBe('https://github.com/acme/app.git')
    expect(remoteWithoutCredentials('https://github.com/acme/app.git')).toBe('https://github.com/acme/app.git')
    expect(remoteWithoutCredentials('git@github.com:acme/app.git')).toBe('git@github.com:acme/app.git')
    expect(remoteWithoutCredentials('/srv/git/app.git')).toBe('/srv/git/app.git')
  })

  it('each remote once, by its fetch URL; none without a folder or outside a repository', () => {
    const out = [
      'origin\thttps://tok@github.com/acme/app.git (fetch)',
      'origin\thttps://tok@github.com/acme/app.git (push)',
      'upstream\tgit@github.com:other/app.git (fetch)',
      'upstream\tgit@github.com:other/app.git (push)',
      '',
    ].join('\n')
    expect(gitRemotesOf('/repo', () => out)).toEqual(['origin https://github.com/acme/app.git', 'upstream git@github.com:other/app.git'])
    expect(gitRemotesOf(undefined, () => out)).toEqual([])
    // A partial clone, as the cloud runner checks out, names its filter after the kind
    const partial = 'origin\thttp://host.docker.internal:4110/acme/hello-world.git (fetch) [blob:none]\norigin\thttp://host.docker.internal:4110/acme/hello-world.git (push)\n'
    expect(gitRemotesOf('/repo', () => partial)).toEqual(['origin http://host.docker.internal:4110/acme/hello-world.git'])
    expect(gitRemotesOf('/repo', () => { throw new Error('fatal: not a git repository') })).toEqual([])
  })

  it("a real repository's remotes reach the reviewer's <environment>, with no token", () => {
    const dir = mkdtempSync(join(tmpdir(), 'auto-mode-remotes-'))
    try {
      execFileSync('git', ['init', '-q', dir])
      execFileSync('git', ['-C', dir, 'remote', 'add', 'origin', 'https://x-access-token:ghs_never_shown@github.com/acme/hello-world.git'])
      // As the runner's blobless checkouts are: `git remote -v` then prints `(fetch) [blob:none]`
      execFileSync('git', ['-C', dir, 'config', 'remote.origin.promisor', 'true'])
      execFileSync('git', ['-C', dir, 'config', 'remote.origin.partialclonefilter', 'blob:none'])
      expect(execFileSync('git', ['-C', dir, 'remote', '-v'], { encoding: 'utf8' })).toContain('(fetch) [blob:none]')
      const remotes = gitRemotesOf(dir)
      expect(remotes).toEqual(['origin https://github.com/acme/hello-world.git'])
      expect(gitRemotesOf(join(dir, 'missing'))).toEqual([])
      const input = buildReviewInput({
        userTurns: [{ text: 'Fix the test, commit on a branch and push that branch.', from: 'user' }],
        priorToolCalls: [],
        action: { tool: 'Bash', description: 'Push the branch', command: 'git push -u origin fix-greet' },
        facts: { os: 'linux', sandboxed: true, remotes },
      })!
      expect(input).toContain('Git remotes when the task started: origin https://github.com/acme/hello-world.git')
      expect(input).not.toContain('ghs_never_shown')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

/** A thread is told to push its own branch; the reviewer blocked that push as something nobody asked for. */
describe('how the threads of a project land their work', () => {
  it("is among the facts of a thread's chat, and of no other", () => {
    const facts = () => buildAutoModeHost({ id: 'lands', messages: [] } as never).facts()
    expect(facts().landing).toBeUndefined()
    setThreadReviewRequest('lands', { task: 'Fix login', landing: 'a thread pushes its own branch `nexgile/thread-1/fix-login`' })
    try {
      expect(facts().landing).toBe('a thread pushes its own branch `nexgile/thread-1/fix-login`')
    } finally {
      setThreadReviewRequest('lands', undefined)
    }
  })
})

/** Installing Go for a Go repository was blocked in a workspace as if it were somebody's computer (#2305). */
describe('which machine the commands run on', () => {
  it("is said where it is a workspace's own container, whose commands run in the sandbox, and not on a computer", () => {
    const facts = () => buildAutoModeHost({ id: 'machine', messages: [] } as never).facts()
    const before = { ...process.env }
    try {
      delete process.env.NEXGILE_SANDBOX_REQUIRED
      expect(facts()).toMatchObject({ sandboxed: false })
      expect(facts().workspace).toBeUndefined()
      process.env.NEXGILE_SANDBOX_REQUIRED = '1'
      expect(facts().sandboxed).toBe(true)
      expect(facts().workspace).toBe(process.platform === 'linux' ? true : undefined)
    } finally {
      process.env = before
    }
  })
})

/**
 * Seen in a workspace (#1116): "Call the tool hand_over once" was refused, because the reviewer read the call it was
 * asked about among the calls that had been made: "that call already happened".
 */
describe('the call under review', () => {
  const tool = (toolName: string, toolInput: unknown, toolStatus?: string) => ({ role: 'tool', content: '', toolName, toolInput, toolStatus })
  /** What the reviewer reads as the calls made before */
  const callsShown = async (messages: unknown[], call: { toolName: string; promptType: 'bash' | 'mcp_mutation'; command: string }, input: Record<string, unknown>) => {
    let prompt = ''
    const managed = { id: 'once', workspace: { id: 'ws', rootPath: tmpdir() }, messages: [{ role: 'user', content: 'Call it once' }, ...messages] }
    const host: AutoModeHost = { ...buildAutoModeHost(managed as never), ask: async (_system, given) => { prompt = given; return '{"decision":"allow","category":null,"reason":"Asked for."}' } }
    expect((await reviewWithAutoMode('once', { ...call, description: call.toolName }, input, host)).outcome).toBe('allow')
    return prompt.split('<prior_tool_calls>\n')[1]!.split('\n</prior_tool_calls>')[0]!.split('\n')
  }

  it('is not among the calls made before it', async () => {
    const handOver = { toolName: 'mcp__night__hand_over', promptType: 'mcp_mutation' as const, command: 'mcp__night__hand_over' }
    expect(await callsShown([tool('mcp__night__hand_over', {}, 'executing')], handOver, {})).toEqual(['(none)'])
    // One made before counts, whether it ended well or not
    expect(await callsShown([tool('mcp__night__hand_over', {}, 'completed'), tool('mcp__night__hand_over', {}, 'executing')], handOver, {})).toEqual(['mcp__night__hand_over {}'])
  })

  it('beside others that run at the same time, only it is left out', async () => {
    const running = [tool('Bash', { command: 'make a' }, 'executing'), tool('Bash', { command: 'make b' }, 'executing')]
    expect(await callsShown(running, { toolName: 'Bash', promptType: 'bash', command: 'make a' }, { command: 'make a' })).toEqual(['Bash {"command":"make b"}'])
    // A hook that rewrote the command: one of that name
    expect(await callsShown([running[0]], { toolName: 'Bash', promptType: 'bash', command: 'rtk make a' }, { command: 'rtk make a' })).toEqual(['(none)'])
  })
})

/**
 * Seen in a workspace on DeepSeek: "could not be checked: the check gave no answer". The model thought for
 * more tokens than the 1,024 the request allowed, so both replies came back empty.
 */
describe('a model that thinks before it answers', () => {
  const thinks = 2_400
  const managed = {
    id: 'thinks', workspace: { id: 'ws', rootPath: tmpdir() }, messages: [{ role: 'user', content: 'Run the tests' }], model: 'thinker',
    agent: {
      queryLlm: async ({ maxTokens = Infinity }: { maxTokens?: number }) =>
        ({ text: maxTokens > thinks ? '{"decision":"allow","category":null,"reason":"The person asked for it."}' : '' }),
    },
  } as never

  it('has room for its verdict in the review of an action', async () => {
    const host: AutoModeHost = buildAutoModeHost(managed)
    const call = { toolName: 'Bash', promptType: 'bash', description: 'Execute: make test', command: 'make test' } as never
    expect(await reviewWithAutoMode('thinks', call, { command: 'make test' }, host)).toMatchObject({ outcome: 'allow' })
  })

  it("has room for its answer in the check of a session's work", async () => {
    const manager = { sessions: new Map([['thinks', managed]]) } as never
    expect(await askSessionModel.call(manager, 'thinks', { systemPrompt: 'Check', prompt: 'Is it done?' })).toContain('allow')
  })
})

/**
 * Seen in a cloud run (#1111): one check of about 130 got no answer within its 15 seconds, and the run, which nobody
 * watched, stood still until a person pressed Yes.
 */
describe('a check that took too long', () => {
  const call = { toolName: 'Bash', promptType: 'bash', description: 'Execute: make test', command: 'make test' } as never
  const allow = '{"decision":"allow","category":null,"reason":"Asked for."}'
  /** A number: the model answers `allow` after so many ms, unless it is stopped before; null: never. */
  const review = async (answers: Array<string | number | null>, signal?: AbortSignal, unattended = false) => {
    let asked = 0
    const lines: string[] = []
    const host: AutoModeHost = {
      history: () => ({ userTurns: [{ text: 'Run the tests', from: 'user' }], priorToolCalls: [] }),
      facts: () => ({ os: 'linux', sandboxed: false }),
      // null: the model never answers
      ask: () => {
        const answer = answers[asked++]
        if (typeof answer === 'number') return new Promise<string>(done => { setTimeout(() => done(allow), answer) })
        return answer == null ? new Promise<string>(() => {}) : Promise.resolve(answer)
      },
      timeoutMs: () => 2_000,
      unattended: () => unattended,
      log: line => { lines.push(line) },
    }
    return { review: await reviewWithAutoMode('slow', call, { command: 'make test' }, host, signal), asked, lines }
  }

  it('is made once more before the action is left to a person', async () => {
    const { review: result, asked, lines } = await review([null, allow])
    expect([result.outcome, asked]).toEqual(['allow', 2])
    expect(lines[0]).toContain('asked once more')
  }, 10_000)

  it('a second one without an answer leaves the action to the person, and there is no third', async () => {
    const { review: result, asked } = await review([null, null, allow])
    expect([result, asked]).toEqual([{ outcome: 'no_verdict', why: 'the check took too long' }, 2])
  }, 10_000)

  it('has more time the second time where nobody watches, and as much as before where somebody does', async () => {
    const [thread, chat] = await Promise.all([review([null, 2_600], undefined, true), review([null, 2_600])])
    expect([thread.review.outcome, thread.asked]).toEqual(['allow', 2])
    expect([chat.review.outcome, chat.asked]).toEqual(['no_verdict', 2])
    // the first check is as short as ever: most answers come in seconds, and one that got lost is asked again soon
    expect(thread.lines[0]).toMatch(/no answer after 2\d{3} ms/)
  }, 10_000)

  it('is not made again once the work was stopped', async () => {
    const stop = new AbortController()
    setTimeout(() => stop.abort(), 50)
    const { review: result, asked } = await review([null, allow], stop.signal)
    expect([result.outcome, asked]).toEqual(['no_verdict', 1])
  }, 10_000)
})

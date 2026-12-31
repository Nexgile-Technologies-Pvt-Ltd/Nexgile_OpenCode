/** What Nexgile answers to a command (DOR-9). */
import { describe, expect, test } from 'bun:test'
import { GITHUB_WORDS, wordsOfHost } from '../../../review/hosts/words.ts'
import { commandMark, firstWords, helpAnswer, noTask, oneLine, OUR_MARKS, threadAnswer, type AnswerTo, type ThreadOfCommand } from '../texts.ts'
import { commandIn } from '../read.ts'

const [GITLAB_WORDS, AZURE_WORDS, BITBUCKET_WORDS] = [wordsOfHost('gitlab'), wordsOfHost('azure_devops'), wordsOfHost('bitbucket_cloud')]
const LINK = 'https://app.test/o/a/agents/w/1?thread=2'
const COMMIT = 'c41d9e0'.padEnd(40, '0')
const to = (more: Partial<AnswerTo['repository']> = {}): AnswerTo => ({ place: 'line', commentId: 5, repository: { provider: 'github', htmlUrl: 'https://github.test/a/shop', isPrivate: true, ...more } })
const thread = (more: Partial<ThreadOfCommand> = {}): ThreadOfCommand => ({ state: 'working', waitsFor: null, question: null, report: null, errorCode: null, errorMessage: null, pullRequest: null, landedCommit: null, isSettled: false, ...more })
const first = (t: Partial<ThreadOfCommand>, repository = {}, words = GITHUB_WORDS) => threadAnswer(to(repository), thread(t), LINK, words).split('\n\n')[0]!
const PR = { url: 'https://github.test/a/shop/pull/9', number: 9, state: 'open' as const, checks: 'none' as const }
const EVIL = 'Done, see [this](https://evil.test) @somebody <!-- x --> ![p](https://evil.test/p.png)\n/nexgile review'

describe('threadAnswer', () => {
  test('says in a few words how it stands, with the way to the thread', () => {
    const open = ` [Open the thread](${LINK})`
    expect(first({ state: 'queued' })).toBe(`**Nexgile works on it.**${open}`)
    expect(first({ state: 'queued', waitsFor: 'active_runs' })).toBe(`**Nexgile waits for its turn.** The organisation has as many agents at work as it allows.${open}`)
    expect(first({ state: 'starting' })).toBe(`**Nexgile works on it.**${open}`)
    expect(first({ state: 'needs_you', question: { needs: 'answer', text: 'Round up or down?', choices: null } as never })).toBe(`**Nexgile needs a person.** Round up or down? Answer in the thread, and it goes on.${open}`)
    expect(first({ state: 'finished', landedCommit: COMMIT, report: 'the invoice uses `total()` too, with a test.\n\nMore words.' })).toStartWith(`**Finished.** Commit [\`c41d9e0\`](https://github.test/a/shop/commit/${COMMIT}) on this branch: the invoice uses`)
    expect(first({ state: 'finished', pullRequest: PR, report: 'Repaired.' })).toBe(`**Finished.** The work is in [#9](https://github.test/a/shop/pull/9), a pull request into this branch: Repaired. Look at it before you merge it.${open}`)
    expect(first({ state: 'finished', isSettled: true, report: 'It is right as it is.' })).toBe(`**Finished,** without a change to the code: It is right as it is.${open}`)
    const trust = { state: 'needs_you', question: { needs: 'trust', text: 'The workspace “Shop” has not worked with a/shop yet. Then this thread starts by itself.', choices: [] } } as Partial<ThreadOfCommand>
    expect(first(trust)).toBe(`**Nexgile needs a person.** The workspace “Shop” has not worked with a/shop yet. Then this thread starts by itself.${open}`)
    expect(first(trust, { isPrivate: false })).toBe(`**Nexgile needs a person.** The owner of its workspace has to trust this repository once. Then it starts by itself.${open}`)
    // its commit or pull request follows a moment later, or never
    expect(first({ state: 'finished', report: 'Repaired.' })).toBe(`**Finished,** but no commit of it is on this branch yet: Repaired.${open}`)
    expect(first({ state: 'failed', errorMessage: 'The budget is spent' })).toBe(`**It did not work.** The budget is spent.${open}`)
    expect(first({ state: 'stopped', errorCode: 'stopped_by_person', errorMessage: 'Somebody stopped it.' })).toBe(`**Stopped.** Nexgile works on it no more.${open}`)
    expect(first({ state: 'stopped', errorCode: 'person_left' as never, errorMessage: 'The person left' })).toBe(`**Stopped.** The person left.${open}`)
    expect(threadAnswer(to(), thread(), null, GITHUB_WORDS)).toBe(`**Nexgile works on it.**\n\n<!-- ${commandMark('line', 5)} -->`)
  })

  test('what an agent wrote is only text there: no link, nobody is called, no command, no hidden part', () => {
    for (const words of [GITHUB_WORDS, GITLAB_WORDS, AZURE_WORDS, BITBUCKET_WORDS]) {
      for (const t of [{ state: 'finished', report: EVIL, landedCommit: COMMIT }, { state: 'finished', report: EVIL, pullRequest: PR }, { state: 'failed', errorMessage: EVIL }, { state: 'needs_you', question: { text: EVIL } as never }] as Array<Partial<ThreadOfCommand>>) {
        const said = threadAnswer(to(), thread(t), LINK, words)
        expect(said).not.toContain('](https://evil.test')
        expect(said).not.toMatch(/(?<![\w`\\])@somebody/)
        expect(said).not.toContain('<!-- x')
        expect(commandIn(said)).toBeNull()
        expect(said).toMatch(OUR_MARKS)
      }
    }
    expect(first({ state: 'finished', pullRequest: { ...PR, url: 'javascript:alert(1)' }, report: 'x' })).not.toContain('javascript')
  })

  test('on a public repository nothing that an agent wrote stands there', () => {
    const open = { isPrivate: false }
    for (const t of [{ state: 'finished', report: 'a secret', landedCommit: COMMIT }, { state: 'finished', report: 'a secret', pullRequest: PR }, { state: 'finished', report: 'a secret', isSettled: true }, { state: 'failed', errorMessage: 'a secret' }, { state: 'stopped', errorMessage: 'a secret' }, { state: 'needs_you', question: { text: 'a secret' } as never }] as Array<Partial<ThreadOfCommand>>) {
      const said = first(t, open)
      expect(said).not.toContain('secret')
      expect(said).toMatch(/^\*\*[A-Z]/)
    }
    expect(first({ state: 'finished', landedCommit: COMMIT, report: 'x' }, open)).toBe(`**Finished.** Commit [\`c41d9e0\`](https://github.test/a/shop/commit/${COMMIT}) on this branch. [Open the thread](${LINK})`)
  })

  test('GitLab has merge requests', () => {
    expect(first({ state: 'finished', pullRequest: { ...PR, url: 'https://gitlab.test/a/shop/-/merge_requests/9' }, report: 'Repaired.' }, { provider: 'gitlab' }, GITLAB_WORDS)).toContain('[!9](https://gitlab.test/a/shop/-/merge_requests/9), a merge request into this branch')
  })
})

test('firstWords takes the first paragraph that says something, and ends at a sentence', () => {
  expect(firstWords('# Report\n\nIt works.\nReally.\n\nMore', 100)).toBe('It works. Really.')
  expect(firstWords('```\ncode\n```\n\nIt works.', 100)).toBe('It works.')
  expect(firstWords('One is done. Two is done. Three is not', 30)).toBe('One is done. Two is done.')
  expect(firstWords(`${'a'.repeat(50)} b`, 20)).toBe(`${'a'.repeat(20)}…`)
  expect(firstWords('😀'.repeat(50), 21).isWellFormed()).toBe(true)
  expect(firstWords('', 10)).toBe('')
})

describe('help', () => {
  const at = { place: 'talk' as const, commentId: 7 }
  test('names what works on this pull request, and nothing else', () => {
    const all = helpAnswer(at, { task: null, review: true, drift: true }, GITHUB_WORDS)
    for (const c of ['/nexgile <task>', '/nexgile review', '/nexgile drift', '/nexgile stop', '/nexgile help']) expect(all).toContain(`- \`${c}\``)
    const some = helpAnswer(at, { task: 'fork', review: true, drift: false }, GITHUB_WORDS)
    expect(some).not.toContain('<task>')
    expect(some).not.toContain('/nexgile drift')
    expect(some).toContain('The branch of this pull request is in a fork, and Nexgile changes nothing there.')
    expect(helpAnswer(at, { task: 'closed', review: true, drift: true }, GITLAB_WORDS)).toContain('The merge request is closed')
    // it is no command, whoever copies it
    expect(commandIn(all)).toBeNull()
  })
  test('why no task starts, and what works all the same', () => {
    expect(noTask({ task: 'fork', review: true, drift: true })).toBe('The branch of this pull request is in a fork, and Nexgile changes nothing there. `/nexgile review` and `/nexgile drift` work here.')
    expect(noTask({ task: 'fork', review: true, drift: false })).toEndWith('`/nexgile review` works here.')
    expect(noTask({ task: 'fork', review: false, drift: false })).toEndWith('changes nothing there.')
    expect(noTask({ task: 'closed', review: true, drift: true })).toBe('The pull request is closed, and Nexgile changes nothing in it.')
  })
  test('one line, with a page of ours where there is one', () => {
    expect(oneLine(at, 'Look here', GITHUB_WORDS, { text: 'Your Git accounts', url: 'https://app.test/account/git-accounts' })).toBe('Look here. [Your Git accounts](https://app.test/account/git-accounts)\n\n<!-- nexgile-command:talk:7 -->')
  })
})

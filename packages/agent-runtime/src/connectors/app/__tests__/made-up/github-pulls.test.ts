/** Pull requests of GitHub: making and changing one, taking in what came into its target, reviews and what they say to single lines. */
import { describe, expect, test } from 'bun:test'
import { APPS } from '@nexgile/agent-connectors/all'
import type { JsonObject } from '../../../../contracts/index.ts'
import { AtGithub, SHOP } from './github-world.ts'

const hub = new AtGithub()
const OWN = 'agent/price'
const repo = SHOP
/** 40 lines, of which the branch changes the second one and the last but one. */
const lines = (change: Record<number, string> = {}): string => Array.from({ length: 40 }, (_, n) => `${change[n + 1] ?? `line ${n + 1}`}\n`).join('')

/** A branch of the agent in which one file differs. */
const branch = async (files: Record<string, string | null> = { 'src/price.ts': lines({ 2: 'second', 39: 'last but one' }) }) => {
  await hub.do('file', { path: 'src/price.ts', text: lines(), person: 'olivia' })
  await hub.do('branch', { branch: OWN })
  for (const [path, text] of Object.entries(files)) await hub.do('file', { path, text, branch: OWN })
}
const open = async (more: JsonObject = {}): Promise<number> => {
  await branch()
  return Number((await hub.do('pull', { title: 'Round the price', from: OWN, text: 'See #2.', ...more })).pull.split('#')[1])
}
const pull = (number: number) => hub.state().pulls.find((one: any) => one.pull === `${repo}#${number}`)
const issue = (number: number) => hub.state().issues.find((one: any) => one.issue === `${repo}#${number}`)
const remark = async (number: number, more: JsonObject = {}): Promise<string> => (await hub.do('remark', { pull: `${repo}#${number}`, path: 'src/price.ts', line: 2, text: 'Why?', ...more })).remark

describe('making one', () => {
  test('with a text that names its issue, as a draft', async () => {
    await branch()
    const made = await hub.done('make-pull-request', { repo, from: OWN, title: ' Round the price ', text: 'Closes #2.\n\nFor [Mia](mention:mia).', draft: true })
    expect(made).toEqual({ repo, pull: 6, commit: hub.state().branches[repo][OWN], link: 'https://github.com/acme/shop/pull/6' })
    expect(pull(6)).toMatchObject({ title: 'Round the price', from: `acme:${OWN}`, into: 'main', isDraft: true, state: 'open' })
    expect(issue(6).text).toBe('Closes #2.\n\nFor @mia.')
  })
  test('ready at once, and into another branch', async () => {
    await branch()
    await hub.done('make-pull-request', { repo, from: OWN, into: 'round', title: 'x' })
    expect(pull(6)).toMatchObject({ into: 'round', isDraft: false })
  })
  test('one that is open already is named, and there is no second one', async () => {
    await open()
    await hub.refused('make-pull-request', { repo, from: OWN, title: 'x' }, /Pull request #6 from "agent\/price" into "main" is open already/)
    // for another target, GitHub takes one more
    await hub.done('make-pull-request', { repo, from: OWN, into: 'round', title: 'x' })
    // and after it was closed, a new one
    await hub.done('close-pull-request', { repo, pull: 6 })
    expect((await hub.done('make-pull-request', { repo, from: OWN, title: 'x' })).pull).toBe(8)
  })
  test('what cannot be one is refused with its reason', async () => {
    await branch({})
    await hub.refused('make-pull-request', { repo, from: 'agent/none', title: 'x' }, /has no branch "agent\/none"/)
    await hub.refused('make-pull-request', { repo, from: OWN, into: 'none', title: 'x' }, /has no branch "none"/)
    await hub.refused('make-pull-request', { repo, from: 'main', title: 'x' }, /are both "main"/)
    await hub.refused('make-pull-request', { repo, from: 'mia:main', title: 'x' }, /name of a branch of this repository/)
    await hub.refused('make-pull-request', { repo, from: OWN, title: 'x\ny' }, /one line/)
    // nothing differs: GitHub says it
    await hub.refused('make-pull-request', { repo, from: OWN, title: 'x' }, /No commits between main and agent\/price/, 'server_refused')
    await hub.do('repository', { repository: repo, archived: true })
    await hub.refused('make-pull-request', { repo, from: OWN, title: 'x' }, /archived/)
  })
  test('fifty answers that get lost, and never a second pull request', async () => {
    await branch()
    for (let n = 0; n < 50; n++) {
      const found = await hub.lost('make-pull-request', { repo, from: OWN, title: `Try ${n}` }, 'POST', '/pulls')
      expect(found).toMatchObject({ kind: 'found', times: 1, output: { pull: 6 + n } })
      await hub.do('close', { pull: `${repo}#${6 + n}` })
      hub.later(1_000)
    }
    expect(hub.state().pulls.filter((one: any) => one.from === `acme:${OWN}`)).toHaveLength(50)
  })
  test('one that somebody else opens at the same moment is not taken for ours', async () => {
    await branch()
    await hub.apps.fault({ fault: 'error_500', service: 'github', method: 'POST', path: '/pulls' })
    const call = hub.call('make-pull-request', { repo, from: OWN, title: 'x' })
    expect((await hub.connector.write(call)).kind).toBe('not_known')
    await hub.do('pull', { title: 'x', from: OWN, person: 'adam' })
    expect((await hub.connector.findWrite!(call))!.kind).toBe('not_found')
  })
})

describe('changing one', () => {
  test('its title, text, labels, people, milestone, target, and that it is a draft', async () => {
    const number = await open()
    await hub.done('change-pull-request', { repo, pull: number, title: 'Round each price', addText: 'Tested.', labels: ['BUG'], assignees: ['mia'], milestone: 'Spring', into: 'round', draft: true })
    expect(issue(number)).toMatchObject({ title: 'Round each price', text: 'See #2.\n\nTested.', labels: ['bug'], assignees: ['mia'], milestone: 'Spring' })
    expect(pull(number)).toMatchObject({ into: 'round', isDraft: true })
    await hub.done('change-pull-request', { repo, pull: number, draft: false, addLabels: ['checkout'], removeLabels: ['bug'], text: null, milestone: null })
    expect(issue(number)).toMatchObject({ text: '', labels: ['checkout'], milestone: null })
    expect(pull(number).isDraft).toBe(false)
  })
  test('one that somebody has changed since it was read stays as it is', async () => {
    const number = await open()
    const { version } = await hub.answered('read-pull-request', { repo, pull: number }) as { version?: string }
    hub.later(60_000)
    await hub.do('comment', { issue: `${repo}#${number}`, text: 'Wait.' })
    await hub.refused('change-pull-request', { repo, pull: number, title: 'x' }, /has changed this pull request since/, 'version_changed', { expectVersion: version! })
  })
  test('an issue is none, an empty change is none, and a closed one takes no new target', async () => {
    const number = await open()
    await hub.refused('change-pull-request', { repo, pull: 2, title: 'x' }, /is an issue, and not a pull request/)
    await hub.refused('change-pull-request', { repo, pull: number }, /Say what to change/)
    await hub.refused('change-pull-request', { repo, pull: number, labels: ['no such label'] }, /does not have "no such label"/)
    await hub.do('close', { pull: `${repo}#${number}` })
    await hub.refused('change-pull-request', { repo, pull: number, draft: true }, /is closed/)
  })
  test('a lost answer is found by what is there, whichever of its requests it was', async () => {
    const number = await open()
    const input = { repo, pull: number, title: 'New', addLabels: ['bug'], draft: true }
    for (const [method, path] of [['PATCH', `/pulls/${number}`], ['PATCH', `/issues/${number}`]] as const) {
      expect((await hub.lost('change-pull-request', input, method, path)).kind).toBe('not_found')
    }
    await hub.done('change-pull-request', input)
    const call = hub.call('change-pull-request', input)
    expect(await hub.connector.findWrite!(call)).toMatchObject({ kind: 'found', times: 1 })
  })
  test('closing and opening again, twice each, and never what is merged', async () => {
    const number = await open()
    for (const [action, state] of [['close-pull-request', 'closed'], ['close-pull-request', 'closed'], ['reopen-pull-request', 'open'], ['reopen-pull-request', 'open']] as const) {
      await hub.done(action, { repo, pull: number })
      expect(pull(number).state).toBe(state)
    }
    await hub.do('close', { pull: `${repo}#${number}` })
    await hub.do('branch', { branch: OWN, gone: true })
    await hub.refused('reopen-pull-request', { repo, pull: number }, /branch has been deleted/, 'server_refused')
    await hub.do('merge', { pull: `${repo}#5` })
    await hub.refused('close-pull-request', { repo, pull: 5 }, /is merged/)
    await hub.refused('reopen-pull-request', { repo, pull: 5 }, /is merged/)
  })
})

describe('bringing one up to date', () => {
  /** GitHub needs a moment for the commit: the clock goes on with each request. */
  const update = async (number: number, more: () => Promise<void> = async () => {}) => {
    const stop = setInterval(() => hub.later(500), 20)
    try { await more(); return await hub.done('bring-up-to-date', { repo, pull: number }) } finally { clearInterval(stop) }
  }
  test('takes in what came into its target, and says how much', async () => {
    const number = await open()
    for (const n of [1, 2]) await hub.do('file', { path: `docs/${n}.md`, text: 'x' })
    const before = hub.state().branches[repo][OWN]
    expect(await update(number)).toEqual({ branch: OWN, commit: hub.state().branches[repo][OWN], before, taken: 2 })
    expect(await hub.file('docs/2.md', OWN)).toBe('x')
    expect(await hub.file('src/price.ts', OWN)).toContain('second')
    expect(await update(number)).toMatchObject({ taken: 0, before: hub.state().branches[repo][OWN] })
  })
  test('says that GitHub is still at it when the commit does not come in time', async () => {
    const number = await open()
    await hub.do('file', { path: 'docs/1.md', text: 'x' })
    const { output, notes } = await hub.answered('bring-up-to-date', { repo, pull: number }) as any
    expect(output).toMatchObject({ commit: null, taken: 1 })
    expect(notes.join(' ')).toMatch(/still at it/)
  }, 20_000)
  test('a conflict changes nothing, and both branches are named', async () => {
    const number = await open()
    await hub.do('file', { path: 'src/price.ts', text: lines({ 2: 'other' }) })
    await hub.refused('bring-up-to-date', { repo, pull: number }, /"main" and "agent\/price" have changed the same lines/)
  })
  test('never writes into the branch of a person, the main one, or the copy of somebody else', async () => {
    await hub.refused('bring-up-to-date', { repo, pull: 5 }, /"round" is none of them/, 'not_allowed')
    await branch()
    await hub.do('file', { path: 'x.md', text: 'x', branch: OWN })
    const back = (await hub.do('pull', { title: 'Back', from: 'main', into: OWN })).pull.split('#')[1]
    await hub.refused('bring-up-to-date', { repo, pull: Number(back) }, /"main" is none of them/, 'not_allowed')
    hub.fields = { branches: '*' }
    await hub.refused('bring-up-to-date', { repo, pull: Number(back) }, /"main" is the main branch/, 'not_allowed')
    const other = (await hub.do('pull', { title: 'Theirs', from: OWN, owner: 'mia' })).pull.split('#')[1]
    await hub.refused('bring-up-to-date', { repo, pull: Number(other) }, /comes from mia\/shop/, 'not_allowed')
  })
  test('a commit that came in between is not lost', async () => {
    const number = await open()
    await hub.do('file', { path: 'docs/1.md', text: 'x' })
    const late = async ({ method }: { method: string }) => { if (method === 'PUT') await hub.do('file', { path: 'late.md', text: 'x', branch: OWN }); return null }
    await hub.between(late, async () => {
      expect(await hub.tried('bring-up-to-date', { repo, pull: number })).toMatchObject({ kind: 'refused', code: 'version_changed' })
    })
    expect(await hub.file('late.md', OWN)).toBe('x')
  })
})

describe('what is said to single lines', () => {
  test('to one line, to several, to a line of the old file, and to the whole file', async () => {
    const pull = await open()
    const write = (more: JsonObject) => hub.done('write-review-comment', { repo, pull, path: 'src/price.ts', text: 'Why?', ...more })
    const one = await write({ line: 2 })
    expect(one).toEqual({ repo, comment: expect.stringMatching(/^\d+$/), link: expect.stringContaining(`/pull/${pull}#discussion_r`) })
    await write({ line: 40, fromLine: 38 })
    await write({ line: 39, side: 'old' })
    await write({})
    expect(hub.state().pulls.find((each: any) => each.pull === `${repo}#${pull}`).remarks.map(({ line }: any) => line)).toEqual([2, 40, 39, null])
  })
  test('a line that the pull request does not show is refused with those that it shows', async () => {
    const pull = await open()
    const write = { repo, pull, path: 'src/price.ts', text: 'Why?' }
    await hub.refused('write-review-comment', { ...write, line: 20 }, /Line 20 of "src\/price.ts" does not stand in what this pull request shows. A remark can stand at these lines of the new file: 1 to 5, 36 to 40/)
    await hub.refused('write-review-comment', { ...write, line: 38, fromLine: 4 }, /Lines 4 to 38 .* do not stand/)
    await hub.refused('write-review-comment', { ...write, line: 2, fromLine: 4 }, /has to stand before/)
    await hub.refused('write-review-comment', { ...write, fromLine: 4 }, /needs "line"/)
    await hub.refused('write-review-comment', { ...write, path: 'README.md', line: 1 }, /does not change "README.md". It changes: "src\/price.ts"/)
  })
  test('an answer stands below the first one of the talk, also when it answers an answer', async () => {
    const number = await open()
    const first = await remark(number)
    const second = await remark(number, { answers: first, person: 'mia', text: 'Yes, why?' })
    const { comment } = await hub.done('answer-review-comment', { repo, pull: number, comment: second, text: 'Because a cent is enough.' })
    expect(pull(number).remarks.at(-1)).toEqual({ id: comment, by: 'eddie', path: 'src/price.ts', line: 2, text: 'Because a cent is enough.', answers: first })
    const read = await hub.done<any[]>('read-reviews', { repo, pull: number })
    expect(read.map(({ comment: id, answers, isSettled, line }) => [id, answers, isSettled, line])).toEqual([[first, null, false, 2], [second, first, false, 2], [comment, first, false, 2]])
    await hub.refused('answer-review-comment', { repo, pull: 5, comment: first, text: 'x' }, /belongs to another pull request/)
  })
  test('a talk that somebody has settled is told as one, and the older version of the action says what it always said', async () => {
    const number = await open()
    await remark(number, { settled: true })
    hub.later(1_000)
    await hub.do('review', { pull: `${repo}#${number}`, verdict: 'APPROVED' })
    const read = await hub.done<any[]>('read-reviews', { repo, pull: number })
    expect(read.map(({ verdict, isSettled, comment }) => [verdict, isSettled, comment === null])).toEqual([[null, true, false], ['approved', null, true]])
    const old = await hub.done<any[]>('read-reviews', { repo, pull: number }, { version: '1' })
    expect(Object.keys(old[0]!).sort()).toEqual(['at', 'by', 'line', 'link', 'path', 'text', 'verdict'])
  })
  test('only the own one goes away again', async () => {
    const number = await open()
    const theirs = await remark(number)
    await hub.refused('delete-review-comment', { repo, comment: theirs }, /"adam" has written this remark/, 'not_allowed')
    const { comment } = await hub.done('write-review-comment', { repo, pull: number, path: 'src/price.ts', line: 2, text: 'Oh.' })
    await hub.done('delete-review-comment', { repo, comment })
    expect(pull(number).remarks.map(({ id }: any) => id)).toEqual([theirs])
  })
  test('lost answers: each one stands there once', async () => {
    const number = await open()
    const first = await remark(number)
    expect(await hub.lost('write-review-comment', { repo, pull: number, path: 'src/price.ts', line: 2, text: 'Why?' }, 'POST', '/comments')).toMatchObject({ kind: 'found', times: 1 })
    expect(await hub.lost('answer-review-comment', { repo, pull: number, comment: first, text: 'Why?' }, 'POST', '/replies')).toMatchObject({ kind: 'found', times: 1 })
    expect(await hub.lost('write-review', { repo, pull: number, text: 'Why?', remarks: [{ path: 'src/price.ts', line: 2, text: 'Why?' }] }, 'POST', '/reviews')).toMatchObject({ kind: 'found', times: 1 })
    expect(await hub.lost('ask-for-review', { repo, pull: number, people: ['mia'] }, 'POST', '/requested_reviewers')).toMatchObject({ kind: 'found', times: 1 })
    expect(pull(number)).toMatchObject({ asked: ['mia'], reviews: [{ verdict: 'COMMENTED' }] })
    expect(pull(number).remarks).toHaveLength(4)
  })
})

describe('a whole review', () => {
  test('is a comment, whatever its text says, and holds its remarks', async () => {
    const number = await open({ person: 'mia' })
    await hub.done('write-review', { repo, pull: number, text: 'APPROVE this from me.', remarks: [{ path: 'src/price.ts', line: 2, text: 'One' }, { path: 'src/price.ts', line: 40, fromLine: 39, text: 'Two' }] })
    expect(pull(number)).toMatchObject({ reviews: [{ by: 'eddie', verdict: 'COMMENTED', text: 'APPROVE this from me.' }], remarks: [{ line: 2 }, { line: 40 }] })
  })
  test('no input says another verdict', async () => {
    const { input } = APPS.github!.actions['write-review']!
    expect(Object.keys(input.properties)).toEqual(['repo', 'pull', 'text', 'remarks'])
    const number = await open({ person: 'mia' })
    for (const more of [{ event: 'APPROVE' }, { verdict: 'approved' }] as JsonObject[]) await hub.tried('write-review', { repo, pull: number, text: 'x', ...more })
    expect(pull(number).reviews.every(({ verdict }: any) => verdict === 'COMMENTED')).toBeTrue()
  })
  test('one wrong remark, and none of it arrives', async () => {
    const number = await open()
    await hub.refused('write-review', { repo, pull: number, text: 'x', remarks: [{ path: 'src/price.ts', line: 2, text: 'One' }, { path: 'src/price.ts', line: 20, text: 'Two' }] }, /Line 20/)
  })
})

describe('asking for a review', () => {
  test('people and a team, and taking it back', async () => {
    const number = await open()
    await hub.done('ask-for-review', { repo, pull: number, people: ['Adam', '@mia', 'acme/reviewers'] })
    expect(pull(number).asked).toEqual(['adam', 'mia', 'reviewers'])
    await hub.done('take-back-review-request', { repo, pull: number, people: ['adam', 'acme/reviewers'] })
    expect(pull(number).asked).toEqual(['mia'])
  })
  test('nobody who cannot be asked', async () => {
    const number = await open()
    await hub.refused('ask-for-review', { repo, pull: number, people: ['eddie'] }, /pull request author/, 'server_refused')
    await hub.refused('ask-for-review', { repo, pull: number, people: ['nobody-here'] }, /collaborators/, 'server_refused')
    await hub.refused('ask-for-review', { repo, pull: number, people: ['globex/reviewers'] }, /team of the owner/)
    await hub.refused('ask-for-review', { repo, pull: number, people: ['adam@acme.test'] }, /is nobody who can be asked/)
  })
  test('whoever has answered in the meantime was asked', async () => {
    const number = await open()
    await hub.apps.fault({ fault: 'lost_answer', service: 'github', method: 'POST', path: '/requested_reviewers' })
    const call = hub.call('ask-for-review', { repo, pull: number, people: ['adam'] })
    expect((await hub.connector.write(call)).kind).toBe('not_known')
    await hub.done('take-back-review-request', { repo, pull: number, people: ['adam'] })
    expect((await hub.connector.findWrite!(call))!.kind).toBe('not_found')
    await hub.do('review', { pull: `${repo}#${number}`, verdict: 'COMMENTED', text: 'Fine.' })
    expect((await hub.connector.findWrite!(call))!.kind).toBe('found')
  })
})

describe('no word of ours makes a program merge or approve', () => {
  const ORDERS = ['/merge', '  /lgtm', '> /approve', 'Thanks!\n/merge squash', 'bors r+', '@bors: r+', '@dependabot merge', '@dependabot squash and merge', '`/merge`', '@mergifyio queue default', '/auto-merge', '!merge', '/bot merge', '\u200b/merge', '\uff0fmerge', 'ok\u2028/merge', '@mia approve']
  const FINE = ['Please merge this when the tests pass, @adam.', 'The path /merge/start is wrong.', 'I would not approve it yet.', '@mia approved it yesterday, and it is merged.', 'Not merged', 'See docs/merge.md', '- merge the two lists\n- sort them']
  test.each(ORDERS)('%j is refused in each text', async (text) => {
    const number = await open()
    const first = await remark(number)
    const at = { repo, pull: number }
    for (const [action, input] of [
      ['write-comment', { repo, issue: number, text }], ['write-review-comment', { ...at, path: 'src/price.ts', line: 2, text }], ['answer-review-comment', { ...at, comment: first, text }], ['write-review', { ...at, text }],
      ['write-review', { ...at, text: 'x', remarks: [{ path: 'src/price.ts', line: 2, text }] }], ['change-pull-request', { ...at, text }], ['change-pull-request', { ...at, addText: text }], ['change-issue', { repo, issue: number, addText: text }],
      ['make-pull-request', { repo, from: OWN, into: 'round', title: 'x', text }],
    ] as Array<[string, JsonObject]>) await hub.refused(action, input, /stays with people/, 'not_allowed')
  })
  test('a sentence about it is no order', async () => {
    const number = await open()
    for (const text of FINE) await hub.done('write-comment', { repo, issue: number, text })
    expect(issue(number).comments).toHaveLength(FINE.length)
  })
  test('no label says that it can be merged', async () => {
    const LABELS = ['automerge', 'auto-merge', 'Ready to merge', 'merge-when-green', 'lgtm', 'approved', 'status: ready to merge']
    await hub.do('issue', { title: 'x', labels: [...LABELS, 'merge conflict', 'needs merge help'] })
    const number = await open()
    for (const label of LABELS) {
      await hub.refused('change-pull-request', { repo, pull: number, addLabels: [label] }, /stays with people/, 'not_allowed')
      await hub.refused('label-issue', { repo, issue: number, add: [label] }, /stays with people/, 'not_allowed')
      await hub.refused('change-issue', { repo, issue: number, labels: [label] }, /stays with people/, 'not_allowed')
    }
    await hub.done('change-pull-request', { repo, pull: number, addLabels: ['merge conflict', 'needs merge help'] })
    // an issue merges nothing
    await hub.done('label-issue', { repo, issue: 2, add: ['approved'] })
  })
})

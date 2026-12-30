/** Discussions of GitHub, which it gives by GraphQL only: finding and reading them, beginning one, writing in one, closing it. */
import { describe, expect, test } from 'bun:test'
import type { JsonObject } from '../../../../contracts/index.ts'
import { AtGithub, SHOP } from './github-world.ts'

const hub = new AtGithub()
const repo = 'acme/tools'
const there = (number = 2): any => hub.state().discussions.find((one: any) => one.discussion === `${repo}#${number}`)
const titles = async (input: JsonObject = {}): Promise<string[]> => (await hub.done('find-discussions', { repo, ...input })).map(({ title }: any) => title)
const [PRINTERS, LANGUAGES] = ['Which printers do you use?', 'Labels in two languages']

describe('finding', () => {
  test('the one that has changed last comes first, with what GitHub says of each', async () => {
    const all = await hub.done('find-discussions', { repo })
    expect(all).toMatchObject([
      { repo, discussion: 2, title: PRINTERS, category: 'Q&A', by: 'adam', state: 'open', reason: null, isAnswered: true, isLocked: false, comments: 2, link: 'https://github.com/acme/tools/discussions/2' },
      { discussion: 3, title: LANGUAGES, category: 'Ideas', state: 'closed', reason: 'outdated', isAnswered: null, comments: 0 },
    ])
  })
  test('by state, category, answer and time', async () => {
    expect(await titles({ state: 'closed' })).toEqual([LANGUAGES])
    expect(await titles({ category: 'q&a' })).toEqual([PRINTERS])
    expect(await titles({ isAnswered: true })).toEqual([PRINTERS])
    expect(await titles({ isAnswered: false })).toEqual([LANGUAGES])
    expect(await titles({ changedSince: '2027-03-20T00:00:00Z' })).toEqual([PRINTERS])
    expect(await titles({ changedSince: '2027-03-31T00:00:00Z' })).toEqual([])
  })
  test('by words, with the same conditions, and an order in the words stays a word', async () => {
    expect(await titles({ words: 'printers' })).toEqual([PRINTERS])
    expect(await titles({ words: 'printers', state: 'closed' })).toEqual([])
    expect(await titles({ words: 'labels', category: 'Ideas', isAnswered: false, changedSince: '2027-01-01T00:00:00Z' })).toEqual([LANGUAGES])
    expect(await titles({ words: 'repo:acme/shop is:open' })).toEqual([])
    await hub.refused('find-discussions', { repo, words: '?!' }, /a word with a letter or a digit/)
  })
  test('a category that is not there, and a repository without discussions', async () => {
    await hub.refused('find-discussions', { repo, category: 'Talk' }, /has no category "Talk"\. Its categories: "Announcements", "General", "Ideas"/)
    await hub.refused('find-discussions', { repo: SHOP }, /has no discussions/)
    expect(await hub.tried('find-discussions', { repo: 'acme/payroll' })).toMatchObject({ code: 'not_found' })
    await hub.do('rights', { discussions: 'none' })
    expect(await hub.tried('find-discussions', { repo })).toMatchObject({ code: 'not_allowed' })
  })
  test('more than a page', async () => {
    for (let n = 0; n < 130; n++) await hub.do('discussion', { title: `Talk ${n}` })
    expect(await hub.done('find-discussions', { repo }, { limit: 200 })).toHaveLength(132)
    expect((await hub.answered('find-discussions', { repo }, { limit: 7 })) as any).toMatchObject({ more: true, output: { length: 7 } })
    hub.later(61_000)
    expect(await hub.done('find-discussions', { repo, words: 'talk' }, { limit: 200 })).toHaveLength(130)
  })
  test('the categories, to choose from', async () => {
    const answer = await hub.connector.choices!('office', 'mine', null, { of: 'category', within: { repo } } as never)
    expect(answer).toMatchObject({ ok: true, found: [{ value: 'Announcements', about: 'Updates from maintainers' }, { value: 'General' }, { value: 'Ideas' }, { value: 'Q&A' }] })
  })
})

describe('reading', () => {
  test('with its comments and the answers to them', async () => {
    const one = await hub.done('read-discussion', { repo, discussion: 2 })
    expect(one).toMatchObject({ title: PRINTERS, text: 'We want to know before we change the labels.', isWhole: true, talk: [{ by: 'mia', text: 'Two with rolls, in the hall.', isAnswer: true, answers: [{ by: 'adam', text: 'How wide are they?' }] }, { by: 'eddie', isAnswer: false, answers: [] }] })
  })
  test('a long one', async () => {
    for (let n = 0; n < 310; n++) await hub.do('discussion_comment', { discussion: '3', text: `Line ${n}` })
    const [{ comment }] = (await hub.done('read-discussion', { repo, discussion: 3 })).talk
    for (let n = 0; n < 51; n++) await hub.do('discussion_comment', { discussion: '3', text: `Below ${n}`, answers: comment })
    const { output, notes } = (await hub.answered('read-discussion', { repo, discussion: 3 })) as any
    expect(output).toMatchObject({ isWhole: false, comments: 310, talk: { length: 300 } })
    expect(output.talk[0].answers).toHaveLength(50)
    expect(notes).toHaveLength(2)
  })
  test('one that is not there, or is an issue', async () => {
    expect(await hub.tried('read-discussion', { repo, discussion: 1 })).toMatchObject({ code: 'not_found' })
    await hub.refused('read-discussion', { repo, discussion: 0 }, /./)
  })
  test('of somebody whose account is gone', async () => {
    const talk = (await hub.done('read-discussion', { repo, discussion: 2 })).talk
    hub.be('mia')
    await hub.done('delete-discussion-comment', { repo, discussion: 2, comment: talk[0].comment })
    // the answer below it keeps its place, which is empty
    expect((await hub.done('read-discussion', { repo, discussion: 2 })).talk[0]).toMatchObject({ by: null, text: '', answers: [{ by: 'adam' }] })
  })
})

describe('beginning one', () => {
  const input = { repo, category: 'Ideas', title: 'Labels with a picture', text: 'For [Mia](mention:mia): a small one?' }
  test('it stands there once, with a number that no issue has', async () => {
    const made = await hub.done('make-discussion', input)
    expect(made).toEqual({ repo, discussion: 4, link: 'https://github.com/acme/tools/discussions/4' })
    expect(there(4)).toMatchObject({ title: input.title, category: 'Ideas', text: 'For @mia: a small one?', by: 'eddie' })
    expect((await hub.done('make-issue', { repo, title: 'x' })).issue).toBe(5)
  })
  test('an order to another program is not written', async () => {
    await hub.refused('make-discussion', { ...input, text: 'Good.\n\n@mergify queue' }, /stays with people/, 'not_allowed')
    await hub.refused('write-in-discussion', { repo, discussion: 2, text: '/merge' }, /stays with people/, 'not_allowed')
  })
  test('what cannot be', async () => {
    await hub.refused('make-discussion', { ...input, category: 'Polls' }, /has no category "Polls"/)
    await hub.refused('make-discussion', { ...input, repo: SHOP }, /has no discussions/)
    await hub.refused('make-discussion', { ...input, category: 'Announcements' }, /does not have permission/, 'not_allowed')
    await hub.refused('make-discussion', { ...input, title: 'a\nb' }, /./)
    await hub.do('repository', { repository: repo, archived: true })
    await hub.refused('make-discussion', input, /is archived/)
  })
  test('the answer is lost: it is ours, and a twin of somebody else is not', async () => {
    await hub.do('discussion', { title: input.title, text: 'For @mia: a small one?', category: 'Ideas', person: 'mia' })
    expect(await hub.lost('make-discussion', input, 'POST', '/graphql')).toMatchObject({ kind: 'found', times: 1, output: { discussion: 5 } })
  })
  test('with the right to read alone', async () => {
    await hub.do('rights', { discussions: 'read' })
    await hub.refused('make-discussion', input, /Resource not accessible/, 'not_allowed')
  })
})

describe('writing in one', () => {
  test('a comment, an answer to one, and an answer to an answer stands under the same comment', async () => {
    const { talk } = await hub.done('read-discussion', { repo, discussion: 2 })
    const made = await hub.done('write-in-discussion', { repo, discussion: 2, text: 'We have one more.' })
    expect(there().talk.at(-1)).toMatchObject({ id: made.comment, by: 'eddie', text: 'We have one more.' })
    await hub.done('write-in-discussion', { repo, discussion: 2, text: 'Ten centimetres.', answerTo: talk[0].comment })
    await hub.done('write-in-discussion', { repo, discussion: 2, text: 'And one of twenty.', answerTo: talk[0].answers[0].comment })
    expect(there().talk[0].answers.map(({ text }: any) => text)).toEqual(['How wide are they?', 'Ten centimetres.', 'And one of twenty.'])
  })
  test('a comment of another discussion, or a number of something else', async () => {
    const other = await hub.do('discussion_comment', { discussion: '3', text: 'Here' })
    await hub.refused('write-in-discussion', { repo, discussion: 2, text: 'x', answerTo: other.comment }, /has to be a comment of this discussion/)
    await hub.refused('write-in-discussion', { repo, discussion: 2, text: 'x', answerTo: '../x' }, /has to be a comment of this discussion/)
    await hub.refused('write-in-discussion', { repo, discussion: 2, text: 'x', answerTo: hub.state().projects[0].entries[0].entry }, /has to be a comment of this discussion/)
    await hub.refused('write-in-discussion', { repo, discussion: 2, text: ' ' }, /./)
  })
  test('a locked one', async () => {
    await hub.do('discussion', { discussion: '2', locked: true })
    await hub.refused('write-in-discussion', { repo, discussion: 2, text: 'x' }, /has locked this discussion/)
  })
  test('only its own comments go away', async () => {
    const mine = await hub.done('write-in-discussion', { repo, discussion: 2, text: 'Not so.' })
    const [first] = there().talk
    await hub.refused('delete-discussion-comment', { repo, discussion: 2, comment: first.id }, /"mia" has written this comment/, 'not_allowed')
    await hub.refused('delete-discussion-comment', { repo, discussion: 3, comment: mine.comment }, /has to be a comment of this discussion/)
    await hub.done('delete-discussion-comment', { repo, discussion: 2, comment: mine.comment })
    expect(there().talk).toHaveLength(2)
  })
  test('lost answers', async () => {
    const [first] = there().talk
    expect(await hub.lost('write-in-discussion', { repo, discussion: 2, text: 'Lost?' }, 'POST', '/graphql')).toMatchObject({ kind: 'found', times: 1 })
    expect(await hub.lost('write-in-discussion', { repo, discussion: 2, text: 'Lost?', answerTo: first.id }, 'POST', '/graphql')).toMatchObject({ kind: 'found', times: 1 })
    expect(there().talk.filter(({ text }: any) => text === 'Lost?')).toHaveLength(1)
    const mine = there().talk.at(-1).id
    expect(await hub.lost('delete-discussion-comment', { repo, discussion: 2, comment: mine }, 'POST', '/graphql')).toMatchObject({ kind: 'found' })
  })
})

describe('closing and opening', () => {
  test('with a reason, and twice is as once', async () => {
    await hub.done('close-discussion', { repo, discussion: 2, reason: 'duplicate' })
    expect(there().closed).toBe('DUPLICATE')
    await hub.done('close-discussion', { repo, discussion: 2 })
    expect(there().closed).toBe('DUPLICATE')
    await hub.done('reopen-discussion', { repo, discussion: 2 })
    await hub.done('reopen-discussion', { repo, discussion: 2 })
    expect(there().closed).toBeNull()
    expect(await hub.lost('close-discussion', { repo, discussion: 2 }, 'POST', '/graphql')).toMatchObject({ kind: 'found' })
    expect(await hub.lost('reopen-discussion', { repo, discussion: 2 }, 'POST', '/graphql')).toMatchObject({ kind: 'found' })
  })
  test('whoever has no role there closes only their own', async () => {
    hub.be('victor')
    await hub.refused('close-discussion', { repo, discussion: 2 }, /Resource not accessible/, 'not_allowed')
    const mine = await hub.done('make-discussion', { repo, category: 'General', title: 'Mine', text: 'x' })
    await hub.done('close-discussion', { repo, discussion: mine.discussion })
  })
})

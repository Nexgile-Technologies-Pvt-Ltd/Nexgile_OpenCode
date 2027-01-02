/**
 * #2305: what the tools `review_comments` and `answer_review` do at GitLab, Azure DevOps and Bitbucket, with a host played by the test.
 */
import { describe, expect, it } from 'bun:test'
import type { PrInlineComment, PrView } from '@nexgile/shared/threads/pr-watch'
import { THREAD_PR_SIGNATURE } from '@nexgile/shared/threads/pull-requests'
import type { OwnRequest } from './failed-checks'
import { answerReviews, reviewCommentsAnswer, writeAnswers, type AnswerWritten, type RequestAnswer } from './request-reviews'

const MR: OwnRequest = { cwd: '/w', pr: { number: 12, url: 'https://gitlab.com/acme/shop/-/merge_requests/12', repo: 'acme/shop' } }
const OTHER: OwnRequest = { cwd: '/x', pr: { number: 3, url: 'https://gitlab.com/acme/lib/-/merge_requests/3', repo: 'acme/lib' } }
const AT_GITHUB: OwnRequest = { cwd: '/w', pr: { number: 7, url: 'https://github.com/acme/shop/pull/7', repo: 'acme/shop' } }
// made up, and in two parts: GitHub takes no push with a text of this form
const SECRET = ['glpat', 'AbCdEf0123456789xyzQ'].join('-')

const comments: NonNullable<PrView['comments']> = [{ id: 'note:1', author: { login: 'mia' }, authorAssociation: 'MEMBER', body: 'Why 500?', ref: '1', talk: 'd1' }]
const inline: PrInlineComment[] = [{ id: 2, user: { login: 'aryan', type: 'User' }, author_association: 'NONE', body: 'My own note', path: 'a.ts', line: 1, ref: '2', talk: 'd2' }]

describe('review_comments', () => {
  const host = (login: () => Promise<string>) => ({
    prView: async (cwd: string, pr: { number: number }) => ({ number: pr.number, state: 'OPEN', comments: cwd === '/w' ? comments : [] }) as PrView,
    prInlineComments: async (cwd: string) => (cwd === '/w' ? inline : []),
    viewerLogin: login,
  })

  it('reads the request of the session, the one that is named when there are several, and no other', async () => {
    const h = host(async () => 'aryan')
    const own = await reviewCommentsAnswer(h, [MR], {})
    expect(own).toStartWith('2 open conversations on merge request !12 on GitLab.')
    expect(own).toContain('> My own note')
    expect(await reviewCommentsAnswer(h, [MR, OTHER], { pr: 3 })).toBe('There is no open review comment on merge request !3 on GitLab.')
    await expect(reviewCommentsAnswer(h, [MR], { pr: 4 })).rejects.toThrow('4')
    await expect(reviewCommentsAnswer(h, [], {})).rejects.toThrow('This session has no pull request yet')
  })

  it('an account that does not say who it is leaves its comments a stranger\'s; GitHub has its own command', async () => {
    expect(await reviewCommentsAnswer(host(() => Promise.reject(new Error('403'))), [MR], {})).toContain('1 comment of people who may not write to the repository is not shown.')
    await expect(reviewCommentsAnswer(host(async () => ''), [AT_GITHUB], {})).rejects.toThrow('Pull request #7 is on GitHub: read its comments with gh pr view 7 --comments')
  })
})

describe('answer_review', () => {
  const host = (answer: (answers: readonly RequestAnswer[]) => AnswerWritten[]) => {
    const got: Array<{ cwd: string; number: number; answers: readonly RequestAnswer[] }> = []
    return { got, prAnswer: async (cwd: string, pr: { number: number }, answers: readonly RequestAnswer[]) => { got.push({ cwd, number: pr.number, answers }); return answer(answers) } }
  }
  const all = (answers: readonly RequestAnswer[]): AnswerWritten[] => answers.map(() => ({ state: 'written' }))

  it('signs each answer once, takes a secret out and says so', async () => {
    const h = host(all)
    const { message, isError } = await answerReviews(h, [MR], { answers: [{ comment: '1', text: 'Done in 1a2b3c4.' }, { text: `It failed with DB_PASSWORD=${SECRET}\n\n${THREAD_PR_SIGNATURE}` }] })
    expect(h.got).toHaveLength(1)
    expect(h.got[0]).toMatchObject({ cwd: '/w', number: 12 })
    const [one, two] = h.got[0]!.answers
    expect(one).toEqual({ to: '1', body: `Done in 1a2b3c4.\n\n${THREAD_PR_SIGNATURE}` })
    expect(two!.to).toBeUndefined()
    expect(two!.body).not.toContain(SECRET)
    expect(two!.body.split(THREAD_PR_SIGNATURE)).toHaveLength(2)
    expect(message).toBe('2 answers on merge request !12 on GitLab.\nWhat looked like a secret was taken out of the answer to the merge request itself.')
    expect(isError).toBeUndefined()
  })

  it('says of each answer that does not stand there why, and is an error only when none does', async () => {
    const some = host(() => [{ state: 'written' }, { state: 'was_there' }, { state: 'no_such_comment' }, { state: 'refused', why: 'GitLab answered 403.' }, { state: 'not_tried', why: 'GitLab answered 403.' }])
    const answers = ['1', '2', '3', '4', '5'].map(comment => ({ comment, text: 'Done' }))
    const { message, isError } = await answerReviews(some, [MR], { answers })
    expect(message.split('\n')).toEqual([
      '2 of 5 answers on merge request !12 on GitLab.',
      '- comment 2: this answer stands there already, so it was not written again.',
      '- comment 3: there is no such open comment on !12. review_comments lists them with their ids.',
      '- comment 4: GitLab answered 403.',
      '- comment 5: not tried after that.',
      'Tell in this chat what could not be answered there.',
    ])
    expect(isError).toBeUndefined()
    const none = await answerReviews(host(() => [{ state: 'refused', why: 'GitLab answered 403.' }]), [MR], { answers: [{ text: `Key ${SECRET}` }] })
    expect(none.isError).toBe(true)
    // nothing was written, so nothing was taken out of it
    expect(none.message).not.toContain('secret')
  })

  it('writes nothing at GitHub, on a request of somebody else, or at a host that has no way for it', async () => {
    const h = host(all)
    const answers = [{ text: 'Done' }]
    await expect(answerReviews(h, [AT_GITHUB], { answers })).rejects.toThrow('on GitHub')
    await expect(answerReviews(h, [MR], { pr: 99, answers })).rejects.toThrow('99')
    await expect(answerReviews(h, [], { answers })).rejects.toThrow('no pull request yet')
    await expect(answerReviews({}, [MR], { answers })).rejects.toThrow('cannot be answered from here')
    expect(h.got).toEqual([])
  })
})

describe('writing one after the other', () => {
  it('each once, in their order; after a refusal the rest is not tried, and what stands there or is not there is still said', async () => {
    const wrote: string[] = []
    const at = (to: string) => (to === 'none' ? undefined : to)
    const results = await writeAnswers([{ to: 'a', body: 'one' }, { to: 'a', body: 'one' }, { to: 'b', body: 'one' }, { body: 'stop' }, { to: 'c', body: 'later' }, { to: 'none', body: 'x' }, { to: 'd', body: 'there' }], {
      comment: at,
      isThere: body => body === 'there',
      write: async (body, to) => {
        if (body === 'stop') throw new Error('too many requests')
        wrote.push(`${to}:${body}`)
        return to === 'a' ? 'https://x.test/1' : undefined
      },
      why: error => (error as Error).message,
    })
    expect(results).toEqual([
      { state: 'written', url: 'https://x.test/1' }, { state: 'was_there' }, { state: 'written' }, { state: 'refused', why: 'too many requests' },
      { state: 'not_tried', why: 'too many requests' }, { state: 'no_such_comment' }, { state: 'was_there' },
    ])
    expect(wrote).toEqual(['a:one', 'b:one'])
  })
})

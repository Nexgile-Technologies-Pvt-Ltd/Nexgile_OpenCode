/**
 * PRQ-5: a review, an answer, an approval and a merge at GitHub, GitLab, Azure DevOps, Bitbucket Cloud and Bitbucket Data Center: the same way over the made-up
 * servers of all five, each with a real repository. What went wrong on the way is said by the host or made here.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { rowAt, rowsOf } from '../../../test/fakes/comment-places.ts'
import { talkingHost, TALKING, unique, type Speaker, type TalkingHost } from '../../../test/helpers/talking.ts'
import { dice, madeUpFile } from '../../review/__tests__/made-up-changes.ts'
import { HeadMoved, HostAway, HostRefused, PartRefused, type CommentToSend, type Decision, type Notes, type ReviewToSend, type Say, type Spot } from '../talk/host.ts'

setDefaultTimeout(60_000)

/** What was written down on the way. */
function notebook(): Notes & { tried: string[]; there: string[]; lines: string[] } {
  const parts = ({ comments, body }: { comments: readonly string[]; body: boolean }) => [...comments, ...(body ? ['body'] : [])]
  const book = {
    tried: [] as string[], there: [] as string[], lines: [] as string[],
    tries: async (what: Parameters<Notes['tries']>[0]) => void (book.tried.push(...parts(what)), book.lines.push(`tries ${parts(what).join(' ')}`)),
    stands: async (what: Parameters<Notes['stands']>[0]) => void (book.there.push(...parts(what)), book.lines.push(`stands ${parts(what).join(' ')}`)),
    gone: async (ids: readonly string[]) => void ((book.there = book.there.filter((id) => !ids.includes(id))), book.lines.push(`gone ${ids.join(' ')}`)),
  }
  return book
}

const FILES = { 'src/orders.ts': `${Array.from({ length: 12 }, (_, i) => `line ${i + 1}`).join('\n')}\n`, 'src/gone.ts': 'gone\n' }
const CHANGED = { 'src/orders.ts': `line 1\nline 2\nnew 3\nnew 4\n${Array.from({ length: 8 }, (_, i) => `line ${i + 5}`).join('\n')}\n`, 'src/gone.ts': null, 'src/new.ts': 'one\ntwo\nthree\n' }
const spot = (path: string, side: Spot['side'], from: number, to = from): Spot => ({ path, side, from, to })
let ids = 0
const beside = (at: Spot, body = `about ${at.path} ${at.from}`): CommentToSend => ({ id: `c${++ids}`, spot: at, replyTo: null, body })
const errorOf = (run: Promise<unknown>): Promise<unknown> => run.then(() => null, (err: unknown) => err)

for (const name of TALKING) {
  describe(name, () => {
    let h: TalkingHost
    beforeAll(async () => {
      h = await talkingHost(name)
      h.git.write('main', FILES)
    })
    afterAll(() => h?.stop())
    const open = (files: Record<string, string | null> = CHANGED) => h.open({ branch: unique('feature'), title: 'Orders have a state', files })
    const review = (number: number, comments: CommentToSend[], more: Partial<ReviewToSend> = {}): ReviewToSend => ({ number, head: h.head(number), decision: 'comment', body: '', comments, ...more })
    const send = async (r: ReviewToSend, who: Speaker = 'vera', around?: (say: Say) => Say) => {
      const notes = notebook()
      const err = await errorOf(h.voice(who, around).send(r, notes))
      return { notes, err }
    }
    const read = async (number: number) => (await h.talk.conversations(number, h.head(number), h.url(number))).conversations
    /** All of it at once, with one message. */
    const isWhole = name === 'GitHub' || name === 'GitLab' || name === 'Bitbucket Data Center'

    test('a review with ten marked lines and a text: each at its line, and one message where the host has reviews', async () => {
      const number = await open()
      const spots = [
        spot('src/orders.ts', 'new', 3), spot('src/orders.ts', 'new', 4), spot('src/orders.ts', 'new', 3, 4), spot('src/orders.ts', 'old', 3), spot('src/orders.ts', 'old', 4), spot('src/orders.ts', 'old', 3, 4),
        spot('src/orders.ts', 'new', 1), spot('src/gone.ts', 'old', 1), spot('src/new.ts', 'new', 2), spot('src/new.ts', 'new', 1, 3),
      ]
      const comments = spots.map((s, i) => beside(s, `Comment ${i}: \`code\`, **bold** & <b>html</b>\n\nsecond line ${i}`))
      const { notes, err } = await send(review(number, comments, { body: 'Please look at these.' }))
      expect(err).toBeNull()
      const standing = h.standing(number)
      expect(standing.map((c) => c.body)).toEqual(comments.map((c) => c.body))
      expect(standing.every((c) => c.by === h.names.vera)).toBe(true)
      const texts = ['new 3', 'new 4', 'new 4', 'line 3', 'line 4', 'line 4', 'line 1', 'gone', 'two', 'three']
      expect(standing.map((c) => [c.path, c.line, c.text])).toEqual(spots.map((s, i) => [s.path, s.to, texts[i]!]))
      expect(h.below(number)).toEqual([{ body: 'Please look at these.', by: h.names.vera }])
      if (h.messages(number) !== null) expect(h.messages(number)).toBe(1)
      expect(notes.there.sort()).toEqual([...comments.map((c) => c.id), 'body'].sort())
      expect(notes.lines).toHaveLength(isWhole ? 2 : 22)

      // read back: at the same lines, by the same person, with the words as they are
      const talks = await read(number)
      expect(talks.filter((t) => t.path !== null).map((t) => [t.spot?.path, t.spot?.side, t.spot?.to, t.isOutdated, t.isSolved])).toEqual(spots.map((s) => [s.path, s.path === 'src/orders.ts' && s.to === 1 ? 'new' : s.side, s.to, false, false]))
      if (name !== 'Bitbucket Data Center') expect(talks.filter((t) => t.path !== null).map((t) => t.spot?.from)).toEqual(spots.map((s) => s.from))
      expect(talks.filter((t) => t.path !== null).map((t) => t.comments[0]!.body)).toEqual(comments.map((c) => c.body))
      expect(new Set(talks.map((t) => t.comments[0]!.author?.login))).toEqual(new Set([h.names.vera]))
      expect(talks.every((t) => t.comments[0]!.url?.startsWith('https://') || t.comments[0]!.url?.startsWith('http://127') || t.comments[0]!.url?.startsWith('http://localhost'))).toBe(true)
      expect(talks.some((t) => t.path === null && t.comments[0]!.body === 'Please look at these.')).toBe(true)
    })

    test('a hundred comments on made-up changes, and none of them at a wrong line', async () => {
      const roll = dice(2319)
      const files = Array.from({ length: 8 }, (_, i) => madeUpFile(unique(`f${i}`), roll))
      h.git.write('main', Object.fromEntries(files.map((f) => [f.before.path, f.before.text])))
      const number = await open({ ...Object.fromEntries(files.map((f) => [f.before.path, null])), ...Object.fromEntries(files.map((f) => [f.after.path, f.after.text])) })
      const wanted: Array<{ comment: CommentToSend; text: string }> = []
      for (const { path, patch } of (await h.requests.filesToRead(number, 100)).files) {
        if (!patch) continue
        const rows = rowsOf(patch)
        for (let i = 0; i < 14 && rows.length > 0; i++) {
          const row = rows[roll(rows.length)]!
          const side = row.sign === '-' ? 'old' : row.sign === '+' ? 'new' : roll(2) === 0 ? 'old' : 'new'
          const line = side === 'old' ? row.old : row.now
          // a range where the line above it is there on the same side
          const from = roll(3) === 0 && rowAt(rows, side, line - 1) ? line - 1 : line
          wanted.push({ comment: beside(spot(path, side, from, line), `n${wanted.length}`), text: row.text })
        }
      }
      expect(wanted.length).toBeGreaterThanOrEqual(100)
      const { err } = await send(review(number, wanted.map((w) => w.comment)))
      expect(err).toBeNull()
      const standing = new Map(h.standing(number).map((c) => [c.body, c]))
      const clean = (text: string | null | undefined) => text?.replace(/\r$/, '')
      const wrong = wanted.filter(({ comment, text }) => clean(standing.get(comment.body)?.text) !== clean(text))
      expect(wrong.map((w) => [w.comment.spot, w.text, standing.get(w.comment.body)])).toEqual([])
      expect(standing.size).toBe(wanted.length)
      if (h.messages(number) !== null) expect(h.messages(number)).toBe(1)
    // GitLab is asked for each of them: 36 seconds on a busy machine, and a push has several jobs beside each other
    }, 240_000)

    test('an answer in a conversation, and a solved one', async () => {
      const number = await open()
      await send(review(number, [beside(spot('src/orders.ts', 'new', 3), 'Why?')]), 'olaf')
      const [talk] = (await read(number)).filter((t) => t.path !== null)
      const { err, notes } = await send(review(number, [{ id: 'answer', spot: null, replyTo: talk!.key, body: 'Because.' }]))
      expect(err).toBeNull()
      expect(notes.there).toEqual(['answer'])
      expect(h.standing(number).map((c) => [c.body, c.answers])).toEqual([['Why?', [{ body: 'Because.', by: h.names.vera }]]])
      const [after] = (await read(number)).filter((t) => t.path !== null)
      expect(after!.comments.map((c) => [c.author?.login, c.body, c.isProgram])).toEqual([[h.names.olaf, 'Why?', false], [h.names.vera, 'Because.', false]])
      expect(after!.key).toBe(talk!.key)
      // GitHub's documents ask for a text with comments, and get one when nobody wrote any
      expect(h.below(number).map((c) => c.body)).toEqual(name === 'GitHub' ? ['A comment beside the lines.'] : [])
      h.solve(number, talk!.key!)
      expect((await read(number)).filter((t) => t.path !== null).map((t) => [t.isSolved, t.comments.length])).toEqual([[true, 2]])
    })

    test('approve and ask for changes, with and without a text, and a decision that changes', async () => {
      const number = await open()
      const decide = (decision: Decision, more: Partial<ReviewToSend> = {}) => send(review(number, [], { decision, ...more }))
      expect((await decide('approve')).err).toBeNull()
      expect(h.verdict(number, 'vera')).toBe('approved')
      // the same again is no trouble
      expect((await decide('approve')).err).toBeNull()
      expect((await decide('ask_for_changes', { body: 'Not yet.' })).err).toBeNull()
      if (name !== 'GitLab') expect(h.verdict(number, 'vera')).toBe('changes_requested')
      expect(h.below(number).map((c) => c.body)).toEqual(['Not yet.'])
      const other = await open()
      expect((await send(review(other, [beside(spot('src/new.ts', 'new', 1))], { decision: 'ask_for_changes', body: 'Please.' }))).err).toBeNull()
      expect([h.verdict(other, 'vera'), h.standing(other).length, h.below(other).length]).toEqual(['changes_requested', 1, 1])
      if (h.messages(other) !== null) expect(h.messages(other)).toBe(1)
    })

    test('the third comment is at no line of the difference: the host\'s words, and what the others do then', async () => {
      const number = await open()
      const comments = [beside(spot('src/orders.ts', 'new', 3)), beside(spot('src/new.ts', 'new', 2)), beside(spot('src/new.ts', 'new', 400)), beside(spot('src/gone.ts', 'old', 1))]
      const { err, notes } = await send(review(number, comments, { decision: 'approve', body: 'Good.' }))
      expect(err).toBeInstanceOf(PartRefused)
      const refused = err as PartRefused
      expect(refused.part).toBe('comment')
      // GitHub names none of them
      expect(refused.comment).toBe(name === 'GitHub' ? null : comments[2]!.id)
      expect(refused.message.length).toBeGreaterThan(5)
      // whole: nothing of it is there, not even hidden; else the two before it
      expect(h.standing(number)).toHaveLength(isWhole ? 0 : 2)
      expect(notes.there).toEqual(isWhole ? [] : [comments[0]!.id, comments[1]!.id])
      expect([h.drafts(number), h.below(number).length, h.verdict(number, 'vera')]).toEqual([0, 0, null])
      // the same without it goes through
      expect((await send(review(number, isWhole ? [comments[0]!, comments[1]!, comments[3]!] : [comments[3]!], { decision: 'approve', body: 'Good.' }))).err).toBeNull()
      expect([h.standing(number).length, h.below(number).length, h.verdict(number, 'vera')]).toEqual([3, 1, 'approved'])
    })

    test('whoever opened it cannot approve it where the host says so', async () => {
      const number = await open()
      const { err } = await send(review(number, [], { decision: 'approve' }), 'olaf')
      if (name === 'GitHub' || name === 'Bitbucket Data Center') {
        expect(err).toBeInstanceOf(PartRefused)
        expect((err as PartRefused).part).toBe('decision')
        expect((err as PartRefused).message).toMatch(name === 'GitHub' ? /own pull request/i : /Authors may not/)
        expect(h.verdict(number, 'olaf')).toBeNull()
      } else expect(err).toBeNull()
    })

    test('a commit came in between: nothing stands at a line that nobody meant', async () => {
      const number = await open()
      const old = review(number, [beside(spot('src/orders.ts', 'new', 4), 'four')], { decision: 'approve' })
      await h.driver.push(number, { 'src/orders.ts': `first\nsecond\n${CHANGED['src/orders.ts']}` }, 'Two lines above')
      const { err } = await send(old)
      const [standing] = h.standing(number)
      // GitHub, GitLab and Azure DevOps know the commit that was read, and put the comment to its line; Bitbucket has only the newest
      if (standing) expect(standing.text).toBe('new 4')
      if (name.startsWith('Bitbucket')) expect([err instanceof HeadMoved, standing === undefined]).toEqual([true, true])
      // an approval is for the commit that was read, or for none
      if (name === 'GitLab' || name === 'Azure DevOps') expect(err).toBeInstanceOf(HeadMoved)
      if (name === 'GitHub') expect(err).toBeNull()
      if (name !== 'GitHub') expect(h.verdict(number, 'vera')).toBeNull()
    })

    test('a conversation after a new commit: along with its line, or outdated without one', async () => {
      const number = await open()
      await send(review(number, [beside(spot('src/orders.ts', 'new', 4), 'stays'), beside(spot('src/new.ts', 'new', 2), 'goes')]))
      await h.driver.push(number, { 'src/orders.ts': `first\n${CHANGED['src/orders.ts']}`, 'src/new.ts': 'one\nthree\n' }, 'Later')
      const talks = await read(number)
      const of = (body: string) => talks.find((t) => t.comments[0]!.body === body)!
      expect([of('goes').isOutdated, of('goes').spot, of('goes').path]).toEqual([true, null, 'src/new.ts'])
      expect([of('stays').isOutdated, of('stays').spot]).toEqual([false, spot('src/orders.ts', 'new', 5)])
    })

    test('no answer from the host while it is sent: what was tried is written down, and nobody is told that it is there', async () => {
      const number = await open()
      const comments = [beside(spot('src/orders.ts', 'new', 3), 'one'), beside(spot('src/new.ts', 'new', 2), 'two')]
      let posts = 0
      // the request arrives, and its answer does not
      const lost = (say: Say): Say => async (op, ask) => {
        const said = await say(op, ask)
        const isSeen = isWhole ? ask.path.includes('/review') || ask.path.includes('bulk_publish') : ask.method === 'POST' && ++posts === 2
        if (isSeen && said.status < 300 && ask.method !== undefined && ask.method !== 'GET') throw new HostAway('no answer')
        return said
      }
      const { err, notes } = await send(review(number, comments), 'vera', lost)
      expect(err).toBeInstanceOf(HostAway)
      expect(notes.tried).toEqual(comments.map((c) => c.id))
      expect(notes.there).toEqual(isWhole ? [] : [comments[0]!.id])
      // whoever goes on finds them by reading
      expect((await read(number)).filter((t) => t.path !== null).map((t) => t.comments[0]!.body).sort()).toEqual(['one', 'two'])
    })

    test('the access ended: said as that, not as a refused comment', async () => {
      const number = await open()
      const ended = (say: Say): Say => async (op, ask) => (ask.method === undefined || ask.method === 'GET' ? say(op, ask) : { status: 401, headers: new Headers(), body: null, words: 'Bad credentials' })
      for (const r of [review(number, [beside(spot('src/new.ts', 'new', 1))]), review(number, [], { body: 'words' }), ...(name === 'GitLab' ? [] : [review(number, [], { decision: 'approve' })])]) {
        const { err } = await send(r, 'vera', ended)
        expect(err).toBeInstanceOf(HostRefused)
        expect((err as HostRefused).refusal).toBe('ended')
      }
      expect([h.standing(number).length, h.below(number).length]).toEqual([0, 0])
    })

    test('the connection writes comments, as itself', async () => {
      const number = await open()
      expect((await send(review(number, [beside(spot('src/new.ts', 'new', 1), '**Vera Reviewer**\n\nHm.')], { body: 'Words.' }), null)).err).toBeNull()
      const [one] = h.standing(number)
      expect([one!.body, one!.text]).toEqual(['**Vera Reviewer**\n\nHm.', 'one'])
      expect(one!.by).not.toBe(h.names.vera)
      expect(h.below(number)).toHaveLength(1)
    })

    test('comments that somebody began at the host itself: they stay there, or go along where the host knows no other way', async () => {
      if (name !== 'GitLab' && name !== 'Bitbucket Data Center') return
      const number = await open()
      await h.begins(number, 'begun at the host')
      expect(h.drafts(number)).toBe(1)
      const refused = await send(review(number, [beside(spot('src/new.ts', 'new', 400))]))
      expect([refused.err instanceof PartRefused, h.drafts(number)]).toEqual([true, 1])
      if (name === 'GitLab') {
        // nothing of the person's goes out that they did not send
        const asks = await send(review(number, [beside(spot('src/new.ts', 'new', 1))], { decision: 'ask_for_changes', body: 'Please.' }))
        expect([asks.err instanceof PartRefused && asks.err.part, h.drafts(number), h.standing(number).length]).toEqual(['decision', 1, 0])
      }
      expect((await send(review(number, [beside(spot('src/new.ts', 'new', 1), 'ours')], { body: 'Whole.' }))).err).toBeNull()
      expect(h.standing(number).map((c) => c.body)).toEqual(['ours'])
      expect([h.drafts(number), h.below(number).map((c) => c.body).sort()]).toEqual(name === 'GitLab' ? [1, ['Whole.']] : [0, ['Whole.', 'begun at the host']])
    })

    test('a program stopped after it had written the comments and before it sent them: they are there once in the end', async () => {
      if (name !== 'GitLab' && name !== 'Bitbucket Data Center') return
      const number = await open()
      const comments = [beside(spot('src/orders.ts', 'new', 3), 'one'), beside(spot('src/new.ts', 'new', 2), 'two')]
      const stops = (say: Say): Say => async (op, ask) => {
        if (ask.method === 'DELETE' || ask.path.includes('bulk_publish') || (ask.method === 'PUT' && ask.path.endsWith('/review'))) throw new Error('the program ended here')
        return say(op, ask)
      }
      expect((await send(review(number, comments, { body: 'Whole.' }), 'vera', stops)).err).toBeInstanceOf(Error)
      expect(h.drafts(number)).toBeGreaterThanOrEqual(2)
      expect((await send(review(number, comments, { body: 'Whole.' }))).err).toBeNull()
      expect([h.drafts(number), h.standing(number).map((c) => c.body), h.below(number).map((c) => c.body), h.messages(number)]).toEqual([0, ['one', 'two'], ['Whole.'], 1])
    })

    test('the same with more comments than a page of the host holds, where changes are asked for', async () => {
      if (name !== 'GitLab' && name !== 'Bitbucket Data Center') return
      const number = await open()
      const comments = Array.from({ length: 101 }, (_, i) => beside(spot('src/new.ts', 'new', 2), `number ${i + 1}`))
      const stops = (say: Say): Say => async (op, ask) => {
        if (ask.method === 'DELETE' || ask.path.includes('bulk_publish') || (ask.method === 'PUT' && ask.path.endsWith('/review'))) throw new Error('the program ended here')
        return say(op, ask)
      }
      expect((await send(review(number, comments, { decision: 'ask_for_changes' }), 'vera', stops)).err).toBeInstanceOf(Error)
      expect(h.drafts(number)).toBe(101)
      expect((await send(review(number, comments, { decision: 'ask_for_changes' }))).err).toBeNull()
      expect([h.drafts(number), h.standing(number).length, new Set(h.standing(number).map((c) => c.body)).size]).toEqual([0, 101, 101])
    })

    test('merge: in each way that the repository allows, never another commit, and the host\'s words when it says no', async () => {
      const number = await open({ 'src/a.ts': 'a\n' })
      const ways = await h.talk.ways(number)
      expect(ways.length).toBeGreaterThan(0)
      const old = h.head(number)
      await h.driver.push(number, { 'src/a.ts': 'b\n' }, 'Later')
      expect(await errorOf(h.voice('vera').merge(number, old, ways[0]!))).toBeInstanceOf(HeadMoved)
      expect(h.isMerged(number)).toBe(false)
      expect(['merged', 'asked']).toContain(await h.voice('vera').merge(number, h.head(number), ways[0]!))
      expect(h.isMerged(number)).toBe(true)
      for (const way of ways.slice(1)) {
        const next = await open({ [`src/${way}.ts`]: 'x\n' })
        const err = await errorOf(h.voice('vera').merge(next, h.head(next), way))
        // the branch is behind by now, so a way that needs it at the front says no with a reason
        if (err) expect([way, err instanceof HostRefused && err.refusal, (err as Error).message.length > 10]).toEqual([way, 'words', true])
        else expect([way, h.isMerged(next)]).toEqual([way, true])
      }
      // merged before: a second press makes no second merge
      const again = await errorOf(h.voice('vera').merge(number, h.head(number) ?? old, ways[0]!))
      expect(again === null || again instanceof HostRefused || again instanceof HeadMoved).toBe(true)
    })

    if (name === 'GitHub' || name === 'GitLab') {
      test('#2305: a branch with a queue: a person puts it in, at the commit that they saw, and nobody goes past it', async () => {
        const queue = h.queue!
        const number = await open({ 'src/queued.ts': 'a\n' })
        const old = h.head(number)
        queue.on(true)
        try {
          expect(await h.talk.ways(number)).toEqual(['queue'])
          await h.driver.push(number, { 'src/queued.ts': 'b\n' }, 'Later')
          expect(await errorOf(h.voice('vera').merge(number, old, 'queue'))).toBeInstanceOf(HeadMoved)
          expect(queue.has(number)).toBe(false)
          expect(await h.voice('vera').merge(number, h.head(number), 'queue')).toBe('asked')
          expect([queue.has(number), h.isMerged(number)]).toEqual([true, false])
          // pressed twice
          expect(await h.voice('vera').merge(number, h.head(number), 'queue')).toBe('asked')

          // a page from before the queue still offers "as one commit"
          const late = await open({ 'src/late.ts': 'a\n' })
          expect(await h.voice('vera').merge(late, h.head(late), 'squash')).toBe('asked')
          expect([queue.has(late), h.isMerged(late)]).toEqual([true, false])

          queue.merges(number)
          queue.throwsOut(late)
          expect([h.isMerged(number), h.isMerged(late), queue.has(late)]).toEqual([true, false, false])
          expect(await h.voice('vera').merge(late, h.head(late), 'queue')).toBe('asked')
          expect(queue.has(late)).toBe(true)
          const draft = await errorOf(h.voice('vera').merge(number, h.head(number), 'queue'))
          expect([draft instanceof HostRefused, (draft as Error).message.length > 10]).toEqual([true, true])
        } finally {
          queue.on(false)
        }
        const after = await open({ 'src/after.ts': 'a\n' })
        expect(await h.talk.ways(after)).not.toContain('queue')
        expect(await errorOf(h.voice('vera').merge(after, h.head(after), 'queue'))).toBeInstanceOf(HostRefused)
        expect(h.isMerged(after)).toBe(false)
      })
    }

    if (name === 'GitHub') {
      test('#2305: only the ways that the rules of its branch let through are offered', async () => {
        const number = await open({ 'src/rules.ts': 'a\n' })
        try {
          h.onlyWays!(['squash'])
          expect(await h.talk.ways(number)).toEqual(['squash'])
          const refused = await errorOf(h.voice('vera').merge(number, h.head(number), 'merge'))
          expect([refused instanceof HostRefused, (refused as Error).message]).toEqual([true, expect.stringContaining('merge is not allowed on this branch')])
          // a branch rule of before the sets: no merge commits
          h.onlyWays!([], true)
          expect(await h.talk.ways(number)).toEqual(['squash', 'rebase'])
        } finally {
          h.onlyWays!(null)
        }
        expect(await h.talk.ways(number)).toEqual(['merge', 'squash', 'rebase'])
      })
    }
  })
}

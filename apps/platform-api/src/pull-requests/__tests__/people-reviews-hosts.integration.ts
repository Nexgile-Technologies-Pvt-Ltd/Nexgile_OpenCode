/**
 * PRQ-5: a review of a person, from the page to each of the Git hosts and back: right lines, their name, one message, the decision; a new commit in the middle, a
 * host that gives no answer or says no, an account that ends, a merge. The same tests run on all of them.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { TALKING, talkingHost, type TalkingHost } from '../../../test/helpers/talking.ts'
import { HostAway, type Say } from '../talk/host.ts'
import { peopleReviewsWorld, type PeopleReviewsWorld } from './people-reviews-world.ts'

let x: PeopleReviewsWorld
beforeAll(async () => {
  x = await peopleReviewsWorld()
}, 120_000)
afterAll(() => x?.close(), 60_000)
beforeEach(() => {
  Object.assign(x.state, { around: undefined, identity: 'person', refused: [] })
  // the made-up hosts have the real time, and a test before may have waited for tries of later
  x.w.clock.now = Date.now()
})

const twelve = (over: Record<number, string> = {}) => `${Array.from({ length: 12 }, (_, i) => over[i + 1] ?? `line ${i + 1}`).join('\n')}\n`
const FILES = { 'src/orders.ts': twelve(), 'src/old.ts': 'old one\nold two\n' }
const CHANGED = { 'src/orders.ts': twelve({ 3: 'new 3', 4: 'new 4' }), 'src/old.ts': null, 'src/state.ts': 'one\ntwo\nthree\n' }

/** A change with what moves lines or makes them hard to count: every line of it is there once, so that its words say which one it is. */
function hardToCount() {
  const at = (name: string, from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => `${name} ${from + i}`)
  const text = (lines: string[], end = '\n') => lines.join(end) + end
  const far = at('far', 1, 90)
  const name = at('name', 1, 30)
  const odd = ['odd one', '--- odd two', '+++ odd three', '@@ -1,2 +1,2 @@ odd four', '\todd five', '-odd six', '+odd seven', 'odd „acht“ 🚀', '\\ No newline at end of odd nine', 'odd ten']
  const before: Record<string, string> = {
    'src/far.ts': text(far), 'src/straße/größe 1.ts': text(at('umlaut', 1, 12)), 'src/windows.ts': text(at('crlf', 1, 14), '\r\n'), 'docs/a b#c.md': at('end', 1, 9).join('\n'),
    'src/was.ts': text(name), 'src/gone.ts': text(at('gone', 1, 6)), 'src/odd.ts': text(odd),
  }
  const after: Record<string, string | null> = {
    // three places far from each other, each with another shift
    'src/far.ts': text(['far new a', 'far new b', ...far.slice(0, 39), 'far new c', ...far.slice(42, 79), 'far new d', 'far new e', ...far.slice(79)]),
    'src/straße/größe 1.ts': text([...at('umlaut', 1, 4), 'umlaut neu', ...at('umlaut', 6, 12)]), 'src/windows.ts': text([...at('crlf', 1, 6), 'crlf new', ...at('crlf', 7, 14)], '\r\n'),
    'docs/a b#c.md': [...at('end', 1, 8), 'end new', 'end last'].join('\n'), 'src/was.ts': null, 'src/is.ts': text([...name.slice(0, 12), 'name new', ...name.slice(14)]), 'src/gone.ts': null,
    'src/new.ts': text(at('new file', 1, 7)), 'src/odd.ts': text([odd[0]!, '--- odd new', ...odd.slice(2, 8), '\\ odd newer', odd[9]!]),
  }
  return { before, after }
}

/** Everything that somebody can mark in the difference of a file: each line at each of its sides, and three lines at once where they stand together. */
function everyMark(path: string, patch: string | null): Array<{ path: string; side: 'old' | 'new'; from: number; to: number }> {
  const marks: Array<{ path: string; side: 'old' | 'new'; from: number; to: number }> = []
  const next = { old: 0, new: 0 }
  const together = { old: 0, new: 0 }
  let left = { old: 0, new: 0 }
  for (const line of (patch ?? '').split('\n')) {
    const hunk = left.old + left.new === 0 ? /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line) : null
    if (hunk) {
      Object.assign(next, { old: Number(hunk[1]), new: Number(hunk[3]) })
      Object.assign(together, { old: 0, new: 0 })
      left = { old: Number(hunk[2] ?? 1), new: Number(hunk[4] ?? 1) }
      continue
    }
    for (const side of ['old', 'new'] as const) {
      if (left.old + left.new === 0 || line.startsWith('\\') || line.startsWith(side === 'old' ? '+' : '-')) continue
      const to = next[side]++
      left[side] -= 1
      together[side] += 1
      marks.push({ path, side, from: to, to })
      if (together[side] >= 3) marks.push({ path, side, from: to - 2, to })
    }
  }
  return marks
}

const only = process.env.TALKING_HOST
for (const name of TALKING.filter((n) => !only || n === only)) {
  describe(`a review from the page to ${name}`, () => {
    let host: TalkingHost
    let there: Awaited<ReturnType<PeopleReviewsWorld['at']>>
    beforeAll(async () => {
      host = await talkingHost(name)
      host.git.write('main', FILES)
      there = await x.at(host)
    }, 60_000)
    afterAll(() => host?.stop())
    const opened = async () => {
      const number = await host.open({ branch: `review-${Bun.randomUUIDv7().slice(-8)}`, title: 'Orders have a state', files: CHANGED })
      return { number, vera: x.on(there.id, number), olaf: x.on(there.id, number, x.P.owner) }
    }
    const where = (number: number) => host.standing(number).map((c) => [c.path, c.side, c.text, c.body, c.by])

    test('three comments, an answer, a text and an approval stand there as if written there', async () => {
      const { number, vera, olaf } = await opened()
      await olaf.comment('src/state.ts', 'new', 2, 2, 'Is this right?')
      expect((await olaf.press('comment')).status).toBe(202)
      await x.send()
      const asked = (await vera.talk()).conversations.find((c) => c.path !== null)!
      expect([asked.comments[0]!.author.isMe, asked.place, asked.comments[0]!.body]).toEqual([false, { path: 'src/state.ts', side: 'new', from: 2, to: 2 }, 'Is this right?'])

      await vera.comment('src/orders.ts', 'new', 3, 4, 'Both of these')
      await vera.comment('src/orders.ts', 'old', 4, 4, 'This one went')
      await vera.comment('src/orders.ts', 'new', 7, 7, 'This one stayed')
      await vera.answer(asked.key!, 'It is.')
      await vera.say('Good work.')
      const shown = await vera.review()
      expect([shown.me, shown.drafts.length, shown.sending]).toEqual([{ account: 'linked', login: host.names.vera, own: null, mayApproveOwn: false }, 4, null])
      const pressed = await vera.press('approve')
      expect([pressed.status, pressed.body.sending]).toMatchObject([202, { state: 'sending', decision: 'approve', asMe: true, total: 4, there: 0 }])
      // on its way nothing of it can be changed
      expect((await vera.call('PUT', '/review', { body: 'More', version: shown.version })).body.error.details.reason).toBe('being_sent')
      expect(await x.send()).toBe(1)

      const by = host.names.vera
      expect(where(number)).toEqual(expect.arrayContaining([
        ['src/orders.ts', 'new', 'new 4', 'Both of these', by], ['src/orders.ts', 'old', 'line 4', 'This one went', by], ['src/orders.ts', 'new', 'line 7', 'This one stayed', by], ['src/state.ts', 'new', 'two', 'Is this right?', host.names.olaf],
      ]))
      expect(host.standing(number)).toHaveLength(4)
      expect(host.standing(number).find((c) => c.path === 'src/state.ts')!.answers).toEqual([{ body: 'It is.', by }])
      expect(host.below(number).filter((c) => c.body === 'Good work.')).toEqual([{ body: 'Good work.', by }])
      expect(host.verdict(number, 'vera')).toBe('approved')
      const after = await vera.review()
      expect([after.drafts, after.body, after.sending]).toMatchObject([[], '', { state: 'sent', total: 4, there: 4, problem: null }])
      // the page shows it at once, without what the browser had: Olaf sees it, and Vera sees that it is hers
      const talk = await olaf.talk()
      expect(talk.conversations.filter((c) => c.path === 'src/orders.ts').map((c) => [c.place!.side, c.place!.to, c.comments[0]!.body]).sort()).toEqual([['new', 4, 'Both of these'], ['new', 7, 'This one stayed'], ['old', 4, 'This one went']])
      expect((await vera.talk()).conversations.filter((c) => c.path === 'src/orders.ts').every((c) => c.comments[0]!.author.isMe)).toBe(true)
      expect((await x.audited(there.id)).at(-1)).toEqual(['success', { pr_number: number, decision: 'approve', as_person: true, comments: 4 }])
    }, 60_000)

    test('each of 25 comments stands on the line where it was written, however the change looks', async () => {
      const { before, after } = hardToCount()
      host.git.write('main', { ...FILES, ...before })
      const number = await host.open({ branch: `lines-${Bun.randomUUIDv7().slice(-8)}`, title: 'Hard to count', files: after })
      const vera = x.on(there.id, number)
      const files = (await host.requests.filesToRead(number, 100)).files
      const marked = files.flatMap((file) => everyMark(file.path, file.patch))
      const linesOf = (text: string | null | undefined) => (text ?? '').split(/\r?\n/)
      const previous: Record<string, string> = { 'src/is.ts': 'src/was.ts' }
      // evenly from all, and other ones at each host
      const step = marked.length / 25
      const offset = TALKING.indexOf(name) / TALKING.length
      const chosen = Array.from({ length: 25 }, (_, i) => marked[Math.floor((i + offset) * step)]!)
      expect(new Set(chosen.map((m) => m.path)).size).toBeGreaterThan(5)
      const wordsAt = ({ path, side, to }: { path: string; side: 'old' | 'new'; to: number }) => linesOf(side === 'new' ? after[path] : before[path] ?? before[previous[path] ?? ''])[to - 1]
      for (const [i, { path, side, from, to }] of chosen.entries()) {
        expect(wordsAt({ path, side, to })).toBeTruthy()
        await vera.comment(path, side, from, to, `Case ${i}`)
      }
      expect((await vera.press('comment')).status).toBe(202)
      await x.send()
      expect((await vera.review()).sending).toMatchObject({ state: 'sent', there: 25, problem: null })
      const wanted = chosen.map((mark, i) => [`Case ${i}`, wordsAt(mark)]).sort()
      expect(host.standing(number).map((c) => [c.body, c.text?.replace(/\r$/, '')]).sort()).toEqual(wanted)
      // and the page has them there too: a line that did not change stands in one row for both sides, and GitLab names the new one
      const shown = (await vera.talk()).conversations.filter((c) => c.path !== null)
      expect(shown.map((c) => [c.comments[0]!.body, c.place && wordsAt(c.place)]).sort()).toEqual(wanted)
      host.git.write('main', { ...Object.fromEntries(Object.keys(before).map((path) => [path, null])), ...FILES })
    }, 60_000)

    test('a new commit: comments go with their lines, one whose lines are gone waits for its writer, and nobody approves what they did not read', async () => {
      const { number, vera } = await opened()
      const read = vera.head()
      const [moves, goes] = [await vera.comment('src/orders.ts', 'new', 3, 4, 'Both of these'), await vera.comment('src/state.ts', 'new', 2, 2, 'This one goes')]
      expect((await vera.press('approve')).status).toBe(202)
      await host.driver.push(number, { 'src/orders.ts': `first\nsecond\n${twelve({ 3: 'new 3', 4: 'new 4' })}`, 'src/state.ts': 'one\nanother\nthree\n' }, 'One more')
      await x.send()
      expect(host.standing(number)).toEqual([])
      expect(host.verdict(number, 'vera')).toBeNull()
      const shown = await vera.review()
      expect(shown.sending).toMatchObject({ state: 'stopped', problem: 'head_moved', there: 0 })
      expect(shown.drafts.map((d) => [d.id, d.place, d.isLost])).toEqual([[moves, { path: 'src/orders.ts', side: 'new', from: 5, to: 6 }, false], [goes, null, true]])
      expect(shown.drafts[1]!.marked).toEqual({ path: 'src/state.ts', side: 'new', from: 2, to: 2, head: read })
      const refused = await vera.press('comment')
      expect([refused.status, refused.body.error.details]).toEqual([409, { reason: 'lines_gone', drafts: [goes] }])
      expect((await vera.call('DELETE', `/review/drafts/${goes}`)).status).toBe(204)
      expect((await vera.press('comment')).status).toBe(202)
      await x.send()
      expect(where(number)).toEqual([['src/orders.ts', 'new', 'new 4', 'Both of these', host.names.vera]])
      expect(host.standing(number)[0]!.line).toBe(6)
    }, 60_000)

    test('no answer from the host: it is looked up, and nothing stands there twice', async () => {
      const { number, vera } = await opened()
      await vera.comment('src/orders.ts', 'new', 3, 3, 'First')
      await vera.comment('src/state.ts', 'new', 1, 1, 'Second')
      await vera.say('And a text.')
      // each request that writes arrives, and its answer is lost, once each
      const lost = new Set<string>()
      x.state.around = (say: Say) => async (op, ask) => {
        const said = await say(op, ask)
        const key = `${op} ${JSON.stringify(ask.json ?? '')}`
        if ((ask.method ?? 'GET') === 'GET' || ask.method === 'DELETE' || lost.has(key) || lost.size >= 2) return said
        lost.add(key)
        throw new HostAway('No answer.')
      }
      expect((await vera.press('ask_for_changes')).status).toBe(202)
      expect(await x.send()).toBeGreaterThan(1)
      expect((await vera.review()).sending).toMatchObject({ state: 'sent', there: 2, problem: null })
      expect(where(number).sort()).toEqual([['src/orders.ts', 'new', 'new 3', 'First', host.names.vera], ['src/state.ts', 'new', 'one', 'Second', host.names.vera]])
      expect(host.below(number).filter((c) => c.body === 'And a text.')).toHaveLength(1)
      expect(host.verdict(number, 'vera')).toBe('changes_requested')
      expect(host.drafts(number)).toBe(0)
    }, 60_000)

    test('the host is away the whole time: everything stays, and goes when it is sent again', async () => {
      const { number, vera } = await opened()
      await vera.comment('src/orders.ts', 'new', 3, 3, 'Only one')
      x.state.around = () => async () => {
        throw new HostAway('It is away.')
      }
      expect((await vera.press('comment')).status).toBe(202)
      expect(await x.send()).toBe(3)
      const shown = await vera.review()
      expect([shown.sending, shown.drafts.map((d) => d.body)]).toMatchObject([{ state: 'stopped', problem: 'away', there: 0 }, ['Only one']])
      x.state.around = undefined
      expect((await vera.press('comment')).status).toBe(202)
      await x.send()
      expect(where(number)).toEqual([['src/orders.ts', 'new', 'new 3', 'Only one', host.names.vera]])
      expect((await x.audited(there.id)).slice(-2).map(([outcome, d]) => [outcome, d.problem, d.comments])).toEqual([['failure', 'away', 0], ['success', undefined, 1]])
    }, 60_000)

    test('the third comment is refused: the page says which ones stand there and keeps the rest', async () => {
      const { number, vera } = await opened()
      for (const [n, body] of ['One', 'Two', 'Three', 'Four'].entries()) await vera.comment('src/orders.ts', 'new', n + 3, n + 3, body)
      x.state.around = (say: Say) => async (op, ask) => (JSON.stringify(ask.json ?? '').includes('"Three"') ? { status: 422, headers: new Headers(), body: null, words: 'This one is not allowed.' } : say(op, ask))
      expect((await vera.press('approve')).status).toBe(202)
      await x.send()
      const shown = await vera.review()
      const stands = host.standing(number).map((c) => c.body)
      // a host that takes a review as one piece has nothing of it
      expect(shown.sending).toMatchObject({ state: 'stopped', problem: 'refused', there: stands.length, total: 4 })
      expect(shown.sending!.words).toContain('This one is not allowed.')
      expect([...stands, ...shown.drafts.map((d) => d.body)]).toEqual(['One', 'Two', 'Three', 'Four'])
      if (host.name !== 'GitHub') expect(shown.drafts.filter((d) => d.words !== null).map((d) => d.body)).toEqual(['Three'])
      expect(host.verdict(number, 'vera')).toBeNull()
      expect(host.drafts(number)).toBe(0)
      x.state.around = undefined
      expect((await vera.press('approve')).status).toBe(202)
      await x.send()
      expect(host.standing(number).map((c) => c.body).sort()).toEqual(['Four', 'One', 'Three', 'Two'])
      expect(host.verdict(number, 'vera')).toBe('approved')
    }, 60_000)

    test('without an account our bot writes the comments with the name of the person, and never decides', async () => {
      const { number } = await opened()
      const adam = x.on(there.id, number, x.P.admin)
      await adam.comment('src/orders.ts', 'new', 3, 3, 'From the bot')
      await adam.say('And its text.')
      expect((await adam.review()).me).toMatchObject({ account: 'not_linked', login: null })
      for (const decision of ['approve', 'ask_for_changes', 'comment'] as const) {
        const res = await adam.press(decision, true)
        expect([res.status, res.body.error.details]).toEqual([409, { reason: 'account', needs: 'not_linked' }])
      }
      expect((await adam.press('approve', false)).status).toBe(400)
      expect((await adam.press('comment', false)).status).toBe(202)
      await x.send()
      const [stands] = host.standing(number)
      expect(stands!.body).toMatch(/^\*\*[^\n]+\*\* wrote in Nexgile:\n\nFrom the bot$/)
      expect(stands!.by).not.toBe(host.names.vera)
      expect(host.below(number).filter((c) => c.body.endsWith('And its text.'))).toHaveLength(1)
      expect((await x.audited(there.id)).at(-1)).toEqual(['success', { pr_number: number, decision: 'comment', as_person: false, comments: 1 }])
    }, 60_000)

    test('no answer to our bot either: what it wrote with a name that has signs of Markdown in it is found', async () => {
      const { number } = await opened()
      const adam = x.on(there.id, number, x.P.admin)
      await adam.comment('src/orders.ts', 'new', 3, 3, 'From the bot')
      await adam.say('And its text.')
      const lost = new Set<string>()
      x.state.around = (say: Say) => async (op, ask) => {
        const said = await say(op, ask)
        const key = `${op} ${JSON.stringify(ask.json ?? '')}`
        if ((ask.method ?? 'GET') === 'GET' || ask.method === 'DELETE' || lost.has(key) || lost.size >= 2) return said
        lost.add(key)
        throw new HostAway('No answer.')
      }
      expect((await adam.press('comment', false)).status).toBe(202)
      expect(await x.send()).toBeGreaterThan(1)
      expect((await adam.review()).sending).toMatchObject({ state: 'sent', there: 1, problem: null })
      expect(host.standing(number).map((c) => c.body.split('\n\n')[1])).toEqual(['From the bot'])
      expect(host.below(number).filter((c) => c.body.endsWith('And its text.'))).toHaveLength(1)
    }, 60_000)

    test('the account ends in the middle: nothing is written as somebody else', async () => {
      const { number, vera } = await opened()
      await vera.comment('src/orders.ts', 'new', 3, 3, 'As me')
      expect((await vera.press('approve')).status).toBe(202)
      there.account(x.P.editor).needs = 'not_linked'
      await x.send()
      expect((await vera.review()).sending).toMatchObject({ state: 'stopped', problem: 'account', there: 0 })
      expect((await vera.review()).me.account).toBe('not_linked')
      expect([host.standing(number), host.verdict(number, 'vera')]).toEqual([[], null])
      there.account(x.P.editor).needs = null

      // the host takes the access no more: it is renewed once, and then the person signs in again
      x.state.around = () => async () => ({ status: 401, headers: new Headers(), body: null, words: 'Bad credentials' })
      expect((await vera.press('approve')).status).toBe(202)
      await x.send()
      expect(x.state.refused).toEqual(['renewed'])
      const shown = await vera.review()
      expect([shown.sending!.problem, shown.me.account, shown.drafts.length]).toEqual(['account', 'ended', 1])
      there.account(x.P.editor).needs = null
    }, 60_000)

    test('it is merged once, in the way that was chosen, by the person', async () => {
      const { number, vera } = await opened()
      const { ways } = await vera.talk()
      expect(ways.length).toBeGreaterThan(0)
      const [way] = ways
      const old = await vera.call('POST', '/merge', { head: 'f'.repeat(40), way })
      expect([old.status, old.body.error.details]).toEqual([409, { reason: 'head_moved', head: vera.head() }])
      const both = await Promise.all([vera.call('POST', '/merge', { head: vera.head(), way }), vera.call('POST', '/merge', { head: vera.head(), way })])
      const done = both.filter((r) => r.status === 200)
      expect(done.length).toBeGreaterThan(0)
      expect(host.isMerged(number)).toBe(true)
      expect((await vera.call('POST', '/merge', { head: vera.head(), way })).body).toEqual({ state: 'merged' })
      expect((await x.page(there.id, number)).state).toBe('merged')
      expect((await x.audited(there.id, 'review.merged')).at(-1)).toMatchObject(['success', { pr_number: number, way }])
      expect((await vera.press('approve')).body.error.details).toEqual({ reason: 'closed' })
    }, 60_000)

    test('the host does not merge it, and says why in its words; no answer is looked up', async () => {
      const { number, vera } = await opened()
      const [way] = (await vera.talk()).ways
      x.state.around = (say: Say) => async (op, ask) => ((ask.method ?? 'GET') === 'GET' ? say(op, ask) : { status: 405, headers: new Headers(), body: null, words: 'At least 2 approving reviews are required.' })
      const refused = await vera.call('POST', '/merge', { head: vera.head(), way })
      expect([refused.status, refused.body.error.details.reason, refused.body.error.details.words]).toEqual([409, 'host', 'At least 2 approving reviews are required.'])
      x.state.around = (say: Say) => async (op, ask) => {
        const said = await say(op, ask)
        if ((ask.method ?? 'GET') === 'GET') return said
        throw new HostAway('No answer.')
      }
      const merged = await vera.call('POST', '/merge', { head: vera.head(), way })
      expect([merged.status, merged.body, host.isMerged(number)]).toEqual([200, { state: 'merged' }, true])
    }, 60_000)
  })
}

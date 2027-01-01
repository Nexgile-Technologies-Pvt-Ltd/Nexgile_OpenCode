/** X against its made-up copy: a row of posts that is there once whatever gets lost, signs counted as X counts them, and what X shows to whom (APP-2, #2147). */
import { describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { signsOf } from '@nexgile/agent-connectors/run'
import { DEV_X, xAccount, xSigns, xToken } from '../../../../../../../infra/dev/fake-apps.ts'
import type { JsonObject } from '../../../../contracts/index.ts'
import { madeUpWorld, MINUTE } from './world.ts'

const SECOND = 1_000
const DAY = 24 * 60 * MINUTE
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
const film = (size: number): Buffer => Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypmp42'), Buffer.alloc(Math.max(0, size - 12), 7)])
const files = (all: Record<string, [type: string, bytes: Uint8Array]>) => ({
  files: new Map(Object.entries(all).map(([id, [mediaType, bytes]]) => [id, { id, name: id, mediaType, size: bytes.length, digest: createHash('sha256').update(bytes).digest('hex'), read: () => (async function* () { yield new Uint8Array(bytes) })() }])),
}) as unknown as JsonObject
const LAMP = files({ 'lamp.png': ['image/png', PNG] })

describe('X', () => {
  const world = madeUpWorld({ app: 'x', service: 'x', signIn: { area: { client_id: DEV_X.clientId } }, secretOf: xToken, person: 'mia' })
  const { done, write, call, notRead, notDone, later, state } = world
  const read: (action: string, input: JsonObject, more?: JsonObject & { limit?: number }) => Promise<any> = world.read
  const does = (command: string, input: JsonObject = {}): any => world.apps.do('x', command, input)
  const fault = (input: JsonObject) => world.apps.fault({ service: 'x', ...input } as never)
  const own = (): any[] => state().posts.filter((one: any) => one.by === 'fabrikam')
  const post = (words: string): string => state().posts.find((one: any) => one.text.includes(words)).post
  const newest = (): any => state().posts.at(-1)
  const luna = () => post('Our lamp Luna')
  const una = () => post('My lamp arrived')
  /** What a person sees before saying yes. */
  const shown = async (action: string, input: JsonObject, more: JsonObject = {}): Promise<any> => {
    const outcome: any = await world.connector.shows!(call(action, input, more))
    if (outcome.kind !== 'done') throw new Error(JSON.stringify(outcome))
    return outcome.output
  }

  describe('posts that are there', () => {
    test('found by words, with whole addresses and signs as people read them, and without what was only passed on', async () => {
      const found = await read('find-posts', { words: '#lamps' })
      expect(found.map(({ text }: any) => text)).toEqual(['Lamps for every room #lamps', 'Our lamp Luna can be repaired at home: https://fabrikam.test/luna/repair?from=x&lang=en #lamps'])
      expect(await read('find-posts', { words: '#lamps', withReposts: true })).toHaveLength(3)
      expect((await read('find-posts', { words: 'nobody answers' }))[0]).toMatchObject({ text: '@fabrikam My lamp arrived broken & nobody answers 😡 <3 weeks', name: "Una O'Neill", handle: 'una_oneill', views: 210 })
      for (const from of ['@northwind_lamps', 'https://x.com/Northwind_Lamps?lang=en', 'https://twitter.com/northwind_lamps', xAccount('northwind_lamps')]) expect({ from, found: (await read('find-posts', { words: 'lamps', from })).length }).toEqual({ from, found: 1 })
    })
    test('X searches seven days, so an older beginning is no failure and an older end is told', async () => {
      const at = (days: number) => new Date(world.time.getTime() + days * DAY).toISOString()
      expect(await read('find-posts', { words: '#lamps', since: at(-90) })).toHaveLength(2)
      expect(await read('find-posts', { words: '#lamps', since: at(-4), until: at(0) })).toHaveLength(1)
      await notRead('find-posts', { words: '#lamps', until: at(-8) }, /only in the last seven days/)
      await notRead('find-posts', { words: '#lamps', since: at(1) }, /has not begun/)
      await notRead('find-posts', { words: '#lamps', since: at(-2), until: at(-3) }, /after "until"/)
    })
    test('a search that X would refuse is told before it costs anything', async () => {
      await notRead('find-posts', { words: '#lamps', from: 'Kim Kunde' }, /by its name behind @/)
      await notRead('find-posts', { words: '#lamps', language: 'd-e' }, /two letters/)
    })
    test('of an account: its answers and what it passed on only when somebody wants them', async () => {
      await done('write-post', { text: 'Thank you', answerTo: una() })
      const texts = async (more: JsonObject) => (await read('read-posts-of', more)).map(({ text }: any) => text)
      const [plain, answers, all] = [await texts({}), await texts({ withAnswers: true }), await texts({ withAnswers: true, withReposts: true })]
      expect([plain.includes('Thank you'), answers.includes('Thank you'), answers.length, all.length]).toEqual([false, true, plain.length + 1, all.length])
      expect((await texts({ withReposts: true })).includes('Thank you')).toBeFalse()
    })
    test('a thousand mentions, page after page, once each', async () => {
      await does('post', { text: '@fabrikam Hello', as: 'kim', times: 450 })
      const all = await read('read-mentions', {}, { limit: 1_000 })
      expect([all.length, new Set(all.map((one: any) => one.post)).size]).toEqual([452, 452])
      expect(all.map((one: any) => one.writtenAt)).toEqual(all.map((one: any) => one.writtenAt).toSorted().reverse())
      const { output, more } = await world.answered('read-mentions', {}, { limit: 7 }) as any
      expect([output.length, more]).toEqual([7, true])
    })
    test('one that is deleted, and those of an account that shows them to nobody', async () => {
      await notRead('read-post', { post: '12' }, /no such thing as the post 12, or it was deleted/)
      await notRead('read-post', { post: post('Nobody else reads this') }, /./, 'not_allowed')
      await notRead('read-post', { post: 'the last one' }, /named by its number, such as/)
      await notRead('read-posts-of', { account: '@percy_100' }, /./, 'not_allowed')
      await notRead('read-posts-of', { account: '@victor_views' }, /account is locked over there/)
      await notRead('read-posts-of', { account: '@nobody_there' }, /no such thing as the account @nobody_there/)
      await notRead('read-posts-of', { account: 'Kim Kunde' }, /by its name behind @/)
    })
    test('numbers: clicks only of own posts of the last 30 days, and one that is gone is told as gone', async () => {
      const [ours, theirs, old, gone] = await read('read-numbers-of-post', { posts: [`https://x.com/fabrikam/status/${luna()}`, una(), post('Old news'), '12'] })
      expect(ours).toMatchObject({ isThere: true, views: 1_830, likes: 41, saved: 6, linkClicks: 77, profileClicks: 19, engagements: 143 })
      for (const one of [theirs, old]) expect([one.isThere, one.linkClicks]).toEqual([true, undefined])
      expect(gone).toEqual({ post: '12', isThere: false, link: 'https://x.com/i/status/12' })
      expect((await read('read-numbers-of-post', { last: 1 })).map((one: any) => one.text)).toEqual(['Our lamp Luna can be repaired at home: https://fabrikam.test/luna/repair?from=x&lang=en #lamps'])
      await notRead('read-numbers-of-post', { posts: ['12'], last: 3 }, /either the posts/)
    })
    test('the words of posts leave the record after a day, and their numbers stay', async () => {
      expect((await world.answered('read-mentions', {})).leaves).toEqual({ system: 'X', docs: 'https://docs.x.com/developer-terms/policy', hours: 24, stays: ['post', 'person', 'message', 'list'] })
    })
  })

  describe('a new post', () => {
    const SIGNS = 'Luna & <Sol> are "back" 💡 for 30 €: https://fabrikam.test/luna?a=1&b=2 #lamps „ü“\n\nSee you'

    test('is shown as it will look, with the name of the account and who sees it, and written exactly so', async () => {
      const agreed = await shown('write-post', { text: SIGNS })
      expect(agreed).toMatchObject({ as: { name: 'Fabrikam', handle: '@fabrikam' }, parts: [{ text: SIGNS }], facts: [{ kind: 'seen_by', value: 'Everybody' }] })
      expect(newest().text).not.toBe(SIGNS)
      const { post: made, link } = await done('write-post', { text: SIGNS }, { agreed })
      expect(newest()).toMatchObject({ post: made, by: 'fabrikam', text: SIGNS, who_answers: 'everyone', with_ai: false, is_paid: false, files: [] })
      expect(link).toBe(`https://x.com/i/status/${made}`)
      expect((await read('read-post', { post: link })).text).toBe(SIGNS)
    })
    test('an account that shows its posts to some says so, and the account of the sign-in is the one that writes', async () => {
      world.as('eddie')
      expect(await shown('write-post', { text: 'Hello' })).toMatchObject({ as: { handle: '@eddie_edits' }, facts: [{ kind: 'seen_by', value: 'The people whom the account lets in' }] })
      world.as('adam')
      await done('write-post', { text: 'From help' })
      expect(newest()).toMatchObject({ by: 'fabrikam_help' })
    })
    test('signs are counted as X counts them: 23 for a link, 2 for an emoji or a Chinese sign', async () => {
      const texts = ['', 'abc', 'ü„“–', '中文', '💡', '👨‍👩‍👧‍👦', '🇩🇪🇩🇪', '1️⃣', '👍🏽', 'a https://fabrikam.test/very/long/address/that/goes/on?and=on b', 'https://a.test https://b.test', 'e\u0301', '…', '€', '한국', 'ไทย', 'مرحبا']
      for (const text of texts) expect({ text, signs: signsOf(text) }).toEqual({ text, signs: xSigns(text) })
      expect(['💡', '👨‍👩‍👧‍👦', '中文', 'https://fabrikam.test/a/b/c'].map(signsOf)).toEqual([2, 2, 4, 23])
    })
    test('280 of them, with a link and an emoji at the end, and one more only for an account that pays', async () => {
      const [fits, long] = [280, 281].map((signs) => `${'a'.repeat(signs - 27)} 💡 https://fabrikam.test/a-long-address-that-counts-as-23`)
      await done('write-post', { text: fits! })
      await notDone('write-post', { text: long! }, /has 281 signs as X counts them, and @fabrikam can write 280/)
      await notDone('write-post', { text: 'ok', row: ['fine', long!] }, /Post 3 of the row has 281/)
      world.as('adam')
      await done('write-post', { text: long! })
      expect(newest().text).toBe(long!)
    })
    test('a picture with the words for people who cannot see it, and without them the person is told', async () => {
      const input = { text: 'Look', pictures: ['lamp.png'], pictureTexts: ['A lamp on a table'] }
      const agreed = await shown('write-post', input, LAMP)
      expect(agreed.parts).toMatchObject([{ text: 'Look', files: ['lamp.png'], described: ['A lamp on a table'] }])
      // nobody has said yes, so X has nothing of ours
      expect(state().files).toEqual([])
      await done('write-post', input, { ...LAMP, agreed })
      expect(newest().files).toMatchObject([{ shows: 'A lamp on a table' }])
      expect(state().files.map(({ bytes }: any) => bytes)).toEqual([PNG.length])
      expect((await read('read-post', { post: newest().post })).pictures).toMatchObject([{ kind: 'picture', shows: 'A lamp on a table' }])
      expect((await shown('write-post', { text: 'Look', pictures: ['lamp.png'] }, LAMP)).parts).toMatchObject([{ described: [null] }])
    })
    test('what does not go together is told before anything is sent', async () => {
      const both = files({ 'lamp.png': ['image/png', PNG], 'film.mp4': ['video/mp4', film(40)], 'plan.pdf': ['application/pdf', Buffer.from('%PDF-1.7')], 'big.png': ['image/png', Buffer.concat([PNG, Buffer.alloc(5_000_001)])] })
      for (const [more, words] of [
        [{ pictures: ['lamp.png'], video: 'film.mp4' }, /pictures or a video/], [{ pictures: ['plan.pdf'] }, /JPG, PNG, GIF or WEBP/], [{ video: 'lamp.png' }, /MP4 or MOV/], [{ pictures: ['big.png'] }, /more than 5 MB/],
        [{ pictureTexts: ['x'] }, /more texts than there are pictures/], [{ quotes: luna(), pictures: ['lamp.png'] }, /another post or pictures/], [{ row: ['No'] }, /same text/], [{ answerTo: 'that one' }, /named by its number, such as/], [{ quotes: '12' }, /no such thing as the post 12/],
      ] as const) await notDone('write-post', { text: 'No', ...more } as JsonObject, words, 'bad_input', both)
      // the first one is good, and yet it does not go out alone
      await notDone('write-post', { text: 'No', pictures: ['lamp.png', 'big.png'] }, /^"big.png" has more than 5 MB/, 'bad_input', both)
    })
    test('an answer shows the way to what it answers, and stands below it', async () => {
      const agreed = await shown('write-post', { text: 'We are sorry', answerTo: `https://x.com/una_oneill/status/${una()}` })
      // what a person said yes to stays for years, and the words of somebody else may not
      expect(JSON.stringify(agreed)).not.toContain('arrived broken')
      expect(agreed.parts).toMatchObject([{ text: 'We are sorry' }])
      expect(agreed.facts).toContainEqual({ kind: 'stands_in', value: `https://x.com/una_oneill/status/${una()}` })
      await done('write-post', { text: 'We are sorry', answerTo: una() }, { agreed })
      const quoting = await shown('write-post', { text: 'Look at this', quotes: una() })
      expect(quoting.parts).toMatchObject([{ text: 'Look at this' }, { title: 'This post stands below it', text: `https://x.com/una_oneill/status/${una()}` }])
      // the own words are the company's
      expect((await shown('write-post', { text: 'And one more thing', answerTo: luna() })).parts[0]).toMatchObject({ title: 'It answers this post', text: expect.stringMatching(/^@fabrikam: Our lamp Luna/) })
      expect(newest()).toMatchObject({ text: 'We are sorry', answers: una() })
      // X lets a program answer only those who have named the account
      await notDone('write-post', { text: 'Buy ours', answerTo: post('Lamps for every room') }, /not been mentioned[^]*engaged by the author of the post you are replying to\."$/, 'server_refused')
    })
    test('the same text again is refused by X itself', async () => {
      await done('write-post', { text: 'Once' })
      await notDone('write-post', { text: 'Once' }, /duplicate/, 'server_refused')
      later(DAY + MINUTE)
      await done('write-post', { text: 'Once' })
    })
    test('an account that X has closed, one without the right, and a company without credits', async () => {
      world.as('victor')
      await notDone('write-post', { text: 'x' }, /suspended/, 'server_refused')
      world.as('mia')
      await does('credits', { left: 0 })
      await notDone('write-post', { text: 'x' }, /credits/, 'server_refused')
    })
  })

  describe('a post that gets lost', () => {
    const ROW = { text: 'How to change the bulb', row: ['1. Take the plug out.', '2. Turn it to the left.', '3. Done!'] }
    const texts = (all = own()): string[] => all.map(({ text }: any) => text)

    for (const forgets of [false, true]) {
      describe(forgets ? 'when X does not look at the key' : 'when X knows the key', () => {
        for (const which of [1, 2, 4]) test(`post ${which} of a row of four: the second try goes on, and each is there once, below the one before`, async () => {
          if (forgets) await does('forgets_keys', { on: true })
          const before = own().length
          fault({ fault: 'lost_answer', method: 'POST', path: '/2/tweets', says: [ROW.text, ...ROW.row][which - 1]! })
          const wants = call('write-post', ROW)
          let outcome = await world.connector.write(wants)
          for (let count = 0; outcome.kind !== 'done' && count < 5; count++) {
            later(40 * SECOND)
            outcome = await world.connector.write(wants)
          }
          expect(outcome.kind).toBe('done')
          const row = own().slice(before)
          expect(texts(row)).toEqual([ROW.text, ...ROW.row])
          expect(row.map(({ answers }: any) => answers)).toEqual([null, ...row.slice(0, 3).map(({ post: id }: any) => id)])
          expect((outcome as any).output.row).toEqual(row.map(({ post: id }: any) => id))
        })
      })
    }
    test('while the list of own posts is behind, nobody guesses: it waits, and looks again', async () => {
      await does('forgets_keys', { on: true })
      await does('lists_are_behind', { seconds: 20 })
      fault({ fault: 'lost_answer', method: 'POST', path: '/2/tweets' })
      const wants = call('write-post', { text: 'Only once' })
      expect((await world.connector.write(wants)).kind).not.toBe('done')
      expect(await world.connector.write(wants)).toMatchObject({ message: expect.stringContaining('may not know a new one yet') })
      expect(texts().filter((text) => text === 'Only once')).toHaveLength(1)
      later(31 * SECOND)
      expect((await world.connector.write(wants)).kind).toBe('done')
      expect(texts().filter((text) => text === 'Only once')).toHaveLength(1)
    })
    test('one that never arrived is written with the next try', async () => {
      fault({ fault: 'error_500', method: 'POST', path: '/2/tweets' })
      const wants = call('write-post', { text: 'Late' })
      expect((await world.connector.write(wants)).kind).not.toBe('done')
      later(MINUTE)
      expect((await world.connector.write(wants)).kind).toBe('done')
      expect(texts().filter((text) => text === 'Late')).toHaveLength(1)
    })
    test('a plan that may write and not read: the post is written, and after a lost answer a person has to look', async () => {
      await does('only_writes', { on: true })
      const input = { text: 'We are sorry', answerTo: una() }
      expect((await shown('write-post', input)).facts).toContainEqual({ kind: 'stands_in', value: `https://x.com/i/status/${una()}` })
      await done('write-post', input)
      await notRead('read-mentions', {}, /./, 'server_refused')
      fault({ fault: 'lost_answer', method: 'POST', path: '/2/tweets' })
      const wants = call('write-post', { text: 'Second' })
      await world.connector.write(wants)
      later(MINUTE)
      const second: any = await world.connector.write(wants)
      expect(second.kind).not.toBe('done')
      expect(texts().filter((text) => text === 'Second')).toHaveLength(1)
    })
  })

  describe('a video', () => {
    const SIZE = 9_000_000
    const FILM = files({ 'film.mp4': ['video/mp4', film(SIZE)] })

    test('goes in parts, and a break in the middle goes on where it was', async () => {
      fault({ fault: 'error_500', method: 'POST', path: '/append', says: '"segment_index":2', times: 9 })
      const wants = call('write-post', { text: 'See it work', video: 'film.mp4' }, FILM)
      expect((await world.connector.write(wants)).kind).not.toBe('done')
      expect(state().files).toMatchObject([{ bytes: null, parts: 2, total: SIZE }])
      world.apps.clearFaults()
      expect((await world.connector.write(wants)).kind).toBe('done')
      expect(state().files).toMatchObject([{ bytes: SIZE, total: SIZE }])
      expect(newest()).toMatchObject({ text: 'See it work', files: [{ kind: 'video', bytes: SIZE }] })
    }, 30_000)
    test('on which X works for long: nothing is posted before it is ready', async () => {
      await does('works_on_videos_for', { seconds: 60 })
      const count = own().length
      const wants = call('write-post', { text: 'See it work', video: 'film.mp4' }, FILM)
      expect(await world.connector.write(wants)).toMatchObject({ kind: 'not_sent', message: expect.stringContaining('still working on the video') })
      expect(own()).toHaveLength(count)
      later(2 * MINUTE)
      expect((await world.connector.write(wants)).kind).toBe('done')
      expect([own().length, state().files.length]).toEqual([count + 1, 1])
    }, 60_000)
    test('that X cannot read: it says so, and there is no post without it', async () => {
      const count = own().length
      const outcome: any = await write('write-post', { text: 'See it work', video: 'odd.mp4' }, files({ 'odd.mp4': ['video/mp4', Buffer.from('this is no film at all')] }))
      expect([outcome.kind, outcome.message]).toEqual(['refused', expect.stringContaining('X cannot read this video, so nothing was posted')])
      expect(own()).toHaveLength(count)
    })
  })

  describe('taking a post away', () => {
    test('the person sees which one goes, and only an own one does', async () => {
      const wants = { post: `https://x.com/fabrikam/status/${luna()}` }
      const agreed = await shown('delete-post', wants)
      expect(agreed).toMatchObject({ as: { handle: '@fabrikam' }, parts: [{ text: expect.stringMatching(/^Our lamp Luna/) }], facts: [{ kind: 'stands_in' }] })
      await done('delete-post', wants, { agreed })
      expect(own().some((one: any) => one.text.startsWith('Our lamp Luna'))).toBeFalse()
      await notDone('delete-post', { post: una() }, /not one of @fabrikam/)
      await notDone('delete-post', { post: '12' }, /no such thing/)
    })
    test('a whole row goes when the step before is taken back, the last one first, and a break in the middle leaves a row', async () => {
      const { post: made, row } = await done('write-post', { text: 'One', row: ['Two', 'Three'] })
      const agreed = await shown('delete-post', { post: made, row })
      expect(agreed.parts).toMatchObject([{ title: '1 of 3', text: 'One' }, { title: '2 of 3', text: 'Two' }, { title: '3 of 3', text: 'Three' }])
      fault({ fault: 'error_500', method: 'DELETE', path: row[1], times: 9 })
      const wants = call('delete-post', { post: made, row }, { agreed })
      expect((await world.connector.write(wants)).kind).not.toBe('done')
      expect(own().slice(-2).map((one: any) => one.text)).toEqual(['One', 'Two'])
      world.apps.clearFaults()
      expect(await world.connector.write(wants)).toMatchObject({ kind: 'done', output: { post: made, row } })
      expect(own().some((one: any) => [made, ...row].includes(one.post))).toBeFalse()
    })
    test('a lost answer, and the second try finds it gone', async () => {
      const wants = call('delete-post', { post: luna() })
      fault({ fault: 'lost_answer', method: 'DELETE' })
      expect((await world.connector.write(wants)).kind).toBe('done')
      expect((await world.connector.write(wants)).kind).toBe('done')
    })
  })

  describe('messages', () => {
    test('of the last 30 days, with who wrote them, and those with one person', async () => {
      await does('message', { text: 'Is it <there> & ready?', as: 'una' })
      expect((await read('read-messages', {})).map(({ text, handle, isOurs }: any) => [text, handle, isOurs])).toEqual([['Is it <there> & ready?', 'una_oneill', false], ['Hello, where is my order?', 'kim_kunde', false]])
      expect(await read('read-messages', { with: '@kim_kunde' })).toHaveLength(1)
      expect(await read('read-messages', { with: '@northwind_lamps' })).toEqual([])
      // from this moment on
      expect((await read('read-messages', { since: world.time.toISOString() })).map(({ handle }: any) => handle)).toEqual(['una_oneill'])
    })
    test('a new one names whoever gets it, and goes once when its answer is lost', async () => {
      const input = { to: '@Kim_Kunde', text: 'It left & is <on> its way' }
      expect(await shown('write-message', input)).toMatchObject({ as: { handle: '@fabrikam' }, parts: [{ to: 'Kim Kunde, @kim_kunde', text: input.text }], people: 1 })
      const { found, again } = await world.lost('write-message', input, { method: 'POST' })
      const sent = () => state().messages.filter((one: any) => one.text === input.text)
      expect(sent()).toMatchObject([{ from: 'fabrikam', to: 'kim_kunde' }])
      expect(found).toMatchObject({ kind: 'found', output: { message: sent()[0].message } })
      later(3 * MINUTE)
      expect(await again()).toMatchObject({ kind: 'found', times: 1 })
    })
    test('one that never arrived is not there, once the list cannot be behind any more', async () => {
      await done('write-message', { to: '@kim_kunde', text: 'Good morning' })
      later(DAY)
      fault({ fault: 'error_500', method: 'POST' })
      const wants = call('write-message', { to: '@kim_kunde', text: 'Good morning' })
      expect((await world.connector.write(wants)).kind).toBe('not_known')
      // its list could be behind, so nobody says yet that it is not there
      expect((await world.connector.findWrite!(wants))?.kind).toBe('not_known')
      later(3 * MINUTE)
      expect(await world.connector.findWrite!(wants)).toEqual({ kind: 'not_found' })
    })
    test('to somebody who takes none, who has blocked the account, who is not there, and to itself', async () => {
      await notDone('write-message', { to: '@una_oneill', text: 'x' }, /does not accept/, 'server_refused')
      await notDone('write-message', { to: '@percy_100', text: 'x' }, /blocked/, 'server_refused')
      await notDone('write-message', { to: '@nobody_there', text: 'x' }, /no such thing/)
      await notDone('write-message', { to: '@fabrikam', text: 'x' }, /account of the connection itself/)
    })
  })

  describe('accounts and lists', () => {
    test('by the name behind @, by the address, and by words: two people with one name stay two', async () => {
      for (const person of ['@northwind_lamps', 'https://x.com/northwind_lamps/with_replies', xAccount('northwind_lamps')]) expect(await read('find-person', { person })).toMatchObject([{ handle: 'northwind_lamps', about: 'Lamps & more <3', checked: 'company', followers: 18_400, website: 'https://northwind.test/' }])
      const two = await read('find-person', { person: 'Kim Kunde' })
      expect([two.map((one: any) => one.handle), new Set(two.map((one: any) => one.person)).size]).toEqual([['kim_kunde', 'kimkunde2'], 2])
      expect(await read('find-person', { person: '@nobody_there' })).toEqual([])
      await notRead('find-person', { person: '?!' }, /by letters and digits/)
    })
    test('who is on a list, somebody comes on it once, and leaves it again', async () => {
      const lists = await read('read-lists', {})
      expect(lists.map((one: any) => [one.listName, one.isPrivate, one.members])).toEqual([['Press', false, 1], ['Customers to look after', true, 2]])
      const { list } = lists[0]
      const input = { list: `https://x.com/i/lists/${list}`, person: '@kim_kunde' }
      expect(await shown('add-to-list', input)).toMatchObject({ as: { handle: '@fabrikam' } })
      for (let count = 0; count < 2; count++) await done('add-to-list', input)
      expect((await read('read-lists', { list })).map((one: any) => one.handle)).toEqual(['northwind_lamps', 'kim_kunde'])
      await done('remove-from-list', { list, person: '@kim_kunde' })
      expect((await read('read-lists', { list })).map((one: any) => one.handle)).toEqual(['northwind_lamps'])
      const theirs = state().lists.find((one: any) => one.by === 'northwind_lamps' && !one.is_private).list
      await notDone('add-to-list', { list: theirs, person: '@kim_kunde' }, /"Lamps" is not one of @fabrikam/)
      await notDone('add-to-list', { list: 'Press', person: '@kim_kunde' }, /named by its number/)
      await notDone('add-to-list', { list, person: '@percy_100' }, /aren't allowed to add/, 'not_allowed')
      await does('lists_take_nobody', { on: true })
      const outcome: any = await write('add-to-list', input)
      expect([outcome.kind, outcome.message]).toEqual(['refused', expect.stringContaining('X has not put the account on the list')])
    })
  })

  describe('a new mention starts work', () => {
    test('once each, only with the wanted words, and never an own answer', async () => {
      await does('post', { text: '@fabrikam My lamp is broken', as: 'kim' })
      later(MINUTE)
      await does('post', { text: '@fabrikam Thank you', as: 'una' })
      await done('write-post', { text: '@fabrikam is our name' })
      later(MINUTE)
      expect((await world.entries('mention-came')).map((one) => one.handle)).toEqual(['kim_kunde', 'una_oneill'])
      expect((await world.entries('mention-came', { words: 'LAMP' })).map((one) => one.text)).toEqual(['@fabrikam My lamp is broken'])
      later(20 * MINUTE)
      expect(await world.entries('mention-came')).toEqual([])
    })
  })

  test('the sign-in that is over is renewed or told, and one company never sees the other', async () => {
    world.as('grace')
    expect((await read('read-posts-of', {})).map((one: any) => one.handle)).toEqual([])
    expect(await read('read-messages', {})).toEqual([])
    await notDone('delete-post', { post: luna() }, /not one of @globex_test/)
    expect(await write('write-post', { text: 'From Globex' })).toMatchObject({ kind: 'done' })
    expect(newest()).toMatchObject({ by: 'globex_test' })
  })
})

/** Instagram against its made-up copy: a post that is there once whatever gets lost, pictures that it gets from an address, and answers inside the allowed time (APP-2, #2147). */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { DEV_INSTAGRAM, instagramPerson, instagramToken, jpegOf } from '../../../../../../../infra/dev/fake-apps.ts'
import type { JsonObject } from '../../../../contracts/index.ts'
import { madeUpWorld, MINUTE } from './world.ts'

const SECOND = 1_000
const [HOUR, DAY] = [60 * MINUTE, 24 * 60 * MINUTE]
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypmp42'), Buffer.alloc(400, 7)])
const KIND: Record<string, string> = { jpg: 'image/jpeg', png: 'image/png', mp4: 'video/mp4', pdf: 'application/pdf' }
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')

describe('Instagram', () => {
  const world = madeUpWorld({ app: 'instagram', service: 'instagram', signIn: { area: { client_id: DEV_INSTAGRAM.clientId } }, secretOf: instagramToken, person: 'mia' })
  const { done, call, notRead, notDone, later, state } = world
  const read: (action: string, input: JsonObject, more?: JsonObject & { limit?: number }) => Promise<any> = world.read
  const does = (command: string, input: JsonObject = {}): any => world.apps.do('instagram', command, input)
  const fault = (input: JsonObject) => world.apps.fault({ service: 'instagram', ...input } as never)
  const own = (): any[] => state().posts.filter((one: any) => one.by === 'fabrikam_lamps')
  const newest = (): any => state().posts.at(-1)
  const post = (words: string): any => state().posts.find((one: any) => one.text.startsWith(words))
  const comment = (words: string): any => state().comments.find((one: any) => one.text.includes(words))
  const [kim, una] = ['kim_kunde', 'una_oneill'].map((name) => instagramPerson('fabrikam_lamps', name)) as [string, string]
  const shown = async (action: string, input: JsonObject, more: JsonObject = {}): Promise<any> => {
    const outcome: any = await world.connector.shows!(call(action, input, more))
    if (outcome.kind !== 'done') throw new Error(JSON.stringify(outcome))
    return outcome.output
  }
  /** Until it is done, as the steps of a run do. */
  const untilDone = async (wants: ReturnType<typeof call>, most = 6): Promise<any> => {
    for (let count = 0; ; count++) {
      const outcome: any = await world.connector.write(wants)
      if (outcome.kind === 'done' || count === most) return outcome
      later(40 * SECOND)
    }
  }

  // what stands in for the Runtime, which gives an address for each file
  const kept = new Map<string, Uint8Array>()
  let store: ReturnType<typeof Bun.serve>
  let fetched: string[] = []
  beforeAll(() => { store = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: ({ url }) => { const name = new URL(url).pathname.slice(1); fetched.push(name); return kept.has(name) ? new Response(new Uint8Array(kept.get(name)!)) : new Response(null, { status: 404 }) } }) })
  afterAll(() => void store.stop(true))
  const files = (all: Record<string, Uint8Array>, { hasLinks = true } = {}): JsonObject => {
    fetched = []
    return { files: new Map(Object.entries(all).map(([id, bytes]) => {
      kept.set(id, bytes)
      return [id, { id, name: id, mediaType: KIND[id.split('.').at(-1)!], size: bytes.length, digest: createHash('sha256').update(bytes).digest('hex'), read: () => (async function* () { yield new Uint8Array(bytes) })(), ...(hasLinks && { link: `http://127.0.0.1:${store.port}/${id}` }) }]
    })) } as unknown as JsonObject
  }
  const lamp = () => files({ 'lamp.jpg': jpegOf(1_080, 1_350) })

  describe('the account and its posts', () => {
    test('with how many posts are left today, and as an account of a person alone it is told why nothing goes', async () => {
      expect(await read('read-account', {})).toMatchObject({ handle: 'fabrikam_lamps', about: 'Lamps that are repaired and not thrown away 💡', kind: 'business', followers: 8_412, postsLeft: 100 })
      await does('flat_answers', { on: true })
      expect(await read('read-account', {})).toMatchObject({ handle: 'fabrikam_lamps' })
      world.as('eddie')
      await notRead('read-account', {}, /not a professional account/, 'server_refused')
    })
    test('two accounts of one company are two connections, and nobody sees those of another company', async () => {
      const ofMia = (await read('list-posts', {})).map((one: any) => one.text)
      world.as('adam')
      expect((await read('list-posts', {})).map((one: any) => one.text)).toEqual(['We are here from Monday to Friday.'])
      await notRead('read-post', { post: post('Our lamp Luna').post }, /does not exist/, 'not_found')
      world.as('grace')
      expect(await read('list-posts', {})).toMatchObject([{ text: 'Nobody at Fabrikam reads this in our name' }])
      expect(ofMia).toHaveLength(4)
    })
    test('found by words and time, by number and by each form of address', async () => {
      const { post: luna, link } = post('Our lamp Luna')
      expect(await read('list-posts', { words: '#LAMPS' })).toHaveLength(2)
      expect(await read('list-posts', { since: new Date(world.time.getTime() - 4 * DAY).toISOString(), until: new Date(world.time.getTime() - 2.5 * DAY).toISOString() })).toMatchObject([{ kind: 'pictures' }])
      const code = link.split('/').at(-2)
      for (const one of [luna, link, link.replace(/\/$/, ''), `instagram.com/p/${code}`, `https://www.instagram.com/fabrikam_lamps/p/${code}/?img_index=1`]) expect((await read('read-post', { post: one })).post).toBe(luna)
      await notRead('read-post', { post: 'the last one' }, /named by its number, such as/)
      await notRead('read-post', { post: 'https://www.instagram.com/p/AAAAAAAAAAA/' }, /only posts of the own account/)
      await notRead('list-posts', { since: '2027-03-02T00:00:00Z', until: '2027-03-01T00:00:00Z' }, /after "until"/)
    })
    test('a picture that nobody has described says so by having no words', async () => {
      expect((await read('read-post', { post: post('Our lamp Luna').post })).parts).toEqual([{ kind: 'picture', shows: 'A hand turns the bulb of a round lamp' }])
      expect((await read('read-post', { post: post('Sol, in').post })).parts).toEqual([{ kind: 'picture' }, { kind: 'picture' }, { kind: 'picture' }])
    })
    test('a thousand posts, once each', async () => {
      await does('post', { text: 'News', times: 1_000 })
      const all = await read('list-posts', {}, { limit: 1_000 })
      expect([all.length, new Set(all.map((one: any) => one.post)).size]).toEqual([1_000, 1_000])
    }, 20_000)
    test('what people wrote leaves the record after 30 days, and numbers stay', async () => {
      expect((await world.answered('read-comments', {})).leaves).toMatchObject({ system: 'Instagram', hours: 720, stays: ['post', 'comment', 'message', 'person', 'talk'] })
    })
  })

  describe('a new post', () => {
    const TEXT = 'Luna & <Sol> are "back" 💡 for 30 €\n\n#lamps @northwind_lamps „ü“'
    test('is shown as it will look, with the account in whose name it goes out, and written exactly so', async () => {
      const input = { text: TEXT, pictures: ['lamp.jpg'], pictureTexts: ['A lamp on a table'] }
      const agreed = await shown('write-post', input, lamp())
      expect(agreed).toMatchObject({ as: { name: 'Fabrikam', handle: '@fabrikam_lamps' }, parts: [{ text: TEXT, files: ['lamp.jpg'], described: ['A lamp on a table'] }], facts: [{ kind: 'seen_by', value: 'Everybody' }] })
      // nobody has said yes, so Instagram has nothing, and has not asked for the file either
      expect([state().containers, fetched]).toEqual([[], []])
      const { post: made, link } = await done('write-post', input, { ...lamp(), agreed })
      expect(newest()).toMatchObject({ post: made, link, by: 'fabrikam_lamps', text: TEXT, kind: 'IMAGE', with_ai: false, files: [{ shows: 'A lamp on a table' }] })
      expect(fetched).toEqual(['lamp.jpg'])
    })
    test('without words for a picture, the person is told before the yes, for each one', async () => {
      const two = files({ 'a.jpg': jpegOf(1_080, 1_080), 'b.jpg': jpegOf(1_080, 1_080) })
      expect((await shown('write-post', { pictures: ['a.jpg', 'b.jpg'], pictureTexts: ['A lamp'] }, two)).parts).toMatchObject([{ described: ['A lamp', null] }])
      expect((await shown('write-post', { pictures: ['a.jpg'] }, two)).parts).toMatchObject([{ described: [null] }])
    })
    test('a row of ten pictures keeps its order and the words of each', async () => {
      const names = Array.from({ length: 10 }, (_, index) => `p${index}.jpg`)
      await done('write-post', { text: 'Ten', pictures: names, pictureTexts: names.map((name) => `Picture ${name}`), madeWithAi: true }, files(Object.fromEntries(names.map((name) => [name, jpegOf(1_080, 1_080)]))))
      expect(newest()).toMatchObject({ kind: 'CAROUSEL_ALBUM', with_ai: true, files: names.map((name) => ({ shows: `Picture ${name}` })) })
      expect(fetched).toEqual(names)
    })
    test('what Instagram would refuse is told before anybody is asked, and nothing is sent', async () => {
      const all = files({ 'lamp.jpg': jpegOf(1_080, 1_350), 'wide.jpg': jpegOf(2_000, 1_000), 'high.jpg': jpegOf(1_080, 1_920), 'big.jpg': jpegOf(1_080, 1_080, 8 * 1024 * 1024 + 1), 'lamp.png': PNG, 'odd.jpg': Buffer.from('no picture'), 'plan.pdf': Buffer.from('%PDF-1.7'), 'film.mp4': MP4 })
      for (const [input, words] of [
        [{ text: 'Only words' }, /no post of a text alone/], [{ pictures: ['lamp.jpg'], video: 'film.mp4' }, /not both/], [{ pictures: ['lamp.png'] }, /as JPG, and "lamp.png"/], [{ pictures: ['odd.jpg'] }, /no JPG that can be read/],
        [{ pictures: ['lamp.jpg', 'wide.jpg'] }, /"wide.jpg" is 2000 by 1000[^]*cut it/], [{ pictures: ['high.jpg'] }, /4 to 5/], [{ pictures: ['big.jpg'] }, /more than 8 MB/], [{ video: 'plan.pdf' }, /MP4 or MOV/], [{ video: 'film.mp4', cover: 'lamp.png' }, /as JPG/],
        [{ pictures: ['lamp.jpg'], pictureTexts: ['a', 'b'] }, /more texts than/], [{ pictures: ['lamp.jpg'], onlyReels: true }, /belong to a video/], [{ pictures: ['lamp.jpg'], text: '#a '.repeat(31) }, /31 hashtags/], [{ pictures: ['lamp.jpg'], text: '@ab '.repeat(21) }, /21 accounts/],
        [{ pictures: ['lamp.jpg'], text: '💡'.repeat(1_101) }, /2202 signs, and Instagram takes 2200/],
      ] as const) await notDone('write-post', input as unknown as JsonObject, words, 'bad_input', all)
      expect(fetched).toEqual([])
    })
    test('without an address for the file nothing goes, and the area hears what is missing', async () => {
      await notDone('write-post', { pictures: ['lamp.jpg'] }, /Nobody has made an address for "lamp.jpg"/, 'bad_input', files({ 'lamp.jpg': jpegOf(1_080, 1_350) }, { hasLinks: false }))
    })
    describe('an address that Instagram cannot open', () => {
      const away = () => { const files = lamp(); const bytes = kept.get('lamp.jpg')!; kept.delete('lamp.jpg'); return { files, back: () => kept.set('lamp.jpg', bytes) } }
      test('for a moment, while the Runtime starts again: nothing is lost, and the post goes once', async () => {
        const { files, back } = away()
        const wants = call('write-post', { text: 'After a moment', pictures: ['lamp.jpg'] }, files)
        for (let count = 0; count < 2; count++) {
          expect(await world.connector.write(wants)).toMatchObject({ kind: 'not_sent', code: 'too_many_calls', message: expect.stringMatching(/nothing went out yet\. It could not fetch it from the address of this Runtime/) })
          later(30 * SECOND)
        }
        back()
        expect((await untilDone(wants)).kind).toBe('done')
        expect(own().filter((one) => one.text === 'After a moment')).toHaveLength(1)
      })
      test('for good: after three minutes somebody hears what has to be looked at', async () => {
        const wants = call('write-post', { pictures: ['lamp.jpg'] }, away().files)
        expect((await world.connector.write(wants)).kind).toBe('not_sent')
        later(3 * MINUTE)
        const outcome: any = await world.connector.write(wants)
        expect([outcome.kind, outcome.message]).toEqual(['refused', expect.stringMatching(/nothing went out\. It could not fetch it from the address of this Runtime, which everybody has to reach/)])
        expect(own()).toHaveLength(4)
      })
      test('for the picture of a message it is the same', async () => {
        const { files, back } = away()
        const wants = call('answer-message', { person: kim, picture: 'lamp.jpg' }, files)
        expect((await world.connector.write(wants)).kind).toBe('not_sent')
        back()
        later(10 * SECOND)
        expect((await world.connector.write(wants)).kind).toBe('done')
        expect(state().messages.filter((one: any) => one.is_ours && one.files === 1)).toHaveLength(1)
        const gone = call('answer-message', { person: kim, picture: 'lamp.jpg' }, away().files)
        expect((await world.connector.write(gone)).kind).toBe('not_sent')
        later(3 * MINUTE)
        expect(await world.connector.write(gone)).toMatchObject({ kind: 'refused', message: expect.stringContaining('which everybody has to reach') })
      })
    })
    test('no more posts today: only posts rest until the next day', async () => {
      await does('posts_left', { left: 0 })
      expect(await world.connector.write(call('write-post', { pictures: ['lamp.jpg'] }, lamp()))).toMatchObject({ code: 'day_used_up' })
      expect(await read('read-comments', {})).not.toEqual([])
    })
    test('an account that Instagram holds back', async () => {
      await does('restrict', { account: 'mia' })
      await notDone('write-post', { pictures: ['lamp.jpg'] }, /restricted/, 'server_refused', lamp())
    })
  })

  describe('a post that gets lost', () => {
    const once = (text: string) => own().filter((one) => one.text === text)
    for (const which of ['media', 'media_publish'] as const) test(`the answer to "${which}" is lost: the next try goes on, and the post is there once`, async () => {
      fault({ fault: 'lost_answer', method: 'POST', path: `/${which}`, times: 1 })
      const outcome = await untilDone(call('write-post', { text: 'Only once', pictures: ['lamp.jpg'] }, lamp()))
      expect(outcome).toMatchObject({ kind: 'done', output: { post: once('Only once')[0].post } })
      expect(once('Only once')).toHaveLength(1)
    })
    test('a break in the middle of a row makes no picture twice', async () => {
      const names = ['a.jpg', 'b.jpg', 'c.jpg']
      fault({ fault: 'error_500', method: 'POST', path: '/media', says: 'c.jpg', times: 9 })
      const wants = call('write-post', { text: 'Row', pictures: names }, files(Object.fromEntries(names.map((name) => [name, jpegOf(1_080, 1_080)]))))
      expect((await world.connector.write(wants)).kind).not.toBe('done')
      expect([state().containers.length, once('Row').length]).toEqual([2, 0])
      world.apps.clearFaults()
      expect((await untilDone(wants)).kind).toBe('done')
      expect([state().containers.length, once('Row').length]).toEqual([4, 1])
    })
    test('while its list is behind, nobody guesses', async () => {
      await does('lists_are_behind', { seconds: 60 })
      fault({ fault: 'lost_answer', method: 'POST', path: '/media_publish', times: 1 })
      const wants = call('write-post', { text: 'Only once', pictures: ['lamp.jpg'] }, lamp())
      expect((await world.connector.write(wants)).kind).not.toBe('done')
      expect(await world.connector.write(wants)).toMatchObject({ message: expect.stringContaining('does not have it in its list yet') })
      later(61 * SECOND)
      expect((await world.connector.write(wants)).kind).toBe('done')
      expect(once('Only once')).toHaveLength(1)
    })
    test('a post with the same words from yesterday is not taken for this one', async () => {
      const first = await done('write-post', { text: 'Good morning', pictures: ['lamp.jpg'] }, lamp())
      later(DAY - HOUR)
      fault({ fault: 'lost_answer', method: 'POST', path: '/media_publish', times: 1 })
      const { output } = await untilDone(call('write-post', { text: 'Good morning', pictures: ['lamp.jpg'] }, lamp()))
      expect(once('Good morning').map((one) => one.post)).toEqual([first.post, output.post])
    })
    test('what was made ready is thrown away after a day, and is made again', async () => {
      fault({ fault: 'error_500', method: 'POST', path: '/media_publish', times: 9 })
      const wants = call('write-post', { text: 'Late', pictures: ['lamp.jpg'] }, lamp())
      expect((await world.connector.write(wants)).kind).not.toBe('done')
      world.apps.clearFaults()
      later(DAY + MINUTE)
      expect((await untilDone(wants)).kind).toBe('done')
      expect(once('Late')).toHaveLength(1)
      // and when it is thrown away at once, nobody makes one after the other for ever
      await does('holds_for', { seconds: 0 })
      const outcome: any = await world.connector.write(call('write-post', { text: 'Never', pictures: ['lamp.jpg'] }, lamp()))
      expect([outcome.kind, outcome.message]).toEqual(['refused', expect.stringContaining('has thrown away what was made ready, so nothing was posted')])
      expect(once('Never')).toEqual([])
    })
    test('a row whose pictures Instagram still works on waits for them, and no picture is brought twice', async () => {
      const row = files({ 'a.jpg': jpegOf(1_080, 1_080), 'b.jpg': jpegOf(1_080, 1_080) })
      await does('works_on_pictures_for', { seconds: 20 })
      const wants = call('write-post', { text: 'Two', pictures: ['a.jpg', 'b.jpg'] }, row)
      expect(await world.connector.write(wants)).toMatchObject({ kind: 'not_sent', message: expect.stringContaining('still working on it, so nothing was posted yet') })
      expect([once('Two'), fetched]).toEqual([[], ['a.jpg', 'b.jpg']])
      later(21 * SECOND)
      expect((await world.connector.write(wants)).kind).toBe('done')
      expect([once('Two').length, fetched]).toEqual([1, ['a.jpg', 'b.jpg']])
    })
    test('Instagram says "try again" when it is published: that goes on for three minutes, and one that is not ready only waits', async () => {
      const wants = call('write-post', { text: 'Not now', pictures: ['lamp.jpg'] }, lamp())
      await does('publish_fails', { with: '2207027' })
      for (let count = 0; count < 2; count++) {
        expect(await world.connector.write(wants)).toMatchObject({ kind: 'not_sent', message: expect.stringContaining('still working on it') })
        later(3 * MINUTE)
      }
      await does('publish_fails', { with: '2207001' })
      expect(await world.connector.write(wants)).toMatchObject({ kind: 'not_sent', message: expect.stringContaining('nothing went out yet. It has a fault of its own') })
      later(3 * MINUTE)
      expect(await world.connector.write(wants)).toMatchObject({ kind: 'refused', message: expect.stringContaining('nothing went out. It has a fault of its own') })
      expect(once('Not now')).toEqual([])
      await does('publish_fails', {})
      expect((await untilDone(wants)).kind).toBe('done')
      expect(once('Not now')).toHaveLength(1)
    }, 60_000)
  })

  describe('a short video', () => {
    const film = () => files({ 'film.mp4': MP4, 'cover.jpg': jpegOf(1_080, 1_350) })
    test('on which Instagram works for long: nothing is out before it is ready, and it is sent once', async () => {
      await does('works_on_videos_for', { seconds: 60 })
      const wants = call('write-post', { text: 'See it work', video: 'film.mp4', cover: 'cover.jpg' }, film())
      expect(await world.connector.write(wants)).toMatchObject({ kind: 'not_sent', message: expect.stringContaining('still working on it') })
      expect(own()).toHaveLength(4)
      later(2 * MINUTE)
      expect((await world.connector.write(wants)).kind).toBe('done')
      expect([newest().kind, newest().link.includes('/reel/'), state().containers.length]).toEqual(['VIDEO', true, 1])
    }, 30_000)
    test('one that breaks at Instagram for no reason is brought again, and is there once', async () => {
      await does('videos_break', { with: '2207053' })
      const wants = call('write-post', { text: 'Once more', video: 'film.mp4' }, film())
      expect(await world.connector.write(wants)).toMatchObject({ kind: 'not_sent', message: expect.stringContaining('nothing went out yet') })
      await does('videos_break', {})
      expect((await untilDone(wants)).kind).toBe('done')
      expect([newest().text, state().containers.length]).toEqual(['Once more', 2])
      await does('videos_break', { with: '2207053' })
      const never = call('write-post', { video: 'film.mp4' }, film())
      expect((await world.connector.write(never)).kind).toBe('not_sent')
      later(3 * MINUTE)
      expect((await world.connector.write(never)).kind).toBe('refused')
    })
    test('one that Instagram cannot use is told with the reason', async () => {
      await does('videos_break', { with: '2207026' })
      const outcome: any = await world.connector.write(call('write-post', { video: 'film.mp4' }, film()))
      expect([outcome.kind, outcome.message]).toEqual(['refused', expect.stringMatching(/nothing went out\. It does not take this form of a video/)])
      expect(own()).toHaveLength(4)
    })
  })

  describe('comments', () => {
    test('below one post with their answers, and below all of the newest ones, with who is waiting', async () => {
      const luna = post('Our lamp Luna')
      const all = await read('read-comments', { post: luna.link })
      expect(all.map(({ text, handle, isOurs, answers }: any) => [text, handle, isOurs, answers])).toEqual([
        ['You are all idiots', 'percy_100', false, 0], ['My lamp arrived broken & nobody answers 😡 <3 weeks', 'una_oneill', false, 0], ['Yes, every Luna has the same ring.', 'fabrikam_lamps', true, undefined], ['Does it also fit the old Luna from 2012?', 'kim_kunde', false, 1],
      ])
      expect((await read('read-comments', { notAnswered: true })).map((one: any) => one.handle)).toEqual(['kim_kunde', 'percy_100', 'northwind_lamps', 'una_oneill'])
      expect(await read('read-comments', { words: 'BULB' })).toMatchObject([{ text: 'مرحبا, how much is the bulb?', link: post('Ten seconds').link }])
    })
    test('five hundred below one post, once each, and it says when it has not looked at all', async () => {
      await does('comment', { post: 'Our lamp Luna', text: 'Hello', times: 500 })
      const all = await read('read-comments', { post: post('Our lamp Luna').post }, { limit: 1_000 })
      expect([all.length, new Set(all.map((one: any) => one.comment)).size]).toEqual([504, 504])
      const { more, notes } = await world.answered('read-comments', {}) as any
      expect([more, notes]).toEqual([true, [expect.stringMatching(/newest 50 comments of each/)]])
    }, 20_000)
    test('an answer shows to whom and where, without the words of the other one, and goes out once', async () => {
      const { comment: id } = comment('My lamp arrived')
      const input = { comment: id, text: 'We are sorry & write to you' }
      const agreed = await shown('answer-comment', input)
      expect(agreed).toMatchObject({ as: { handle: '@fabrikam_lamps' }, parts: [{ to: '@una_oneill', text: input.text }], facts: [{ kind: 'stands_in', value: post('Our lamp Luna').link }, { kind: 'seen_by', value: 'Everybody' }] })
      expect(JSON.stringify(agreed)).not.toContain('arrived broken')
      fault({ fault: 'lost_answer', method: 'POST', path: '/replies', times: 1 })
      expect((await untilDone(call('answer-comment', input, { agreed }))).kind).toBe('done')
      expect(state().comments.filter((one: any) => one.text === input.text)).toMatchObject([{ by: 'fabrikam_lamps', answers: id }])
    })
    test('an answer to an answer stands below the first comment, and is found there again', async () => {
      const input = { comment: comment('Yes, every Luna').comment, text: 'And the one of 2010 too.' }
      fault({ fault: 'lost_answer', method: 'POST', path: '/replies', times: 1 })
      expect((await untilDone(call('answer-comment', input))).kind).toBe('done')
      expect(state().comments.filter((one: any) => one.text === input.text)).toMatchObject([{ answers: comment('Does it also fit').comment }])
    })
    test('while the list below a post is behind, nobody guesses about an answer', async () => {
      await does('lists_are_behind', { seconds: 60 })
      fault({ fault: 'lost_answer', method: 'POST', path: '/replies', times: 1 })
      const wants = call('answer-comment', { comment: comment('My lamp arrived').comment, text: 'Written once only' })
      expect((await world.connector.write(wants)).kind).not.toBe('done')
      expect(await world.connector.write(wants)).toMatchObject({ message: expect.stringContaining('may not know a new comment yet') })
      later(61 * SECOND)
      expect((await world.connector.write(wants)).kind).toBe('done')
      expect(state().comments.filter((one: any) => one.text === 'Written once only')).toHaveLength(1)
    })
    test('an insulting one is hidden, shown again, and deleted with what stands below it', async () => {
      const bad = comment('You are all idiots').comment
      expect((await shown('hide-comment', { comment: bad })).parts).toMatchObject([{ to: '@percy_100' }])
      await done('hide-comment', { comment: bad })
      expect(comment('You are all idiots').is_hidden).toBeTrue()
      await notDone('answer-comment', { comment: bad, text: 'No' }, /is hidden[^]*Show it again/)
      await done('show-comment', { comment: bad })
      expect(comment('You are all idiots').is_hidden).toBeFalse()
      const first = comment('Does it also fit').comment
      const agreed = await shown('delete-comment', { comment: first })
      fault({ fault: 'lost_answer', method: 'DELETE', times: 1 })
      expect((await untilDone(call('delete-comment', { comment: first }, { agreed }))).kind).toBe('done')
      expect([comment('Does it also fit'), comment('Yes, every Luna')]).toEqual([undefined, undefined])
      // where nobody has to say yes, what would happen is looked up again with each try
      fault({ fault: 'lost_answer', method: 'DELETE', times: 1 })
      expect(await untilDone(call('delete-comment', { comment: bad }))).toMatchObject({ kind: 'done', output: { comment: bad } })
    })
    test('an own one cannot be hidden, one below a post of others is not there, and a name is no number', async () => {
      await notDone('hide-comment', { comment: comment('Yes, every Luna').comment }, /own account wrote this comment/)
      await notDone('answer-comment', { comment: '17870000000000000', text: 'x' }, /does not exist/, 'not_found')
      await notDone('delete-comment', { comment: '@kim_kunde' }, /named by its number/)
    })
  })

  describe('messages', () => {
    test('each talk says until when an answer is allowed', async () => {
      const [first, second] = await read('read-messages', {})
      expect(first).toMatchObject({ person: kim, handle: 'kim_kunde', isWaiting: true, answerUntil: new Date(world.time.getTime() + 3 * HOUR).toISOString(), messages: [{ text: 'Hello, where is my order 4711?', isOurs: false, hasFile: false }] })
      expect([second.handle, second.isWaiting, second.answerUntil, second.messages.map((one: any) => one.isOurs)]).toEqual(['una_oneill', false, undefined, [false, true]])
      // Instagram takes two such questions in a second
      later(SECOND)
      expect((await read('read-messages', { waiting: true })).map((one: any) => one.handle)).toEqual(['kim_kunde'])
      expect(await read('read-messages', { person: una, waiting: true })).toEqual([])
    })
    test('an answer goes once, and the person sees before until when it may go', async () => {
      const input = { person: kim, text: 'It left our house this morning & is on its way 💡' }
      const agreed = await shown('answer-message', input)
      expect(agreed).toMatchObject({ as: { handle: '@fabrikam_lamps' }, parts: [{ to: '@kim_kunde', text: input.text }], people: 1, facts: [{ kind: 'until', value: new Date(world.time.getTime() + 3 * HOUR).toISOString() }] })
      fault({ fault: 'lost_answer', method: 'POST', path: '/messages', times: 1 })
      expect((await untilDone(call('answer-message', input, { agreed }))).kind).toBe('done')
      expect(state().messages.filter((one: any) => one.text === input.text)).toMatchObject([{ with: 'kim_kunde', is_ours: true }])
    })
    test('while the talk is behind, nobody guesses about a message', async () => {
      await does('lists_are_behind', { seconds: 60 })
      fault({ fault: 'lost_answer', method: 'POST', path: '/messages', times: 1 })
      const wants = call('answer-message', { person: kim, text: 'Sent once only' })
      expect((await world.connector.write(wants)).kind).not.toBe('done')
      later(SECOND)
      expect(await world.connector.write(wants)).toMatchObject({ message: expect.stringContaining('may not have a new message yet') })
      later(61 * SECOND)
      expect((await world.connector.write(wants)).kind).toBe('done')
      expect(state().messages.filter((one: any) => one.text === 'Sent once only')).toHaveLength(1)
    })
    test('a picture is fetched from its address, and goes once', async () => {
      fault({ fault: 'lost_answer', method: 'POST', path: '/messages', times: 1 })
      expect((await untilDone(call('answer-message', { person: kim, picture: 'way.png' }, files({ 'way.png': PNG })))).kind).toBe('done')
      expect(state().messages.filter((one: any) => one.is_ours && one.files === 1)).toHaveLength(1)
    })
    test('too late, to somebody who never wrote, too long, and nothing or both', async () => {
      await notDone('answer-message', { person: una, text: 'x' }, /only in the 24 hours after/)
      await notDone('answer-message', { person: '612345678901234', text: 'x' }, /has not written to your account/)
      await notDone('answer-message', { person: '@kim_kunde', text: 'x' }, /by the number/)
      await notDone('answer-message', { person: kim, text: 'ä'.repeat(501) }, /1002 bytes/)
      await notDone('answer-message', { person: kim }, /a text or a picture/)
      await notDone('answer-message', { person: kim, picture: 'plan.pdf' }, /JPG or PNG/, 'bad_input', files({ 'plan.pdf': Buffer.from('%PDF-1.7') }))
      await notDone('answer-message', { person: kim, picture: 'large.jpg' }, /more than 8 MB/, 'bad_input', files({ 'large.jpg': Buffer.concat([jpegOf(1_080, 1_080), Buffer.alloc(8 * 1024 * 1024)]) }))
      await notDone('answer-message', { person: kim, text: 'x', picture: 'lamp.jpg' }, /a text or a picture/, 'bad_input', lamp())
    })
    test('the time that ends between the yes and the message: nothing goes, and it is told', async () => {
      const input = { person: kim, text: 'Hello' }
      const agreed = await shown('answer-message', input)
      later(4 * HOUR)
      await notDone('answer-message', input, /outside of allowed window/, 'server_refused', { agreed })
      await notDone('answer-message', input, /only in the 24 hours after/)
    })
    test('a second try after that time still finds what the first one sent', async () => {
      fault({ fault: 'lost_answer', method: 'POST', path: '/messages', times: 1 })
      const wants = call('answer-message', { person: kim, text: 'Hello' })
      expect((await world.connector.write(wants)).kind).toBe('not_known')
      later(4 * HOUR)
      expect((await world.connector.write(wants)).kind).toBe('done')
      expect(state().messages.filter((one: any) => one.text === 'Hello')).toHaveLength(1)
    })
  })

  describe('numbers', () => {
    test('of single posts, of the newest ones and of the whole account', async () => {
      const [luna, reel] = await read('read-numbers', { posts: [post('Our lamp Luna').link, post('Ten seconds').post] })
      expect(luna).toMatchObject({ likes: 214, comments: 4, profileVisits: expect.any(Number) })
      expect([reel.views, reel.secondsWatched, reel.profileVisits]).toEqual([9_400, '7.0', undefined])
      expect((await read('read-numbers', { last: 2 })).map((one: any) => one.text)).toEqual(['Ten seconds, one new bulb.', 'Sol, in four colours ☀️ with @northwind_lamps'])
      expect(await read('read-numbers', {})).toMatchObject([{ views: 412 * 7, reached: 230 * 7, websiteClicks: expect.any(Number) }])
    })
    test('a time that is too long, that has not come, and what does not go together', async () => {
      const at = (days: number) => new Date(world.time.getTime() + days * DAY).toISOString()
      await notRead('read-numbers', { since: at(-31) }, /at most 30 days/)
      await notRead('read-numbers', { since: at(1) }, /has not come yet/)
      await notRead('read-numbers', { last: 3, since: at(-3) }, /for the whole account/)
      await notRead('read-numbers', { last: 3, posts: [post('Our lamp Luna').post] }, /not both/)
    })
  })

  describe('what starts a run', () => {
    test('a comment of somebody else, once, and none of our own', async () => {
      await does('comment', { post: 'Our lamp Luna', text: 'How much is Luna?', as: 'kim' })
      await does('comment', { post: 'Our lamp Luna', text: 'We answer here', as: 'mia' })
      await does('comment', { post: 'Ten seconds', text: 'Nice', as: 'una', answers: comment('how much is the bulb').comment })
      later(MINUTE)
      expect((await world.entries('comment-came')).map((one) => one.text)).toEqual(['How much is Luna?', 'Nice'])
      expect((await world.entries('comment-came', { post: post('Ten seconds').link })).map((one) => one.text)).toEqual(['Nice'])
      expect(await world.entries('comment-came', { words: 'luna' })).toHaveLength(1)
    })
    test('a message, with the time until which it can be answered', async () => {
      await does('message', { text: 'Where is my order?', as: 'una' })
      const came = world.time
      later(MINUTE)
      expect(await world.entries('message-came')).toMatchObject([{ text: 'Where is my order?', person: una, handle: 'una_oneill', answerUntil: new Date(came.getTime() + DAY).toISOString(), hasFile: false }])
      expect(await world.entries('message-came', { words: 'invoice' })).toEqual([])
    })
  })
})

/** YouTube against its made-up copy: a video that is there once and private whatever gets lost, changes that leave the rest alone, captions with their times (APP-2, #2147). */
import { beforeEach, describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { youtubeChannel } from '../../../../../../../infra/dev/fake-apps.ts'
import { googleOf } from '../../../../../../../infra/dev/__tests__/fake-apps/google-help.ts'
import type { JsonObject } from '../../../../contracts/index.ts'
import { madeUpWorld, MINUTE } from './world.ts'

const SECOND = 1_000
const DAY = 24 * 60 * MINUTE
const MB = 1024 * 1024
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
const film = (size: number): Buffer => Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypmp42'), Buffer.alloc(Math.max(0, size - 12), 7)])
const VTT = Buffer.from('WEBVTT\n\n00:00.000 --> 00:02.500\nTurn the bulb to the left.\n')
/** They come in pieces of an odd size, as out of a store. */
const files = (all: Record<string, [type: string, bytes: Uint8Array]>) => ({
  files: new Map(Object.entries(all).map(([id, [mediaType, bytes]]) => [id, { id, name: id, mediaType, size: bytes.length, digest: createHash('sha256').update(bytes).digest('hex'), read: () => (async function* () { for (let at = 0; at < bytes.length; at += 700_001) yield new Uint8Array(bytes.subarray(at, at + 700_001)) })() }])),
}) as unknown as JsonObject
const ALL = files({ 'bulb.mp4': ['video/mp4', film(2_000)], 'bulb.png': ['image/png', PNG], 'bulb.vtt': ['text/vtt', VTT], 'plan.pdf': ['application/pdf', Buffer.from('%PDF-1.7')], 'words.txt': ['text/plain', Buffer.from('Turn the bulb to the left.')], 'nothing.mp4': ['video/mp4', Buffer.alloc(0)] })
const RIGHTS = ['youtube.force-ssl', 'youtube.readonly', 'youtube.upload', 'yt-analytics.readonly']

describe('YouTube', () => {
  const tokens = new Map<string, string>()
  const world = madeUpWorld({ app: 'youtube', service: 'google', signIn: { area: { client_id: 'nexgile' } }, secretOf: (who) => tokens.get(who) ?? 'none', person: 'mia' })
  const google = googleOf(() => world.apps, () => world.time.getTime())
  const signIn = async (who: string, ...scopes: string[]): Promise<void> => {
    tokens.set(who, await google.asPerson(who, ...(scopes.length > 0 ? scopes : RIGHTS)))
    world.as(who)
  }
  beforeEach(() => signIn('mia'))

  const { done, call, notRead, notDone } = world
  const read: (action: string, input: JsonObject, more?: JsonObject & { limit?: number }) => Promise<any> = world.read
  /** A token holds for an hour. */
  const later = async (ms: number): Promise<void> => {
    world.later(ms)
    await signIn('mia')
  }
  const does = (command: string, input: JsonObject = {}): any => world.apps.do('google', command, input)
  const fault = (input: JsonObject) => world.apps.fault({ service: 'google', ...input } as never)
  const state = (): any => world.state().youtube
  const own = (): any[] => state().videos.filter((one: any) => one.by === 'fabrikam')
  const video = (title: string): string => state().videos.find((one: any) => one.title.startsWith(title)).video
  const at = (id: string): any => state().videos.find((one: any) => one.video === id)
  const comment = (words: string): string => state().comments.find((one: any) => one.text.includes(words)).comment
  const repair = () => video('How to repair')
  const sol = () => video('The new lamp Sol')
  /** What a person sees before saying yes. */
  const shown = async (action: string, input: JsonObject, more: JsonObject = {}): Promise<any> => {
    const outcome: any = await world.connector.shows!(call(action, input, more))
    if (outcome.kind !== 'done') throw new Error(JSON.stringify(outcome))
    return outcome.output
  }
  const tillDone = async (wants: never, most = 4): Promise<any> => {
    let outcome: any = await world.connector.write(wants)
    for (let count = 0; outcome.kind !== 'done' && count < most; count++) {
      world.later(70 * SECOND)
      outcome = await world.connector.write(wants)
    }
    expect(outcome.kind).toBe('done')
    return outcome.output
  }

  describe('videos that are there', () => {
    test('found with their titles as people read them, and with what a search leaves out', async () => {
      const [first] = await read('find-videos', { words: 'evening' })
      expect(first).toMatchObject({ title: "Luna in the evening: what's new?", channelName: 'Fabrikam', seconds: 48, who: 'everybody', views: 2_140, likes: 37 })
      expect(await read('find-videos', { words: 'fair' })).toEqual([])
      expect((await read('find-videos', { words: 'fair', ours: true })).map(({ who }: any) => who)).toEqual(['only_us'])
      expect(await read('find-videos', { words: 'fair', ours: true, length: 'long' })).toEqual([])
      for (const channel of ['@northwindlamps', 'northwindlamps', 'https://www.youtube.com/@NorthwindLamps/videos', 'youtube.com/@northwindlamps', youtubeChannel('northwind'), `https://www.youtube.com/channel/${youtubeChannel('northwind')}?view=1`, 'https://www.youtube.com/user/northwind'])
        expect({ channel, found: (await read('find-videos', { words: 'lamps', channel })).length }).toEqual({ channel, found: 1 })
      await notRead('find-videos', { words: 'x', channel: '@nobody-there' }, /no channel @nobody-there/)
      await notRead('find-videos', { words: 'x', channel: 'Northwind Lamps' }, /name behind @/)
      await notRead('find-videos', { words: 'x', channel: '@fabrikam', ours: true }, /Name either/)
      await notRead('find-videos', { words: 'x', since: '2027-03-02T00:00:00Z', until: '2027-03-01T00:00:00Z' }, /after "until"/)
    })
    test('one video by its number and by each kind of address', async () => {
      const id = repair()
      for (const named of [id, `https://www.youtube.com/watch?v=${id}`, `https://m.youtube.com/watch?app=desktop&v=${id}&t=61s`, `https://youtu.be/${id}?si=abc`, `youtube.com/shorts/${id}`, `https://www.youtube.com/embed/${id}`, `https://studio.youtube.com/video/${id}/edit`, ` ${id} `])
        expect({ named, video: (await read('read-video', { video: named })).video }).toEqual({ named, video: id })
      expect(await read('read-video', { video: id })).toMatchObject({ title: 'How to repair the lamp Luna', text: 'You need a screwdriver & ten minutes.\nParts: https://fabrikam.test/luna/parts', tags: ['lamp', 'repair', 'Luna'], category: 'how_to', language: 'en', hasCaptions: true, state: 'ready', forChildren: false })
      for (const named of ['the last one', 'https://www.youtube.com/@fabrikam', `${id}x`, 'https://bad.test/watch?v=12345678901']) await notRead('read-video', { video: named }, /named by its number, which has 11 signs/)
      await notRead('read-video', { video: '00000000000' }, /shows no video 00000000000/)
    })
    test('a private one of somebody else is told as not there, and one with an address only is there', async () => {
      const [secret, listed] = [sol(), video('For our dealers')]
      await signIn('grace')
      await notRead('read-video', { video: secret }, /shows no video/)
      expect(await read('read-video', { video: listed })).toMatchObject({ who: 'with_the_link' })
    })
    test('of a channel: the newest first, page after page, and nothing older than was asked for', async () => {
      await does('video', { title: 'News', by: 'fabrikam', times: 120 })
      const all = await read('list-videos-of-channel', {}, { limit: 1_000 })
      expect([all.length, new Set(all.map((one: any) => one.video)).size]).toEqual([125, 125])
      expect((await read('list-videos-of-channel', { since: '2027-03-25T00:00:00Z' }, { limit: 1_000 })).slice(120).map((one: any) => one.title)).toEqual(['The new lamp Sol', 'For our dealers', "Luna in the evening: what's new?"])
      const { output, more } = await world.answered('list-videos-of-channel', {}, { limit: 7 }) as any
      expect([output.length, more]).toEqual([7, true])
      expect((await read('list-videos-of-channel', { channel: '@northwindlamps' })).map((one: any) => one.title)).toEqual(['Lamps for every room'])
      await notRead('list-videos-of-channel', { channel: '@fabrikam', playlist: 'PL123456789012' }, /either a channel or a playlist/)
    })
    test('of a playlist: in its order, and what is private there is counted and not named', async () => {
      const [mine, fair] = await read('list-playlists', {})
      expect([mine, fair]).toMatchObject([{ title: 'Repair it yourself', who: 'everybody', videos: 2 }, { title: 'For the fair', who: 'only_us', videos: 0 }])
      expect((await read('list-videos-of-channel', { playlist: mine.link })).map((one: any) => one.title)).toEqual(['How to repair the lamp Luna', 'My Luna after ten years'])
      await done('delete-video', { video: repair() })
      const left: any = await world.answered('list-videos-of-channel', { playlist: mine.playlist })
      expect(left.output.map((one: any) => one.title)).toEqual(['My Luna after ten years'])
      expect(left.notes).toEqual([expect.stringContaining('1 of these videos is private or deleted')])
      await notRead('list-videos-of-channel', { playlist: 'Repair it yourself' }, /playlist is named by its number/)
      await signIn('grace')
      expect(await read('list-playlists', {})).toEqual([])
      expect((await read('list-playlists', { channel: '@fabrikam' })).map((one: any) => one.title)).toEqual(['Repair it yourself'])
    })
    test('titles, texts and numbers leave the record after 30 days, and the numbers of the things stay', async () => {
      expect((await world.answered('read-comments', {})).leaves).toMatchObject({ system: 'YouTube', hours: 720, stays: ['video', 'channel', 'playlist', 'comment', 'person'] })
    })
  })

  describe('the channel and its numbers', () => {
    test('a channel that hides how many follow it', async () => {
      expect(await read('read-channel', {})).toMatchObject({ name: 'Fabrikam', handle: '@fabrikam', country: 'DE', followers: 12_400 })
      expect((await read('read-channel', { channel: '@kimkunde' })).followers).toBeUndefined()
      await notRead('read-channel', { channel: '@closed-one' }, /no channel @closed-one/)
    })
    test('in all, by day and by video: the parts give the whole', async () => {
      const time = { from: '2027-03-01', to: '2027-03-20' }
      const [all] = await read('read-numbers', time)
      const days = await read('read-numbers', { ...time, by: 'day' })
      const videos = await read('read-numbers', { ...time, by: 'video' })
      const sum = (rows: any[]) => rows.reduce((total, one) => total + one.views, 0)
      expect(all.views).toBeGreaterThan(0)
      expect([days.length, days[0].day, sum(days), sum(videos)]).toEqual([20, '2027-03-01', all.views, all.views])
      expect(videos[0]).toMatchObject({ title: expect.any(String), averagePercent: expect.stringMatching(/^\d+(\.\d+)?$/) })
      expect(videos.map((one: any) => one.views)).toEqual(videos.map((one: any) => one.views).toSorted((a: number, b: number) => b - a))
      expect(await read('read-numbers', { ...time, videos: [`https://youtu.be/${repair()}`] })).toMatchObject([{ views: videos.find((one: any) => one.video === repair()).views }])
    })
    test('the last days are not counted yet, which is no zero', async () => {
      const found: any = await world.answered('read-numbers', { from: '2027-03-30' })
      expect([found.output, found.notes]).toEqual([[], [expect.stringContaining('no numbers for this time')]])
      await notRead('read-numbers', { from: '2027-03-30', to: '2027-03-01' }, /after the last/)
      await notRead('read-numbers', { from: '2027-03-01', videos: [video('My Luna')] }, /./, 'not_allowed')
    })
  })

  describe('a new video', () => {
    const ABOUT = { file: 'bulb.mp4', title: 'How to change the bulb', text: 'One minute & a hand.\nhttps://fabrikam.test/bulb', tags: ['bulb', 'lamp repair'], category: 'how_to', language: 'en', forChildren: false, madeWithAi: true, picture: 'bulb.png', captions: 'bulb.vtt' }

    test('is private, and has its text, its picture and its captions', async () => {
      const made = await done('upload-video', ABOUT, ALL)
      expect(made).toMatchObject({ who: 'only_us', state: 'ready', link: `https://www.youtube.com/watch?v=${made.video}` })
      expect(at(made.video)).toMatchObject({ by: 'fabrikam', title: ABOUT.title, description: ABOUT.text, tags: ABOUT.tags, category: '26', language: 'en', who: 'private', for_children: false, is_synthetic: true, has_thumbnail: true, bytes: 2_000 })
      expect(state().captions.filter((one: any) => one.video === made.video)).toMatchObject([{ language: 'en', lines: 1 }])
      expect((await read('read-captions', { video: made.video })).lines).toEqual([{ from: 0, to: 3, text: 'Turn the bulb to the left.' }])
    })
    test('nobody can ask for a public one: the input has no such field', async () => {
      await done('upload-video', { file: 'bulb.mp4', title: 'x', forChildren: true, who: 'everybody' }, ALL).catch(() => null)
      expect(own().filter((one: any) => one.title === 'x').every((one: any) => one.who === 'private')).toBeTrue()
    })
    test('that breaks off at 80 % goes on there, and is there once', async () => {
      const size = 41 * MB + 7
      const bytes = film(size)
      bytes.write('here it breaks', 32 * MB)
      const big = files({ 'big.mp4': ['video/mp4', bytes] })
      const count = own().length
      fault({ fault: 'error_500', method: 'PUT', path: '/upload/youtube/v3/videos', says: 'here it breaks', times: 9 })
      const wants = call('upload-video', { file: 'big.mp4', title: 'A long one', forChildren: false }, big)
      expect((await world.connector.write(wants)).kind).not.toBe('done')
      expect(own()).toHaveLength(count)
      world.apps.clearFaults()
      const made = await tillDone(wants)
      expect(at(made.video)).toMatchObject({ title: 'A long one', bytes: size, who: 'private' })
      expect(own()).toHaveLength(count + 1)
    }, 60_000)
    test('whose last answer is lost is there once, with its number', async () => {
      const count = own().length
      fault({ fault: 'lost_answer', method: 'PUT', path: '/upload/youtube/v3/videos', times: 9 })
      const wants = call('upload-video', ABOUT, ALL)
      expect((await world.connector.write(wants)).kind).toBe('not_known')
      world.apps.clearFaults()
      const made = await tillDone(wants)
      expect(own()).toHaveLength(count + 1)
      expect(at(made.video)).toMatchObject({ title: ABOUT.title, has_thumbnail: true })
    })
    test('of which only a part of each part arrives, goes on after the last byte that is there', async () => {
      const size = 9 * MB + 5
      const bytes = Buffer.from(film(size).map((one, index) => (index < 12 ? one : index % 251)))
      does('upload_takes', { bytes: 3 * MB })
      const made = await done('upload-video', { file: 'big.mp4', title: 'Bit by bit', forChildren: false }, files({ 'big.mp4': ['video/mp4', bytes] }))
      expect(at(made.video)).toMatchObject({ bytes: size, who: 'private' })
      // and when nothing arrives any more, it does not go round for ever
      does('upload_takes', { bytes: 0 })
      const outcome: any = await world.connector.write(call('upload-video', ABOUT, ALL))
      expect([outcome.kind, outcome.message]).toEqual(['not_known', expect.stringContaining('does not expect for YouTube')])
      expect(own().filter((one: any) => one.title === ABOUT.title)).toEqual([])
    }, 30_000)
    test('that YouTube has forgotten on its way is brought anew, and is there once', async () => {
      const count = own().length
      fault({ fault: 'error_500', method: 'PUT', path: '/upload/youtube/v3/videos', times: 9 })
      const wants = call('upload-video', ABOUT, ALL)
      expect((await world.connector.write(wants)).kind).not.toBe('done')
      world.apps.clearFaults()
      does('forgets_uploads')
      const made = await tillDone(wants)
      expect(own()).toHaveLength(count + 1)
      expect(at(made.video)).toMatchObject({ title: ABOUT.title, bytes: 2_000 })
    })
    for (const path of ['/upload/youtube/v3/captions', '/upload/youtube/v3/thumbnails/set']) test(`a lost answer of ${path.split('/').at(4)} leaves one video with one of each`, async () => {
      const count = own().length
      fault({ fault: 'lost_answer', method: 'POST', path, times: 9 })
      const wants = call('upload-video', ABOUT, ALL)
      expect((await world.connector.write(wants)).kind).toBe('not_known')
      world.apps.clearFaults()
      const made = await tillDone(wants)
      expect(own()).toHaveLength(count + 1)
      expect([at(made.video).has_thumbnail, state().captions.filter((one: any) => one.video === made.video).length]).toEqual([true, 1])
    })
    test('YouTube takes the video and not its picture: the number is there, and a note says what is missing', async () => {
      const wrong = files({ 'bulb.mp4': ['video/mp4', film(2_000)], 'bulb.png': ['image/png', Buffer.from('no picture')] })
      const outcome: any = await world.good('upload-video', { file: 'bulb.mp4', title: 'x', forChildren: false, picture: 'bulb.png' }, wrong)
      expect(at(outcome.output.video)).toMatchObject({ has_thumbnail: false })
      expect(outcome.notes).toEqual([expect.stringMatching(/^The video is there, but YouTube did not take its picture\. .*invalid/)])
    })
    test('while YouTube works on it, the answer says so, and a file that is no video fails there', async () => {
      await does('works_on_videos_for', { seconds: 60 })
      const made = await done('upload-video', { file: 'bulb.mp4', title: 'x', forChildren: false }, ALL)
      expect(made.state).toBe('being_worked_on')
      expect((await read('read-video', { video: made.video })).seconds).toBeUndefined()
      world.later(2 * MINUTE)
      expect((await read('read-video', { video: made.video })).state).toBe('ready')
      await does('works_on_videos_for', { seconds: 0 })
      const odd = await done('upload-video', { file: 'odd.mp4', title: 'y', forChildren: false }, files({ 'odd.mp4': ['video/mp4', Buffer.from('this is no film at all')] }))
      expect(await read('read-video', { video: odd.video })).toMatchObject({ state: 'failed', why: 'invalidFile' })
    })
    test('what YouTube would refuse is told before a byte goes out', async () => {
      const good = { file: 'bulb.mp4', title: 'x', forChildren: false }
      for (const [more, words] of [
        [{ file: 'plan.pdf' }, /no video/], [{ file: 'nothing.mp4' }, /is empty/], [{ title: 'a < b' }, /cannot have < or >/], [{ title: 'ü'.repeat(101) }, /at most 100/], [{ text: 'x'.repeat(5_001) }, /at most 5000/], [{ picture: 'plan.pdf' }, /JPG or PNG/],
        [{ tags: Array.from({ length: 30 }, (_, index) => `a long word ${index} here`) }, /more than 500 signs/], [{ tags: ['<b>'] }, /A tag cannot/], [{ captions: 'words.txt', language: 'en' }, /no line with a time/], [{ captions: 'bulb.vtt' }, /in which language/],
      ] as const) await notDone('upload-video', { ...good, ...more } as JsonObject, words, 'bad_input', ALL)
    })
    test('the hundredth of a day was the last one', async () => {
      await does('quota', { left: 0, of: 'uploads' })
      await notDone('upload-video', { file: 'bulb.mp4', title: 'x', forChildren: false }, /./, 'day_used_up', ALL)
    })
  })

  describe('a change', () => {
    test('is shown with the name of the channel and who sees it, and leaves alone what it does not name', async () => {
      const before = at(repair())
      const agreed = await shown('change-video', { video: repair(), title: 'Repair the lamp Luna in ten minutes' })
      expect(agreed).toMatchObject({
        as: { name: 'Fabrikam', handle: '@fabrikam' }, parts: [{ title: 'Repair the lamp Luna in ten minutes', text: before.description }, { title: 'This stood there before', text: 'How to repair the lamp Luna' }],
        facts: [{ kind: 'stands_in', value: `https://www.youtube.com/watch?v=${before.video}` }, { kind: 'seen_by', value: 'Everybody' }],
      })
      expect(at(repair())).toEqual(before)
      const { before: was, now } = await done('change-video', { video: before.video, title: 'Repair the lamp Luna in ten minutes' }, { agreed })
      expect(at(before.video)).toEqual({ ...before, title: 'Repair the lamp Luna in ten minutes' })
      expect([was, now]).toEqual([{ title: before.title }, { title: 'Repair the lamp Luna in ten minutes' }])
    })
    test('makes a private video public, only that, and says so in the question', async () => {
      const before = at(sol())
      const input = { video: sol(), who: 'everybody' }
      const agreed = await shown('change-video', input)
      expect(agreed).toMatchObject({ parts: [{ title: 'The new lamp Sol', text: 'Not before the fair!' }], facts: [{}, { kind: 'seen_by', value: 'Everybody' }] })
      await done('change-video', input, { agreed })
      expect(at(before.video)).toEqual({ ...before, who: 'public' })
    })
    test('sets a time from which on everybody sees it, which stands in the question', async () => {
      const input = { video: sol(), goesPublicAt: '2027-04-20T09:00:00+02:00' }
      const agreed = await shown('change-video', input)
      expect(agreed.facts).toEqual([{ kind: 'stands_in', value: expect.any(String) }, { kind: 'seen_by', value: 'Everybody, from this time on' }, { kind: 'at', value: '2027-04-20T07:00:00.000Z' }])
      const made = await done('change-video', input, { agreed })
      expect(at(sol())).toMatchObject({ who: 'private', public_at: '2027-04-20T07:00:00Z' })
      expect(await read('read-video', { video: sol() })).toMatchObject({ who: 'only_us', goesPublicAt: '2027-04-20T07:00:00.000Z' })
      // the time comes, and then it goes back to what it was
      await later(21 * DAY)
      expect(await read('read-video', { video: made.video })).toMatchObject({ who: 'everybody' })
      await done('put-video-back', { video: made.video, before: made.before, now: made.now })
      expect(at(made.video)).toMatchObject({ who: 'private' })
    })
    test('of a time that makes no sense is told before', async () => {
      await notDone('change-video', { video: sol(), goesPublicAt: '2027-01-01T00:00:00Z' }, /This time is over/)
      await notDone('change-video', { video: sol(), who: 'everybody', goesPublicAt: '2027-05-01T00:00:00Z' }, /stays private until then/)
      await notDone('change-video', { video: repair(), goesPublicAt: '2027-05-01T00:00:00Z' }, /Everybody sees this video already/)
      await notDone('change-video', { video: sol() }, /Say what is to change/)
      await notDone('change-video', { video: video('My Luna'), title: 'Mine' }, /not one of the channel of this connection/)
    })
    test('goes back as a whole, and not over the change of somebody else', async () => {
      const before = at(repair())
      const made = await done('change-video', { video: repair(), text: '', tags: [], language: 'de', category: 'education', who: 'only_us', forChildren: true })
      expect(at(before.video)).toMatchObject({ description: '', tags: [], language: 'de', category: '27', who: 'private', for_children: true })
      const back = { video: made.video, before: made.before, now: made.now }
      expect((await shown('put-video-back', back)).facts).toContainEqual({ kind: 'seen_by', value: 'Everybody' })
      await done('put-video-back', back)
      expect(at(before.video)).toEqual(before)
      await notDone('put-video-back', back, /Somebody has changed this video/, 'version_changed')
    })
    test('that brings back a time which is over does not publish the video', async () => {
      await done('change-video', { video: sol(), goesPublicAt: '2027-04-02T07:00:00Z' })
      const made = await done('change-video', { video: sol(), who: 'only_us' })
      expect(at(sol()).public_at).toBeNull()
      await later(5 * DAY)
      await notDone('put-video-back', { video: made.video, before: made.before, now: made.now }, /time from which on everybody was to see this video is over/)
    })
    test('whose answer is lost is made once more, and still knows what stood there before', async () => {
      fault({ fault: 'lost_answer', method: 'PUT', times: 9 })
      const wants = call('change-video', { video: repair(), title: 'New' })
      expect((await world.connector.write(wants)).kind).toBe('not_known')
      world.apps.clearFaults()
      expect(await tillDone(wants)).toMatchObject({ before: { title: 'How to repair the lamp Luna' }, now: { title: 'New' } })
    })
    test('of the picture: the person sees the new one, and only an own video gets it', async () => {
      const input = { video: repair(), picture: 'bulb.png' }
      expect(await shown('change-thumbnail', input, ALL)).toMatchObject({ as: { handle: '@fabrikam' }, parts: [{ title: 'How to repair the lamp Luna', files: ['bulb.png'] }], facts: [{}, { kind: 'seen_by', value: 'Everybody' }] })
      await done('change-thumbnail', input, ALL)
      expect(at(repair()).has_thumbnail).toBeTrue()
      await notDone('change-thumbnail', { video: video('My Luna'), picture: 'bulb.png' }, /its picture cannot be changed/, 'bad_input', ALL)
      await notDone('change-thumbnail', { video: repair(), picture: 'plan.pdf' }, /JPG or PNG/, 'bad_input', ALL)
    })
    test('a video that goes is named with what goes with it, and goes once', async () => {
      const id = repair()
      expect(await shown('delete-video', { video: id })).toMatchObject({ parts: [{ title: 'How to repair the lamp Luna', text: 'With it go 18300 views and 3 comments.' }] })
      fault({ fault: 'lost_answer', method: 'DELETE', times: 9 })
      const wants = call('delete-video', { video: id })
      expect((await world.connector.write(wants)).kind).toBe('not_known')
      expect(at(id)).toBeUndefined()
      world.apps.clearFaults()
      await tillDone(wants)
      expect(at(id)).toBeUndefined()
      await notDone('delete-video', { video: id }, /shows no video/)
      await notDone('delete-video', { video: video('My Luna') }, /it cannot be deleted/)
    })
  })

  describe('captions', () => {
    test('of two hours: all of them with their times, within ten seconds', async () => {
      await does('captions', { video: repair(), lines: 2_400, language: 'fr' })
      const begun = performance.now()
      const { lines, language, languages, byMachine } = await read('read-captions', { video: repair(), language: 'fr' })
      expect(performance.now() - begun).toBeLessThan(10_000)
      expect([language, byMachine, languages]).toEqual(['fr', false, ['en', 'de', 'fr']])
      expect(lines).toHaveLength(2_400)
      expect(lines.every((line: any, index: number) => line.from === index * 3 && line.to === index * 3 + 3 && line.text === `Line ${index + 1} of a long talk about lamps.`)).toBeTrue()
    })
    test('with signs and breaks as they were said, in the language of the video', async () => {
      const { language, lines } = await read('read-captions', { video: repair() })
      expect([language, lines]).toEqual(['en', [{ from: 0, to: 4, text: 'Hello from Fabrikam.' }, { from: 3, to: 8, text: 'First take the plug out,\nand wait a minute & a half.' }, { from: 61, to: 67, text: 'Now turn the ring <to the left>.' }]])
      expect((await read('read-captions', { video: repair(), language: 'de-AT' })).lines[0].text).toBe('Hallo von Fabrikam.')
      await notRead('read-captions', { video: repair(), language: 'ja' }, /no captions in "ja"\. There is: en, de\./)
    })
    test('that a machine has heard are named so, and each line is there once', async () => {
      expect(await read('read-captions', { video: video('Luna in the evening') })).toMatchObject({ byMachine: true, lines: [{ from: 0, to: 4, text: 'good evening this is luna' }, { from: 4, to: 8, text: 'and here is what is new' }] })
    })
    test('of a video without any, and of somebody else', async () => {
      await notRead('read-captions', { video: sol() }, /has no captions\. YouTube makes some by itself/)
      // what nobody has published yet, nobody sees
      does('captions', { video: sol(), lines: 2, draft: true })
      await notRead('read-captions', { video: sol() }, /has no captions\. YouTube makes some by itself/)
      await notRead('read-captions', { video: video('My Luna') }, /YouTube gives nobody else its captions/)
    })
  })

  describe('comments', () => {
    test('below one video, each with its answers, and those that wait only for the channel itself', async () => {
      const all = await read('read-comments', { video: repair() })
      expect(all.map((one: any) => [one.text, one.isOurs, one.answerTo !== undefined])).toEqual([['Thank you! It works again <3 & my kids are happy', false, false], ['Does it also fit the old Luna?', false, false], ['Yes, from 2015 on.', true, true]])
      expect(all[1]).toMatchObject({ name: '@kimkunde', person: youtubeChannel('kim'), answers: 1, likes: 4, link: `https://www.youtube.com/watch?v=${repair()}&lc=${all[1].comment}` })
      expect((await read('read-comments', { waiting: true })).map((one: any) => one.text)).toEqual(['Cheap lamps at http://bad.test'])
      expect((await read('read-comments', { words: 'idiots' })).map((one: any) => one.name)).toEqual(['@unaoneill'])
      expect((await read('read-comments', { video: repair(), order: 'best' }))[0].likes).toBe(9)
      await notRead('read-comments', { video: video('No comments here') }, /disabled comments/, 'server_refused')
      await notRead('read-comments', { order: 'best' }, /only for one video/)
      await notRead('read-comments', { video: repair(), order: 'best', since: '2027-03-01T00:00:00Z' }, /the newest comments come first/)
      await notRead('read-comments', { video: video('My Luna'), waiting: true }, /./, 'not_allowed')
    })
    test('hundreds of them, and one with more answers than YouTube gives along', async () => {
      const question = comment('Does it also fit')
      await does('comment', { video: repair(), text: 'Me too', as: 'una', answers: question, times: 130 })
      await does('comment', { video: repair(), text: 'Hello', as: 'una', times: 220 })
      const all = await read('read-comments', { video: repair() }, { limit: 1_000 })
      expect([all.length, new Set(all.map((one: any) => one.comment)).size]).toEqual([353, 353])
      expect(all.filter((one: any) => one.answerTo === question)).toHaveLength(131)
      const { output, more } = await world.answered('read-comments', { video: repair() }, { limit: 50 }) as any
      expect([output.length, more]).toEqual([50, true])
      expect((await read('read-comments', { since: '2027-03-31T00:00:00Z' }, { limit: 1_000 })).length).toBe(220)
    })
    test('an answer is shown with the name of the channel and the way to the comment, and never with the words of somebody else', async () => {
      const id = comment('You are all idiots')
      const agreed = await shown('answer-comment', { comment: id, text: 'We are sorry <3' })
      expect(agreed).toMatchObject({ as: { name: 'Fabrikam', handle: '@fabrikam' }, parts: [{ title: "Luna in the evening: what's new?", text: 'We are sorry <3' }], facts: [{ kind: 'stands_in', value: expect.stringContaining(id) }, { kind: 'seen_by', value: 'Everybody' }] })
      expect(JSON.stringify(agreed)).not.toContain('idiots')
      const made = await done('answer-comment', { comment: id, text: 'We are sorry <3' }, { agreed })
      expect(state().comments.at(-1)).toMatchObject({ comment: made.comment, by: 'fabrikam', text: 'We are sorry <3', answers: id })
    })
    test('an answer to an answer stands below the first comment, because YouTube has one step', async () => {
      const [first, answer] = [comment('Does it also fit'), comment('Yes, from 2015')]
      await done('answer-comment', { comment: `https://www.youtube.com/watch?v=${repair()}&lc=${answer}`, text: 'And later ones.' })
      expect(state().comments.at(-1)).toMatchObject({ answers: first })
    })
    test('to one that waits, that is gone, or that is none', async () => {
      await notDone('answer-comment', { comment: comment('Cheap lamps'), text: 'No' }, /Nobody sees this comment yet/)
      await notDone('answer-comment', { comment: 'Ugx0123456789abcdefghijkl', text: 'No' }, /./, 'not_found')
      await notDone('answer-comment', { comment: 'the first one', text: 'No' }, /comment is named by its number/)
    })
    test('a lost answer of an answer: it is looked for before it is written again', async () => {
      await does('comments_are_behind', { seconds: 20 })
      const input = { comment: comment('Does it also fit'), text: 'It fits every Luna.' }
      const there = () => state().comments.filter((one: any) => one.text === input.text)
      fault({ fault: 'lost_answer', method: 'POST', path: '/youtube/v3/comments' })
      const wants = call('answer-comment', input)
      expect((await world.connector.write(wants)).kind).toBe('not_known')
      expect((await world.connector.write(wants)).kind).toBe('not_known')
      expect(there()).toHaveLength(1)
      const made = await tillDone(wants)
      expect(there()).toMatchObject([{ comment: made.comment }])
      // the same words of last week are another answer
      await does('comments_are_behind', { seconds: 0 })
      await later(7 * DAY)
      fault({ fault: 'error_500', method: 'POST', path: '/youtube/v3/comments', times: 9 })
      const again = call('answer-comment', input)
      expect((await world.connector.write(again)).kind).not.toBe('done')
      world.apps.clearFaults()
      await tillDone(again)
      expect(there()).toHaveLength(2)
    })
    test('an insult is hidden without its words in the question, and shown again', async () => {
      const id = comment('You are all idiots')
      const agreed = await shown('hide-comment', { comment: id })
      expect(agreed).toMatchObject({ as: { handle: '@fabrikam' }, facts: [{ kind: 'stands_in' }, { kind: 'seen_by', value: 'Nobody any more' }] })
      expect(JSON.stringify(agreed)).not.toContain('idiots')
      await done('hide-comment', { comment: id }, { agreed })
      expect(state().comments.find((one: any) => one.comment === id).state).toBe('rejected')
      await done('show-comment', { comment: id })
      expect(state().comments.find((one: any) => one.comment === id).state).toBe('published')
      await notDone('hide-comment', { comment: (await commentBelow(video('My Luna'))) }, /below a video of somebody else/)
    })
    test('one that YouTube holds back is let through', async () => {
      await done('show-comment', { comment: comment('Cheap lamps') })
      expect(await read('read-comments', { waiting: true })).toEqual([])
    })
    test('only an own one can be deleted, and it goes once', async () => {
      await notDone('delete-comment', { comment: comment('You are all idiots') }, /Somebody else has written this comment/)
      const id = comment('Yes, from 2015')
      expect(await shown('delete-comment', { comment: id })).toMatchObject({ parts: [{ text: 'Yes, from 2015 on.' }] })
      fault({ fault: 'lost_answer', method: 'DELETE', times: 9 })
      const wants = call('delete-comment', { comment: id })
      expect((await world.connector.write(wants)).kind).toBe('not_known')
      world.apps.clearFaults()
      await tillDone(wants)
      expect(state().comments.some((one: any) => one.comment === id)).toBeFalse()
      await notDone('delete-comment', { comment: id }, /./, 'not_found')
    })
    const commentBelow = async (id: string): Promise<string> => (await does('comment', { video: id, text: 'Nice', as: 'una' })).comment
  })

  describe('a new comment starts work', () => {
    test('once each, only with the wanted words or below the wanted video, and never an own one', async () => {
      await does('comment', { video: repair(), text: 'My LAMP is dark', as: 'kim' })
      world.later(MINUTE)
      await does('comment', { video: video('Luna in the evening'), text: 'Nice', as: 'una' })
      await does('comment', { video: repair(), text: 'Ask us about each lamp', as: 'fabrikam' })
      await does('comment', { video: repair(), text: 'Buy at http://bad.test', as: 'kim', held: true })
      world.later(MINUTE)
      expect((await world.entries('comment-came')).map((one) => one.text).toSorted()).toEqual(['My LAMP is dark', 'Nice'])
      expect((await world.entries('comment-came', { words: 'lamp' })).map((one) => one.text)).toEqual(['My LAMP is dark'])
      expect((await world.entries('comment-came', { video: `https://youtu.be/${video('Luna in the evening')}` })).map((one) => one.text)).toEqual(['Nice'])
      world.later(20 * MINUTE)
      expect(await world.entries('comment-came')).toEqual([])
    })
  })

  test('the day of YouTube is used up: it says until when, and a search has a count of its own', async () => {
    await does('quota', { left: 0, of: 'searches' })
    await notRead('find-videos', { words: 'lamp' }, /takes no more calls of this kind today.*Its other calls go on/, 'day_used_up')
    expect(await world.connector.read(call('find-videos', { words: 'lamp' }))).toMatchObject({ kind: 'not_sent', code: 'day_used_up', message: expect.stringMatching(/of this kind today, so it was not called\. It is asked again in 10 minutes\. Its other calls go on\./) })
    expect(await read('list-videos-of-channel', {})).toHaveLength(5)
    await does('quota', { left: 0 })
    await notDone('answer-comment', { comment: comment('Does it also fit'), text: 'x' }, /./, 'day_used_up')
  })
  test('an account without a channel, a channel that YouTube has closed, and a sign-in with fewer rights', async () => {
    await signIn('eddie')
    await notRead('list-videos-of-channel', {}, /has no channel at YouTube/)
    await notRead('read-video', { video: sol() }, /shows no video/)
    await signIn('mia', 'youtube.readonly')
    await notDone('delete-video', { video: repair() }, /./, 'not_allowed')
    await notRead('read-comments', { video: repair() }, /./, 'not_allowed')
    await signIn('mia')
    await does('close_channel', { of: 'fabrikam' })
    await notDone('answer-comment', { comment: comment('Does it also fit'), text: 'x' }, /is suspended/, 'server_refused')
  })
  test('one company never sees the other', async () => {
    const [secret, talk] = [sol(), comment('You are all idiots')]
    await signIn('grace')
    expect((await read('list-videos-of-channel', {})).map((one: any) => one.title)).toEqual(['Globex, inside'])
    expect(await read('read-comments', {})).toEqual([])
    await notDone('change-video', { video: secret, title: 'Mine' }, /shows no video/)
    await notDone('change-video', { video: repair(), title: 'Mine' }, /not one of the channel/)
    await notDone('hide-comment', { comment: talk }, /below a video of somebody else/)
  })
})

/** YouTube of the made-up Google (APP-2, #2147). The documents are named in `infra/dev/fake-apps/google/youtube.ts`. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { startFakeApps, youtubeChannel, type FakeApps } from '../../fake-apps.ts'
import { googleOf, refusal } from './google-help.ts'
import { notRefused, type Wrong } from './help.ts'

// eleven in the evening in California
const START = new Date('2027-03-31T06:00:00Z')
const [SECOND, HOUR, DAY] = [1_000, 3_600_000, 86_400_000]
let apps: FakeApps
let time = START
const later = (ms: number) => void (time = new Date(time.getTime() + ms))
beforeAll(async () => { apps = await startFakeApps({ port: 0, now: () => time }) })
afterAll(() => apps.stop())
const { asPerson, call } = googleOf(() => apps, () => time.getTime())
let mia = ''
beforeEach(async () => {
  time = START
  apps.reset()
  mia = await asPerson('mia', 'youtube.force-ssl', 'yt-analytics.readonly')
})
const does = (command: string, input: object = {}) => apps.do('google', command, input) as any
const state = () => (apps.state('google') as any).youtube
const at = 'youtube.googleapis.com/youtube/v3'
const get = (rest: string, access = mia) => call(access, 'GET', `${at}/${rest}`)
const video = (title: string): string => state().videos.find((one: any) => one.title.startsWith(title)).video
const found = async (rest: string, access = mia) => (await get(rest, access)).body.items
const film = (bytes: number) => Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(bytes - 12, 1)])
const bring = (about: object, bytes: Uint8Array, access = mia) => call(access, 'POST', `youtube.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status`, about, { 'x-upload-content-type': 'video/mp4', 'x-upload-content-length': String(bytes.byteLength) })

describe('videos', () => {
  it('a private one is shown to its channel only, and nobody is told that it is there', async () => {
    const eddie = await asPerson('eddie', 'youtube.readonly')
    const [open, listed, secret] = [video('How to'), video('For our'), video('The new lamp')]
    expect((await found(`videos?part=snippet,status&id=${open},${listed},${secret}`)).map((one: any) => one.status.privacyStatus)).toEqual(['public', 'unlisted', 'private'])
    expect((await found(`videos?part=snippet&id=${open},${listed},${secret}`, eddie)).map((one: any) => one.id)).toEqual([open, listed])
    expect(await refusal(get(`videos?part=processingDetails&id=${open}`, eddie))).toEqual([403, 'forbidden'])
    expect(await refusal(get('videos?part=snippet'))).toEqual([400, 'missingRequiredParameter'])
    expect(await refusal(get(`videos?part=nothing&id=${open}`))).toEqual([400, 'unknownPart'])
  })
  it('a search finds only public ones, and writes their titles as HTML', async () => {
    const [one] = await found('search?part=snippet&type=video&q=evening')
    expect(one.snippet.title).toBe('Luna in the evening: what&#39;s new?')
    expect((await found('search?part=snippet&type=video&q=fair'))).toEqual([])
    expect((await found('search?part=snippet&type=video&q=fair&forMine=true')).map((each: any) => each.id.videoId)).toEqual([video('The new lamp')])
    expect(await refusal(get('search?part=snippet&q=lamp&forMine=true'))).toEqual([400, 'invalidSearchFilter'])
    expect(await refusal(get('search?part=snippet&type=video&q=lamp&forMine=true&videoDuration=short'))).toEqual([400, 'invalidSearchFilter'])
    expect(await refusal(get(`search?part=snippet&q=lamp&publishedAfter=${encodeURIComponent('2027-04-02T00:00:00Z')}`))).toEqual([400, 'badRequest'])
  })
  it('what a change leaves out is empty afterwards, and without title and category there is none', async () => {
    const id = video('How to')
    const change = (body: object, part = 'snippet', access = mia) => call(access, 'PUT', `${at}/videos?part=${part}`, { id, ...body })
    expect(await refusal(change({ snippet: { title: 'x' } }))).toEqual([400, 'invalidCategoryId'])
    expect(await refusal(change({ snippet: { categoryId: '26' } }))).toEqual([400, 'invalidTitle'])
    expect(await refusal(change({ snippet: { categoryId: '26', title: 'a < b' } }))).toEqual([400, 'invalidTitle'])
    expect((await change({ snippet: { title: 'New', categoryId: '26' } })).body.snippet).toMatchObject({ title: 'New', description: '' })
    expect(await refusal(change({ status: { privacyStatus: 'public', publishAt: '2027-05-01T10:00:00Z' } }, 'status'))).toEqual([400, 'invalidPublishAt'])
    // it was public before, and then YouTube takes no time for it
    expect(await refusal(change({ status: { privacyStatus: 'private', publishAt: '2027-04-01T10:00:00Z' } }, 'status'))).toEqual([400, 'invalidPublishAt'])
    const next = video('The new lamp')
    expect((await call(mia, 'PUT', `${at}/videos?part=status`, { id: next, status: { privacyStatus: 'private', publishAt: '2027-04-01T10:00:00Z' } })).body.status).toMatchObject({ privacyStatus: 'private', publishAt: '2027-04-01T10:00:00Z', embeddable: false })
    later(2 * DAY)
    expect((await get(`videos?part=status&id=${next}`, await asPerson('grace', 'youtube.readonly'))).body.items[0].status.privacyStatus).toBe('public')
    expect(await refusal(change({ snippet: { title: 'x', categoryId: '1' } }, 'snippet', await asPerson('grace', 'youtube')))).toEqual([403, 'forbidden'])
    expect(await refusal(call(await asPerson('mia', 'youtube'), 'DELETE', `${at}/videos?id=nothing`))).toEqual([404, 'videoNotFound'])
  })
  it('a new one comes in parts, goes on after a break, and is worked on for a while', async () => {
    await does('works_on_videos_for', { seconds: 30 })
    const bytes = film(700_000)
    const begun = await bring({ snippet: { title: 'Sol' }, status: { privacyStatus: 'private', selfDeclaredMadeForKids: false } }, bytes)
    const link = begun.headers.get('location')!
    const put = (from: number, to: number) => call('none', 'PUT', link, bytes.subarray(from, to), { 'content-range': `bytes ${from}-${to - 1}/${bytes.byteLength}`, 'content-type': 'video/mp4' })
    expect((await put(0, 262_144)).status).toBe(308)
    const asked = await call('none', 'PUT', link, undefined, { 'content-range': `bytes */${bytes.byteLength}` })
    expect([asked.status, asked.headers.get('range')]).toEqual([308, 'bytes=0-262143'])
    const made = await put(262_144, 700_000)
    expect([made.status, made.body.status]).toMatchObject([201, { uploadStatus: 'uploaded', privacyStatus: 'private' }])
    later(31 * SECOND)
    expect((await found(`videos?part=status,processingDetails&id=${made.body.id}`))[0]).toMatchObject({ status: { uploadStatus: 'processed' }, processingDetails: { processingStatus: 'succeeded' } })
    const eddie = await asPerson('eddie', 'youtube.upload')
    const [his] = [await bring({ snippet: { title: 'x' } }, film(12), eddie)]
    expect(await refusal(call('none', 'PUT', his.headers.get('location')!, film(12), { 'content-type': 'video/mp4' }))).toEqual([401, 'youtubeSignupRequired'])
  })
  it('a picture is a JPG or a PNG, for an own video', async () => {
    const set = (id: string, bytes: Uint8Array) => call(mia, 'POST', `youtube.googleapis.com/upload/youtube/v3/thumbnails/set?videoId=${id}&uploadType=media`, bytes, { 'content-type': 'image/png' })
    expect(await refusal(set(video('How to'), Buffer.from('GIF89a')))).toEqual([400, 'invalidImage'])
    expect(await refusal(set(video('My Luna'), Buffer.from('\x89PNG', 'latin1')))).toEqual([403, 'forbidden'])
    expect((await set(video('How to'), Buffer.from('\x89PNG', 'latin1'))).status).toBe(200)
    expect((await found(`videos?part=contentDetails&id=${video('How to')}`))[0].contentDetails.hasCustomThumbnail).toBe(true)
  })
})

describe('captions', () => {
  it('everybody sees which there are, and only the channel gets the text', async () => {
    const all = await found(`captions?part=id,snippet&videoId=${video('How to')}`)
    expect(all.map((one: any) => one.snippet.language)).toEqual(['en', 'de'])
    const text = await call(mia, 'GET', `${at}/captions/${all[0].id}?tfmt=vtt`)
    expect(text.text).toStartWith('WEBVTT\n')
    expect(text.text).toContain('00:00:03.200 --> 00:00:07.500\nFirst take the plug out,\nand wait a minute &amp; a half.')
    const [kims] = await found(`captions?part=id&videoId=${video('My Luna')}`)
    expect(await refusal(get(`captions/${kims.id}?tfmt=vtt`))).toEqual([403, 'forbidden'])
    expect(await refusal(get(`captions/${all[0].id}?tfmt=pdf`))).toEqual([400, 'couldNotConvert'])
    expect(await refusal(get(`captions?part=id&videoId=${video('How to')}`, await asPerson('mia', 'youtube.readonly')))).toEqual([403, 'insufficientPermissions'])
  })
  it('a language and a name are there once', async () => {
    const set = (language: string, text: string) => {
      const [line, about] = ['l1ne', { snippet: { videoId: video('Luna in'), language, name: '' } }]
      return call(mia, 'POST', 'youtube.googleapis.com/upload/youtube/v3/captions?uploadType=multipart&part=snippet', Buffer.from(`--${line}\r\nContent-Type: application/json\r\n\r\n${JSON.stringify(about)}\r\n--${line}\r\nContent-Type: application/octet-stream\r\n\r\n${text}\r\n--${line}--\r\n`), { 'content-type': `multipart/related; boundary=${line}` })
    }
    expect((await set('de', 'WEBVTT\n\n00:00.000 --> 00:02.000\nHallo\n')).body.snippet).toMatchObject({ status: 'serving', language: 'de' })
    expect(await refusal(set('de', 'WEBVTT\n\n00:00.000 --> 00:02.000\nHallo\n'))).toEqual([409, 'captionExists'])
    expect((await set('fr', 'nothing with a time')).body.snippet).toMatchObject({ status: 'failed', failureReason: 'unknownFormat' })
  })
})

describe('comments', () => {
  const answer = (parentId: string, textOriginal: string, access = mia) => call(access, 'POST', `${at}/comments?part=snippet`, { snippet: { parentId, textOriginal } })
  it('stand there with their answers, and those that wait are shown to the channel only', async () => {
    const threads = await found(`commentThreads?part=snippet,replies&videoId=${video('How to')}&textFormat=plainText`)
    expect(threads.map((one: any) => one.snippet.topLevelComment.snippet.textDisplay)).toEqual(['Thank you! It works again <3 & my kids are happy', 'Does it also fit the old Luna?'])
    expect(threads[1].replies.comments[0].snippet).toMatchObject({ textDisplay: 'Yes, from 2015 on.', textOriginal: 'Yes, from 2015 on.' })
    expect(threads[0].snippet.topLevelComment.snippet.textOriginal).toBeUndefined()
    const waits = `commentThreads?part=snippet&allThreadsRelatedToChannelId=${youtubeChannel('fabrikam')}&moderationStatus=heldForReview`
    expect(await found(waits)).toHaveLength(1)
    expect(await refusal(get(waits, await asPerson('grace', 'youtube.force-ssl')))).toEqual([403, 'forbidden'])
    expect(await refusal(get(`commentThreads?part=snippet&videoId=${video('No comments')}`))).toEqual([403, 'commentsDisabled'])
    expect(await refusal(get(`commentThreads?part=snippet&videoId=${video('How to')}&allThreadsRelatedToChannelId=x`))).toEqual([400, 'incompatibleParameters'])
  })
  it('an answer stands below the first comment only', async () => {
    const { comment } = await does('comment', { video: video('How to'), text: 'How much?' })
    const made = await answer(comment, 'Ten euros')
    expect(made.body.snippet).toMatchObject({ textDisplay: 'Ten euros', parentId: comment })
    expect(await refusal(answer(made.body.id, 'Or nine'))).toEqual([400, 'operationNotSupported'])
    expect(await refusal(answer('nothing', 'x'))).toEqual([404, 'parentCommentNotFound'])
    expect(await refusal(answer(comment, ' '))).toEqual([400, 'commentTextRequired'])
    expect(await refusal(answer(comment, 'x', await asPerson('eddie', 'youtube.force-ssl')))).toEqual([403, 'ineligibleAccount'])
    expect(await refusal(call(mia, 'DELETE', `${at}/comments?id=${comment}`))).toEqual([400, 'processingFailure'])
    expect((await call(mia, 'DELETE', `${at}/comments?id=${made.body.id}`)).status).toBe(204)
  })
  it('a hidden one is not in the list, and only the channel can hide it', async () => {
    const idiots = state().comments.find((one: any) => one.text.includes('idiots')).comment
    const set = (what: string, access = mia, id = idiots) => call(access, 'POST', `${at}/comments/setModerationStatus?id=${id}&moderationStatus=${what}`)
    expect(await refusal(set('rejected', await asPerson('grace', 'youtube.force-ssl')))).toEqual([400, 'processingFailure'])
    expect((await set('rejected')).status).toBe(204)
    expect(await found(`commentThreads?part=id&videoId=${video('Luna in')}`)).toEqual([])
    await set('published')
    expect(await found(`commentThreads?part=id&videoId=${video('Luna in')}`)).toHaveLength(1)
  })
})

it('channels and playlists: by name or number, and an account without a channel has none', async () => {
  const [own] = await found('channels?part=snippet,statistics,contentDetails&mine=true')
  expect(own).toMatchObject({ id: youtubeChannel('fabrikam'), snippet: { title: 'Fabrikam', customUrl: '@fabrikam' }, statistics: { subscriberCount: '12400' } })
  expect((await found('channels?part=statistics&forHandle=kimkunde'))[0].statistics).toMatchObject({ hiddenSubscriberCount: true })
  expect((await get('channels?part=id&mine=true', await asPerson('eddie', 'youtube.readonly'))).body.items).toBeUndefined()
  expect((await found('playlists?part=snippet,status&mine=true')).map((one: any) => one.status.privacyStatus)).toEqual(['public', 'private'])
  expect(await found(`playlists?part=snippet&channelId=${own.id}`, await asPerson('grace', 'youtube.readonly'))).toHaveLength(1)
  expect(await found(`playlistItems?part=contentDetails&playlistId=${own.contentDetails.relatedPlaylists.uploads}&maxResults=50`)).toHaveLength(5)
  expect(await refusal(get('playlistItems?part=id&playlistId=PLnothing'))).toEqual([404, 'playlistNotFound'])
  expect(await refusal(get(`playlists?part=id&channelId=UCnothing`))).toEqual([404, 'channelNotFound'])
  await does('close_channel', { of: 'fabrikam' })
  expect(await refusal(call(mia, 'DELETE', `${at}/videos?id=${video('How to')}`))).toEqual([403, 'authenticatedUserAccountSuspended'])
})

it('the day has so many units, searches and uploads, and begins at midnight in California', async () => {
  const search = () => refusal(get('search?part=id&type=video&q=lamp'))
  for (let count = 0; count < 100; count++) await get('search?part=id&type=video&q=lamp')
  expect(await search()).toEqual([403, 'quotaExceeded'])
  expect((await get('channels?part=id&mine=true')).status).toBe(200)
  later(HOUR + SECOND)
  mia = await asPerson('mia', 'youtube.force-ssl')
  expect((await search())[0]).toBe(200)
  await does('quota', { left: 199 })
  const [caption] = (await does('captions', { video: video('How to'), lines: 2 })) && state().captions
  expect(await refusal(get(`captions/${caption.caption}?tfmt=vtt`))).toEqual([403, 'quotaExceeded'])
  expect((await does('quota')).used).toMatchObject({ 'searches/2027-03-30': 100, 'searches/2027-03-31': 1 })
})

it('the numbers: by day or by video, for own ones, and not of the last two days', async () => {
  const report = (more: Record<string, string>, access = mia) => call(access, 'GET', `youtubeanalytics.googleapis.com/v2/reports?${new URLSearchParams({ ids: 'channel==MINE', startDate: '2027-03-20', endDate: '2027-03-31', metrics: 'views,likes', ...more })}`)
  const days = (await report({ dimensions: 'day' })).body
  expect(days.columnHeaders.map((one: any) => one.name)).toEqual(['day', 'views', 'likes'])
  expect(days.rows.at(-1)[0]).toBe('2027-03-29')
  expect(await refusal(report({ dimensions: 'video' }))).toEqual([400, 'badRequest'])
  const tops = (await report({ dimensions: 'video', sort: '-views', maxResults: '10' })).body.rows
  expect(tops[0][1]).toBeGreaterThanOrEqual(tops[1][1])
  expect((await report({ filters: `video==${video('How to')}` })).body.rows).toHaveLength(1)
  expect(await refusal(report({ filters: `video==${video('My Luna')}` }))).toEqual([403, 'forbidden'])
  expect(await refusal(report({ metrics: 'fame' }))).toEqual([400, 'badRequest'])
  expect(await refusal(report({}, await asPerson('mia', 'yt-analytics.readonly')))).toEqual([403, 'insufficientPermissions'])
  expect((await report({ startDate: '2027-03-30' })).body.rows).toBeUndefined()
})

it('a method takes no name that its page does not have', async () => {
  const wrong: Wrong[] = [
    ['a name in the query', () => get('videos?part=id&id=x&colour=red'), 400, 'Unknown name "colour"'],
    ['a name in the body', () => call(mia, 'POST', `${at}/comments?part=id`, { snippet: {}, colour: 'red' }), 400, 'Unknown name "colour"'],
    ['a name in the snippet', () => call(mia, 'PUT', `${at}/videos?part=snippet`, { id: video('How to'), snippet: { title: 'x', categoryId: '1', colour: 'red' } }), 400, 'Unknown name "colour"'],
    ['a part that the request does not name', () => call(mia, 'PUT', `${at}/videos?part=snippet`, { id: video('How to'), snippet: { title: 'x', categoryId: '1' }, status: {} }), 400, 'unexpectedPart'],
    ['more than fifty numbers', () => get(`videos?part=id&id=${'x,'.repeat(51)}`), 400, 'at most 50'],
  ]
  expect(await notRefused(wrong)).toEqual([])
})

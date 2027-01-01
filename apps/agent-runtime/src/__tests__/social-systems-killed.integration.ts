/**
 * X, YouTube, Instagram and Instantly (APP-2) with the real program as processes of its own, which are killed again and again while they work: each post, each answer, each video,
 * each picture, each campaign and each person is there once. Some posts have a yes for a later time, and that time comes while the programs fall.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { DEV_GOOGLE, DEV_INSTAGRAM, DEV_X, type FakeApps, instantlyKey, jpegOf, startFakeApps } from '../../../../infra/dev/fake-apps.ts'
import { names } from './falling-programs.ts'
import { filesOfOffice, FREE } from './google-office.ts'
import { LESS_THAN_A_MINUTE, ProgramsWithSystems, type SlowLine, slowLine } from './programs-with-systems.ts'
import { at, flow, step } from './social-office.ts'

setDefaultTimeout(1_500_000)

const TEXT = { type: 'string', maxLength: 200 }
const FILE = { type: 'string', format: 'file' }
const KINDS = ['post', 'post-later', 'answer', 'film', 'reply', 'picture', 'campaign', 'lead'] as const
type Kind = (typeof KINDS)[number]
/** `check`: how the program sees afterwards that it happened. `late`: all of them show at once what was done, so nobody has to wait five minutes until it is said that a call did not arrive. */
const once = (read: string, input: object, expected: string, more: object = {}) => ({ key: ['${run.caseId}'], effect: 'final', undo: null, ...FREE, check: { read, with: input, expect: expected, late: '90s' }, ...more })
/** When a look proves that nothing has happened, the step does it again. */
const doing = (id: Kind, fields: Record<string, object>, given: object) => flow(id, `Do ${id}`, fields, [step('work', 'Do it', { kind: 'action', action: id, with: given, retry: { attempts: 5, wait: '1s' } })])
const [ASKS, HAS_TEXT] = [{ approval: { when: 'always', by: 'role:shop-lead', stand_in: 'role:shop-team', deadline: '24h' } }, 'contains(pick(${output}, "text"), ${input.text})']
const POST = { takes: ['text'], gives: ['post', 'link'] }
/** `video`, `picture`: those under which people have written. */
const filesWith = (video: string, picture: string) => filesOfOffice(
  Object.fromEntries(Object.entries({ x: 'X', youtube: 'YouTube', instagram: 'Instagram', instantly: 'Instantly' }).map(([app, title]) => [app, { kind: 'app', app, title, access: 'itself' }])),
  at('x', 'our-posts', 'read-posts-of', 'What we wrote', { takes: [], values: { account: '@fabrikam', withAnswers: true }, gives: ['post', 'text'] }),
  at('youtube', 'comments', 'read-comments', 'Comments under a video', { takes: ['video'], gives: ['comment', 'text'] }),
  at('youtube', 'our-videos', 'list-videos-of-channel', 'Our videos', { takes: [], gives: ['video', 'title'] }),
  at('instagram', 'pictures', 'list-posts', 'What we posted', { takes: [], gives: ['post', 'text'] }),
  at('instagram', 'talk', 'read-comments', 'Comments under a picture', { takes: ['post'], gives: ['comment', 'text'] }),
  at('instantly', 'campaigns', 'find-campaigns', 'Campaigns with a name', { takes: ['name'], gives: ['campaign', 'name'] }),
  at('instantly', 'leads', 'find-leads', 'People of a campaign', { takes: ['campaign'], gives: ['lead', 'mail'] }),
  at('x', 'post', 'write-post', 'Write a post', { ...POST, decides: once('our-posts', {}, HAS_TEXT) }),
  at('x', 'post-later', 'write-post', 'Write a post when somebody says so', { ...POST, decides: once('our-posts', {}, HAS_TEXT, ASKS) }),
  at('youtube', 'answer', 'answer-comment', 'Answer a comment', { takes: ['comment', 'text'], decides: once('comments', { video }, HAS_TEXT) }),
  at('youtube', 'film', 'upload-video', 'Bring a video', { takes: ['file', 'title', 'text', 'forChildren'], decides: once('our-videos', {}, 'contains(pick(${output}, "title"), ${input.title})') }),
  at('instagram', 'reply', 'answer-comment', 'Answer a comment there', { takes: ['comment', 'text'], decides: once('talk', { post: picture }, HAS_TEXT) }),
  at('instagram', 'picture', 'write-post', 'Post a picture', { takes: ['text', 'pictures', 'pictureTexts'], decides: once('pictures', {}, HAS_TEXT) }),
  at('instantly', 'campaign', 'make-campaign', 'Make a campaign', { takes: ['name', 'mails', 'senders', 'zone'], decides: once('campaigns', { name: '${input.name}' }, 'len(${output}) > 0') }),
  at('instantly', 'lead', 'add-leads', 'Bring somebody', { takes: ['campaign', 'people'], decides: once('leads', { campaign: '${input.campaign}' }, 'contains(pick(${output}, "mail"), join(pick(${input.people}, "mail"), ""))') }),
  doing('post', {}, { text: 'News: ${input.name}' }),
  doing('post-later', {}, { text: 'Later: ${input.name}' }),
  doing('answer', { comment: TEXT }, { comment: '${input.comment}', text: 'Thank you, ${input.name}' }),
  doing('film', { file: FILE }, { file: '${input.file}', title: 'Film ${input.name}', text: 'How it is done', forChildren: false }),
  doing('reply', { comment: TEXT }, { comment: '${input.comment}', text: 'Thank you, ${input.name}' }),
  doing('picture', { file: FILE }, { text: 'Look: ${input.name}', pictures: ['${input.file}'], pictureTexts: ['A lamp on a table'] }),
  doing('campaign', {}, { name: 'To ${input.name}', mails: [{ subject: 'A lamp', text: 'Good morning' }], senders: ['sales@fabrikam-lamps.test'], zone: 'Europe/Berlin' }),
  doing('lead', { campaign: TEXT }, { campaign: '${input.campaign}', people: [{ mail: '${input.name}@firm.test' }] }),
  ['tests/comes-back.yaml', JSON.stringify({ id: 'comes-back', title: 'A post is written', workflow: 'post', input: { name: 'one' }, must: true, expect: { actions: [{ action: 'post', times: 1 }] } })],
)

let apps: FakeApps
/** Between the programs and the systems, so that they fall while an answer is on its way. */
let line: SlowLine
let programs: ProgramsWithSystems
const on = (system: string) => apps.state(system as never) as any
/** A video and a picture that people have written under, each with one comment. */
let under: { film: { video: string; comment: string }; picture: { post: string; comment: string } }
let campaign: string

beforeAll(async () => {
  apps = await startFakeApps({ port: 0 })
  line = slowLine(apps.url)
  const [film, picture] = [on('google').youtube.comments.find(({ by, answers }: any) => by === 'kim' && answers === null), on('instagram').comments.find(({ by, answers }: any) => by === 'kim_kunde' && answers === null)]
  under = { film, picture }
  campaign = on('instantly')[0].campaigns.find(({ name }: any) => name === 'Spring offers for lamps').id
  const agreed = (id: string, key: string, workflows: readonly Kind[], actions: readonly string[]) => ({ settings: { sign_in: { area: { client_id: id } }, asks_nobody: actions }, key, agreesAs: 'mia', workflows })
  programs = await ProgramsWithSystems.open(line, {
    x: agreed(DEV_X.clientId, DEV_X.clientSecret, ['post', 'post-later'], ['write-post']),
    youtube: agreed(DEV_GOOGLE.client.clientId, DEV_GOOGLE.client.clientSecret, ['answer', 'film'], ['answer-comment']),
    instagram: agreed(DEV_INSTAGRAM.clientId, DEV_INSTAGRAM.clientSecret, ['reply', 'picture'], ['answer-comment', 'write-post']),
    instantly: { settings: { sign_in: 'key', asks_nobody: ['add-leads'] }, key: instantlyKey('fabrikam'), workflows: ['campaign', 'lead'] },
  }, filesWith(film.video, picture.post), ['connections', 'files'], { more: '    files: { links: { minutes: 10 } }\n', isReachable: true })
}, 60_000)
afterAll(async () => {
  await programs?.drop()
  await line?.close()
  await apps?.stop()
})

interface Work { name: string; workflow: Kind; input: () => Promise<Record<string, string>> }
/** So many of each kind. `sign`: what their names begin with. */
function worksOf(sign: string, count: number): { all: Work[]; check(): void } {
  const of = Object.fromEntries(KINDS.map((kind, n) => [kind, names(`${sign}${n}-`, count)])) as Record<Kind, string[]>
  // the beginning of an MP4, and then nothing
  const film = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypmp42'), Buffer.alloc(300_000, 7)])
  const inputs: Partial<Record<Kind, () => Promise<Record<string, string>>>> = {
    answer: async () => ({ comment: under.film.comment }), reply: async () => ({ comment: under.picture.comment }), lead: async () => ({ campaign }),
    film: async () => ({ file: await programs.give('film.mp4', film) }), picture: async () => ({ file: await programs.give('lamp.jpg', jpegOf(1080, 1080)) }),
  }
  const [youtube, instagram, instantly] = [on('google').youtube, on('instagram'), on('instantly')[0]]
  const before = { posts: on('x').posts.length, videos: youtube.videos.length, answers: youtube.comments.length, pictures: instagram.posts.length, replies: instagram.comments.length, campaigns: instantly.campaigns.length, leads: instantly.leads.length }
  return {
    all: KINDS.flatMap((workflow) => of[workflow].map((name) => ({ name, workflow, input: inputs[workflow] ?? (async () => ({})) }))),
    check() {
      const [xs, tube, pictures, mails] = [on('x').posts, on('google').youtube, on('instagram'), on('instantly')[0]]
      const times = (all: any[], field: string, wanted: string[]) => wanted.map((text) => all.filter((one) => one[field] === text).length)
      const ones = (kind: Kind) => of[kind].map(() => 1)
      const as = (kind: Kind, words: string) => of[kind].map((name) => `${words}${name}`)
      expect(times(xs, 'text', as('post', 'News: '))).toEqual(ones('post'))
      expect(times(xs, 'text', as('post-later', 'Later: '))).toEqual(ones('post-later'))
      expect(times(tube.comments, 'text', as('answer', 'Thank you, '))).toEqual(ones('answer'))
      expect(times(tube.videos, 'title', as('film', 'Film '))).toEqual(ones('film'))
      expect(times(pictures.comments, 'text', as('reply', 'Thank you, '))).toEqual(ones('reply'))
      expect(times(pictures.posts, 'text', as('picture', 'Look: '))).toEqual(ones('picture'))
      expect(times(mails.campaigns, 'name', as('campaign', 'To '))).toEqual(ones('campaign'))
      expect(times(mails.leads, 'email', of.lead.map((name) => `${name}@firm.test`))).toEqual(ones('lead'))
      // and nothing else has come
      expect({ posts: xs.length, videos: tube.videos.length, answers: tube.comments.length, pictures: pictures.posts.length, replies: pictures.comments.length, campaigns: mails.campaigns.length, leads: mails.leads.length }).toEqual({
        posts: before.posts + 2 * count, videos: before.videos + count, answers: before.answers + count, pictures: before.pictures + count, replies: before.replies + count, campaigns: before.campaigns + count, leads: before.leads + count,
      })
    },
  }
}
const begin = async ({ name, workflow, input }: Work): Promise<unknown> => programs.post(`/workflows/${workflow}/runs`, { input: { name, ...(await input()) } })
/** Each run is done, and nobody has to look what became of an action. Whoever is asked says yes, for a moment that is near. */
async function whenDone(all: readonly Work[], withinMs?: number): Promise<void> {
  const states = await programs.whenOver(all.map(({ name }) => name), withinMs)
  expect(all.flatMap(({ name }) => (states[name] === 'done' ? [] : [[name, states[name]]]))).toEqual([])
  expect(await programs.unknown()).toEqual([])
}
/** How many posts have been asked about until now. */
let asked = 0
/** Says yes for a moment between two and eight seconds ahead to whatever waits for one, until so many more have it. */
async function putOff(count: number): Promise<void> {
  asked += count
  for (const last = Date.now() + 180_000; ; await Bun.sleep(300)) {
    const agreed = await programs.sayYes('post-later', () => new Date(Date.now() + 2_000 + Math.random() * 6_000).toISOString())
    if (agreed >= asked) return
    if (Date.now() > last) throw new Error(`${asked - agreed} of ${count} got no yes in three minutes`)
  }
}

test('three programs are killed more than 50 times while they work in the four systems: each thing is there once, also what a yes let go out later', async () => {
  let [falls, runs, seconds] = [0, 0, 0]
  const cut = () => line.cut.before + line.cut.after
  // For less than a minute at a time: a call that was killed goes again after 70 seconds, and after its third time a run asks a person to look.
  // Once more until enough has fallen in the middle of a call, too: how many do is chance
  for (const sign of ['K', 'L', 'M', 'N', 'O', 'P']) {
    if (falls > 50 && cut() > 10) break
    const works = worksOf(sign, 9)
    runs += works.all.length
    const began = performance.now()
    // who is asked goes on saying yes after the last fall
    const agreed = putOff(9)
    falls += await programs.fallWhile(26, () => Promise.all(works.all.map(async (one) => (await Bun.sleep(Math.random() * 40_000), begin(one)))), LESS_THAN_A_MINUTE)
    seconds += (performance.now() - began) / 1_000
    await Promise.all([agreed, whenDone(works.all, 200_000)])
    works.check()
  }
  expect(falls).toBeGreaterThan(50)
  // else nothing was tried
  expect(cut()).toBeGreaterThan(10)
  console.log(`${falls} falls in ${Math.round(seconds)} seconds, ${runs} runs, ${line.cut.before} calls cut on their way, ${line.cut.after} answers cut on their way back`)
  await programs.stopAll()
})

test('the database is away for 30 seconds while they work: each thing is there once afterwards, and the program has not ended', async () => {
  const works = worksOf('D', 3)
  const { child } = await programs.withoutDatabase(30_000, () => [putOff(3), ...works.all.map(begin)])
  await whenDone(works.all, 200_000)
  works.check()
  expect(child.exitCode).toBeNull()
})

test('no key, no secret and no token of the four stands in the log or in a table', async () => {
  expect(await programs.keysSeen()).toEqual([])
})

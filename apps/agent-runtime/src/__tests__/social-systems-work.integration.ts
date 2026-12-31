/**
 * X, YouTube, Instagram and Instantly (APP-2) through a whole program: nothing that everybody can see goes out without the yes of a person, also when the package has forgotten to ask;
 * a yes can say when it goes out; a video comes private, and a yes of its own makes it public.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { packageOf } from '@nexgile/agent-runtime/triggers/testing'
import { AccountsWorld, pageOf } from './accounts-world.ts'
import { TestBrowser } from './browser.ts'
import { installedRelease } from './installed-release.ts'
import { jpegOf } from '../../../../infra/dev/fake-apps.ts'
import { MENTIONS, SOCIAL_FILES, SOCIAL_KEYS, socialLines, SYSTEM_OF, WITH_ACCOUNT } from './social-office.ts'
import { until } from './test-runs.ts'

const AREA = '/api/v1/areas/finance'
let world: AccountsWorld
/** Starts the runs. */
let otto: TestBrowser
/** Who starts a run cannot say yes to what it wants to do. */
let olivia: TestBrowser
const FILES = SOCIAL_FILES(...MENTIONS)
const on = (system: string) => world.apps.state(system as never) as any
const does = (system: string, command: string, input: object = {}): Promise<any> => world.apps.do(system as never, command, input as never) as Promise<any>

beforeAll(async () => {
  world = await AccountsWorld.open((_, apps) => socialLines(apps), SOCIAL_KEYS, undefined, 'features: [connections, files, flows]\n    files: { links: { minutes: 10 } }')
  olivia = new TestBrowser()
  for (const app of WITH_ACCOUNT) {
    const { visit } = await world.openAs('olivia', pageOf(app), olivia)
    const { status } = await olivia.open(`${(await world.press(olivia, visit)).to}&as=mia`)
    expect([app, status]).toEqual([app, 200])
  }
  otto = (await world.openAs('otto', '/sign-in')).browser
  const release = await installedRelease(world.program, { files: packageOf(FILES) })
  expect((await world.ask(otto, 'POST', `${AREA}/releases/${release}/activate`, { reason: 'For a test' })).body.error).toBeUndefined()
  const { id: sponsor } = (await world.ask(olivia, 'GET', '/api/v1/me')).body
  const day = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
  for (const [id, app] of [...Object.entries(SYSTEM_OF), ['mentions-of-the-day', 'x']] as const) expect((await world.ask(olivia, 'PUT', `${AREA}/identities/workflow/orders/${id}`, { sponsor, until: day, connections: { [app]: app } })).status).toBe(200)
}, 90_000)
afterAll(() => world?.drop())

let runs = 0
async function start(id: string, input: object): Promise<string> {
  const { status, body } = await world.ask(otto, 'POST', `${AREA}/workflows/${id}/runs`, { input: { name: `${id} ${++runs}`, ...input } })
  expect([status, body.error]).toEqual([201, undefined])
  return body.runId
}
const now = async (id: string) => (await world.ask(otto, 'GET', `${AREA}/runs/${id}`)).body
const isOver = (state: string) => ['done', 'failed', 'needs_person'].includes(state)
/** What the run gives when it is done. */
async function over(id: string): Promise<any> {
  let run: any
  await until('the run is over', async () => isOver((run = await now(id)).state), 20_000).catch(async (error) => {
    throw new Error(`${error.message}: ${JSON.stringify((await world.ask(otto, 'GET', `${AREA}/runs/${id}/events?after=2&limit=50`)).body.events.map(({ event }: any) => event)).slice(0, 4_000)}`)
  })
  expect([run.state, run.error]).toEqual(['done', null])
  return (await world.ask(otto, 'GET', `${AREA}/runs/${id}/events?after=${run.events - 1}&limit=1`)).body.events[0].event.output
}
const inbox = async (who: TestBrowser, more = ''): Promise<any[]> => (await world.ask(who, 'GET', `${AREA}/inbox${more}`)).body.entries
/** What waits for a person in this run, as the page has it. `not`: one that is known already. */
async function waiting(run: string, not: string[] = []): Promise<any> {
  let found: any
  await until('somebody is asked', async () => {
    const { state, error } = await now(run)
    if (isOver(state)) throw new Error(JSON.stringify({ state, error }))
    found = (await inbox(olivia, '?limit=100')).find((one: any) => one.kind === 'approval' && one.run === run && !not.includes(one.id))
    return found !== undefined
  }, 60_000)
  return approval(found.id)
}
const approval = async (id: string, who = olivia): Promise<any> => (await world.ask(who, 'GET', `${AREA}/approvals/${id}`)).body
const decide = async (id: string, body: object, who = olivia) => (await world.ask(who, 'POST', `${AREA}/approvals/${id}/decide`, body)).body
const fact = (asked: any, kind: string) => asked.shows.facts.find((one: any) => one.kind === kind)?.value
const soon = (ms: number): string => new Date(Date.now() + ms).toISOString()

describe('a yes that says when it goes out', () => {
  const posts = () => on('x').posts.filter(({ by }: any) => by === 'fabrikam')
  const texts = () => posts().map(({ text }: any) => text)

  test('until then nothing leaves, it stands in a list of its own, and at its time it goes out once as it was shown', async () => {
    const text = 'Our lamps can be repaired. Nothing is thrown away. 🛋️'
    const run = await start('tell', { text })
    const asked = await waiting(run)
    expect(asked.shows).toMatchObject({ as: { name: 'Fabrikam', handle: '@fabrikam' }, parts: [{ text }] })
    expect(Date.parse(asked.latest) - Date.now()).toBeGreaterThan(29 * 86_400_000)
    const goesAt = soon(4_000)
    expect(await decide(asked.id, { answer: 'yes', goesAt })).toMatchObject({ outcome: 'taken', approval: { state: 'open', goesAt } })
    expect([(await inbox(olivia)).filter(({ id }) => id === asked.id), (await inbox(olivia, '?later=yes')).map(({ id, goesAt: at }) => [id, at])]).toEqual([[], [[asked.id, goesAt]]])
    expect((await world.ask(olivia, 'GET', `${AREA}/inbox/count`)).body).toMatchObject({ waiting: 0, later: 1 })
    expect((await now(run)).state).toBe('waiting')
    expect((await world.ask(otto, 'GET', `${AREA}/runs?state=waiting`)).body.runs.find((one: any) => one.id === run).waitsFor).toMatchObject([{ about: 'time', id: asked.id, until: goesAt }])
    while (Date.now() < Date.parse(goesAt) - 200) {
      expect(texts()).not.toContain(text)
      await Bun.sleep(200)
    }
    const { link } = await over(run)
    expect(texts().filter((one: string) => one === text)).toHaveLength(1)
    expect(link).toStartWith('https://x.com/')
    expect(await approval(asked.id)).toMatchObject({ state: 'used', goesAt, decisions: [{ answer: 'yes', goesAt }] })
  }, 60_000)

  test('whoever may decide it can stop it until then, also somebody else, and whoever has said yes can name another time or let it go out now', async () => {
    const adam = (await world.openAs('adam', '/sign-in')).browser
    const stopped = await start('tell', { text: 'This one never goes out.' })
    const first = await waiting(stopped)
    await decide(first.id, { answer: 'yes', goesAt: soon(86_400_000) })
    expect((await approval(first.id)).you).toMatchObject({ may: false, mayStop: true, mayMove: true })
    const otto2 = await approval(first.id, otto)
    // the one who started it says neither yes nor stop
    expect(otto2.you).toMatchObject({ may: false, mayStop: false, mayMove: false })
    expect(await decide(first.id, { answer: 'no', reason: 'We wait for the price.' })).toMatchObject({ outcome: 'taken', approval: { state: 'refused' } })
    await until('the run stopped', async () => isOver((await now(stopped)).state), 10_000)

    const run = await start('tell', { text: 'This one goes out now.' })
    const second = await waiting(run)
    await decide(second.id, { answer: 'yes', goesAt: soon(86_400_000) })
    expect(await decide(second.id, { answer: 'yes', goesAt: soon(2 * 86_400_000) })).toMatchObject({ outcome: 'taken', approval: { state: 'open' } })
    expect(await decide(second.id, { answer: 'yes', goesAt: null })).toMatchObject({ outcome: 'taken', approval: { state: 'given', goesAt: null } })
    await over(run)
    expect([texts().includes('This one never goes out.'), texts().filter((one: string) => one === 'This one goes out now.').length]).toEqual([false, 1])
    expect((await inbox(adam, '?later=yes'))).toEqual([])
  }, 60_000)

  test('a time that cannot be is refused with its reason, and what is not shown can only go out now', async () => {
    const run = await start('tell', { text: 'A lamp for the winter.' })
    const { id, latest } = await waiting(run)
    for (const [goesAt, code] of [[soon(-1_000), 'time_over'], [latest, 'time_too_late'], [soon(100 * 86_400_000), 'time_too_late']] as const) expect(await decide(id, { answer: 'yes', goesAt })).toMatchObject({ outcome: 'refused', problem: { code } })
    expect((await world.ask(olivia, 'POST', `${AREA}/approvals/${id}/decide`, { answer: 'yes', goesAt: 'tomorrow' })).status).toBe(400)
    expect(await decide(id, { answer: 'no', reason: 'Later', goesAt: soon(60_000) })).toMatchObject({ outcome: 'refused', problem: { code: 'time_wrong' } })
    expect((await approval(id)).state).toBe('open')
    await decide(id, { answer: 'no', reason: 'No.' })
  }, 60_000)

  test('a stop of the area holds it at its time, and when it ends the post goes out', async () => {
    const text = 'The stop is over.'
    const run = await start('tell', { text })
    const { id } = await waiting(run)
    await decide(id, { answer: 'yes', goesAt: soon(2_500) })
    const { stopId } = (await world.ask(otto, 'POST', `${AREA}/stops`, { covers: 'area', form: 'pause', reason: 'We look at it' })).body.stop
    await Bun.sleep(4_500)
    expect(texts()).not.toContain(text)
    expect((await world.ask(otto, 'DELETE', `${AREA}/stops/${stopId}`, { reason: 'It is well' })).status).toBe(204)
    await over(run)
    expect(texts().filter((one: string) => one === text)).toHaveLength(1)
  }, 60_000)

  test('the picture that it shows has changed by then: nothing leaves with the yes of before, and somebody is asked anew', async () => {
    const { post } = await does('x', 'post', { text: '@fabrikam How long do you repair?', as: 'kim' })
    const run = await start('tell', { text: 'As long as there are parts.', answerTo: post })
    const { id, shows } = await waiting(run)
    expect(shows.parts[0].text).toBe('As long as there are parts.')
    await decide(id, { answer: 'yes', goesAt: soon(2_500) })
    // the account is another one by then
    await does('x', 'renamed', { as: 'mia', name: 'Fabrikam Lamps' })
    const next = await waiting(run, [id])
    expect([next.shows.as.name, (await approval(id)).state, texts().includes('As long as there are parts.')]).toEqual(['Fabrikam Lamps', 'withdrawn', false])
    expect((await approval(id)).replacedBy).toBe(next.id)
    await decide(next.id, { answer: 'yes' })
    await over(run)
    expect(texts().filter((one: string) => one === 'As long as there are parts.')).toHaveLength(1)
  }, 60_000)

  test('the post that it answers is gone by then: no answer to nothing stands there, and the run says why', async () => {
    const { post } = await does('x', 'post', { text: '@fabrikam Do you also buy lamps?', as: 'kim' })
    const run = await start('tell', { text: 'Not yet.', answerTo: post })
    const { id } = await waiting(run)
    await decide(id, { answer: 'yes', goesAt: soon(2_500) })
    await does('x', 'delete_post', { post })
    let last: any
    await until('the run is over', async () => isOver((last = await now(run)).state), 30_000)
    expect([last.state, last.error?.code, texts().includes('Not yet.')]).toEqual(['failed', 'bad_input', false])
  }, 60_000)
})

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
/** The beginning of an MP4, and then so many bytes of nothing. */
const film = (size: number): Buffer => Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypmp42'), Buffer.alloc(size - 12, 7)])
async function give(name: string, bytes: Uint8Array): Promise<string> {
  const response = await otto.send(`${world.address}${AREA}/files?name=${encodeURIComponent(name)}`, { method: 'POST', headers: { origin: new URL(world.address).origin, 'content-type': 'application/octet-stream' }, body: bytes as never })
  const { id, error } = (await response.json()) as any
  expect(error).toBeUndefined()
  return id
}

test('forty times something that everybody would see, and the package never says that a person has to be asked: forty times a person is asked, and nothing goes out', async () => {
  const youtube = () => on('google').youtube
  const mine = youtube().videos.filter(({ by }: any) => by === 'fabrikam').map(({ video }: any) => video as string)
  const [comment] = youtube().comments.filter(({ by }: any) => by !== 'fabrikam').map((one: any) => one.comment as string)
  const theirs = on('instagram').comments.find(({ text }: any) => text === 'You are all idiots').comment as string
  const { id: campaign } = on('instantly')[0].campaigns.find(({ name }: any) => name === 'Spring offers for lamps')
  const { list } = on('x').lists.find(({ name, by }: any) => name === 'Press' && by === 'fabrikam')
  // each run has files of its own
  const pictures = await Promise.all(Array.from({ length: 6 }, (_, n) => (n < 3 ? give(`lamp-${n}.jpg`, jpegOf(1080, 1080)) : give(`lamp-${n}.png`, PNG))))
  const wants: Array<[string, object]> = [
    ...Array.from({ length: 8 }, (_, n): [string, object] => ['tell', { text: `Everybody reads this (${n})` }]),
    ...Array.from({ length: 3 }, (_, n): [string, object] => ['picture', { text: `Look (${n})`, pictures: [pictures[n]], pictureTexts: ['A lamp of brass on a wooden table'] }]),
    ...Array.from({ length: 5 }, (_, n): [string, object] => ['film-answer', { comment, text: `An answer (${n})` }]),
    ...Array.from({ length: 5 }, (_, n): [string, object] => ['picture-answer', { comment: theirs, text: `An answer (${n})` }]),
    ...Array.from({ length: 5 }, (_, n): [string, object] => ['film-change', { video: mine[n % mine.length], who: 'everybody' }]),
    ...Array.from({ length: 3 }, (_, n): [string, object] => ['film-picture', { video: mine[n % mine.length], picture: pictures[3 + n] }]),
    ...Array.from({ length: 3 }, (_, n): [string, object] => ['put-on-list', { list, person: ['@kim_kunde', '@una_oneill', '@northwind_lamps'][n] }]),
    ...['film-hide', 'film-show'].map((id): [string, object] => [id, { comment }]), ...['picture-hide', 'picture-show'].map((id): [string, object] => [id, { comment: theirs }]),
    ...Array.from({ length: 4 }, (): [string, object] => ['campaign-on', { campaign }]),
  ]
  expect(wants).toHaveLength(40)
  const seen = () => JSON.stringify([on('x'), youtube(), on('instagram'), on('instantly')], (key, value) => (['requests', 'units', 'used', 'credits', 'left', 'calls'].includes(key) ? undefined : value))
  const before = seen()
  const started = await Promise.all(wants.map(([id, input]) => start(id, input)))
  const asked = await Promise.all(started.map((run) => waiting(run)))
  expect(asked.map(({ checks, state, shows }) => [state, shows === null, checks.length > 0]).filter(([state, isBlind]) => state !== 'open' || isBlind)).toEqual([])
  expect(seen()).toBe(before)
  for (const { id } of asked) await decide(id, { answer: 'no', reason: 'Only a test.' })
  await until('all have ended', async () => (await Promise.all(started.map(now))).every(({ state }) => isOver(state)), 60_000)
  expect(seen()).toBe(before)
}, 180_000)

test('the mentions of a day: each gets an answer that is proposed, a person says yes to three of five, and those three stand there', async () => {
  const people = ['kim', 'una', 'kim', 'grace', 'kim']
  const since = new Date(Date.now() - 1_000).toISOString()
  const asks = await Promise.all(people.map((as, n) => does('x', 'post', { text: `@fabrikam Question ${n} of today?`, as })))
  await Bun.sleep(1_500)
  const run = await start('mentions-of-the-day', { since })
  const asked: any[] = []
  while (asked.length < people.length) asked.push(await waiting(run, asked.map(({ id }) => id)))
  expect(asked.map(({ input }) => input.answerTo).sort()).toEqual(asks.map(({ post }) => post).sort())
  const wanted = asks.slice(0, 3).map(({ post }) => post)
  for (const { id, input } of asked) await decide(id, wanted.includes(input.answerTo) ? { answer: 'yes' } : { answer: 'no', reason: 'We do not answer this.' })
  await until('the run is over', async () => isOver((await now(run)).state), 60_000)
  const answers = on('x').posts.filter(({ by, answers: to }: any) => by === 'fabrikam' && asks.some(({ post }) => post === to))
  expect(answers.map(({ answers: to }: any) => to).sort()).toEqual([...wanted].sort())
}, 120_000)

test('a video with its captions and its picture is there and private. Another yes makes it public, and that one can wait for its time', async () => {
  const [file, captions, picture] = [await give('bulb.mp4', film(3_000_000)), await give('bulb.vtt', Buffer.from('WEBVTT\n\n00:00.000 --> 00:02.500\nTurn the bulb to the left.\n')), await give('bulb.png', PNG)]
  const at = (id: string) => on('google').youtube.videos.find(({ video }: any) => video === id)
  const come = await over(await start('film', { file, title: 'How to change a bulb', text: 'In two minutes.', forChildren: false, captions, captionsLanguage: 'en', picture, madeWithAi: false }))
  expect(come).toMatchObject({ who: 'only_us' })
  expect(at(come.video)).toMatchObject({ by: 'fabrikam', who: 'private', title: 'How to change a bulb' })

  const run = await start('film-change', { video: come.video, who: 'everybody' })
  const asked = await waiting(run)
  expect(asked.shows.as.name).toBe('Fabrikam')
  await decide(asked.id, { answer: 'yes', goesAt: soon(2_500) })
  await Bun.sleep(1_500)
  expect(at(come.video).who).toBe('private')
  await over(run)
  expect(at(come.video).who).toBe('public')
}, 120_000)

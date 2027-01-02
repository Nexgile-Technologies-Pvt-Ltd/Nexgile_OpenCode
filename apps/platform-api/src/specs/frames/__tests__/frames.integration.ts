/**
 * DSI-5 (#1099) against PostgreSQL and a made-up Figma, through the routes and the job:
 *
 * - A changed label marks exactly the places that show the frame; a moved frame marks none; one that was changed back is
 *   as it was; small steps add up.
 * - A deleted frame is shown as gone with its last picture, and is there again once it is back.
 * - "Still right" takes over what the frame shows now; two people at once; it changed again meanwhile.
 * - The stored pictures need a role on the project and nothing in Figma.
 * - Personal data in a text follows the organisation's policy; a refused one has no picture either.
 * - Figma asks for time: nothing is asked until then, a frame named meanwhile waits, and both are said.
 * - Few of Figma's tight calls: one for a file that several projects show, none while its version stands.
 * - The webhook: made where the account may, one for each file; what it says, a wrong passcode, a storm.
 * - The connection paused, resumed and removed; a file taken off and chosen again; the kill switch; the sweep.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, spyOn, test } from 'bun:test'
import { FIGMA_LIMITS } from '@nexgile/platform-client'
import { moveBy, type FigmaNode } from '../../../../test/fakes/fake-figma.ts'
import { answeredOrWaiting, oneAfterTheOther } from '../../../../test/helpers/at-once.ts'
import { switchOff } from '../../../../test/helpers/switched-off.ts'
import { useShownSourcesSwitch } from '../../source-changes/switch.ts'
import { storeFrame } from '../store.ts'
import * as world from './frames-world.ts'
import { A, audits, call, calls, choose, clear, closeWorld, connect, draw, errorOf, jobs, name, newDoc, newFile, nextDay, ofProject, openWorld, orgPath, P, payFrame, picture, rest, run, sources, stillRight, sweep, toCheck, TOKEN, view, wordsIn } from './frames-world.ts'

setDefaultTimeout(60_000)
beforeAll(() => openWorld('frames'), 120_000)
afterAll(async () => {
  // a token, or a word of a design, is never in a log line, an audit entry, the activity or a notification
  const { w, capture } = world
  const places = {
    logs: [capture.lines.join('\n'), world.app?.lines.join('\n') ?? ''].join('\n'),
    audits: JSON.stringify(await w.t.admin`select details from audit_events where org_id = ${A}`),
    activity: JSON.stringify(await w.t.admin`select data from spec_activity where org_id = ${A}`),
    notices: JSON.stringify(await w.t.admin`select payload from notifications`),
  }
  for (const text of [TOKEN, 'Pay now', 'Buy now', 'Card number', 'Checkout', 'figma.com/design']) for (const [place, all] of Object.entries(places)) expect([place, text, all.includes(text)]).toEqual([place, text, false])
  expect(world.answers.some((a) => a.includes(TOKEN))).toBe(false)
  await closeWorld()
}, 60_000)
beforeEach(clear)

/** A chosen file with two frames, and a place that rests on each: 1.1 on the first, 1.2 on the second, 1.3 on the first too. */
async function shown() {
  const connectionId = await connect()
  const file = newFile()
  const [pay, done] = [payFrame('Pay'), payFrame('Done', [600, 100])]
  file.add(pay)
  file.add(done)
  const chosen = await choose(connectionId, file)
  const doc = await newDoc()
  const [first, second, third] = [await rest(doc, file.link(pay.id), '1.1'), await rest(doc, file.link(done.id), '1.2'), await rest(doc, file.link(pay.id), '1.3')]
  await run()
  world.server.forget()
  return { connectionId, file, pay, done, chosen, doc, first, second, third }
}
/** Runs the job, and does something once Figma has answered what the frames of the file are. */
async function runWhile(what: () => Promise<unknown>) {
  let todo = true
  const handle = world.figma.handle.bind(world.figma)
  const spy = spyOn(world.figma, 'handle').mockImplementation(async (request) => {
    const answer = await handle(request)
    if (todo && request.url.pathname.endsWith('/nodes')) {
      todo = false
      await what()
    }
    return answer
  })
  try {
    return await run()
  } finally {
    spy.mockRestore()
    expect(todo).toBe(false)
  }
}
const states = async (doc: world.Doc) => Object.fromEntries((await sources(doc)).map((s) => [s.anchor, s.frame!.state]))

describe('a frame is named', () => {
  test('by its link: read at once, with its picture a moment later', async () => {
    const connectionId = await connect()
    const file = newFile('Checkout flow')
    const pay = payFrame()
    file.add(pay)
    await choose(connectionId, file)
    const doc = await newDoc()
    const source = await rest(doc, file.link(pay.id))
    expect(source).toMatchObject({ kind: 'frame', name: 'Checkout flow / Pay', url: `https://www.figma.com/design/${file.key}?node-id=${pay.id.replace(':', '-')}`, quote: null, change: null })
    expect(source.frame).toMatchObject({ fileName: 'Checkout flow', fileState: 'followed', state: 'same', ready: false, seen: { version: 1, width: 375, height: 300, picture: 'waiting' }, now: null, differences: [], differenceCount: 0 })
    expect(await run()).toEqual({ unchanged: 1 })
    const [after] = await sources(doc)
    expect(after!.frame!.seen!.picture).toBe('here')
    const answer = await picture(P.viewer, source.frame!.frameId, 1)
    expect([answer.status, answer.headers.get('cache-control')]).toEqual([302, 'private, no-store'])
    expect(await audits('specs.figma.file_added')).toContainEqual({ project_id: world.project, connection_id: connectionId, file_id: expect.any(String), again: false })
    const [listed] = (await view()).files
    expect(listed).toMatchObject({ name: 'Checkout flow', state: 'followed', problem: null, hears: false, frames: 1 })
    expect(Date.parse(listed!.nextAskAt!) - world.w.clock.now).toBe(24 * 3_600_000)
  })

  test('each refusal has its word, and nothing is stored', async () => {
    const connectionId = await connect()
    const file = newFile()
    const pay = payFrame()
    file.add(pay)
    const doc = await newDoc()
    const refused = async (link: string) => errorOf(await name(P.editor, doc, link))
    expect(await refused(file.link(pay.id))).toEqual([422, 'source_refused', 'figma_file_not_chosen'])
    await choose(connectionId, file)
    expect(await refused(`https://www.figma.com/design/${file.key}/x`)).toEqual([422, 'source_refused', 'link_invalid'])
    expect(await refused('https://example.test/design/abc?node-id=1-2')).toEqual([422, 'source_refused', 'link_invalid'])
    expect(await refused(file.link('9:9'))).toEqual([422, 'source_refused', 'frame_not_found'])
    // words are no frame
    expect(await refused(file.link(wordsIn(pay, 'Pay now')))).toEqual([422, 'source_refused', 'frame_not_found'])
    expect(await sources(doc)).toEqual([])
    expect((await name(P.editor, doc, file.link(pay.id))).status).toBe(201)
    expect(await refused(file.link(pay.id))).toEqual([422, 'source_refused', 'already_there'])
  })

  test('only frames that are ready for development, when the project says so', async () => {
    const connectionId = await connect()
    const file = newFile()
    const pay = payFrame()
    file.add(pay)
    await choose(connectionId, file)
    const doc = await newDoc()
    expect((await call(P.owner, 'PUT', ofProject('/settings'), { readyOnly: true })).body.readyOnly).toBe(true)
    expect(errorOf(await name(P.owner, doc, file.link(pay.id)))).toEqual([422, 'source_refused', 'frame_not_ready'])
    file.change(pay.id, { devStatus: { type: 'READY_FOR_DEV' } })
    expect((await rest(doc, file.link(pay.id))).frame!.ready).toBe(true)
    // when Figma cannot be asked nobody knows whether another frame is ready
    const done = payFrame('Done')
    file.add(done)
    world.server.fail({ path: '/meta' }, { kind: 'status', status: 503 })
    expect(errorOf(await name(P.owner, doc, file.link(done.id), '1.2'))).toEqual([422, 'source_refused', 'frame_not_read'])
    expect(await audits('specs.figma.settings_changed')).toEqual([{ project_id: world.project, ready_only: true }])
  })

  test('an address in a text: hidden as in a file; where the organisation refuses such texts, neither it nor a picture is kept', async () => {
    const file = newFile()
    const [hidden, refused] = [payFrame('Hidden'), payFrame('Refused', [600, 100])]
    file.add(hidden)
    file.add(refused)
    for (const frame of [hidden, refused]) file.change(wordsIn(frame, 'Pay now'), { characters: 'Write to petra.kowalska@contoso-mail.com' })
    await choose(await connect(), file)
    const doc = await newDoc()
    const contentOf = async (frameId: string) => JSON.stringify(await world.w.t.admin`select content from figma_frame_versions where frame_id = ${frameId}`)
    const first = await rest(doc, file.link(hidden.id))
    expect(await contentOf(first.frame!.frameId)).toContain('Write to ')
    expect(await contentOf(first.frame!.frameId)).not.toContain('petra.kowalska')
    await world.w.t.admin`update organizations set settings = jsonb_set(coalesce(settings, '{}'), '{specs}', '{"personalData":{"email":"refuse"}}') where id = ${A}`
    try {
      const second = await rest(doc, file.link(refused.id), '1.2')
      await run()
      const kept = await contentOf(second.frame!.frameId)
      expect([kept.includes('Write to'), kept.includes('Card number')]).toEqual([false, true])
      expect(Object.fromEntries((await sources(doc)).map((s) => [s.anchor, s.frame!.seen!.picture]))).toEqual({ '1.1': 'here', '1.2': 'none' })
    } finally {
      await world.w.t.admin`update organizations set settings = settings - 'specs' where id = ${A}`
    }
  })
  test('a link into a branch, into a prototype, and one that Figma writes with other words in it', async () => {
    const connectionId = await connect()
    const file = newFile()
    const pay = payFrame()
    file.add(pay)
    await choose(connectionId, file)
    const node = pay.id.replace(':', '-')
    const doc = await newDoc()
    await rest(doc, `https://www.figma.com/proto/${file.key}/Checkout?node-id=${node}&scaling=min-zoom`, '1.1')
    await rest(doc, `https://figma.com/design/original/branch/${file.key}/Checkout?node-id=${encodeURIComponent(pay.id)}&m=dev`, '1.2')
    expect(new Set((await sources(doc)).map((s) => s.frame!.frameId)).size).toBe(1)
  })
})

describe('a frame changes', () => {
  test('a label: exactly the places that show it, with what is different, both pictures, and one notice', async () => {
    const { file, pay, doc, first } = await shown()
    file.change(wordsIn(pay, 'Pay now'), { characters: 'Buy now' })
    expect(await nextDay()).toEqual({ read: 1 })
    expect(await states(doc)).toEqual({ '1.1': 'changed', '1.2': 'same', '1.3': 'changed' })
    const page = await toCheck(P.editor)
    expect(page.items.map((i) => i.source.anchor).sort()).toEqual(['1.1', '1.3'])
    expect(page.counts).toEqual({ all: 2, approved: 0, hidden: 0 })
    const item = page.items.find((i) => i.source.id === first.id)!
    expect(item.source.frame).toMatchObject({ state: 'changed', seen: { version: 1, picture: 'here' }, now: { version: 2, picture: 'here' }, differences: [{ what: 'text', part: 'Buy now', before: 'Pay now', after: 'Buy now' }], differenceCount: 1 })
    expect(item.allowed.sort()).toEqual(['confirm', 'remove', 'suggest'])
    for (const version of [1, 2]) expect((await picture(P.viewer, first.frame!.frameId, version)).status).toBe(302)
    expect((await toCheck(P.viewer)).items[0]!.allowed).toEqual([])
    // the owner looks after the document, and an Admin of the organisation may approve it
    const notices = (await world.w.t.admin`select payload, user_id from notifications where type = 'specs.source.changed'`) as Array<{ payload: { count: number }; user_id: string }>
    expect(Object.fromEntries(notices.map((x) => [x.user_id, x.payload.count]))).toEqual({ [P.owner.userId]: 2, [P.admin.userId]: 2 })
    const activity = await world.w.t.admin`select data from spec_activity where org_id = ${A} and verb = 'specs.source.changed' and document_id = ${doc.id}`
    expect(activity.map((a: { data: { count: number } }) => a.data.count)).toEqual([2])
    // told once
    await nextDay()
    expect((await world.w.t.admin`select 1 from notifications where type = 'specs.source.changed'`).length).toBe(2)
  })

  test('moved on the page, or another frame changed: nothing', async () => {
    const { file, pay, done, doc } = await shown()
    file.change(pay.id, (node) => moveBy(node, 2000, -700))
    expect(await nextDay()).toEqual({ read: 1 })
    expect(await states(doc)).toEqual({ '1.1': 'same', '1.2': 'same', '1.3': 'same' })
    file.change(done.id, (node) => node.children.pop())
    await nextDay()
    expect(await states(doc)).toEqual({ '1.1': 'same', '1.2': 'changed', '1.3': 'same' })
    expect((await sources(doc)).map((s) => s.frame!.seen!.version)).toEqual([1, 1, 1])
  })

  test('changed back it is as it was, and leaves the page; small steps add up', async () => {
    const { file, pay, doc } = await shown()
    const label = wordsIn(pay, 'Pay now')
    file.change(label, { characters: 'Buy now' })
    await nextDay()
    file.change(label, { characters: 'Pay now' })
    await nextDay()
    expect(await states(doc)).toEqual({ '1.1': 'same', '1.2': 'same', '1.3': 'same' })
    expect((await toCheck()).counts.all).toBe(0)
    file.change(label, (node) => moveBy(node, 3, 0))
    await nextDay()
    expect((await states(doc))['1.1']).toBe('same')
    file.change(label, (node) => moveBy(node, 3, 0))
    await nextDay()
    const [now] = await sources(doc)
    expect(now!.frame).toMatchObject({ state: 'changed', differences: [{ what: 'place', part: 'Pay now' }] })
  })

  test('deleted it is gone, with its last picture; back it is as it was', async () => {
    const { file, pay, doc, first } = await shown()
    const kept = structuredClone(pay)
    file.remove(pay.id)
    await nextDay()
    const [gone] = await sources(doc)
    expect((await sources(doc))[0]!.frame).toMatchObject({ state: 'gone', seen: { version: 1, picture: 'here' }, now: null, changedAt: expect.any(String) })
    expect((await picture(P.viewer, first.frame!.frameId, 1)).status).toBe(302)
    const page = await toCheck(P.editor)
    expect(page.items.map((i) => [i.source.frame!.state, i.allowed.includes('confirm')])).toEqual([['gone', false], ['gone', false]])
    expect(errorOf(await stillRight(P.editor, doc, gone!))).toEqual([409, 'conflict', 'no_frame'])
    file.add(kept)
    await nextDay()
    expect(await states(doc)).toEqual({ '1.1': 'same', '1.2': 'same', '1.3': 'same' })
  })

  test('"still right" takes over what it shows now, for that place alone', async () => {
    const { file, pay, doc } = await shown()
    const label = wordsIn(pay, 'Pay now')
    file.change(label, { characters: 'Buy now' })
    await nextDay()
    const [before] = await sources(doc)
    expect((await stillRight(P.viewer, doc, before!)).status).toBe(403)
    const [a, b] = await Promise.all([stillRight(P.editor, doc, before!, { note: 'Same meaning.' }), stillRight(P.owner, doc, before!)])
    expect([a.status, b.status]).toEqual([200, 200])
    expect(await states(doc)).toEqual({ '1.1': 'same', '1.2': 'same', '1.3': 'changed' })
    const [now] = await sources(doc)
    expect(now!.frame).toMatchObject({ state: 'same', seen: { version: 2 }, now: null })
    expect(now!.confirmed).not.toBeNull()
    // the next change is compared with what was confirmed, and an answer about the one before is refused
    file.change(label, { characters: 'Order now' })
    await nextDay()
    const all = await sources(doc)
    expect(all[0]!.frame!.differences).toEqual([{ what: 'text', part: 'Order now', before: 'Buy now', after: 'Order now' }])
    expect(all[2]!.frame!.differences).toEqual([{ what: 'text', part: 'Order now', before: 'Pay now', after: 'Order now' }])
    expect(errorOf(await stillRight(P.editor, doc, before!))).toEqual([409, 'conflict', 'changed_again'])
  })

  test('"still right" is said while the file is looked at: it waits for the frame, and has nothing that the look asks for next', async () => {
    const { file, pay, doc } = await shown()
    file.change(wordsIn(pay, 'Pay now'), { characters: 'Buy now' })
    await nextDay()
    const [source] = await sources(doc)
    const said = await oneAfterTheOther(
      world.w,
      (tx) => tx`select 1 from figma_frames where id = ${source!.frame!.frameId} for no key update`,
      () => stillRight(P.editor, doc, source!),
      async (tx) => {
        await tx`select 1 from requirement_sources where id = ${source!.id} for no key update`
        await tx`select 1 from requirement_source_frames where source_id = ${source!.id} for update`
      },
    )
    expect([said.status, (await states(doc))['1.1']]).toEqual([200, 'same'])
  })

  test('only the versions that a place rests on, and their pictures, are kept', async () => {
    const { file, pay, doc, first } = await shown()
    const label = wordsIn(pay, 'Pay now')
    for (const words of ['One', 'Two', 'Three']) {
      file.change(label, { characters: words })
      await nextDay()
    }
    const versions = async () => ((await world.w.t.admin`select version from figma_frame_versions where frame_id = ${first.frame!.frameId} order by version`) as Array<{ version: number }>).map((r) => r.version)
    expect(await versions()).toEqual([1, 4])
    const pictures = async () => ((await world.w.t.admin`select count(*)::int as n from objects where class = 'figma_picture' and state = 'ready' and org_id = ${A}`) as Array<{ n: number }>)[0]!.n
    const before = await pictures()
    world.w.clock.now += 25 * 3_600_000
    expect((await sweep()).pictures).toBeGreaterThanOrEqual(2)
    expect(await pictures()).toBeLessThan(before)
    for (const s of await sources(doc)) if (s.frame!.state === 'changed') await stillRight(P.owner, doc, s)
    expect(await versions()).toEqual([4])
    expect((await picture(P.viewer, first.frame!.frameId, 1)).status).toBe(404)
    expect((await picture(P.viewer, first.frame!.frameId, 4)).status).toBe(302)
  })
})

describe('two at the same moment', () => {
  test('a reading stores the frames of a file while somebody names some of them: neither waits for the other', async () => {
    const { w } = world
    const { file, done, chosen, doc, first } = await shown()
    /** `other` has the file, as both have it first, and then asks for its frames. */
    const beside = async <T>(other: () => Promise<T>): Promise<T> => {
      let doing: Promise<T> | undefined
      await w.t.admin.begin(async (tx) => {
        await tx`select 1 from figma_files where id = ${chosen.id} for no key update`
        doing = other()
        expect(await answeredOrWaiting(w, doing)).toBe('waiting')
        await tx`set local lock_timeout = '2s'`
        await tx`select 1 from figma_frames where file_id = ${chosen.id} for update`
      })
      return doing!
    }
    // as a reading does it: the frames, and then that the file was read
    const reading = () =>
      w.t.db.withOrg(A, async (tx) => {
        const { gone } = await storeFrame(tx, first.frame!.frameId, 'gone', new Date(w.clock.now))
        await tx.sql`update figma_files set updated_at = now() where id = ${chosen.id}`
        return gone
      })
    expect(await beside(reading)).toBe(2)
    expect(await states(doc)).toEqual({ '1.1': 'gone', '1.2': 'same', '1.3': 'gone' })
    expect((await beside(() => name(P.editor, doc, file.link(done.id), '1.1'))).status).toBe(201)
  })
})

describe('who sees it', () => {
  test('a role on the project, and nothing in Figma, opens the stored picture', async () => {
    const { first, file } = await shown()
    // nobody but the organisation's own account sees the file in Figma; then not even that one
    file.share([])
    const at = (who: Parameters<typeof picture>[0], over = world.project, orgId = A) => picture(who, first.frame!.frameId, 1, over, orgId)
    expect((await at(P.viewer)).status).toBe(302)
    expect((await at(P.editor)).status).toBe(302)
    // a member of the organisation who is not in the private project; an Admin of it acts as an Admin of each project
    expect((await at(P.stranger)).status).toBe(404)
    expect((await at(P.admin)).status).toBe(302)
    expect((await at(P.outsider)).status).toBe(404)
    expect((await at(P.outsider, world.project, world.c.orgB.id)).status).toBe(404)
    expect((await at(null)).status).toBe(401)
    // through another project of the same organisation
    expect((await at(P.owner, world.other)).status).toBe(404)
    expect((await picture(P.viewer, first.frame!.frameId, 99)).status).toBe(404)
    // the routes of stored objects do not give it either
    const [object] = (await world.w.t.admin`select id from objects where class = 'figma_picture' and org_id = ${A} limit 1`) as Array<{ id: string }>
    expect((await call(P.owner, 'GET', orgPath(`/objects/${object!.id}/download`))).status).toBe(404)
  })

  test('choosing a file, the setting, asking and taking off by role', async () => {
    const { chosen, connectionId } = await shown()
    const file = newFile('Another')
    const add = { connectionId, link: file.link('1:1') }
    const each = async (method: string, path: string, body?: unknown) => {
      const out: Record<string, number> = {}
      for (const [who, p] of Object.entries(P)) out[who] = (await call(p, method, path, body)).status
      return out
    }
    expect(await each('GET', ofProject())).toEqual({ owner: 200, admin: 200, editor: 200, viewer: 200, stranger: 404, outsider: 404 })
    expect(await each('PUT', ofProject('/settings'), { readyOnly: false })).toEqual({ owner: 200, admin: 200, editor: 403, viewer: 403, stranger: 404, outsider: 404 })
    expect(await each('POST', ofProject(`/files/${chosen.id}/ask`))).toEqual({ owner: 200, admin: 200, editor: 403, viewer: 403, stranger: 404, outsider: 404 })
    // a right of the organisation, looked at before the project
    expect(await each('POST', ofProject('/files'), add)).toEqual({ owner: 201, admin: 409, editor: 403, viewer: 403, stranger: 403, outsider: 404 })
    expect(await each('DELETE', ofProject(`/files/${crypto.randomUUID()}`))).toEqual({ owner: 404, admin: 404, editor: 403, viewer: 403, stranger: 403, outsider: 404 })
    expect((await view(P.owner)).allowed).toEqual(['choose', 'manage'])
    const seen = await view(P.viewer)
    expect([seen.allowed, seen.connections, seen.files.length]).toEqual([[], [], 2])
  })
})

describe('Figma asks for time', () => {
  test('nothing is asked until then; the page and each source say so; then it goes on', async () => {
    const { file, pay, doc } = await shown()
    file.change(wordsIn(pay, 'Pay now'), { characters: 'Buy now' })
    world.server.fail({ path: '/nodes' }, { kind: 'status', status: 429, retryAfter: 7200 })
    expect(await nextDay()).toEqual({ waiting: 1 })
    const until = new Date(world.w.clock.now + 7_200_000).toISOString()
    const [listed] = (await view()).files
    expect(listed).toMatchObject({ state: 'waiting', problem: 'too_many_requests', waitUntil: until, nextAskAt: until })
    expect((await sources(doc))[0]!.frame).toMatchObject({ state: 'same', fileState: 'waiting', waitUntil: until })
    world.server.forget()
    world.w.clock.now += 7_100_000
    expect(await run()).toEqual({})
    expect(errorOf(await call(P.owner, 'POST', ofProject(`/files/${listed!.id}/ask`)))).toEqual([409, 'conflict', 'wait'])
    expect(world.server.requests).toBe(0)
    world.w.clock.now += 100_000
    expect(await run()).toEqual({ read: 1 })
    expect((await states(doc))['1.1']).toBe('changed')
    expect((await view()).files[0]).toMatchObject({ state: 'followed', waitUntil: null, problem: null })
  })

  test('a frame that is named meanwhile waits, says so, and is read as soon as Figma answers', async () => {
    const { file, doc } = await shown()
    const cart = payFrame('Cart')
    file.add(cart)
    world.server.fail({ path: '/nodes' }, { kind: 'status', status: 429, retryAfter: 600 })
    const source = await rest(doc, file.link(cart.id), '1.2')
    expect(source.name).toBe('Checkout')
    expect(source.frame).toMatchObject({ state: 'waiting', fileState: 'waiting', seen: null, ready: null, waitUntil: expect.any(String) })
    world.server.forget()
    // another one asks nothing at all
    const other = payFrame('Other')
    file.add(other)
    expect((await rest(doc, file.link(other.id), '1.3')).frame!.state).toBe('waiting')
    expect(world.server.requests).toBe(0)
    world.w.clock.now += 600_000
    expect(await run()).toEqual({ read: 1 })
    const after = (await sources(doc)).find((s) => s.id === source.id)!
    expect([after.name, after.frame!.state, after.frame!.seen!.version]).toEqual(['Checkout / Cart', 'same', 1])
    expect((await toCheck()).counts.all).toBe(0)
  })

  test('without a time it waits longer each time; the other files of the connection wait too', async () => {
    const { connectionId } = await shown()
    const second = newFile('Second')
    const frame = payFrame('Second')
    second.add(frame)
    await choose(connectionId, second)
    const doc = await newDoc()
    await rest(doc, second.link(frame.id))
    await run()
    world.server.forget()
    world.server.fail({ path: '/meta', times: Infinity }, { kind: 'status', status: 429 })
    expect(await nextDay()).toEqual({ waiting: 1 })
    expect(world.server.requests).toBe(1)
    const waits: number[] = []
    for (let i = 0; i < 4; i++) {
      const until = Date.parse((await view()).files.find((f) => f.state === 'waiting')!.waitUntil!)
      waits.push(until - world.w.clock.now)
      world.w.clock.now = until - 14_000
      await run()
    }
    expect(waits[0]).toBe(30_000)
    expect(Math.max(...waits)).toBeGreaterThan(30_000)
    expect((await view()).files.every((f) => f.state === 'waiting')).toBe(true)
  })

  test('an account with a seat that only views: its few calls are used for what is needed', async () => {
    const { file, pay, doc } = await shown()
    world.figma.limit('Nexgile', 2, 86_400)
    for (let day = 0; day < 10; day++) expect(await nextDay()).toEqual({ unchanged: 1 })
    file.change(wordsIn(pay, 'Pay now'), { characters: 'Buy now' })
    expect(await nextDay()).toEqual({ read: 1 })
    expect((await states(doc))['1.1']).toBe('changed')
    file.touch()
    expect(await nextDay()).toEqual({ waiting: 1 })
  })
})

describe('few calls', () => {
  test('a version that stands: one light call a day; frames together in one; two projects share a reading', async () => {
    const { connectionId, file, pay, done } = await shown()
    await choose(connectionId, file, world.other)
    const elsewhere = await newDoc(1, world.other)
    await rest(elsewhere, file.link(pay.id))
    await run()
    world.server.forget()
    expect(await nextDay()).toEqual({ unchanged: 1 })
    expect(calls()).toEqual(['GET /v1/files/:key/meta'])
    world.server.forget()
    file.change(wordsIn(pay, 'Pay now'), { characters: 'Buy now' })
    file.change(wordsIn(done, 'Pay now'), { characters: 'Buy now' })
    expect(await nextDay()).toEqual({ read: 1 })
    expect(calls().sort()).toEqual(['GET /images/:id', 'GET /images/:id', 'GET /v1/files/:key/meta', 'GET /v1/files/:key/nodes', 'GET /v1/images/:key'])
    expect((await sources(elsewhere))[0]!.frame).toMatchObject({ state: 'changed', now: { picture: 'here' } })
    expect(world.server.seen.every((r) => (r.host === 'api.figma.com' ? r.signIn === 'token' : r.signIn === 'none'))).toBe(true)
  })

  test('nothing is asked for a file whose last source went, and it goes on with a new one', async () => {
    const { file, pay, doc, chosen } = await shown()
    for (const s of await sources(doc)) expect((await call(P.owner, 'DELETE', `${world.sourcesPath(doc)}/${s.id}`)).status).toBe(204)
    expect(await nextDay()).toEqual({ skipped: 1 })
    expect(await nextDay()).toEqual({})
    expect(calls()).toEqual([])
    expect((await view()).files[0]).toMatchObject({ id: chosen.id, frames: 0, nextAskAt: null })
    file.change(wordsIn(pay, 'Pay now'), { characters: 'Buy now' })
    // what the frame shows now is what the new source rests on
    const again = await rest(await newDoc(), file.link(pay.id))
    expect(again.frame).toMatchObject({ state: 'same', seen: { version: 2 } })
  })

  test('named again just when nobody asks for its file any more: it is asked for tomorrow, and followed', async () => {
    const { file, pay, doc } = await shown()
    for (const s of await sources(doc)) expect((await call(P.owner, 'DELETE', `${world.sourcesPath(doc)}/${s.id}`)).status).toBe(204)
    // the run has found that no source names a frame of the file, and somebody names one before it has written what follows
    const { db } = world.w.t
    const withOrg = db.withOrg.bind(db) as (...args: unknown[]) => Promise<unknown>
    const again = await newDoc()
    let named = false
    const spy = spyOn(db, 'withOrg').mockImplementation((async (...args: unknown[]) => {
      const answer = await withOrg(...args)
      if (!named && (args[2] as { name?: string } | undefined)?.name === 'specs.figma.hold') {
        named = true
        expect((await rest(again, file.link(pay.id))).frame!.state).toBe('same')
      }
      return answer
    }) as typeof db.withOrg)
    try {
      expect(await nextDay()).toEqual({ skipped: 1 })
    } finally {
      spy.mockRestore()
    }
    expect(named).toBe(true)
    file.change(wordsIn(pay, 'Pay now'), { characters: 'Buy now' })
    expect(await nextDay()).toEqual({ read: 1 })
    expect(await states(again)).toEqual({ '1.1': 'changed' })
  })

  test('a frame that changed while nobody named it: who names it again rests on what it shows now, and has its picture', async () => {
    const { file, pay, done, doc, second } = await shown()
    expect((await call(P.owner, 'DELETE', `${world.sourcesPath(doc)}/${second.id}`)).status).toBe(204)
    file.change(wordsIn(pay, 'Pay now'), { characters: 'Buy now' })
    file.change(wordsIn(done, 'Pay now'), { characters: 'Thank you' })
    // the other frame is named: the file is read, and this one with it is not
    expect(await nextDay()).toEqual({ read: 1 })
    world.server.forget()
    const nodes = () => calls().filter((x) => x.endsWith('/nodes')).length
    const late = await newDoc()
    // the version of the file is the one that was read, and all the same it is asked what the frame shows
    expect((await rest(late, file.link(done.id))).frame).toMatchObject({ state: 'same', seen: { version: 2, picture: 'waiting' } })
    expect(nodes()).toBe(1)
    expect(await run()).toEqual({ unchanged: 1 })
    expect((await sources(late))[0]!.frame).toMatchObject({ state: 'same', seen: { version: 2, picture: 'here' }, differences: [] })
    // from here on nothing more is asked about the frames, as long as the file stands
    expect(await nextDay()).toEqual({ unchanged: 1 })
    await rest(late, file.link(done.id), '1.2')
    expect(nodes()).toBe(1)
  })

  test('... also when Figma does not answer as it is named: it waits, and what it showed before is not what the source rests on', async () => {
    const { file, pay, done, doc, second } = await shown()
    expect((await call(P.owner, 'DELETE', `${world.sourcesPath(doc)}/${second.id}`)).status).toBe(204)
    file.change(wordsIn(pay, 'Pay now'), { characters: 'Buy now' })
    file.change(wordsIn(done, 'Pay now'), { characters: 'Thank you' })
    expect(await nextDay()).toEqual({ read: 1 })
    world.server.fail({ path: `/v1/files/${file.key}` }, { kind: 'status', status: 429, retryAfter: 60 })
    const late = await newDoc()
    expect((await rest(late, file.link(done.id))).frame).toMatchObject({ state: 'waiting', seen: null })
    world.server.clearFaults()
    world.w.clock.now += 60_000
    expect(await run()).toEqual({ read: 1 })
    expect((await sources(late))[0]!.frame).toMatchObject({ state: 'same', seen: { version: 2, picture: 'here' }, now: null, differences: [] })
  })

  test('... one that was deleted there, and came back, while nobody named it has the picture that did not come before', async () => {
    const { file, pay } = await shown()
    const late = await newDoc()
    const cart = payFrame('Cart')
    file.add(cart)
    const first = await rest(late, file.link(cart.id))
    file.remove(cart.id)
    await nextDay()
    expect((await sources(late))[0]!.frame).toMatchObject({ state: 'gone', seen: { picture: 'none' } })
    expect((await call(P.owner, 'DELETE', `${world.sourcesPath(late)}/${first.id}`)).status).toBe(204)
    file.add(cart)
    file.change(wordsIn(pay, 'Pay now'), { characters: 'Buy now' })
    await nextDay()
    await rest(late, file.link(cart.id))
    await run()
    expect((await sources(late))[0]!.frame).toMatchObject({ state: 'same', seen: { picture: 'here' } })
  })

  test('a document that was in the trash for days and is brought back: its frames are followed again, and what changed meanwhile is told', async () => {
    const { file, pay, doc } = await shown()
    const trash = (at: Date | null) => world.w.t.admin`update spec_documents set deleted_at = ${at} where id = ${doc.id}`
    await trash(new Date(world.w.clock.now))
    expect(await nextDay()).toEqual({ skipped: 1 })
    file.change(wordsIn(pay, 'Pay now'), { characters: 'Buy now' })
    await sweep()
    expect(await nextDay()).toEqual({})
    await trash(null)
    await sweep()
    expect(await run()).toEqual({ read: 1 })
    expect(await states(doc)).toEqual({ '1.1': 'changed', '1.2': 'same', '1.3': 'changed' })
    // a file that is asked for already is left to its day
    await sweep()
    expect(await run()).toEqual({})
  })

  test('a frame that is named while its file is read has its picture with the next run, not a day later', async () => {
    const { file, pay, doc } = await shown()
    const cart = payFrame('Cart')
    file.add(cart)
    file.change(wordsIn(pay, 'Pay now'), { characters: 'Buy now' })
    world.w.clock.now += 24 * 3_600_000 + 16_000
    expect(await runWhile(() => rest(doc, file.link(cart.id), '1.2'))).toEqual({ read: 1 })
    const picture = async () => (await sources(doc)).find((s) => s.name?.endsWith('Cart'))!.frame!.seen!.picture
    expect(await picture()).toBe('waiting')
    // the version of the file stands: only the picture is asked for
    expect(await run()).toEqual({ unchanged: 1 })
    expect(await picture()).toBe('here')
    expect(await run()).toEqual({})
  })

  test('two workers at once read a file once', async () => {
    const { file, pay, doc } = await shown()
    file.change(wordsIn(pay, 'Pay now'), { characters: 'Buy now' })
    world.w.clock.now += 24 * 3_600_000 + 16_000
    const results = await Promise.all([world.run(), world.run(), world.run()])
    expect(results.map((r) => r.read ?? 0).reduce((a, b) => a + b)).toBe(1)
    expect(calls().filter((x) => x.endsWith('/nodes'))).toHaveLength(1)
    expect((await states(doc))['1.1']).toBe('changed')
  })
})

describe('what can go wrong', () => {
  test('a file that the account does not see any more says so, and nothing is marked', async () => {
    const { file, doc } = await shown()
    file.share([])
    expect(await nextDay()).toEqual({ closed: 1 })
    expect((await view()).files[0]).toMatchObject({ state: 'closed', problem: 'file_closed' })
    expect(await states(doc)).toEqual({ '1.1': 'same', '1.2': 'same', '1.3': 'same' })
    expect((await sources(doc))[0]!.frame!.fileState).toBe('closed')
    file.share(['Nexgile'])
    expect(await nextDay()).toEqual({ unchanged: 1 })
    expect((await view()).files[0]!.state).toBe('followed')
  })

  test('a token that ended, a server that fails, a cut and an answer that is none: tried again, later each time', async () => {
    const { file, pay, doc } = await shown()
    file.change(wordsIn(pay, 'Pay now'), { characters: 'Buy now' })
    world.figma.token(TOKEN, { account: 'Nexgile', expired: true })
    expect(await nextDay()).toEqual({ failed: 1 })
    expect((await view()).files[0]).toMatchObject({ state: 'failing', problem: 'credential_refused' })
    expect((await view()).connections[0]!.state).toBe('failing')
    world.figma.token(TOKEN, { account: 'Nexgile' })
    const again = async () => {
      world.w.clock.now = Math.max(world.w.clock.now, Date.parse((await view()).files[0]!.nextAskAt!))
      return run()
    }
    world.server.fail({ path: '/meta' }, { kind: 'status', status: 502 })
    expect(await again()).toEqual({ failed: 1 })
    world.server.fail({ path: '/nodes' }, { kind: 'cut', afterBytes: 10 })
    expect(await again()).toEqual({ failed: 1 })
    world.server.fail({ path: '/nodes' }, { kind: 'status', status: 200, body: { nodes: 3 } })
    expect(await again()).toEqual({ failed: 1 })
    expect((await view()).files[0]!.problem).toBe('not_understood')
    expect(await again()).toEqual({ read: 1 })
    expect((await states(doc))['1.1']).toBe('changed')
    expect((await view()).connections[0]!.state).toBe('ok')
  })

  test('a picture that Figma cannot make, that is none, or is not there: the frame is compared all the same', async () => {
    const { file, doc, second } = await shown()
    const answers: Array<[Parameters<typeof world.server.fail>[1], 'none' | 'here']> = [
      [{ kind: 'status', status: 200, body: '<html>not a picture</html>' }, 'none'],
      [{ kind: 'status', status: 403 }, 'none'],
    ]
    for (const [fault, picture] of answers) {
      file.change(wordsIn(nodeOf(file, second), 'Pay now'), (node) => Object.assign(node, { name: 'x', style: { ...node.style, fontSize: node.style.fontSize + 1 } }))
      world.server.fail({ host: 'figma-alpha-api.s3.us-west-2.amazonaws.com' }, fault)
      expect(await nextDay()).toEqual({ read: 1 })
      const [, now] = await sources(doc)
      expect([now!.frame!.state, now!.frame!.now!.picture]).toEqual(['changed', picture])
    }
  })

  test('a frame that changes, or goes, before its picture came: nobody waits for that picture any more', async () => {
    const file = newFile()
    const pay = payFrame()
    file.add(pay)
    await choose(await connect(), file)
    const doc = await newDoc()
    const shows = async () => (await sources(doc))[0]!.frame!
    // named, and changed in Figma before the picture was fetched
    expect((await rest(doc, file.link(pay.id))).frame!.seen!.picture).toBe('waiting')
    file.change(wordsIn(pay, 'Pay now'), { characters: 'Buy now' })
    await nextDay()
    expect(await shows()).toMatchObject({ state: 'changed', seen: { version: 1, picture: 'none' }, now: { version: 2, picture: 'here' } })
    // named, and deleted there before that; once it is back its picture is made
    const late = await newDoc()
    const cart = payFrame('Cart')
    file.add(cart)
    expect((await rest(late, file.link(cart.id))).frame!.seen!.picture).toBe('waiting')
    file.remove(cart.id)
    await nextDay()
    expect((await sources(late))[0]!.frame).toMatchObject({ state: 'gone', seen: { picture: 'none' } })
    file.add(cart)
    await nextDay()
    expect((await sources(late))[0]!.frame).toMatchObject({ state: 'same', seen: { picture: 'here' } })
  })

  test('a very large frame says so', async () => {
    const { file, pay, doc } = await shown()
    file.change(wordsIn(pay, 'Pay now'), { characters: 'Buy now' })
    // more than is read of one answer
    world.server.fail({ path: '/nodes', times: Infinity }, { kind: 'status', status: 200, body: `{"nodes":{"x":"${'x'.repeat(49 * 1024 * 1024)}"}}` })
    expect(await nextDay()).toEqual({ read: 1 })
    expect((await view()).files[0]).toMatchObject({ state: 'failing', problem: 'frame_too_large' })
    const cart = payFrame('Cart')
    file.add(cart)
    expect(errorOf(await name(P.owner, doc, file.link(cart.id), '1.2'))).toEqual([422, 'source_refused', 'frame_too_large'])
  })
})
/** The made-up node of a source's frame. */
function nodeOf(file: world.FakeFile, source: { url: string | null }): FigmaNode {
  const found: FigmaNode[] = []
  file.change(new URL(source.url!).searchParams.get('node-id')!.replace('-', ':'), (node) => found.push(node))
  return found[0]!
}

describe('the webhook', () => {
  const HTTPS = 'https://app.nexgile.example'
  async function hooked(more: readonly 'webhooks:read'[] = []) {
    world.figma.token(TOKEN, { account: 'Nexgile', scopes: ['file_content:read', 'file_metadata:read', 'webhooks:write', ...more] })
    jobs.publicUrl = HTTPS
    const connectionId = await connect()
    const file = newFile('Checkout', { editor: true })
    const pay = payFrame()
    file.add(pay)
    const chosen = await choose(connectionId, file)
    const doc = await newDoc()
    await rest(doc, file.link(pay.id))
    await run()
    return { connectionId, file, pay, chosen, doc, hook: world.figma.webhooks[0]! }
  }
  const send = (url: string, body: unknown) => world.app.call(null, 'POST', new URL(url).pathname, body)

  test('made with the first reading; a change is read within a minute of the message', async () => {
    const { file, pay, doc, hook } = await hooked()
    expect(world.figma.webhooks).toHaveLength(1)
    expect(hook.endpoint).toStartWith(`${HTTPS}/api/v1/webhooks/figma/`)
    expect((await view()).files[0]!.hears).toBe(true)
    file.change(wordsIn(pay, 'Pay now'), { characters: 'Buy now' })
    expect(await run()).toEqual({})
    const answer = await send(hook.endpoint, world.figma.message(hook))
    // Figma takes only a 200 for received
    expect([answer.status, answer.body]).toEqual([200, {}])
    expect(await run()).toEqual({ read: 1 })
    expect((await states(doc))['1.1']).toBe('changed')
    // and only one is made, however often the file is read
    await nextDay()
    expect(world.figma.webhooks).toHaveLength(1)
  })

  test('one whose answer got lost is the one that is used, where the token may see the webhooks of a file', async () => {
    // the check of the connection asks there first, for a webhook that cannot be
    world.server.fail({ method: 'POST', path: '/v2/webhooks', skip: 1 }, { kind: 'cut', afterBytes: 0 })
    const { hook } = await hooked(['webhooks:read'])
    expect((await view()).files[0]!.hears).toBe(true)
    expect((await send(hook.endpoint, world.figma.message(hook))).status).toBe(200)
    expect(world.figma.webhooks).toHaveLength(1)
  })

  test('changed once more while the file is read: the message is not lost, and the file is read again at once', async () => {
    const { file, pay, doc, hook } = await hooked()
    const words = wordsIn(pay, 'Pay now')
    file.change(words, { characters: 'Buy now' })
    await send(hook.endpoint, world.figma.message(hook))
    const result = await runWhile(async () => {
      file.change(words, { characters: 'Buy it' })
      await send(hook.endpoint, world.figma.message(hook))
    })
    expect(result).toEqual({ read: 1 })
    expect((await sources(doc))[0]!.frame!.now!.version).toBe(2)
    expect(await run()).toEqual({ read: 1 })
    expect((await sources(doc))[0]!.frame!.now!.version).toBe(3)
    // with nothing new it is left alone until tomorrow
    expect(await run()).toEqual({})
  })

  test('a wrong or no passcode, an unknown address, another event or file, and no JSON', async () => {
    const { file, pay, hook } = await hooked()
    file.change(wordsIn(pay, 'Pay now'), { characters: 'Buy now' })
    const good = world.figma.message(hook)
    const code = async (url: string, body: unknown) => (await send(url, body)).status
    expect(await code(hook.endpoint, { ...good, passcode: 'guessed' })).toBe(401)
    expect(await code(hook.endpoint, { ...good, passcode: undefined })).toBe(401)
    expect(await code(hook.endpoint.replace(/[^/]+$/, crypto.randomUUID()), good)).toBe(401)
    expect(await code(hook.endpoint.replace(/[^/]+$/, 'x'), good)).toBe(400)
    expect(await code(hook.endpoint, world.figma.message(hook, 'PING'))).toBe(200)
    expect(await code(hook.endpoint, world.figma.message(hook, 'FILE_DELETE'))).toBe(200)
    expect(await code(hook.endpoint, { ...good, file_key: 'another' })).toBe(200)
    expect(await code(hook.endpoint, 'null')).toBeGreaterThanOrEqual(200)
    expect(await code(hook.endpoint, { event_type: 'FILE_UPDATE', text: 'x'.repeat(FIGMA_LIMITS.webhookBytes) })).toBe(413)
    expect(await run()).toEqual({})
    // a storm is counted, and one reading follows
    const all = await Promise.all(Array.from({ length: 40 }, () => send(hook.endpoint, good)))
    expect(all.every((a) => a.status === 200)).toBe(true)
    expect(await run()).toEqual({ read: 1 })
    expect(await run()).toEqual({})
  })

  test('not made without the right, for an account that may not edit, or where Figma cannot reach us', async () => {
    const { connectionId } = await shown()
    expect(world.figma.webhooks).toEqual([])
    world.figma.token(TOKEN, { account: 'Nexgile', scopes: ['file_content:read', 'file_metadata:read', 'webhooks:write'] })
    await call(P.owner, 'POST', orgPath(`/knowledge-connections/${connectionId}/check`))
    await nextDay()
    expect(calls().filter((x) => x.includes('webhooks')).length).toBeLessThanOrEqual(1)
    jobs.publicUrl = HTTPS
    world.server.forget()
    await nextDay()
    // the account only reads the file: asked once, and again after a week
    expect(calls().filter((x) => x === 'POST /v2/webhooks')).toHaveLength(1)
    for (let day = 0; day < 6; day++) await nextDay()
    expect(calls().filter((x) => x === 'POST /v2/webhooks')).toHaveLength(1)
    await nextDay()
    expect(calls().filter((x) => x === 'POST /v2/webhooks')).toHaveLength(2)
    expect((await view()).files[0]).toMatchObject({ hears: false, state: 'followed' })
  })

  test('follows the installation to another address within a week, and is made again when somebody deleted it in Figma', async () => {
    const { file, pay, doc, hook } = await hooked()
    const before = { ...hook }
    const days = async (n: number) => {
      for (let day = 0; day < n; day++) {
        await nextDay()
        // a session that is used does not end
        await view()
      }
    }
    world.server.forget()
    await days(6)
    // it is not asked about each day
    expect(calls().filter((x) => x.includes('webhooks'))).toEqual([])
    jobs.publicUrl = 'https://studio.acme.example'
    // while Figma does not answer, it stays as it is, and is asked about again
    world.server.fail({ method: 'PUT', path: '/v2/webhooks' }, { kind: 'status', status: 500 })
    await days(2)
    expect(calls().filter((x) => x.includes('webhooks')).length).toBeGreaterThan(0)
    await days(8)
    expect(world.figma.webhooks).toEqual([{ ...before, endpoint: before.endpoint.replace(HTTPS, jobs.publicUrl) }])
    file.change(wordsIn(pay, 'Pay now'), { characters: 'Buy now' })
    expect((await send(hook.endpoint, world.figma.message(hook))).status).toBe(200)
    expect(await run()).toEqual({ read: 1 })
    expect((await states(doc))['1.1']).toBe('changed')

    world.figma.webhooks.length = 0
    await days(8)
    expect(world.figma.webhooks).toHaveLength(1)
    const made = world.figma.webhooks[0]!
    expect(made.endpoint).not.toBe(hook.endpoint)
    expect((await view()).files[0]!.hears).toBe(true)
    expect((await send(made.endpoint, world.figma.message(made))).status).toBe(200)
    // what was made under the name of before is refused
    expect((await send(hook.endpoint, world.figma.message(hook))).status).toBe(401)
  })

  test('goes with the file, and its messages are refused from then on', async () => {
    const { chosen, hook } = await hooked()
    expect((await call(P.owner, 'DELETE', ofProject(`/files/${chosen.id}`))).status).toBe(204)
    expect(world.figma.webhooks).toEqual([])
    expect((await send(hook.endpoint, world.figma.message(hook))).status).toBe(401)
  })
})

describe('files and connections', () => {
  test('each refusal of a file has its word', async () => {
    const connectionId = await connect()
    const file = newFile()
    const add = async (link: string, id = connectionId) => errorOf(await call(P.owner, 'POST', ofProject('/files'), { connectionId: id, link }))
    expect(await add('https://example.test/x')).toEqual([400, 'validation_failed', 'not_a_link'])
    expect(await add('https://www.figma.com/design/nobodysfile/x')).toEqual([409, 'conflict', 'file_closed'])
    expect(await add(file.link('1:1'), crypto.randomUUID())).toEqual([404, 'not_found', undefined])
    world.server.fail({ path: '/meta' }, { kind: 'status', status: 429, retryAfter: 60 })
    expect(await add(file.link('1:1'))).toEqual([409, 'conflict', 'wait'])
    world.server.fail({ path: '/meta' }, { kind: 'cut' })
    expect(await add(file.link('1:1'))).toEqual([409, 'conflict', 'connection_failed'])
    await choose(connectionId, file)
    expect(await add(file.link('1:1'))).toEqual([409, 'conflict', 'already_there'])
    await call(P.owner, 'POST', orgPath(`/knowledge-connections/${connectionId}/pause`))
    expect(await add(newFile().link('1:1'))).toEqual([409, 'conflict', 'connection_paused'])
  })

  test('RPL-9: a project whose system was switched off takes no file and asks for none; a file can be taken off, and the others go on once it is open again', async () => {
    const { connectionId, file, pay, doc } = await shown()
    const empty = await choose(connectionId, newFile('Empty'))
    file.change(wordsIn(pay, 'Pay now'), { characters: 'Buy now' })
    const turnOn = await switchOff(world.w.t.admin, A, world.project)
    try {
      world.server.forget()
      for (const who of [P.owner, P.editor]) expect([(await call(who, 'POST', ofProject('/files'), { connectionId, link: newFile().link('1:1') })).status]).toEqual([403])
      expect(errorOf(await call(P.owner, 'POST', ofProject('/files'), { connectionId, link: newFile().link('1:1') }))).toEqual([403, 'forbidden', 'project_read_only'])
      for (let day = 0; day < 3; day++) expect(await nextDay()).toEqual({})
      expect(world.server.requests).toBe(0)
      expect((await states(doc))['1.1']).toBe('same')
      expect((await view()).files).toHaveLength(2)
      expect((await call(P.owner, 'DELETE', ofProject(`/files/${empty.id}`))).status).toBe(204)
    } finally {
      await turnOn()
    }
    expect(await run()).toEqual({ read: 1 })
    expect((await states(doc))['1.1']).toBe('changed')
  })

  test('at most so many files in a project, also when they come at once', async () => {
    const connectionId = await connect()
    for (let i = 0; i < FIGMA_LIMITS.filesPerProject - 1; i++) {
      await choose(connectionId, newFile(`File ${i}`))
      world.w.clock.now += 5000
    }
    const both = await Promise.all([newFile(), newFile()].map((f) => call(P.owner, 'POST', ofProject('/files'), { connectionId, link: f.link('1:1') })))
    expect(both.map((a) => a.status).sort()).toEqual([201, 422])
    expect(errorOf(both.find((a) => a.status !== 201)!)).toEqual([422, 'limit_reached', 'figma_files_per_project'])
  })

  test('paused: nothing is asked and a frame can wait; resumed: at once', async () => {
    const { connectionId, file, pay, doc } = await shown()
    expect((await call(P.owner, 'POST', orgPath(`/knowledge-connections/${connectionId}/pause`))).status).toBe(200)
    file.change(wordsIn(pay, 'Pay now'), { characters: 'Buy now' })
    world.server.forget()
    expect(await nextDay()).toEqual({})
    const cart = payFrame('Cart')
    file.add(cart)
    expect((await rest(doc, file.link(cart.id), '1.2')).frame).toMatchObject({ state: 'waiting', fileState: 'paused' })
    expect(world.server.requests).toBe(0)
    expect((await view()).files[0]).toMatchObject({ state: 'paused', nextAskAt: null })
    expect((await call(P.owner, 'POST', orgPath(`/knowledge-connections/${connectionId}/resume`))).status).toBe(200)
    expect(await run()).toEqual({ read: 1 })
    expect((await states(doc))['1.1']).toBe('changed')
  })

  test('the connection removed and what was read kept: shown as before, without Figma; chosen again it goes on', async () => {
    const { connectionId, file, pay, doc, first, chosen } = await shown()
    const removed = await call(P.owner, 'DELETE', orgPath(`/knowledge-connections/${connectionId}?copies=keep`))
    expect(removed.status).toBeLessThan(300)
    const [kept] = await sources(doc)
    expect(kept!.frame).toMatchObject({ state: 'same', fileState: 'disconnected', seen: { picture: 'here' } })
    expect((await picture(P.viewer, first.frame!.frameId, 1)).status).toBe(302)
    expect((await view()).files[0]).toMatchObject({ state: 'disconnected', connection: null, nextAskAt: null })
    expect(errorOf(await name(P.owner, doc, file.link('8:8'), '1.2'))).toEqual([422, 'source_refused', 'frame_not_read'])
    file.change(wordsIn(pay, 'Pay now'), { characters: 'Buy now' })
    expect(await nextDay()).toEqual({})
    const again = await choose(await connect(), file)
    expect(again.id).toBe(chosen.id)
    expect(await run()).toEqual({ read: 1 })
    expect((await states(doc))['1.1']).toBe('changed')
  })

  test('the connection removed with what was read: the place keeps the address, and finds its frame when the file is chosen again', async () => {
    const { connectionId, file, pay, doc, first } = await shown()
    expect((await call(P.owner, 'DELETE', orgPath(`/knowledge-connections/${connectionId}?copies=delete`))).status).toBeLessThan(300)
    const [bare] = await sources(doc)
    expect([bare!.kind, bare!.frame, bare!.name, bare!.url]).toEqual(['frame', null, 'Checkout / Pay', first.url])
    expect((await picture(P.viewer, first.frame!.frameId, 1)).status).toBe(404)
    expect((await view()).files).toEqual([])
    file.change(wordsIn(pay, 'Pay now'), { characters: 'Buy now' })
    await choose(await connect(), file)
    expect(await run()).toEqual({ read: 1 })
    expect((await sources(doc)).map((s) => s.frame!.state)).toEqual(['same', 'same', 'same'])
  })

  test('a file taken off the project: its frames stay as they were; one without frames is gone', async () => {
    const { chosen, connectionId, doc, file } = await shown()
    expect((await call(P.owner, 'DELETE', ofProject(`/files/${chosen.id}`))).status).toBe(204)
    expect((await view()).files).toEqual([])
    expect((await sources(doc))[0]!.frame).toMatchObject({ state: 'same', fileState: 'disconnected' })
    expect(await audits('specs.figma.file_removed')).toContainEqual({ project_id: world.project, file_id: chosen.id, frames: 2 })
    expect((await choose(connectionId, file)).id).toBe(chosen.id)
    const empty = await choose(connectionId, newFile('Empty'))
    expect((await call(P.owner, 'DELETE', ofProject(`/files/${empty.id}`))).status).toBe(204)
    expect((await world.w.t.admin`select 1 from figma_files where id = ${empty.id}`).length).toBe(0)
  })

  test('a file taken off before Figma drew a picture: the place says that there is none, and gets it when the file is chosen again', async () => {
    const { chosen, connectionId, doc, file } = await shown()
    const cart = payFrame('Cart')
    file.add(cart)
    const named = await rest(doc, file.link(cart.id), '1.2')
    expect(named.frame).toMatchObject({ state: 'same', seen: { picture: 'waiting' } })
    const pictureNow = async () => (await sources(doc)).find((s) => s.id === named.id)!.frame!.seen!.picture
    expect((await call(P.owner, 'DELETE', ofProject(`/files/${chosen.id}`))).status).toBe(204)
    expect(await pictureNow()).toBe('none')
    await choose(connectionId, file)
    expect(await pictureNow()).toBe('waiting')
    await run()
    expect(await pictureNow()).toBe('here')
  })

  test('the kill switch: nothing is asked, chosen, named or marked; what was read stays', async () => {
    const { file, pay, doc, first } = await shown()
    file.change(wordsIn(pay, 'Pay now'), { characters: 'Buy now' })
    await nextDay()
    expect((await toCheck()).counts.all).toBe(2)
    jobs.on = false
    useShownSourcesSwitch(() => ({ sources: true, code: true, frames: false, configRows: true, measurements: true, shared: true }))
    world.server.forget()
    expect(await nextDay()).toEqual({})
    expect((await toCheck()).counts.all).toBe(0)
    const [now] = await sources(doc)
    expect(now!.frame).toMatchObject({ state: 'same', now: null, differences: [] })
    expect((await picture(P.viewer, first.frame!.frameId, 1)).status).toBe(302)
    expect(world.server.requests).toBe(0)
  })

  test('the sweep takes frames that nothing names, and pictures without a version, after a day', async () => {
    const { doc, first } = await shown()
    await world.w.t.admin`delete from requirement_sources where document_id = ${doc.id}`
    expect((await sweep()).frames).toBe(0)
    world.w.clock.now += 25 * 3_600_000
    await world.w.t.admin`update objects set created_at = ${new Date(world.w.clock.now - 48 * 3_600_000)} where class = 'figma_picture'`
    const swept = await sweep()
    expect(swept.frames).toBe(2)
    expect((await picture(P.viewer, first.frame!.frameId, 1)).status).toBe(404)
    expect(await sweep()).toEqual({ frames: 0, pictures: 2 })
  })
})

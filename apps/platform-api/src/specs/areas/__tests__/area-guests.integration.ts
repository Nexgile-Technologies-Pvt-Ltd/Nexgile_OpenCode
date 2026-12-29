/**
 * SGN-7: a guest with everything of a feature (docs/specs/guests.md, docs/specs/areas.md): the feature, those under it and the
 * documents of the specs that change one of them, as long as they do; to read or to comment.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { GuestDocumentDetail, GuestDocuments, ProjectGuests, SpecPersonSees, type SpecAreaReaders } from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../../flags/flags.ts'
import { areaWorld, traces, type AreaWorld } from './world.ts'

setDefaultTimeout(60_000)

let s: AreaWorld
let gina: Person
beforeAll(async () => {
  s = await areaWorld()
  gina = await s.w.signIn(`gina-${crypto.randomUUID().slice(0, 8)}@client.test`)
}, 120_000)
afterAll(() => s?.w.close(), 60_000)

const invite = (body: Record<string, unknown>, email = gina.email) => s.w.call(s.P.lead, 'POST', s.of('/guests'), { email, role: 'commenter', ...body })
const mine = async () => {
  const res = await s.w.call(gina, 'GET', s.org('/guest/documents'))
  expect([res.status, traces(s, res.text)]).toEqual([200, []])
  return GuestDocuments.parse(res.body).items.map((d) => d.documentId).sort()
}
const ofShipping = () => [s.features.shipping, s.features.parcels, ...Object.values(s.shipping.docs), ...Object.values(s.both.docs)].sort()
const sees = async () => SpecPersonSees.parse((await s.w.call(s.P.lead, 'GET', s.of(`/people/${gina.userId}/sees`))).body)
const code = (res: { status: number; body: unknown }) => [res.status, (res.body as { error?: { code: string } }).error?.code]

describe('a guest with everything of a feature', () => {
  test('is refused for what is no feature, for an Approver and for a spec', async () => {
    const { shipping } = s.features
    expect(code(await invite({ documentIds: [shipping, s.shipping.docs.requirements!], withArea: true }))).toEqual([400, 'validation_failed'])
    expect(code(await invite({ documentIds: [shipping], withArea: true, role: 'approver' }))).toEqual([400, 'validation_failed'])
    expect(code(await invite({ specId: s.shipping.specId, withArea: true }))).toEqual([400, 'validation_failed'])
  })

  test('sees it with what is under it and the specs that change one of them, and nothing else', async () => {
    const made = await invite({ documentIds: [s.features.shipping], withArea: true })
    expect(made.status).toBe(201)
    const { acceptUrl } = made.body as { acceptUrl: string }
    expect((await s.w.call(gina, 'POST', '/api/v1/guest-invitations/accept', { token: new URL(acceptUrl).hash.replace('#token=', '') })).status).toBe(200)
    expect(await mine()).toEqual(ofShipping())
    for (const id of ofShipping()) {
      const res = await s.w.call(gina, 'GET', s.org(`/guest/documents/${id}`))
      expect({ id, status: res.status, told: traces(s, res.text) }).toEqual({ id, status: 200, told: [] })
    }
    for (const id of [s.features.pricing, s.productId, s.pricing.docs.requirements!, s.loose.docs.requirements!]) expect((await s.w.call(gina, 'GET', s.org(`/guest/documents/${id}`))).status).toBe(404)
    expect((await s.w.call(gina, 'POST', s.org(`/documents/${s.both.docs.requirements!}/comment-threads`), { anchor: { type: 'document' }, body: 'Seen' })).status).toBe(201)
    expect((await s.w.call(gina, 'POST', s.org(`/documents/${s.pricing.docs.requirements!}/comment-threads`), { anchor: { type: 'document' }, body: 'Seen' })).status).toBe(404)
  })

  test('"What can this person see?" says the same, also when they have documents of their own beside it', async () => {
    const all = Object.values(s.both.docs).length + Object.values(s.shipping.docs).length
    const v = await sees()
    expect([v.sees, v.role, v.areas.map((a) => a.documentId), v.features.items.map((f) => f.id).sort()]).toEqual(['areas', null, [s.features.shipping], [s.features.shipping, s.features.parcels].sort()])
    expect([v.specs.items.map((x) => x.id).sort(), v.documents, v.shared.count]).toEqual([[s.both.specId, s.shipping.specId].sort(), all, 0])
    // one document of a spec that is not in the feature
    const one = s.loose.docs.requirements!
    const given = await invite({ documentIds: [one] })
    expect(given.status).toBe(201)
    const more = await sees()
    expect([more.specs.count, more.documents, more.shared.items.map((d) => d.id)]).toEqual([2, all + 1, [one]])
    const grant = ProjectGuests.parse((await s.w.call(s.P.lead, 'GET', s.of('/guests'))).body).items.flatMap((g) => g.grants).find((g) => g.document?.id === one)!
    expect((await s.w.call(s.P.lead, 'DELETE', s.of(`/guest-grants/${grant.id}`))).status).toBe(204)
    expect((await sees()).documents).toBe(all)
    expect((await s.w.call(s.P.whole, 'GET', s.of(`/people/${gina.userId}/sees`))).status).toBe(403)
    expect((await s.w.call(s.P.lead, 'GET', s.of(`/people/${crypto.randomUUID()}/sees`))).status).toBe(404)
  })

  test('is in the project\'s list with the feature and that it is all of it, and among those who read it', async () => {
    const list = ProjectGuests.parse((await s.w.call(s.P.lead, 'GET', s.of('/guests'))).body)
    expect(list.items.flatMap((g) => g.grants.map((x) => [x.document?.id, x.withArea, x.role]))).toEqual([[s.features.shipping, true, 'commenter']])
    const readers = (await s.w.call(s.P.whole, 'GET', s.of(`/area-readers?documentIds=${s.features.parcels}`))).body as SpecAreaReaders
    expect(readers.items[0]!.readers.filter((r) => r.guestDomain !== null)).toEqual([{ userId: gina.userId, displayName: expect.any(String), guestDomain: 'client.test', area: { documentId: s.features.shipping, title: expect.stringContaining('Shipping') } }])
    expect(code(await s.w.call(s.P.lead, 'PATCH', s.of(`/guest-grants/${list.items[0]!.grants[0]!.id}`), { role: 'approver' }))).toEqual([400, 'validation_failed'])
  })

  test('loses what leaves the feature, and gets what comes in', async () => {
    const move = (parentId: string) => s.w.call(s.P.whole, 'PATCH', s.org(`/documents/${s.features.parcels}/position`), { parentId })
    expect((await move(s.features.pricing)).status).toBe(200)
    expect(await mine()).toEqual([s.features.shipping, ...Object.values(s.both.docs)].sort())
    expect((await move(s.features.shipping)).status).toBe(200)
    expect(await mine()).toEqual(ofShipping())
  })

  test('given again without it, only the feature is left', async () => {
    expect((await invite({ documentIds: [s.features.shipping] })).status).toBe(201)
    expect(await mine()).toEqual([s.features.shipping])
    const v = await sees()
    expect([v.sees, v.areas, v.features.count, v.specs.count, v.shared.items.map((d) => [d.id, d.kind])]).toEqual(['documents', [], 0, 0, [[s.features.shipping, 'feature']]])
    expect((await invite({ documentIds: [s.features.shipping], withArea: true })).status).toBe(201)
    expect(await mine()).toEqual(ofShipping())
  })

  describe('what they find (QAL-2)', () => {
    const list = async () => GuestDocuments.parse((await s.w.call(gina, 'GET', s.org('/guest/documents'))).body).items
    const page = async (id: string) => {
      const res = await s.w.call(gina, 'GET', s.org(`/guest/documents/${id}`))
      expect([res.status, traces(s, res.text)]).toEqual([200, []])
      return GuestDocumentDetail.parse(res.body)
    }

    test('the documents in the order of the project, each under its feature; the feature of another part is not mentioned', async () => {
      const { shipping, parcels } = s.features
      const [both, own] = [s.both.docs, s.shipping.docs]
      expect((await list()).map((d) => [d.documentId, d.underId])).toEqual([
        [shipping, null], ...[both.requirements, both.design, both.tasks].map((id) => [id, shipping]),
        [parcels, shipping], ...[own.requirements, own.design, own.tasks].map((id) => [id, parcels]),
      ])
      const at = await page(own.design!)
      const ids = (places: ReadonlyArray<{ documentId: string }>) => places.map((p) => p.documentId)
      expect([ids(at.around.above), ids(at.around.beside), at.around.below]).toEqual([[shipping, parcels], [own.requirements!, own.design!, own.tasks!], []])
      expect(ids((await page(shipping)).around.below)).toEqual([both.requirements!, parcels])
    })

    test('a document that still holds the words it began with says so; after somebody wrote it, it does not', async () => {
      const written = async () => new Map((await list()).map((d) => [d.documentId, d.written]))
      const { requirements, tasks } = s.shipping.docs
      const before = await written()
      expect([before.get(requirements!), before.get(tasks!)]).toEqual([true, false])
      expect([(await page(tasks!)).written, (await page(requirements!)).around.beside.map((p) => p.written)]).toEqual([false, [true, true, false]])
      await s.w.t.admin`update spec_documents set markdown = ${'# Tasks\n\n- [ ] 1. Print the label\n'}, revision = revision + 1 where id = ${tasks!}`
      expect((await written()).get(tasks!)).toBe(true)
    })

    test('a link to a document of theirs leads there, also as an address of a page; one to any other says nothing', async () => {
      const [{ slug }] = (await s.w.t.admin`select slug::text as slug from organizations where id = ${s.A}`) as [{ slug: string }]
      const at = `/o/${slug}/specs/${s.project.key}`
      const origin = new URL(s.w.config.publicUrl).origin
      const from = s.shipping.docs.requirements!
      const links: Array<[href: string, target: string | null, theirs: string | null]> = [
        ['design.md#label', s.shipping.docs.design!, s.shipping.docs.design!],
        ['../pricing/requirements.md', s.pricing.docs.requirements!, null],
        [`${at}/features/shipping`, null, s.features.shipping],
        [`${origin}${at}/s/${s.both.slug}/design#a`, null, s.both.docs.design!],
        [`${at}/s/${s.both.slug}`, null, s.both.docs.requirements!],
        [`${at}/features/pricing`, null, null],
        [`${at}/s/${s.pricing.slug}/design`, null, null],
        [`https://elsewhere.test${at}/features/shipping`, null, null],
        [`${at}/features/never`, null, null],
        ['https://example.com', null, null],
      ]
      await s.w.t.admin`delete from spec_document_links where document_id = ${from}`
      for (const [i, [href, target]] of links.entries())
        await s.w.t.admin`insert into spec_document_links (id, org_id, project_id, document_id, position, kind, href, target_document_id) values (${Bun.randomUUIDv7()}, ${s.A}, ${s.project.id}, ${from}, ${i}, ${target ? 'document' : 'external'}, ${href}, ${target})`
      const told = await page(from)
      expect(told.links.toSorted((a, b) => a.href.localeCompare(b.href))).toEqual(links.flatMap(([href, , theirs]) => (theirs ? [{ href, documentId: theirs }] : [])).toSorted((a, b) => a.href.localeCompare(b.href)))
    })
  })

  test('is not given while the switch is off; who has it keeps it', async () => {
    const killed = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.areas', { enabled: false }]])), logger: s.w.deps.logger })
    await killed.start()
    const off = s.w.app({ deps: { flags: killed } })
    const res = await off.call(s.P.lead, 'POST', s.of('/guests'), { email: 'other@client.test', role: 'viewer', documentIds: [s.features.shipping], withArea: true })
    expect(code(res)).toEqual([403, 'feature_disabled'])
    expect(await mine()).toEqual(ofShipping())
  })
})

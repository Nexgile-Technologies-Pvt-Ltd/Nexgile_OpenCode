/**
 * STP-3 on PostgreSQL: what connected Runtimes hear of the designs for emails. The Runtimes are made up; studio/runtimes/__tests__/real-runtime.integration.ts
 * does it with the real program. Run by `bun run test:platform studio/mail-designs/__tests__/link`.
 */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { verifyDesign } from '@nexgile/agent-spec/mail-designs'
import { digestOfDesigns, type StudioLinkMailDesign } from '@nexgile/agent-spec/studio-link'
import { closePackageReading } from '../../reading/index.ts'
import type { MadeUpRuntime } from '../../runtimes/__tests__/made-up-runtime.ts'
import { designsWorld, type DesignsWorld, GREEN } from './designs-world.ts'

setDefaultTimeout(120_000)

let s: DesignsWorld
beforeAll(async () => {
  s = await designsWorld('mail-designs-link')
  await s.r.haveKey()
})
beforeEach(() => s.empty())
afterAll(async () => {
  closePackageReading()
  await s?.r.m.w.deps.studioLink.close()
  await s?.r.m.w.close()
})

const says = (heard: string | null) => ({ mailDesigns: { heard } })
const heardBy = async (runtime: MadeUpRuntime, more: object): Promise<StudioLinkMailDesign[] | undefined> => ((await runtime.news(more)) as { mailDesigns?: StudioLinkMailDesign[] }).mailDesigns

test('a Runtime hears of all designs in use at once, only when they are other ones, and takes the signed file of each', async () => {
  const kiel = await s.runtime('Kiel')
  const none = (await heardBy(kiel, says(null)))!
  expect(none).toEqual([])
  const nothing = await digestOfDesigns([])
  expect(await heardBy(kiel, says(nothing))).toBeUndefined()
  // a program from before this says nothing of them, and hears nothing
  expect(await heardBy(kiel, {})).toBeUndefined()

  const { releases } = await kiel.news({})
  const waiting = kiel.news({ ...says(nothing), releases: releases?.digest ?? null, wait: true }) as Promise<{ mailDesigns?: StudioLinkMailDesign[] }>
  await Bun.sleep(100)
  const started = performance.now()
  const suppliers = await s.used('suppliers')
  const { mailDesigns: first } = await waiting
  expect(performance.now() - started).toBeLessThan(2_000)
  expect(first).toEqual([{ id: 'suppliers', title: 'For suppliers', number: 1, digest: suppliers.versions[0]!.signed!.digest }])
  const file = await kiel.send('GET', `/mail-designs/${first![0]!.digest}`)
  expect([file.status, file.headers.get('cache-control')]).toEqual([200, 'no-store'])
  const { key } = await s.r.key()
  expect(await verifyDesign(file.bytes, { keys: [{ name: 'Acme', public_key: key!.publicKey, state: 'active' }], now: new Date(s.r.m.w.clock.now), organization: { id: s.r.m.c.orgA.id, name: 'Acme' } })).toMatchObject({ ok: true, version: { number: 1, design: GREEN } })
  const one = await digestOfDesigns(first!)
  expect(await heardBy(kiel, says(one))).toBeUndefined()

  // a draft is nobody's news, a new version and a second design are, and a deleted one is gone
  await s.save(suppliers.info.id, { ...GREEN, colours: { header: '#000000', button: '#000000' } })
  expect(await heardBy(kiel, says(one))).toBeUndefined()
  await s.step(suppliers.info.id, 'draft/use')
  await s.used('customers')
  const both = (await heardBy(kiel, says(one)))!
  expect(both.map(({ id, number }) => `${id} ${number}`)).toEqual(['customers 1', 'suppliers 2'])
  expect((await s.call(s.A.admin, 'DELETE', `/${suppliers.info.id}`)).status).toBe(204)
  expect((await heardBy(kiel, says(await digestOfDesigns(both))))!.map(({ id }) => id)).toEqual(['customers'])
  expect((await kiel.send('GET', `/mail-designs/${both[1]!.digest}`)).status).toBe(404)
})

test('a Runtime of another organisation hears of none of them and gets no file, and with the switch off everybody keeps what they have', async () => {
  const { versions } = await s.used('suppliers')
  const { digest } = versions[0]!.signed!
  const theirs = await s.runtime('Theirs', { id: s.r.m.c.orgB.id, who: s.r.m.c.members.B.owner })
  expect(await heardBy(theirs, says(null))).toEqual([])
  expect((await theirs.send('GET', `/mail-designs/${digest}`)).status).toBe(404)
  const kiel = await s.runtime('Kiel')
  expect((await kiel.send('GET', '/mail-designs/no-digest')).status).toBe(400)
  await s.flag(false)
  try {
    expect(await heardBy(kiel, says(null))).toBeUndefined()
    expect((await kiel.send('GET', `/mail-designs/${digest}`)).status).toBe(404)
  } finally {
    await s.flag(true)
  }
  expect(await heardBy(kiel, says(null))).toHaveLength(1)
})

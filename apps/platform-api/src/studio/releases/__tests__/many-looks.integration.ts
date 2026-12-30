/** Many looks at a large package at the same moment: everybody else gets their answers as always (#1544). */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { REFUND } from '../../ontology/__tests__/map-world.ts'
import { releasesWorld, type ReleasesWorld } from './releases-world.ts'

setDefaultTimeout(120_000)
let r: ReleasesWorld
beforeAll(async () => {
  r = await releasesWorld('looks')
})
afterAll(() => r?.m.w.close())

/** The example so many times in one package. The names of its parts get a number, and the package stays valid. */
function copies(count: number) {
  const names = /(?<![\w-])(letter-reader|refund-allowed|refund-letters|large-refund-refused|small-refund|get-refund|get-invoice|book-refund|refund|invoice)(?![\w-])/g
  const isShared = (path: string) => /^(agent-package|connections|models)\.yaml$/.test(path)
  return [
    ...REFUND.filter(({ path }) => isShared(path)),
    ...Array.from({ length: count }, (_, n) => REFUND.filter(({ path }) => !isShared(path)).map(({ path, content }) => ({
      path: path.replace(/([\w-]+)(\.\w+|\/SKILL\.md)$/, `$1-${n}$2`), content: content.replace(names, `$1-${n}`),
    }))).flat(),
  ]
}

test('thirty looks at a large package: another organisation notices nothing, and a colleague waits for a few of them only', async () => {
  const { m } = r
  const { A, B } = m.c.members
  const id = await m.project(copies(40))
  const greedy = Array.from({ length: 30 }, () => r.call(A.admin, 'GET', id, '/release').then((answer) => ({ answer, at: performance.now() })))
  let isOver = false
  const all = Promise.all(greedy).finally(() => (isOver = true))
  await Bun.sleep(50)
  const colleague = r.call(A.editor, 'GET', id, '/release').then((answer) => ({ answer, at: performance.now() }))

  const waited: number[] = []
  while (!isOver) {
    const from = performance.now()
    const { status } = await m.w.call(B.owner, 'GET', `/api/v1/orgs/${m.c.orgB.id}/studio/projects`)
    expect(status).toBe(200)
    waited.push(performance.now() - from)
    await Bun.sleep(50)
  }
  const [looks, { answer, at }] = await Promise.all([all, colleague])
  console.log(`30 looks: ${waited.length} answers for another organisation, the slowest after ${Math.max(...waited).toFixed()} ms`)
  expect(waited.length).toBeGreaterThan(5)
  expect(Math.max(...waited)).toBeLessThan(1_000)
  // whoever waited too long is told so, with a time to ask again
  for (const look of looks) if (look.answer.status !== 200) expect([look.answer.status, look.answer.headers.get('retry-after')]).toEqual([503, '5'])
  expect(answer.status).toBe(200)
  // on a busy machine the looks that got no place are answered before anybody's page is ready: only pages count
  expect(looks.filter((look) => look.answer.status === 200 && look.at < at).length).toBeLessThan(6)
})

/**
 * Workflows in which each step waits for all earlier ones, written as short as the format allows. 300 of them are 19 MB, and a check of them
 * takes about twice the time and the memory that it may have: 145 are just checked by a fast computer (21 s, 1 GB).
 */
function heavy(count: number) {
  const name = (step: number) => `${String.fromCharCode(97 + (step % 26))}${step < 26 ? '' : Math.floor(step / 26)}`
  const steps = Array.from({ length: 200 }, (_, i) => `  - { id: ${name(i)}, title: Wait, kind: wait, for: 1m, after: [${Array.from({ length: i }, (_, k) => name(k)).join(',')}] }`)
  const rest = ['title: Large', 'time_zone: Europe/Berlin', "case: { key: '${run.id}' }", 'triggers: [{ id: by-hand, kind: manual }]', 'input: { type: object, properties: {} }', 'deadline: 30d', 'steps:', ...steps, '']
  return [...REFUND, ...Array.from({ length: count }, (_, n) => ({ path: `workflows/w${n}.yaml`, content: [`id: w${n}`, ...rest].join('\n') }))]
}

test('a project that needs more memory than the service has: its people read what to do, the service does not grow, and another organisation notices nothing (#1661)', async () => {
  const { m } = r
  const { A, B } = m.c.members
  const files = heavy(300)
  const id = await m.project(files)
  Bun.gc(true)
  const before = process.memoryUsage.rss()
  let most = before
  const clock = setInterval(() => (most = Math.max(most, process.memoryUsage.rss())), 20)
  let isOver = false
  const pages = Promise.all([r.call(A.admin, 'GET', id, '/release'), r.call(A.admin, 'GET', id, '/tests'), r.call(A.editor, 'GET', id, '/release')]).finally(() => (isOver = true))
  const waited: number[] = []
  while (!isOver) {
    const from = performance.now()
    expect((await m.w.call(B.owner, 'GET', `/api/v1/orgs/${m.c.orgB.id}/studio/projects`)).status).toBe(200)
    waited.push(performance.now() - from)
    // on a slow machine the page takes longer than a minute's 600 requests of one person last without a pause
    await Bun.sleep(150)
  }
  clearInterval(clock)
  const [release, , again] = await pages
  const grown = Math.round((most - before) / 1024 / 1024)
  console.log(`a project of ${Math.round(files.reduce((sum, { content }) => sum + content.length, 0) / 1024 / 1024)} MB: the service grew by ${grown} MB, ${waited.length} answers for another organisation, the slowest after ${Math.max(...waited).toFixed()} ms`)
  expect(Math.max(...waited)).toBeLessThan(1_000)
  if (process.platform !== 'linux') return
  // only Linux tells how much a process has: elsewhere a check goes on until its time is over
  for (const answer of [release, again]) expect(answer).toMatchObject({ status: 400, body: { error: { details: { reason: 'too_long' }, message: expect.stringContaining('too much time or memory') } } })
  expect(grown).toBeLessThan(300)
})

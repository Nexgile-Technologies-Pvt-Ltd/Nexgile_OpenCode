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

/** The same answers in Bun, in Node.js and in a browser: the package is built for a browser, and this very bundle also runs in Node.js. */
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { expect, test } from 'bun:test'
import { approve, diffMaps, EMPTY_MAP, entryDigest, mergeDrafts, newEntry } from '../index.ts'

/** Draft, approve, find something else, compare: every function that uses something of the platform. */
async function story(entry: Pick<typeof import('../index.ts'), 'approve' | 'diffMaps' | 'EMPTY_MAP' | 'entryDigest' | 'mergeDrafts' | 'newEntry'>): Promise<string> {
  const by = { kind: 'person' as const, id: 'person:lena@acme.test' as const, roles: ['role:head'] }
  const source = { kind: 'database' as const, ref: 'erp', place: 'dbo.KUNNR' }
  const draft = entry.newEntry('object', { id: 'kunde', title: 'Größe 客户 🧾', source, owner: 'role:head', valid: { from: '2027-01-01', until: null } }, { kind: 'program', name: 'x' }, '2027-01-01T00:00:00Z')
  const signed = await entry.approve(draft, { by, at: '2027-01-02T00:00:00Z', today: '2027-01-02', seen: await entry.entryDigest(draft) })
  if (!signed.ok) throw new Error(signed.code)
  const before = { ...entry.EMPTY_MAP, entries: [signed.entry] }
  const after = await entry.mergeDrafts(before, [{ kind: 'object', content: { title: 'Kunde', source } }, { kind: 'object', content: { title: 'KundenAdresse', source: { ...source, place: 'dbo.ADRC' } } }], { kind: 'program', name: 'x' }, '2027-01-03T00:00:00Z')
  return JSON.stringify([after, entry.diffMaps(before, after.map)])
}

test('a bundle for a browser has no module of Node.js or Bun in it, and answers the same in Node.js', async () => {
  const built = await Bun.build({ entrypoints: [fileURLToPath(new URL('../index.ts', import.meta.url))], target: 'browser', format: 'esm' })
  expect(built.logs.map(String)).toEqual([])
  const code = await built.outputs[0]!.text()
  expect(code).not.toMatch(/\bfrom\s*["'](node:|bun)|\brequire\(|\bprocess\.|\bBuffer\b|\bBun\./)
  const script = `const module = await import(${JSON.stringify(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`)})\n${story.toString()}\nprocess.stdout.write(await ${story.name}(module))`
  const node = spawnSync('node', ['--input-type=module', '-'], { input: script, encoding: 'utf8' })
  expect(node.stderr).toBe('')
  expect(node.stdout).toBe(await story({ approve, diffMaps, EMPTY_MAP, entryDigest, mergeDrafts, newEntry }))
})

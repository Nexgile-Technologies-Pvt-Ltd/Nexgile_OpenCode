/**
 * The tests of the example package `signed-contract` (FIL-5): each has an archive of its own, which takes files as a form and as bare bytes, and
 * gives them back.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { runTests } from '@nexgile/agent-runtime/evals'
import { exampleFiles } from '@nexgile/agent-runtime/releases/testing'
import { readPackage } from '@nexgile/agent-spec/files'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { DEV_FILELY, startFakeBusiness, type FakeBusiness, type FilelyState } from '../../../../../infra/dev/fake-business.ts'
import { withFeatures } from '../../__tests__/test-program.ts'
import type { ProgramBench } from '../bench.ts'
import { type BenchWorld, startBenchWorld } from './bench-world.ts'

let world: BenchWorld
let business: FakeBusiness
let bench: ProgramBench
let pkg: AgentPackage

const connectionTo = (at: string) => `    connections:
      archive:
        kind: http
        settings: { url: "${at}${new URL(business.urls.filely).pathname}", sign_in: { header: X-Api-Key } }
        secret: { env: ARCHIVE_KEY }
        test: { worlds: "${at}/_dev/worlds", system: filely }
`

beforeAll(async () => {
  ;[world, business] = await Promise.all([startBenchWorld(), startFakeBusiness({ port: 0 })])
  world.installation.env.ARCHIVE_KEY = DEV_FILELY.apiKeys.clerk
  const read = readPackage(exampleFiles('signed-contract'))
  if (!read.ok) throw new Error(JSON.stringify(read.problems))
  pkg = read.package.model
  bench = world.bench({ rooms: 40 }, world.settings((text) => withFeatures('files')(text).replace(/ {4}connections:\n {6}ledgerly:\n(?: {8}.*\n)+/, connectionTo(business.url))))
}, 60_000)
afterAll(async () => {
  await bench?.close()
  await Promise.all([world?.stop(), business?.stop()])
}, 60_000)

test('each test of the package passes, side by side, and nothing was put into the archive that everybody uses', async () => {
  const { results } = await runTests(bench, pkg)
  expect(results.map(({ test: id, result, problem, failures }) => [id, result, problem?.message ?? null, failures.map(({ message }) => message)])).toEqual(Object.keys(pkg.tests).toSorted().map((id) => [id, 'passed', null, []]))
  expect((business.state().filely as FilelyState).files).toEqual([])
}, 60_000)

test('a system that fetches the file by itself gets a link that works, whatever the area allows', async () => {
  const fetched: string[] = []
  let own = ''
  // takes an address in place of a file, fetches it at once, and gives the bytes to the archive
  await using archive = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(request) {
      const { pathname, search } = new URL(request.url)
      const to = `${business.url}${pathname.replace('/by-link', '/files')}${search}`
      const headers = new Headers(request.headers)
      for (const name of ['host', 'content-length', 'accept-encoding', 'connection']) headers.delete(name)
      if (!pathname.endsWith('/by-link')) {
        const answer = await fetch(to, { method: request.method, headers, ...(request.body && { body: await request.arrayBuffer() }) })
        // a world of its own is reached here too
        return pathname.startsWith('/_dev/') ? new Response((await answer.text()).replaceAll(business.url, own), answer) : answer
      }
      const { folder, name, source } = (await request.json()) as Record<'folder' | 'name' | 'source', string>
      const file = await fetch(source)
      fetched.push(`${file.status} ${file.headers.get('repr-digest')}`)
      const form = new FormData()
      form.set('folder', folder)
      form.set('file', new Blob([await file.arrayBuffer()], { type: file.headers.get('content-type')! }), name)
      headers.delete('content-type')
      return fetch(to, { method: 'POST', headers, body: form })
    },
  })
  own = `http://127.0.0.1:${archive.port}`
  const files = exampleFiles('signed-contract')
  const action = 'ontology/actions/file-contract.yaml'
  const text = new TextDecoder().decode(files.get(action))
  files.set(action, new TextEncoder().encode(text.replace(/^call:\n(?: .*\n)+/m, 'call: { method: POST, path: /by-link, body: { folder: "${input.folder}", name: "Contract ${input.id} signed.pdf", source: "${input.contract.link}" } }\n')))
  const read = readPackage(files)
  if (!read.ok) throw new Error(JSON.stringify(read.problems))
  await bench.close() // one engine in a process
  bench = world.bench({ rooms: 40 }, world.settings((settings) => withFeatures('files')(settings).replace(/ {4}connections:\n {6}ledgerly:\n(?: {8}.*\n)+/, connectionTo(own))))
  const { results } = await runTests(bench, read.package.model)
  expect(results.map(({ test: id, result, problem, failures }) => [id, result, problem?.message ?? null, failures.map(({ message }) => message)])).toEqual(Object.keys(pkg.tests).toSorted().map((id) => [id, 'passed', null, []]))
  expect(fetched.length).toBeGreaterThan(0)
  for (const one of fetched) expect(one).toMatch(/^200 sha-256=:.{43}=:$/)
}, 60_000)

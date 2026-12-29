/**
 * What large files cost the program that brings them from one system to another (FIL-5, #2026):
 *
 *   TEST_DATABASE_URL=postgres://… bun run scripts/measure-files.ts [MB of each file] [files at once]
 *
 * It starts the program as a process of its own, and a made-up archive in this one. Runs fetch texts and PDFs of 50 MB, two at once, and send them on:
 * as a form, as the bare bytes, inside of JSON, and by a link. Then the same as a form in an area with a rule that hides a word. For each way it prints
 * how long that took, and whether what arrived is what was sent. And it prints the most memory that the program had, beside the most that it has
 * for the same runs with files of 100 KB: any run makes work for the memory, and the difference is what the size of the files costs.
 */
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { openConnections } from '@nexgile/agent-runtime/store/testing'
import { packageOf } from '@nexgile/agent-runtime/triggers/testing'
import { addPerson, call } from '../src/__tests__/callers.ts'
import { freePort } from '../src/__tests__/free-port.ts'
import { installedRelease } from '../src/__tests__/installed-release.ts'
import { killAll, startProcess } from '../src/__tests__/own-process.ts'
import { createInstallation, withFeatures } from '../src/__tests__/test-program.ts'

const [megabytes = 50, together = 2] = process.argv.slice(2).map(Number)
const MB = 1_000_000
const SIZE = megabytes * MB
const PIECE = 64 * 1024
const LINE = Buffer.from(`${'A line of a long letter, with nothing in it that a rule looks for. '.repeat(15)}\n`)
const TEXT = Buffer.concat(Array.from({ length: Math.ceil((2 * PIECE) / LINE.length) }, () => LINE))

/** The bytes of a file by its number: no two of them are the same, and none lies anywhere as a whole. */
function* bytesOf(file: string): Generator<Uint8Array> {
  const [head, tail] = file.includes('pdf') ? aroundPdf(file) : [Buffer.from(`File ${file}\n`), Buffer.alloc(0)]
  yield head
  const end = sizeOf(file) - tail.length
  for (let at = head.length; at < end; at += PIECE) yield TEXT.subarray(at % LINE.length, (at % LINE.length) + Math.min(PIECE, end - at))
  yield tail
}
/** A PDF with a page of text, and with something large that nobody sees, as a scan or a font is: what stands before it and what stands behind it. */
function aroundPdf(file: string): [Uint8Array, Uint8Array] {
  const page = 'BT /F 12 Tf 72 720 Td (The contract begins in May.) Tj ET'
  let head = `%PDF-1.4\n% File ${file} \n`
  const places: number[] = []
  const add = (object: string): void => {
    places.push(head.length)
    head += `${places.length} 0 obj\n${object}`
  }
  add('<< /Type /Catalog /Pages 2 0 R >>\nendobj\n')
  add('<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n')
  add('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F 5 0 R >> >> >>\nendobj\n')
  add(`<< /Length ${page.length} >>\nstream\n${page}\nendstream\nendobj\n`)
  add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n')
  const tailAt = (at: number): string => `\nendstream\nendobj\nxref\n0 7\n0000000000 65535 f \n${places.map((place) => `${String(place).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size 7 /Root 1 0 R >>\nstartxref\n${String(at).padStart(10, '0')}\n%%EOF\n`
  // the length of both is known before the place of the table is
  add(`<< /Length ${'0'.repeat(10)} >>\nstream\n`)
  const inside = sizeOf(file) - head.length - tailAt(0).length
  head = head.replace('0'.repeat(10), String(inside).padStart(10, '0'))
  return [Buffer.from(head), Buffer.from(tailAt(head.length + inside + '\nendstream\nendobj\n'.length))]
}
/** The first files are small: with them the program loads what it needs for any file. */
const sizeOf = (file: string): number => (file.startsWith('small') ? 100_000 : SIZE)
const digestOf = (pieces: Iterable<Uint8Array>): string => {
  const hash = createHash('sha256')
  for (const piece of pieces) hash.update(piece)
  return hash.digest('hex')
}
/** Of each file that came: the first line says which one it is. */
const arrived = new Map<string, string>()
async function take(body: AsyncIterable<Uint8Array>): Promise<string> {
  const hash = createHash('sha256')
  let first = ''
  for await (const piece of body) {
    if (first.length < 100) first += Buffer.from(piece.subarray(0, 100)).toString('latin1')
    hash.update(piece)
  }
  const digest = hash.digest('hex')
  const file = /File (\S+)/.exec(first)?.[1] ?? '?'
  arrived.set(file, digest)
  return file
}

/** What stands between two marks of a body, without the whole of it in the memory: the part with the file of a form, or the text of one field. */
async function* between(body: AsyncIterable<Uint8Array>, from: RegExp, to: (rest: string) => number): AsyncGenerator<string> {
  let rest = ''
  let isInside = false
  for await (const piece of body) {
    rest += Buffer.from(piece).toString('latin1')
    if (!isInside) {
      const found = from.exec(rest)
      if (!found) continue
      rest = rest.slice(found.index + found[0].length)
      isInside = true
    }
    const end = to(rest)
    if (end >= 0) { yield rest.slice(0, end); return }
    // the end can lie across two pieces, and Base64 is read in fours
    const sure = Math.max(0, Math.floor((rest.length - 100) / 4) * 4)
    yield rest.slice(0, sure)
    rest = rest.slice(sure)
  }
}
const read = async function* (texts: AsyncIterable<string>, encoding: 'latin1' | 'base64'): AsyncGenerator<Uint8Array> {
  for await (const text of texts) yield Buffer.from(text, encoding)
}

const archive = Bun.serve({
  port: 0,
  hostname: '127.0.0.1',
  idleTimeout: 120,
  maxRequestBodySize: 200 * MB,
  async fetch(request) {
    const { pathname } = new URL(request.url)
    const [, what, file] = pathname.split('/')
    if (what === 'found') return Response.json({ found: arrived.has(file!) })
    if (request.method === 'GET') {
      const pieces = bytesOf(file!)
      return new Response(new ReadableStream({ pull: (stream) => { const next = pieces.next(); if (next.done) stream.close(); else stream.enqueue(next.value) } }), { headers: { 'content-type': file!.includes('pdf') ? 'application/pdf' : 'text/plain', 'content-length': String(sizeOf(file!)), 'content-disposition': `attachment; filename="${file}.${file!.includes('pdf') ? 'pdf' : 'txt'}"` } })
    }
    const body = request.body!
    if (what === 'form') await take(read(between(body, /name="file"[^]*?\r\n\r\n/, (rest) => rest.indexOf('\r\n--')), 'latin1'))
    else if (what === 'bytes') await take(body)
    else if (what === 'json') await take(read(between(body, /"content":\s*"/, (rest) => rest.indexOf('"')), 'base64'))
    else await take((await fetch(((await request.json()) as { url: string }).url)).body!)
    return Response.json({ id: `${what}-${file ?? ''}` })
  },
})

const WAYS: Record<string, string> = {
  form: 'as: multipart, body: { file: { file: "${input.file}" } }',
  bytes: 'as: file, body: "${input.file}"',
  json: 'body: { content: "${input.file.base64}" }',
  link: 'body: { url: "${input.file.link}" }',
}
const COMMON = 'state: approved\nsource: { kind: person, ref: "role:operator" }\nowner: role:operator\nvalid: { from: 2026-01-01, until: null }\n'
const action = (way: string): Record<string, string> => ({
  [`ontology/actions/send-${way}.yaml`]: `id: send-${way}
title: Send a file
object: paper
connection: archive
call: { method: POST, path: "/${way}/{id}", ${WAYS[way]!} }
input: { type: object, properties: { id: { type: string }, file: { type: string, format: file, max_bytes: 50000000 } }, required: [id, file] }
output: { type: object, properties: { id: { type: string } }, required: [id] }
effect: final
undo: null
key: ["\${input.id}"]
key_sent_as: { header: Idempotency-Key }
check: { read: find-file, with: { id: "\${input.id}" }, expect: "\${output.found}" }
limit: { count_of: actions, max: 1000, per: day, for: area }
approval: { when: never, reason: It is made up. }
${COMMON}`,
  [`workflows/bring-${way}.yaml`]: `id: bring-${way}
title: Bring a file
time_zone: Europe/Berlin
case: { key: "\${input.id}" }
triggers: [{ id: by-hand, kind: manual }]
input: { type: object, properties: { id: { type: string, maxLength: 40 } }, required: [id] }
steps:
  - { id: get, title: Fetch it, kind: read, read: get-file, with: { id: "\${input.id}" } }
  - { id: send, title: Send it, kind: action, action: send-${way}, with: { id: "\${input.id}", file: "\${steps.get.output.file}" }, on_failure: stop }
  - { id: done, title: Done, kind: end, result: brought }
deadline: 1d
`,
})
const FILES: Record<string, string> = {
  'connections.yaml': 'connections:\n  archive: { kind: http, title: Archive, access: itself }\n',
  'policies/all.cedar': 'permit (principal, action, resource);\n',
  'ontology/objects/paper.yaml': `id: paper\ntitle: Paper\nkey: [id]\nfields:\n  id: { type: string, title: Number }\n${COMMON}`,
  'ontology/reads/get-file.yaml': `id: get-file
title: Fetch a file
object: paper
connection: archive
call: { method: GET, path: "/file/{id}", answer: { kind: file } }
input: { type: object, properties: { id: { type: string } }, required: [id] }
output: { type: object, properties: { file: { type: string, format: file, max_bytes: 50000000 } }, required: [file] }
${COMMON}`,
  'ontology/reads/find-file.yaml': `id: find-file
title: Look for a file
object: paper
connection: archive
call: { method: GET, path: "/found/{id}" }
input: { type: object, properties: { id: { type: string } }, required: [id] }
output: { type: object, properties: { found: { type: boolean } }, required: [found] }
${COMMON}`,
  'tests/comes-back.yaml': 'id: comes-back\ntitle: A file is brought\nworkflow: bring-form\ninput: { id: "1" }\nmust: true\nexpect: { result: brought }\n',
  ...Object.assign({}, ...Object.keys(WAYS).map(action)),
}
const KINDS = ['text', 'pdf']
const RULE = '    content: { own: [{ name: Code names, words: [Falkenhorst], then: note, places: { to_system: hide } }] }\n'

/** Starts a program for these ways, and prints what each one took. */
async function measure(ways: readonly string[], rule = ''): Promise<void> {
  let settings = ''
  const port = await freePort()
  const t = await createInstallation((text) => {
    settings = `${withFeatures('files')(text).replace('https://tools.example.com/agents', `http://127.0.0.1:${port}/agents`).replace('127.0.0.1:0', `127.0.0.1:${port}`)
      .replace('    roles:\n', `    files: { links: { minutes: 5 } }\n    connectionHosts: [127.0.0.1]\n    connections:\n      archive: { kind: http, settings: { url: "${archive.url.origin}", sign_in: none } }\n${rule}    roles:\n`)
      .replace('https://studio.example.com', 'http://127.0.0.1:1')}\nnetwork: { noProxy: [127.0.0.1] }\n`
    return settings
  })
  try {
    const first = await t.start({ env: t.env, parts: () => [] })
    const olga = await addPerson(first, 'Olga', { finance: ['operator'] })
    const releaseId = await installedRelease(first, { files: packageOf(FILES) })
    const [{ digest }] = (await t.owner`select digest from releases where id = ${releaseId}`) as [{ digest: string }]
    await openConnections(first.runtime.store, 'finance', (await first.runtime.releases.load('finance', digest))!)
    const active = await first.runtime.releases.activate({ areaId: 'finance', releaseId, actor: { kind: 'person', id: 'test' }, reason: 'New' })
    if (active.kind === 'refused') throw new Error(active.message)
    await first.stop()
    const program = await startProcess(t, settings)
    const memory = (): number => (Number(/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${program.child.pid}/status`, 'utf8'))![1]) * 1024) / MB
    const ask = async (method: string, path: string, body?: unknown): Promise<any> => {
      const answer = await call({ url: program.url } as Parameters<typeof call>[0], olga, method, `/api/v1/areas/finance${path}`, body)
      if (answer.status >= 300) throw new Error(`${method} ${path}: ${answer.status} ${JSON.stringify(answer.body)}`)
      return answer.body
    }
    let count = 0
    const bring = async (way: string, kind: string): Promise<string> => {
      const id = `${kind}-${way}-${++count}`
      const { runId } = await ask('POST', `/workflows/bring-${way}/runs`, { input: { id } })
      for (;; await Bun.sleep(100)) {
        const run = await ask('GET', `/runs/${runId}`)
        if (run.endedAt === null) continue
        if (run.state !== 'done') throw new Error(JSON.stringify((await ask('GET', `/runs/${runId}/events?limit=200`)).events.map(({ event }: any) => event.problem).filter(Boolean)))
        return id
      }
    }
    const atOnce = (way: string, kind: string) => Promise.all(Array.from({ length: together }, () => bring(way, kind)))
    const watched = async <T>(work: () => Promise<T>): Promise<{ result: T; seconds: number; most: number }> => {
      let most = 0
      const looking = setInterval(() => (most = Math.max(most, memory())), 20)
      const from = performance.now()
      const result = await work().finally(() => clearInterval(looking))
      return { result, seconds: (performance.now() - from) / 1000, most }
    }
    for (const kind of KINDS) for (const way of ways) for (let round = 0; round < 3; round++) await atOnce(way, `small-${kind}`)
    for (const kind of KINDS) for (const way of ways) {
      const small = await watched(async () => { for (let round = 0; round < 5; round++) await atOnce(way, `small-${kind}`) })
      const { result: ids, seconds, most } = await watched(() => atOnce(way, kind))
      const same = ids.filter((id) => arrived.get(id) === digestOf(bytesOf(id))).length
      console.log(`${kind.padEnd(5)}${way.padEnd(6)}${rule === '' ? '              ' : 'with a rule   '}${together} × ${megabytes} MB in ${seconds.toFixed(1)} s, at most ${most.toFixed(0)} MB of memory, ${small.most.toFixed(0)} MB with small files, ${same} of ${together} arrived byte for byte`)
    }
  } finally {
    killAll()
    await t.drop()
  }
}
await measure(Object.keys(WAYS))
await measure(['form'], RULE)
await archive.stop(true)
process.exit(0)

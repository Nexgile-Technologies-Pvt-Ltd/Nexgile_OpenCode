/**
 * The example "supplier-claims" in the real program (FIL-4): a page of a supplier that takes each claim once, a service that prints files of Word, and
 * the people who read a letter, ask for a sentence more and say yes. `OFFICE=real` prints with the LibreOffice of this machine.
 */
import { join } from 'node:path'
import { createDocumentReader, officeProcess, serveOffice } from '@nexgile/agent-runtime/documents'
import { exampleFiles } from '@nexgile/agent-runtime/releases/testing'
import { pdfFile } from '@nexgile/agent-runtime/testing'
import type { Program } from '../program.ts'
import { addPerson, type TestCaller } from './callers.ts'
import { installedRelease } from './installed-release.ts'
import { withFeatures } from './test-program.ts'

export const AREA = '/api/v1/areas/finance'
export const OFFICE_KEY = 'a-key-of-the-service-for-this-test-0001'
const IS_REAL = process.env.OFFICE === 'real'

export interface Claim { supplierId: string; order: string; total: string; letter: string; table: string }
export interface Suppliers {
  origin: string
  /** What is out, by the order. */
  claims: Map<string, Claim>
  /** Every request to send one, in its order. The same key a second time stands here too, and changes nothing. */
  asked: Array<{ order: string; key: string }>
  /** How long it takes to send one, before it is done and again after it. */
  slowMs: number
  stop(): Promise<void>
}

export function startSuppliers(): Suppliers {
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(request) {
      const { pathname } = new URL(request.url)
      if (request.method === 'GET') {
        const order = decodeURIComponent(pathname.split('/').at(-1)!)
        return Response.json({ order, state: page.claims.has(order) ? 'sent' : 'none' })
      }
      const key = request.headers.get('idempotency-key')
      if (key === null) return Response.json({ error: 'A claim has a key.' }, { status: 400 })
      const claim = (await request.json()) as Claim
      page.asked.push({ order: claim.order, key })
      await Bun.sleep(page.slowMs)
      if (page.asked.find(({ order }) => order === claim.order)!.key !== key) return Response.json({ error: 'There is a claim for this order.' }, { status: 409 })
      page.claims.set(claim.order, claim)
      await Bun.sleep(page.slowMs)
      return Response.json({ order: claim.order, state: 'sent' }, { status: 201 })
    },
  })
  const page: Suppliers = { origin: server.url.origin, claims: new Map(), asked: [], slowMs: 0, stop: () => server.stop(true) }
  return page
}

export interface MadeUpOffice {
  url: string
  /** How many files it has printed. */
  printed: number
  /** How many it has at this moment. */
  atWork: number
  /** Each file waits for this. */
  hold: Promise<unknown> | null
  slowMs: number
  /** While it is set, it prints nothing, for this reason. */
  fails: 'too_much' | 'broken' | null
  stop(): Promise<void>
}

/** Its PDF has the words of the file of Word, one line for each of its lines. */
export function startMadeUpOffice(): MadeUpOffice {
  const reader = createDocumentReader()
  const real = officeProcess(2)
  const service = serveOffice({
    key: OFFICE_KEY, atOnce: 2, version: '1.0.0', listen: { host: '127.0.0.1', port: 0 }, onError: () => {},
    reader: {
      run: async (bytes, how) => {
        office.printed++
        office.atWork++
        await office.hold
        await Bun.sleep(office.slowMs)
        office.atWork--
        if (office.fails) return { ok: false, why: office.fails }
        if (IS_REAL) return real.run(bytes, how)
        const read = await reader.read('docx', bytes)
        const lines = read.kind === 'text' ? read.parts.flatMap(({ text }) => text.split('\n')) : [read.kind]
        return { ok: true, said: JSON.stringify({ ok: true, pdf: Buffer.from(pdfFile([{ lines: lines.map((line) => line.replace(/[^\x20-\x7e]/g, '?').slice(0, 90)).slice(0, 60) }])).toString('base64') }) }
      },
    },
  })
  const office: MadeUpOffice = { url: service.url, printed: 0, atWork: 0, hold: null, slowMs: 0, fails: null, stop: () => service.stop() }
  return office
}

/** The settings of an installation whose area `finance` has the two. Write the key with `writeKey` into its folder. */
export const forClaims = (suppliers: Suppliers, office: MadeUpOffice) => (text: string): string =>
  `${withFeatures('files', 'memory')(text)
    .replace('    roles:\n', `    connectionHosts: [127.0.0.1]\n    connections:\n      suppliers: { kind: http, settings: { url: "${suppliers.origin}", sign_in: none } }\n    roles:\n`)
    .replace('https://studio.example.com', 'http://127.0.0.1:1')}\noffice: { address: "${office.url}", requireTls: false, key: { file: office-key } }\nnetwork: { noProxy: [127.0.0.1] }\n`
export const writeKey = (folder: string) => Bun.write(join(folder, 'office-key'), OFFICE_KEY)

export interface Desk {
  olga: TestCaller
  /** Reads the letters. */
  paul: TestCaller
  /** Says yes. */
  fiona: TestCaller
  anna: TestCaller
}

/** What an administrator does once: the people, the release, and who answers for the workflow. */
export async function activeClaims(program: Program): Promise<Desk> {
  const [olga, paul, fiona, anna] = await Promise.all([
    addPerson(program, 'Olga', { finance: ['operator'] }), addPerson(program, 'Paul', { finance: ['purchasing'] }), addPerson(program, 'Fiona', { finance: ['finance-lead'] }), addPerson(program, 'Anna', { finance: ['auditor'] }),
  ])
  const releaseId = await installedRelease(program, { files: exampleFiles('supplier-claims') })
  const active = await program.runtime.releases.activate({ areaId: 'finance', releaseId, actor: { kind: 'person', id: 'test' }, reason: 'New' })
  if (active.kind === 'refused') throw new Error(active.message)
  const until = new Date(program.runtime.clock.now().getTime() + 30 * 86_400_000).toISOString().slice(0, 10)
  await program.runtime.identities.put('finance', { kind: 'workflow', package: 'supplier-claims', id: 'claim-delivery', sponsor: olga!.id, until, connections: { suppliers: 'suppliers' } }, { kind: 'person', id: olga!.id })
  return { olga: olga!, paul: paul!, fiona: fiona!, anna: anna! }
}

/** So many parts were ordered, and of the first `short` of them one is missing. */
export const delivery = (order: string, { short = 2, lines = short + 1, supplier = 'Nordwind Parts', price = '2.50' }: { short?: number; lines?: number; supplier?: string; price?: string } = {}) => ({
  order, delivered: '2027-03-01', supplier: { id: 'S-7', name: supplier, city: '20095 Test Town', contact: 'Ms Jansen' },
  lines: Array.from({ length: lines }, (_, at) => ({ part: `P-${at + 1}`, name: `Part ${at + 1}`, ordered: 10, came: at < short ? 9 : 10, price })),
})

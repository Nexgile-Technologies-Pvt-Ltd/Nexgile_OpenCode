/** The refund example in folders of its own, with a made-up model and a made-up finance system, for the tests of `nexgile-agents dev`. */
import { startVendors, type MadeUpVendors } from '@nexgile/agent-runtime/testing'
import { cpSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export interface Shop {
  vendors: MadeUpVendors
  /** What was booked, by the key of the request. */
  booked: Map<string, { refundId: string; invoiceId: string; amount: string; status: string }>
  /** How often the finance system was asked for anything. */
  calls: number
  /** Copies the example into this folder. It is valid from the beginning of 2026, and its settings name the model and the system. */
  fill(folder: string): string
  /** The model reads this amount in the next letter. */
  reads(amount: string): void
  close(): Promise<void>
}

export function change(path: string, from: string, to: string): void {
  const text = readFileSync(path, 'utf8')
  const next = text.replace(from, () => to)
  if (next === text) throw new Error(`${path} has no ${from}`)
  writeFileSync(path, next)
}

export async function openShop(): Promise<Shop> {
  const vendors = await startVendors()
  const booked: Shop['booked'] = new Map()
  const shop = { vendors, booked, calls: 0, reads: (amount: string) => vendors.plan({ kind: 'text', text: [JSON.stringify({ amount, reason: 'late' })] }) }
  const ledger = Bun.serve({
    port: 0, hostname: '127.0.0.1',
    async fetch(request) {
      shop.calls++
      const { pathname, searchParams } = new URL(request.url)
      if (pathname.startsWith('/invoices/')) return Response.json({ invoiceId: pathname.slice('/invoices/'.length), customerId: 'C-1', amount: '900.00', status: 'paid' })
      // the Runtime looks after each booking whether it is there
      if (request.method !== 'POST') return Response.json([...booked.values()].findLast((one) => one.invoiceId === searchParams.get('invoiceId')) ?? { status: 'none' })
      const { invoiceId, amount } = (await request.json()) as { invoiceId: string; amount: string }
      const key = request.headers.get('idempotency-key')!
      if (!booked.has(key)) booked.set(key, { refundId: `R-${booked.size + 1}`, invoiceId, amount, status: 'booked' })
      return Response.json(booked.get(key), { status: 201 })
    },
  })
  return Object.assign(shop, {
    fill(folder: string) {
      cpSync(join(import.meta.dir, '../../../../packages/agent-spec/fixtures/v1/refund'), folder, { recursive: true })
      for (const path of readdirSync(join(folder, 'ontology'), { recursive: true, encoding: 'utf8' })) {
        const file = join(folder, 'ontology', path)
        if (statSync(file).isFile()) writeFileSync(file, readFileSync(file, 'utf8').replace('from: 2027-01-01, until: 2027-12-31', 'from: 2026-01-01, until: null').replace('from: 2027-01-01', 'from: 2026-01-01'))
      }
      writeFileSync(join(folder, '.nexgile-dev.yaml'), `connections:
  ledgerly: { kind: http, settings: { url: "http://127.0.0.1:${ledger.port}", sign_in: none } }
models:
  connections:
    made-up: { kind: openai-compatible, address: ${vendors.address}/v1, key: none }
  roles:
    main: { connection: made-up, model: made-up, prices: { input: "1.00", output: "5.00" } }
`)
      return folder
    },
    async close() {
      await ledger.stop(true)
      await vendors.close()
    },
  })
}

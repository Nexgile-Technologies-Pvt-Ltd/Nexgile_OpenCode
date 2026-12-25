/**
 * The made-up company in a cluster, for the test of the chart (infra/tests/agent-runtime-chart.test.ts): everything of
 * ../compose/company.ts behind doors with a certificate of the company's own authority, because the Runtime talks to another machine only
 * with encryption. One door is the way in to the Runtime itself, as an ingress controller would be.
 */
import { readFileSync } from 'node:fs'
import { business } from '../compose/company.ts'
import { MODEL_PORT, SIGN_IN_PORT } from '../compose/people.ts'

/** Enough customers for the load of ./load.ts, each with one invoice that was paid. */
const INVOICES = 1000
const each = <T>(row: (id: number) => T): T[] => Array.from({ length: INVOICES }, (_, index) => row(index + 1))
const world = business.openWorld({ ledgerly: { customers: each((id) => ({ id: `cus-${id}` })), invoices: each((id) => ({ id: `inv-${id}`, customerId: `cus-${id}`, total: '3.00', description: 'Pens' })) } })

const DOORS: Record<number, string> = {
  8450: process.env.RUNTIME_SERVICE!,
  8451: world.url,
  8452: `http://127.0.0.1:${SIGN_IN_PORT}`,
  8453: `http://127.0.0.1:${MODEL_PORT}`,
}
const tls = { cert: readFileSync('/tls/tls.crt', 'utf8'), key: readFileSync('/tls/tls.key', 'utf8') }

for (const [port, target] of Object.entries(DOORS)) {
  Bun.serve({
    port: Number(port),
    tls,
    idleTimeout: 60,
    fetch(request) {
      const { pathname, search } = new URL(request.url)
      // a connection of its own for each request, so that Kubernetes chooses a replica each time
      return fetch(`${target}${pathname}${search}`, { method: request.method, headers: request.headers, body: request.body, redirect: 'manual', keepalive: false, decompress: false } as RequestInit)
    },
  })
}
console.log(`Doors: ${Object.keys(DOORS).join(', ')}`)

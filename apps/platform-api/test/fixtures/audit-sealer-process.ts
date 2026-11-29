/**
 * A sealer in a process of its own, for test/audit-chain.integration.ts (two sealers at once; a sealer killed with
 * SIGKILL in the middle of a batch). It runs `sealAll` against DATABASE_URL (the test database) and prints one JSON
 * line per event:
 *   {"event":"writing","chain":…,"rows":…}  hashes computed, rows about to be written (SEAL_HOLD_MS waits here)
 *   {"event":"sealed","rows":…,"left":…}    one pass done
 * SEAL_BATCH (default 1000) is the batch size; SEAL_ONCE=1 stops after one pass; SEAL_PASSES=n after n passes.
 */
import { createDb } from '@nexgile/db'
import { sealAll } from '../../src/audit/sealer.ts'

const url = process.env.DATABASE_URL
if (!url) {
  console.error('DATABASE_URL is not set')
  process.exit(2)
}
const db = await createDb({ url, systemUrl: process.env.DATABASE_SYSTEM_URL ?? null, env: 'test', poolMax: 4 })
const hold = Number(process.env.SEAL_HOLD_MS ?? 0)
const batchSize = Number(process.env.SEAL_BATCH ?? 1000)
const passes = process.env.SEAL_ONCE ? 1 : Number(process.env.SEAL_PASSES ?? Number.POSITIVE_INFINITY)
const print = (line: Record<string, unknown>) => process.stdout.write(`${JSON.stringify(line)}\n`)

for (let pass = 0; pass < passes; pass++) {
  const result = await sealAll(db, {
    batchSize,
    budgetMs: 60_000,
    hooks: {
      async beforeWrite(chain, rows) {
        print({ event: 'writing', chain, rows })
        if (hold > 0) await Bun.sleep(hold)
      },
    },
  })
  print({ event: 'sealed', rows: result.rows, left: result.left })
  if (pass + 1 < passes) await Bun.sleep(100)
}
await db.close()
process.exit(0)

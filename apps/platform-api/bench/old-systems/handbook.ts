#!/usr/bin/env bun
/**
 * OLD-4: how well a real model finds where an old handbook says otherwise than the code, and of which kind each difference is.
 * `handbook.json` has the 60 rules of the made-up life insurer `policy-demo` as its code decides them, and for each what
 * `infra/dev/fixtures/policy-demo-handbook.md` says of it, planned by hand: 28 say otherwise, 7 are only in the code, 25 say the same
 * in other words or units; 5 more statements are only in the handbook. The comparison is the product's own, with its queue and
 * its database (README.md), so it needs a PostgreSQL of this machine:
 *
 *   TEST_DATABASE_URL=postgres://<admin>@127.0.0.1:<port>/postgres ANTHROPIC_API_KEY=... bun apps/platform-api/bench/old-systems/handbook.ts --model claude-opus-5-6
 *
 *   --kind openai-compatible --address https://... --key OTHER_API_KEY --prices 0.15,0.6
 *   --keep <folder>   keeps the answers there: the same question is not paid for twice
 *   --show    prints each rule that came out otherwise than planned
 *
 * It ends with 1 when a target of the plan is missed: 35 of the 40 differences found, 32 with the right kind, no quote that does not
 * stand in the handbook. It ends with 2 when it could not begin.
 */
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { MODEL_FLAGS, modelOf } from './model.ts'

const { values } = parseArgs({ options: { ...MODEL_FLAGS, show: { type: 'boolean', default: false } } })
const model = modelOf({ ...values, keep: values.keep && resolve(values.keep) })
if (!model || !process.env.TEST_DATABASE_URL) {
  console.error(model ? 'TEST_DATABASE_URL is not set.' : `${values.key} is not set, or an option is wrong. Nothing was asked.`)
  process.exit(2)
}
// the world of the integration tests is one of bun:test
const { exitCode } = Bun.spawnSync(['bun', 'test', '--timeout', '3600000', './bench/old-systems/handbook.bench.ts'], {
  cwd: resolve(import.meta.dir, '../..'),
  env: { ...process.env, OLD_SPECS_BENCH: JSON.stringify({ ...model, key: values.key, show: values.show }) },
  stdout: 'inherit',
  stderr: 'inherit',
})
process.exit(exitCode === 0 ? 0 : 1)

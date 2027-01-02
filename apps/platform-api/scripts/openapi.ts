/**
 * Writes `test/__snapshots__/openapi.json` (PLT-14 step 13): the OpenAPI document of the routes that take API tokens,
 * as `GET /api/v1/openapi.json` serves it. Commit the file with the change, so the contract change is in the diff.
 *
 *   cd apps/platform-api && bun scripts/openapi.ts          write the file
 *   cd apps/platform-api && bun scripts/openapi.ts --check  exit 1 when it is out of date
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { openApiForOthers } from '../src/http/openapi.ts'

export const OPENAPI_SNAPSHOT = join(import.meta.dir, '..', 'test', '__snapshots__', 'openapi.json')
export const openApiSnapshotText = () => `${JSON.stringify(openApiForOthers(), null, 2)}\n`

if (import.meta.main) {
  const text = openApiSnapshotText()
  if (process.argv.includes('--check')) {
    let current = ''
    try {
      current = readFileSync(OPENAPI_SNAPSHOT, 'utf8')
    } catch {
      // missing: out of date
    }
    if (current !== text) {
      console.error('test/__snapshots__/openapi.json is out of date: run `cd apps/platform-api && bun scripts/openapi.ts`')
      process.exit(1)
    }
    console.log('openapi.json is current')
  } else {
    writeFileSync(OPENAPI_SNAPSHOT, text)
    console.log(`wrote ${OPENAPI_SNAPSHOT}`)
  }
}

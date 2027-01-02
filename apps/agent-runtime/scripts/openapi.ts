/**
 * Writes `docs/agents/runtime-openapi.json`, the description of the Runtime's API, from the table of routes. Commit it with the change of
 * a route; a test fails when it is old.
 *
 *   cd apps/agent-runtime && bun run openapi
 */
import { writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { openApiForOthers } from '../src/http/openapi.ts'
import { ROUTES } from '../src/routes/index.ts'

export const OPENAPI_FILE = resolve(import.meta.dir, '../../../docs/agents/runtime-openapi.json')
export const openApiText = (): string => `${JSON.stringify(openApiForOthers(ROUTES), null, 2)}\n`

if (import.meta.main) {
  writeFileSync(OPENAPI_FILE, openApiText())
  console.log(`wrote ${OPENAPI_FILE}`)
}

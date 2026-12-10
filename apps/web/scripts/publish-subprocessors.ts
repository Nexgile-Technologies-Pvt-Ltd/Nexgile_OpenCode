/**
 * OPS-14 (#475): rewrites the table of apps/web/src/legal/subprocessors.md (between its `register:start` and
 * `register:end` lines) from docs/privacy/subprocessors.md (OPS-07's register), as the public page shows it: without the
 * register's internal columns and links. Then set the page's `version` to the day the list changes and publish it as
 * docs/legal/publishing.md says; the web build fails while the two tables differ (src/legal/documents.ts).
 *
 *   bun apps/web/scripts/publish-subprocessors.ts           rewrite the page
 *   bun apps/web/scripts/publish-subprocessors.ts --check   exit 1 when it differs
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { LEGAL_TEXTS_DIR, PUBLISH_SUBPROCESSORS_COMMAND, SUBPROCESSOR_REGISTER, withSubprocessorTable } from '../src/legal/documents'

const ROOT = resolve(import.meta.dir, '../../..')
const pagePath = join(ROOT, LEGAL_TEXTS_DIR, 'subprocessors.md')
const page = readFileSync(pagePath, 'utf8')
const next = withSubprocessorTable(page, readFileSync(join(ROOT, SUBPROCESSOR_REGISTER), 'utf8'))

if (process.argv.includes('--check')) {
  if (next !== page.replace(/\r\n?/g, '\n')) {
    console.error(`${LEGAL_TEXTS_DIR}/subprocessors.md differs from ${SUBPROCESSOR_REGISTER}: run \`${PUBLISH_SUBPROCESSORS_COMMAND}\``)
    process.exit(1)
  }
  console.log(`${LEGAL_TEXTS_DIR}/subprocessors.md matches ${SUBPROCESSOR_REGISTER}`)
} else if (next === page) {
  console.log(`${LEGAL_TEXTS_DIR}/subprocessors.md already matches ${SUBPROCESSOR_REGISTER}`)
} else {
  writeFileSync(pagePath, next)
  console.log(`Wrote the table of ${LEGAL_TEXTS_DIR}/subprocessors.md from ${SUBPROCESSOR_REGISTER}; set its version to the day the list changes`)
}

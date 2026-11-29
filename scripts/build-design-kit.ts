/**
 * Writes the design styles (ART-52, #289) into the bundled kit from their one source,
 * packages/shared/src/artifacts/design-styles.ts, and pins them and kit:ui.css in the manifest:
 *
 * - packages/agent-resources/resources/artifact-kit/styles/<id>.css (kit:styles/<id>.css), one per style
 * - the sha256 of each, and of the hand-written ui.css and ui.js (ART-77), in manifest.json
 * - the template catalog (ART-53, #290) as packages/agent-resources/resources/docs/artifact-templates/catalog.json,
 *   from packages/shared/src/artifacts/design-templates.ts
 *
 *   bun run artifacts:design-kit          # write
 *   bun run artifacts:design-kit --check  # exit 1 when a file is out of date
 */
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { AGENT_RESOURCES_ROOT } from '@nexgile/agent-resources'
import { DESIGN_STYLES, designStyleCss, designStyleFile } from '../packages/shared/src/artifacts/design-styles.ts'
import { DESIGN_TEMPLATES_CATALOG_FILE, designTemplatesCatalogJson } from '../packages/shared/src/artifacts/design-templates.ts'

const KIT_DIR = join(AGENT_RESOURCES_ROOT, 'resources', 'artifact-kit')
const MANIFEST = join(KIT_DIR, 'manifest.json')
const CATALOG = join(AGENT_RESOURCES_ROOT, 'resources', 'docs', ...DESIGN_TEMPLATES_CATALOG_FILE.split('/'))
const catalogText = designTemplatesCatalogJson()
const check = process.argv.includes('--check')

const read = (file: string) => {
  try {
    return readFileSync(file, 'utf8')
  } catch {
    return undefined
  }
}
const sha = (text: string) => createHash('sha256').update(text).digest('hex')

const files: Array<{ file: string; text: string; entry: Record<string, unknown> }> = [
  {
    file: 'ui.css',
    text: readFileSync(join(KIT_DIR, 'ui.css'), 'utf8'),
    entry: { name: 'Nexgile UI kit (components driven by a design style)', version: '1.0.0', license: 'Apache-2.0', source: 'nexgile-code (written for this kit)' },
  },
  {
    file: 'ui.js',
    text: readFileSync(join(KIT_DIR, 'ui.js'), 'utf8'),
    entry: { name: 'Nexgile UI kit behaviour (tabs, toggle groups, sortable tables, modals, toasts)', version: '1.0.0', license: 'Apache-2.0', source: 'nexgile-code (written for this kit)' },
  },
  ...DESIGN_STYLES.map(style => ({
    file: designStyleFile(style.id),
    text: designStyleCss(style),
    entry: { name: `Nexgile design style ${style.name}`, version: '1.0.0', license: 'Apache-2.0', source: 'nexgile-code (generated from packages/shared/src/artifacts/design-styles.ts)' },
  })),
]

/** Kit files written by hand: only pinned here, never written. */
const HAND_WRITTEN = new Set(['ui.css', 'ui.js'])

const manifestText = readFileSync(MANIFEST, 'utf8')
const manifest = JSON.parse(manifestText) as { files: Array<Record<string, unknown>> }
for (const { file, text, entry } of files) {
  const next = { file, ...entry, sha256: sha(text) }
  const at = manifest.files.findIndex(item => item.file === file)
  if (at === -1) manifest.files.push(next)
  else manifest.files[at] = next
}
const nextManifest = `${JSON.stringify(manifest, null, '\t')}\n`

const stale = [
  ...files.filter(({ file, text }) => !HAND_WRITTEN.has(file) && read(join(KIT_DIR, file)) !== text).map(({ file }) => file),
  ...(manifestText !== nextManifest ? ['manifest.json'] : []),
  ...(read(CATALOG) !== catalogText ? [DESIGN_TEMPLATES_CATALOG_FILE] : []),
]

if (check) {
  if (stale.length > 0) {
    console.error(`✗ design kit out of date: ${stale.join(', ')}. Run bun run artifacts:design-kit.`)
    process.exit(1)
  }
  console.log('✓ design kit up to date')
} else {
  mkdirSync(join(KIT_DIR, 'styles'), { recursive: true })
  for (const { file, text } of files) if (!HAND_WRITTEN.has(file)) writeFileSync(join(KIT_DIR, file), text)
  writeFileSync(MANIFEST, nextManifest)
  writeFileSync(CATALOG, catalogText)
  console.log(`✓ design kit written (${stale.length} file(s) changed)`)
}

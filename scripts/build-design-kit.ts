/**
 * Writes the design styles (ART-52, #289) into the bundled kit from their one source,
 * packages/shared/src/artifacts/design-styles.ts, and pins them and kit:ui.css in the manifest:
 *
 * - apps/electron/resources/artifact-kit/styles/<id>.css (kit:styles/<id>.css), one per style
 * - the sha256 of each, and of the hand-written ui.css, in manifest.json
 *
 *   bun run artifacts:design-kit          # write
 *   bun run artifacts:design-kit --check  # exit 1 when a file is out of date
 */
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DESIGN_STYLES, designStyleCss, designStyleFile } from '../packages/shared/src/artifacts/design-styles.ts'

const ROOT = join(import.meta.dir, '..')
const KIT_DIR = join(ROOT, 'apps', 'electron', 'resources', 'artifact-kit')
const MANIFEST = join(KIT_DIR, 'manifest.json')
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
  ...DESIGN_STYLES.map(style => ({
    file: designStyleFile(style.id),
    text: designStyleCss(style),
    entry: { name: `Nexgile design style ${style.name}`, version: '1.0.0', license: 'Apache-2.0', source: 'nexgile-code (generated from packages/shared/src/artifacts/design-styles.ts)' },
  })),
]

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
  ...files.filter(({ file, text }) => file !== 'ui.css' && read(join(KIT_DIR, file)) !== text).map(({ file }) => file),
  ...(manifestText !== nextManifest ? ['manifest.json'] : []),
]

if (check) {
  if (stale.length > 0) {
    console.error(`✗ design kit out of date: ${stale.join(', ')}. Run bun run artifacts:design-kit.`)
    process.exit(1)
  }
  console.log('✓ design kit up to date')
} else {
  mkdirSync(join(KIT_DIR, 'styles'), { recursive: true })
  for (const { file, text } of files) if (file !== 'ui.css') writeFileSync(join(KIT_DIR, file), text)
  writeFileSync(MANIFEST, nextManifest)
  console.log(`✓ design kit written (${stale.length} file(s) changed)`)
}

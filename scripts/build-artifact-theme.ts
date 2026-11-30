/**
 * Writes the artifact theme stylesheet (ART-12, #245) from its one source,
 * packages/shared/src/artifacts/design-tokens.ts:
 *
 * - packages/ui/src/styles/artifact-theme.css (the stylesheet renderers and the app build on)
 * - packages/agent-resources/resources/artifact-kit/artifact-theme.css (kit:artifact-theme.css, for pages and exports),
 *   with its sha256 in the kit's manifest.json
 *
 *   bun run artifacts:theme          # write
 *   bun run artifacts:theme --check  # exit 1 when a file is out of date
 */
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { AGENT_RESOURCES_ROOT } from '@nexgile/agent-resources'
import { artifactThemeCss } from '../packages/shared/src/artifacts/design-tokens.ts'

const ROOT = join(import.meta.dir, '..')
const UI_FILE = join(ROOT, 'packages', 'ui', 'src', 'styles', 'artifact-theme.css')
const KIT_DIR = join(AGENT_RESOURCES_ROOT, 'resources', 'artifact-kit')
const KIT_FILE = join(KIT_DIR, 'artifact-theme.css')
const MANIFEST = join(KIT_DIR, 'manifest.json')

export const ARTIFACT_THEME_KIT_ENTRY = {
  file: 'artifact-theme.css',
  name: 'Nexgile artifact theme (design tokens and base classes)',
  version: '1.0.0',
  license: 'Apache-2.0',
  source: 'nexgile-code (generated from packages/shared/src/artifacts/design-tokens.ts)',
}

const check = process.argv.includes('--check')
const css = artifactThemeCss()
const sha256 = createHash('sha256').update(css).digest('hex')
const read = (file: string) => {
  try {
    return readFileSync(file, 'utf8')
  } catch {
    return undefined
  }
}

const manifestText = readFileSync(MANIFEST, 'utf8')
const manifest = JSON.parse(manifestText) as { files: Array<Record<string, unknown>> }
const entry = { ...ARTIFACT_THEME_KIT_ENTRY, sha256 }
const at = manifest.files.findIndex(file => file.file === entry.file)
if (at === -1) manifest.files.splice(manifest.files.findIndex(file => file.file === 'kit.css') + 1, 0, entry)
else manifest.files[at] = entry
const nextManifest = `${JSON.stringify(manifest, null, "\t")}\n`

const stale = [
  read(UI_FILE) !== css && UI_FILE,
  read(KIT_FILE) !== css && KIT_FILE,
  manifestText !== nextManifest && MANIFEST,
].filter((file): file is string => !!file)

if (check) {
  if (stale.length > 0) {
    console.error(`✗ artifact theme out of date: ${stale.join(', ')}. Run bun run artifacts:theme.`)
    process.exit(1)
  }
  console.log('✓ artifact theme up to date')
} else {
  writeFileSync(UI_FILE, css)
  writeFileSync(KIT_FILE, css)
  writeFileSync(MANIFEST, nextManifest)
  console.log(`✓ artifact theme written (${stale.length} file(s) changed), sha256 ${sha256}`)
}

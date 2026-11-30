/**
 * The artifact kit as the frames origin serves it (WEB-13): the same files the desktop app ships in
 * `resources/artifact-kit`, put together the way `apps/electron/scripts/copy-assets.ts` does it:
 *
 * - the kit's own files (`packages/agent-resources/resources/artifact-kit`, with its manifest);
 * - the files the manifest copies from installed dependencies (`copiedFrom`, KaTeX and Mermaid);
 * - the app modules built from the installed packages (`builtFrom`, `scripts/artifact-kit-app.ts`).
 *
 * Nothing is checked here: the store (`createArtifactKitStore`) checks every file's sha256 against
 * the manifest when it is read, the dev server serves only files that pass, and `build.ts` fails on
 * the first that does not. Build- and dev-time only, never in the browser bundle.
 *
 *   bun run apps/web/frames/kit-stage.ts <dir>   # the web e2e config stages one for both servers
 */
import { copyFileSync, cpSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { REPO_ROOT, SOURCE_KIT_DIR, writeAppModules } from '../../../scripts/artifact-kit-app.ts'

interface ManifestEntry {
  file: string
  copiedFrom?: string
}

/** Puts the whole kit into `dir` (created) and returns the files its manifest lists. */
export async function stageArtifactKit(dir: string, sourceKitDir: string = SOURCE_KIT_DIR): Promise<string[]> {
  mkdirSync(dir, { recursive: true })
  cpSync(sourceKitDir, dir, { recursive: true })
  const manifest = JSON.parse(readFileSync(join(sourceKitDir, 'manifest.json'), 'utf8')) as { files: ManifestEntry[] }
  for (const entry of manifest.files) {
    if (!entry.copiedFrom) continue
    const to = join(dir, ...entry.file.split('/'))
    mkdirSync(dirname(to), { recursive: true })
    copyFileSync(join(REPO_ROOT, 'node_modules', ...entry.copiedFrom.split('/')), to)
  }
  await writeAppModules(dir)
  return manifest.files.map(entry => entry.file)
}

if (import.meta.main) {
  const dir = process.argv[2]
  if (!dir) {
    console.error('Usage: bun run apps/web/frames/kit-stage.ts <dir>')
    process.exit(1)
  }
  const files = await stageArtifactKit(dir)
  console.log(`[frames] the artifact kit (${files.length} files) is in ${dir}`)
}

/**
 * Checks that no source map is inside a packaged desktop app (DSK-08, #484). Run after the build:
 *
 *   bun run scripts/release/check-source-maps.ts [--platform darwin|win32|linux] [--arch x64|arm64] [--release-dir <dir>]
 *
 * Source maps go to Sentry (scripts/build/sentry-sourcemaps.ts) and must not ship: they hold the
 * original source. The installers are made from the unpacked app electron-builder leaves in
 * apps/electron/release (the layouts of check-notices.ts, `asar: false`), so a map there would be in
 * the installer. With --platform and --arch it checks that build only; without, every unpacked app found.
 */
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { counted, REPO_ROOT } from '../licenses/collect'
import { findSourceMaps } from '../build/sentry-sourcemaps'
import { parseArgs, UNPACKED_APPS } from './check-notices'

export interface CheckSourceMapsResult {
  checked: string[]
  problems: string[]
}

/** How many map paths a problem names before it only counts the rest */
const SHOWN = 5

export function checkSourceMaps(options: { releaseDir: string; platform?: string; arch?: string }): CheckSourceMapsResult {
  const wanted = UNPACKED_APPS.filter(app => (!options.platform || app.platform === options.platform) && (!options.arch || app.arch === options.arch))
  if (!wanted.length) return { checked: [], problems: [`no known unpacked app layout for ${options.platform ?? '*'}-${options.arch ?? '*'}`] }
  const checked: string[] = []
  const problems: string[] = []
  for (const app of wanted) {
    const dir = join(options.releaseDir, app.app)
    if (!existsSync(dir)) continue
    const maps = findSourceMaps(dir)
    checked.push(`${app.platform}-${app.arch}`)
    if (maps.length) {
      const more = maps.length > SHOWN ? `, and ${maps.length - SHOWN} more` : ''
      problems.push(`${app.platform}-${app.arch}: ${counted(maps.length, 'source map')} in ${app.app}: ${maps.slice(0, SHOWN).join(', ')}${more}`)
    }
  }
  if (!checked.length) {
    const where = wanted.map(app => join(options.releaseDir, app.app)).join(', ')
    problems.push(`no unpacked app found (looked for ${where}): build it first (bun run scripts/build.ts)`)
  }
  return { checked, problems }
}

/** The command line: prints every problem and returns the exit code (1 when there is one). */
export function main(argv: string[], root = REPO_ROOT): number {
  let args: ReturnType<typeof parseArgs>
  try {
    args = parseArgs(argv)
  } catch (error) {
    console.error(`✗ ${(error as Error).message}`)
    return 1
  }
  const result = checkSourceMaps({
    releaseDir: args.releaseDir ? resolve(args.releaseDir) : join(root, 'apps', 'electron', 'release'),
    platform: args.platform,
    arch: args.arch,
  })
  for (const problem of result.problems) console.error(`✗ ${problem}`)
  if (result.problems.length) {
    console.error('Source maps must not ship: electron-builder.yml leaves out **/*.map after every dist/**/*, and scripts/build.ts removes them from the staged packages (docs/release.md, "Crash reports and source maps")')
    return 1
  }
  console.log(`✓ No source map in ${result.checked.join(', ')}`)
  return 0
}

if (import.meta.main) process.exit(main(process.argv.slice(2)))

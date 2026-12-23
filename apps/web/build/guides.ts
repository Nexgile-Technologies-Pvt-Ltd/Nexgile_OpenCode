/**
 * The guides for a customer's administrators (SRC-2, #896): `virtual:nexgile-guides` is the texts of `GUIDE_FILES`
 * (src/guides/guides.ts), read into the blocks that `GuidePage.tsx` shows. A guide that is missing, or holds something the
 * page cannot show, fails `vite build` with the list of problems; the development server warns, shows what it can read, and
 * reloads the page when a text changes.
 */
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { Plugin } from 'vite'
import { GUIDE_FILES, guideProblems, GUIDES, readGuide, type GuidePages } from '../src/guides/guides'

export const GUIDES_MODULE = 'virtual:nexgile-guides'
const RESOLVED = `\0${GUIDES_MODULE}`

const REPO_ROOT = resolve(__dirname, '../../..')

export function guideBuildProblems(root: string = REPO_ROOT): string[] {
  return GUIDES.flatMap((id) => {
    const file = GUIDE_FILES[id]
    return existsSync(join(root, file)) ? guideProblems(readFileSync(join(root, file), 'utf8')).map((problem) => `${file}: ${problem}`) : [`${file} is missing`]
  })
}

export function guidePages(root: string = REPO_ROOT): GuidePages {
  const pages: GuidePages = {}
  for (const id of GUIDES) {
    const file = join(root, GUIDE_FILES[id])
    const guide = existsSync(file) ? readGuide(readFileSync(file, 'utf8')) : null
    if (guide) pages[id] = guide
  }
  return pages
}

export function webGuides(options: { /** The repository root (tests pass a fixture). */ root?: string } = {}): Plugin {
  const root = options.root ?? REPO_ROOT
  let command: 'build' | 'serve' = 'build'
  return {
    name: 'nexgile:web-guides',
    configResolved(config) {
      command = config.command
    },
    buildStart() {
      const problems = guideBuildProblems(root)
      if (problems.length === 0) return
      const message = `The guides have problems (src/guides/guides.ts):\n  ${problems.join('\n  ')}`
      if (command === 'build') this.error(message)
      else this.warn(message)
    },
    resolveId(id) {
      return id === GUIDES_MODULE ? RESOLVED : null
    },
    load(id) {
      if (id !== RESOLVED) return null
      for (const guide of GUIDES) this.addWatchFile(join(root, GUIDE_FILES[guide]))
      return `export default ${JSON.stringify(guidePages(root))}`
    },
  }
}

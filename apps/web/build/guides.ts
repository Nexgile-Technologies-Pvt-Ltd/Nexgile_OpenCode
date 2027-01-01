/**
 * The guides for a customer's administrators (SRC-2, #896): `virtual:nexgile-guides` is the texts of `GUIDE_FILES`
 * (src/guides/guides.ts), read into the blocks that `GuidePage.tsx` shows. A picture beside a text (`assets/….webp`) becomes a file of
 * the app, with its width and height, so that the page does not jump when it arrives. A guide that is missing, or holds something the
 * page cannot show, fails `vite build` with the list of problems; the development server warns, shows what it can read, and
 * reloads the page when a text changes.
 */
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import type { Plugin } from 'vite'
import { asShown, GUIDE_FILES, guideProblems, GUIDES, readGuide, type Guide, type GuideId, type GuidePages } from '../src/guides/guides'

export const GUIDES_MODULE = 'virtual:nexgile-guides'
const RESOLVED = `\0${GUIDES_MODULE}`

const REPO_ROOT = resolve(__dirname, '../../..')

/** A page with more than this for one picture is slow on a phone. */
const MAX_PICTURE_BYTES = 300 * 1024

/** The width and the height that a WebP file says at its beginning; null: it is none. */
export function webpSize(file: Buffer): { width: number; height: number } | null {
  if (file.length < 30 || file.toString('latin1', 0, 4) !== 'RIFF' || file.toString('latin1', 8, 12) !== 'WEBP') return null
  switch (file.toString('latin1', 12, 16)) {
    case 'VP8X':
      return { width: file.readUIntLE(24, 3) + 1, height: file.readUIntLE(27, 3) + 1 }
    case 'VP8 ':
      return { width: file.readUInt16LE(26) & 0x3fff, height: file.readUInt16LE(28) & 0x3fff }
    case 'VP8L': {
      const bits = file.readUInt32LE(21)
      return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 }
    }
    default:
      return null
  }
}

function pictureProblem(path: string): string | null {
  if (!existsSync(path)) return 'is missing'
  const file = readFileSync(path)
  if (!webpSize(file)) return 'is no WebP file'
  return file.length > MAX_PICTURE_BYTES ? `has ${Math.ceil(file.length / 1024)} KB, more than ${MAX_PICTURE_BYTES / 1024}` : null
}

export function guideBuildProblems(root: string = REPO_ROOT): string[] {
  return GUIDES.flatMap((id) => {
    const file = GUIDE_FILES[id]
    if (!existsSync(join(root, file))) return [`${file} is missing`]
    const source = asShown(readFileSync(join(root, file), 'utf8'), file)
    const pictures = (readGuide(source)?.blocks ?? []).flatMap((block) => {
      const problem = block.type === 'image' ? pictureProblem(join(root, dirname(file), block.src)) : null
      return block.type === 'image' && problem ? [`the picture ${block.src} ${problem}`] : []
    })
    return [...guideProblems(source), ...pictures].map((problem) => `${file}: ${problem}`)
  })
}

export function guidePages(root: string = REPO_ROOT): GuidePages {
  const pages: GuidePages = {}
  for (const id of GUIDES) {
    const file = join(root, GUIDE_FILES[id])
    const guide = existsSync(file) ? readGuide(asShown(readFileSync(file, 'utf8'), GUIDE_FILES[id])) : null
    if (guide) pages[id] = guide
  }
  return pages
}

/** The module's text: the pages, with an import for each picture that is there. */
export function guidesModule(root: string = REPO_ROOT): string {
  const imports: string[] = []
  const pages: GuidePages = {}
  for (const [id, guide] of Object.entries(guidePages(root)) as Array<[GuideId, Guide]>) {
    pages[id] = {
      ...guide,
      blocks: guide.blocks.flatMap((block): Guide['blocks'] => {
        if (block.type !== 'image') return [block]
        const path = join(root, dirname(GUIDE_FILES[id]), block.src)
        // the development server shows the rest of a text whose picture is not made yet
        if (pictureProblem(path) !== null) return []
        imports.push(path.replaceAll('\\', '/'))
        return [{ ...block, src: `\0${imports.length - 1}`, ...webpSize(readFileSync(path))! }]
      }),
    }
  }
  const text = JSON.stringify(pages).replace(/"\\u0000(\d+)"/g, 'picture$1')
  // a file and never a `data:` address, which the page's policy refuses
  return `${imports.map((path, i) => `import picture${i} from ${JSON.stringify(`${path}?url&no-inline`)}\n`).join('')}export default ${text}`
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
      return guidesModule(root)
    },
  }
}

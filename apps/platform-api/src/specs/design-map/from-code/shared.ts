/**
 * DGN-2: code that parts share without a build file of its own. find.ts knows a library by its build file; many repositories have only one, at
 * the root, and beside the services a folder that all of them import by its path (`../../../packages/common/src/clock.ts`). Whoever changes
 * it changes all of them, so it is a piece as a library is, when two parts that run import it.
 *
 * The folder is the outermost one that holds no part: `packages/common` and not `packages/common/src`, and not `packages`, which only
 * holds others. Rather one too few than one that is wrong: only imports that lead to a file which is there count, and tests, tools, scripts and
 * migrations are left out. Pure.
 */
import { isTestPath } from '@nexgile/shared/codebase-index/worth-documenting'
import { nameKey } from '../build.ts'
import { CARRY_BYTES, lies, SOURCE, withoutRemarks } from './carries.ts'
import { titleOf, type FoundPart } from './find.ts'
import { folderOf, LEFT_OUT, nameOf } from './manifests.ts'

/** Pieces of one repository that are found so, those that most parts import first; files that show one. */
export const SHARED_FOLDERS = { most: 10, seenIn: 20 } as const

const EXTENSION = /\.(?:[cm]?[jt]sx?|py|rb|php)$/i
/** `from '../x'`, `import('../x')`, `require("../x")`, `require_relative '../x'`, and `__DIR__ . '/../x'` of PHP. */
const BY_PATH = /(?:\b(?:from|import|require|require_relative)\b\s{0,3}\(?\s{0,3}['"`](\.{1,2}\/[^'"`\n]{1,300})['"`])|\b__DIR__\s{0,3}\.\s{0,3}['"](\/\.\.\/[^'"\n]{1,300})['"]/g
/** `from common.clock import now`, `import common.clock`: by its place from the root. */
const BY_NAME = /^[ \t]{0,40}(?:from[ \t]+([A-Za-z_]\w*(?:\.\w+)*)[ \t]+import\b|import[ \t]+([A-Za-z_]\w*(?:\.\w+)*))/gm

/** Folders that only hold others, and those inside a piece that are not its name. */
const HOLDS_OTHERS = /^(?:packages?|libs?|librar(?:y|ies)|modules?|pkgs?|src|source)$/i
const INSIDE = /^(?:src|source|lib|dist|main)$/i
/** Folders that are no piece, and those that make none of the one around them. */
const NO_PIECE = /(?:^|\/)(?:tools?|scripts?|build|infra|deploy)(?:\/|$)/i
const MAKES_NONE = /(?:^|\/)(?:migrations?|seeds?|mocks?|stubs?|gen|__?generated__?)\//i

/** `services/orders/src` and `../../../packages/common/src/clock.ts` are `packages/common/src/clock.ts`; null above the root. */
function placeFrom(folder: string, path: string): string | null {
  const out = folder === '' ? [] : folder.split('/')
  for (const step of path.split('/')) {
    if (step === '' || step === '.') continue
    if (step !== '..') out.push(step)
    else if (out.pop() === undefined) return null
  }
  return out.join('/')
}

const RUNS = new Set<FoundPart['kind']>(['application', 'service', 'job'])

/** The parts of a repository with the folders that they share; `sources`: texts of its code, `paths`: all of its files. */
export function withSharedFolders(repository: string, paths: Iterable<string>, parts: readonly FoundPart[], sources: ReadonlyMap<string, string>): FoundPart[] {
  const foldersOf = (p: FoundPart) => p.code.filter((c) => c.repository === repository).map((c) => c.path)
  const running = parts.flatMap((part) => (RUNS.has(part.kind) ? foldersOf(part).map((folder) => ({ folder, part })) : []))
  if (new Set(running.map((r) => r.part)).size < 2) return [...parts]
  const known = parts.flatMap(foldersOf)

  // a file by its path without the ending: code says `clock.js` where the file is `clock.ts`
  const files = new Set<string>()
  const withCode = new Set<string>()
  for (const path of paths) {
    if (!SOURCE.test(path) || !EXTENSION.test(path)) continue
    files.add(path.replace(EXTENSION, ''))
    withCode.add(folderOf(path))
  }
  const fileAt = (place: string): string | null => [place, place.replace(EXTENSION, ''), `${place}/index`, `${place}/__init__`].find((p) => files.has(p)) ?? null
  const folderFor = (file: string): string | null => {
    const steps = folderOf(file).split('/').filter((s) => s !== '')
    for (let n = 1; n <= steps.length; n++) {
      const folder = steps.slice(0, n).join('/')
      if (running.some((r) => lies(r.folder, folder))) continue
      if (HOLDS_OTHERS.test(steps[n - 1]!) && n < steps.length && !INSIDE.test(steps[n]!) && !withCode.has(folder)) continue
      return LEFT_OUT.test(file) || isTestPath(`${file}.ts`) || MAKES_NONE.test(file) || NO_PIECE.test(folder) ? null : folder
    }
    // a file beside the parts
    return null
  }

  const found = new Map<string, Map<FoundPart, string>>()
  for (const [path, text] of sources) {
    const user = running.filter((r) => lies(path, r.folder)).sort((a, b) => b.folder.length - a.folder.length)[0]?.part
    if (!user) continue
    const code = withoutRemarks(text.slice(0, CARRY_BYTES))
    const places = [...code.matchAll(BY_PATH)].map((m) => placeFrom(folderOf(path), m[1] ?? `.${m[2]!}`))
    if (path.endsWith('.py')) {
      for (const m of code.matchAll(BY_NAME)) {
        const steps = (m[1] ?? m[2])!.split('.')
        // `common.clock.now` may be a file and what stands in it
        places.push(steps.map((_, i) => steps.slice(0, steps.length - i).join('/')).find((p) => fileAt(p) !== null) ?? null)
      }
    }
    for (const place of places) {
      const file = place === null ? null : fileAt(place)
      if (file === null || known.some((f) => lies(file, f))) continue
      const folder = folderFor(file)
      if (folder === null) continue
      const users = found.get(folder) ?? new Map<FoundPart, string>()
      found.set(folder, users)
      if (!users.has(user)) users.set(user, path)
    }
  }

  const shared = [...found].filter(([, users]) => users.size >= 2).sort(([a, x], [b, y]) => y.size - x.size || (a < b ? -1 : 1)).slice(0, SHARED_FOLDERS.most)
  if (shared.length === 0) return [...parts]
  const out = new Map(parts.map((p) => [p.key, p]))
  for (const [folder, users] of shared) {
    const plain = titleOf(nameOf(folder))
    const other = out.get(nameKey(plain))
    // `packages/payments` beside the service of that name is no part of it
    const name = other && other.kind !== 'piece' ? `Shared ${plain.replace(/^\p{Lu}(?!\p{Lu})/u, (c) => c.toLowerCase())}` : plain
    const key = nameKey(name)
    const same = out.get(key)
    if (same && same.kind !== 'piece') continue
    const seenIn = [...users.values()].slice(0, SHARED_FOLDERS.seenIn).map((path) => `${repository}//${path}`)
    const piece: FoundPart = same ?? { name, key, kind: 'piece', line: null, code: [], uses: [], seenIn: [] }
    out.set(key, { ...piece, code: [...piece.code, { repository, path: folder }], seenIn: [...new Set([...piece.seenIn, ...seenIn])] })
    for (const { key: user } of users.keys()) {
      const part = out.get(user)!
      if (!part.uses.includes(key)) out.set(user, { ...part, uses: [...part.uses, key] })
    }
  }
  return [...out.values()]
}

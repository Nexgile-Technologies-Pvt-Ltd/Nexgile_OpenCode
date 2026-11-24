/**
 * Icons on html pages (ART-63, #305): the kit's Lucide build, `kit:icons.js`. A page writes
 * `<i data-lucide="name"></i>`, loads the script and calls `lucide.createIcons()` once; each element
 * becomes an inline SVG drawn in `currentColor`, so it follows the style's tokens in light and dark.
 *
 * What a name may be is Lucide's own rule: `createIcons` turns the name into PascalCase
 * (`lucidePascalName` below) and looks it up, so `arrow-right` and `Arrow-Right` find `ArrowRight`
 * while `arrowRight` (read as `Arrowright`) and `arrow_right` (one word to it) find nothing. The page contract lint (server-core `contract-lint.ts`) uses `unknownIconName`
 * to name an icon the set does not have and the closest one it does. Browser-safe.
 */

import { LUCIDE_ICON_ALIASES, LUCIDE_ICON_NAMES } from './lucide-icon-names.ts'

/** The kit file that draws the icons. */
export const ICONS_KIT_FILE = 'icons.js'

/** The attribute that names an icon. */
export const ICON_ATTRIBUTE = 'data-lucide'

/** Lucide's name rule (`createIcons` → `replaceElement` → `toPascalCase`), exactly. */
export function lucidePascalName(name: string): string {
  return name.replace(/(\w)(\w*)(_|-|\s*)/g, (_all, first: string, rest: string) => first.toUpperCase() + rest.toLowerCase())
}

let known: Set<string> | undefined
const knownNames = (): Set<string> => (known ??= new Set([...LUCIDE_ICON_NAMES, ...LUCIDE_ICON_ALIASES].map(lucidePascalName)))

/**
 * True when the kit's Lucide draws an icon for `name` as a page wrote it. Not trimmed, as Lucide does not
 * trim it: a trailing space is dropped by its name rule, but a leading one stays and finds nothing.
 */
export function isLucideIcon(name: string): boolean {
  return name.trim() !== '' && knownNames().has(lucidePascalName(name))
}

/** Edit distance, cut off once it passes `limit`. */
function distance(a: string, b: string, limit: number): number {
  if (Math.abs(a.length - b.length) > limit) return limit + 1
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index)
  for (let i = 1; i <= a.length; i++) {
    const current = [i]
    let best = i
    for (let j = 1; j <= b.length; j++) {
      const value = Math.min(previous[j]! + 1, current[j - 1]! + 1, previous[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1))
      current.push(value)
      if (value < best) best = value
    }
    if (best > limit) return limit + 1
    previous = current
  }
  return previous[b.length]!
}

/** The spelling a name is compared in: kebab-case, lower case. */
const kebabOf = (name: string) =>
  name
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/[\s_]+/g, '-')
    .toLowerCase()

/**
 * The real icon closest to `name`: a near spelling of a whole icon name (`chek` → `check`), else the
 * icon that shares most of its words, earlier words first, each word spelt nearly right
 * (`rocket-ship` → `rocket`, `dolar` → `dollar-sign`), else the nearest spelling at all.
 */
export function closestLucideIcon(name: string): string {
  const wanted = kebabOf(name)
  const all = [...LUCIDE_ICON_NAMES, ...LUCIDE_ICON_ALIASES]
  let nearest = LUCIDE_ICON_NAMES[0]!
  let nearestScore = Number.POSITIVE_INFINITY
  for (const candidate of all) {
    const score = distance(wanted, candidate, Math.min(nearestScore, 12))
    if (score < nearestScore || (score === nearestScore && candidate.length < nearest.length)) {
      nearest = candidate
      nearestScore = score
    }
  }
  if (nearestScore <= Math.max(1, Math.floor(wanted.length / 5))) return nearest

  const words = wanted.split('-').filter(Boolean)
  const near = (word: string, part: string) => word === part || distance(word, part, 1) <= (word.length > 3 ? 1 : 0)
  let shared: { name: string; matched: number; first: number; extra: number } | undefined
  for (const candidate of LUCIDE_ICON_NAMES) {
    const parts = candidate.split('-')
    // An exact word counts twice a nearly-spelt one, so `rocket-ship` finds `rocket` before `pocket`
    const hits = words.map(word => (parts.includes(word) ? 2 : parts.some(part => near(word, part)) ? 1 : 0))
    const matched = hits.reduce((sum: number, hit) => sum + hit, 0)
    if (matched === 0) continue
    const next = { name: candidate, matched, first: hits.findIndex(hit => hit > 0), extra: parts.length - hits.filter(hit => hit > 0).length }
    if (
      !shared ||
      next.matched > shared.matched ||
      (next.matched === shared.matched && (next.first < shared.first || (next.first === shared.first && (next.extra < shared.extra || (next.extra === shared.extra && next.name.length < shared.name.length)))))
    ) {
      shared = next
    }
  }
  return shared?.name ?? nearest
}

/** For an icon the kit does not draw: the name as written and the closest real one. */
export function unknownIconName(name: string): { name: string; closest: string } | undefined {
  return isLucideIcon(name) ? undefined : { name, closest: closestLucideIcon(name) }
}

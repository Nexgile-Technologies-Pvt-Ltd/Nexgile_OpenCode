/**
 * Writes the icon names of the kit's Lucide build (`kit:icons.js`, ART-63 #305) to
 * packages/shared/src/artifacts/lucide-icon-names.ts, which the page contract lint reads to name
 * an unknown icon and the closest real one.
 *
 * The names come from the npm package the kit file was taken from (its `dist/esm/iconsAndAliases.js`
 * says each icon's file, so its kebab-case name, and the other names it answers to). Run it with
 * that package unpacked, after changing the kit's Lucide version:
 *
 *   npm pack lucide@<version> && tar xzf lucide-<version>.tgz
 *   bun run scripts/build-lucide-icon-names.ts ./package
 *
 * `lucide-icon-names.test.ts` checks the list against the kit file itself, so a kit update
 * without a new list fails the tests.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = join(import.meta.dir, '..')
const OUT = join(ROOT, 'packages', 'shared', 'src', 'artifacts', 'lucide-icon-names.ts')
const pkgDir = process.argv[2]
if (!pkgDir) {
  console.error('Usage: bun run scripts/build-lucide-icon-names.ts <unpacked lucide package folder>')
  process.exit(1)
}

const pkg = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8')) as { name: string; version: string }
const index = readFileSync(join(pkgDir, 'dist', 'esm', 'iconsAndAliases.js'), 'utf8')

/** Lucide's own name rule (createIcons: `toPascalCase`), so a name passes exactly when Lucide finds it. */
const toPascalCase = (name: string) => name.replace(/(\w)(\w*)(_|-|\s*)/g, (_all, first: string, rest: string) => first.toUpperCase() + rest.toLowerCase())
/** A kebab-case spelling of a PascalCase alias, kept only when Lucide reads it back as that alias. */
const toKebab = (name: string) =>
  name
    .replace(/([a-z])([A-Z0-9])/g, '$1-$2')
    .replace(/([0-9])([A-Z])/g, '$1-$2')
    .replace(/([A-Z])([A-Z][a-z])/g, '$1-$2')
    .toLowerCase()

const names: string[] = []
const aliases: string[] = []
for (const match of index.matchAll(/export \{ ([^}]+) \} from '\.\/icons\/([\w-]+)\.js';/g)) {
  const file = match[2]!
  names.push(file)
  for (const part of match[1]!.split(',')) {
    const exported = /default as (\w+)/.exec(part)?.[1]
    if (!exported || exported === toPascalCase(file)) continue
    const kebab = toKebab(exported)
    if (toPascalCase(kebab) !== exported) throw new Error(`alias ${exported}: no kebab-case spelling reads back as it (${kebab})`)
    aliases.push(kebab)
  }
}
names.sort()
aliases.sort()

const wrap = (list: string[]) => {
  const lines: string[] = []
  let line = ''
  for (const name of list) {
    if (line && line.length + name.length + 1 > 110) {
      lines.push(line)
      line = ''
    }
    line = line ? `${line} ${name}` : name
  }
  if (line) lines.push(line)
  return lines.map(each => `  '${each}',`).join('\n')
}

writeFileSync(
  OUT,
  `/**
 * The icon names of the kit's Lucide build (\`kit:icons.js\`, ${pkg.name} ${pkg.version}; ART-63 #305), as a page
 * writes them in \`<i data-lucide="name">\`. Written by scripts/build-lucide-icon-names.ts: do not edit by hand.
 * Browser-safe.
 */

/** The version the names are from: the kit's \`icons.js\`. */
export const LUCIDE_ICONS_VERSION = '${pkg.version}'

/** Each icon's own name, kebab-case (${names.length}). */
export const LUCIDE_ICON_NAMES: readonly string[] = [
${wrap(names)}
].join(' ').split(' ')

/** Older names Lucide still answers to (${aliases.length}). */
export const LUCIDE_ICON_ALIASES: readonly string[] = [
${wrap(aliases)}
].join(' ').split(' ')
`,
)
console.log(`✓ ${names.length} icons and ${aliases.length} aliases → ${OUT}`)

/**
 * How well copies are found (SCN-7, docs/cloud/public-code-check.md):
 *
 *   bun scripts/public-code/measure.ts                       # the packages of this repository are the open project, its apps are our own
 *   bun scripts/public-code/measure.ts --list <file>         # the projects of a list, fetched from their registries; our own code against them
 *
 * `--keep <file>` keeps what was fetched, so that the next run needs no network.
 *
 * 100 pieces of the open projects are changed in turn (word for word, other names, other formatting, both) and put into a file with code of our own;
 * 200 pieces that are our own must not be called copied. No model is asked.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { compare, readSet } from '../../packages/shared/src/public-code/compare.ts'
import { languageOf, isGenerated, printsOf, tokensOf } from '../../packages/shared/src/public-code/fingerprints.ts'
import { SetMaker, fetchAll } from './build-set.ts'
import { dice, edited, formatted, pieceOf, renamed, type Piece } from './pieces.ts'
import { IS_TEST, readList, type Fetched } from './sources.ts'

const { values } = parseArgs({ options: { list: { type: 'string' }, keep: { type: 'string' }, seed: { type: 'string', default: '7' }, show: { type: 'boolean', default: false } } })
const ROOT = join(import.meta.dir, '../..')
const roll = dice(Number(values.seed))

const ours = spawnSync('git', ['ls-files', 'packages', 'apps', 'infra', 'scripts'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 28 }).stdout.split('\n')
  .filter((p) => languageOf(p) === 'js' && !IS_TEST.test(p) && !/\.(?:e2e\.ts|integration\.ts)$/.test(p))
const read = (path: string) => ({ path, text: readFileSync(join(ROOT, path), 'utf8') })
/** The packages are the open project, the apps are our own: two halves of one app would hold real copies of each other. */
const isOpen = (path: string) => path.startsWith('packages/')

const projects: Fetched[] = []
if (values.keep && existsSync(values.keep)) {
  projects.push(...(await Bun.file(values.keep).json() as Fetched[]))
} else if (values.list) {
  for await (const { wanted, got } of fetchAll(readList(readFileSync(values.list, 'utf8')), (p) => languageOf(p) !== null && !IS_TEST.test(p))) {
    if (got instanceof Error) console.log(`not fetched: ${wanted.from}:${wanted.name}: ${got.message}`)
    else projects.push(got)
  }
} else projects.push({ name: 'made-up-open-project', version: '1.0.0', from: 'npm', licence: 'GPL-3.0-only', url: 'https://example.test', files: ours.filter(isOpen).map(read) })
if (values.keep && !existsSync(values.keep)) writeFileSync(values.keep, JSON.stringify(projects))
const maker = new SetMaker()
for (const p of projects) maker.add(p)
const started = performance.now()
const { bytes, ...size } = maker.bytes('2026-12-31')
const set = readSet(bytes)
console.log(`the set: ${size.projects} projects, ${size.files} files, ${size.numbers} fingerprints, ${(bytes.length / 1e6).toFixed(1)} MB`)

const cut = (files: Array<{ path: string; text: string }>, count: number): Piece[] => {
  const out: Piece[] = []
  const had = new Set<string>()
  for (let tries = 0; out.length < count && files.length > 0 && tries < count * 200; tries++) {
    const { path, text } = files[roll(files.length)]!
    const piece = isGenerated(path, text) ? null : pieceOf(path, text, roll)
    if (!piece || had.has(piece.text)) continue
    had.add(piece.text)
    out.push(piece)
  }
  return out
}
const own = values.list || values.keep ? ours : ours.filter((p) => !isOpen(p))
const around = cut(own.map(read).slice(0, 400), 40)
const hitsOf = (path: string, text: string) => compare(printsOf(tokensOf(text, languageOf(path)!)), set)

const WAYS: Array<[string, (p: Piece) => string]> = [
  ['word for word', (p) => p.text], ['other names', (p) => renamed(p, roll)], ['other formatting', (p) => formatted(p, roll)],
  ['other names and formatting', (p) => formatted({ ...p, text: renamed(p, roll) }, roll)], ['some lines changed', (p) => edited(p, roll)],
]
// each project is as likely as the next one, however large it is
const pieces: Piece[] = projects.length === 1 ? cut(projects[0]!.files, 100) : []
for (let tries = 0; pieces.length < 100 && tries < 2_000; tries++) pieces.push(...cut(projects[roll(projects.length)]!.files, 1))
for (const [name, change] of WAYS) {
  let [found, lines, right] = [0, 0, 0]
  for (const p of pieces) {
    const text = change(p)
    // in the middle of a file that has code of ours too
    const [before, after] = languageOf(p.path) === 'js' ? [around[roll(around.length)]!.text, around[roll(around.length)]!.text] : ['', '']
    const at = before.split('\n').length + 1
    const hits = hitsOf(p.path, `${before}\n${text}\n${after}`)
    const hit = hits.find((h) => h.from < at + text.split('\n').length && h.to >= at)
    if (!hit) { if (values.show) console.log(`  not found (${name}): ${p.path}:${p.from}`); continue }
    found++
    lines += (Math.min(hit.to, at + text.split('\n').length) - Math.max(hit.from, at) + 1) / text.split('\n').length
    if (hit.path === p.path || hit.also.some((a) => a.path === p.path)) right++
  }
  console.log(`${name}: ${found} of ${pieces.length} found, ${right} of them name the file it is from, ${Math.round((100 * lines) / Math.max(1, found))} % of the lines`)
}
const mine = cut(own.map(read), 200)
const wrong = mine.filter((p) => { const hits = hitsOf(p.path, p.text); if (hits.length && values.show) console.log(`  ours, called copied: ${p.path}:${p.from} like ${hits[0]!.project.name} ${hits[0]!.path}:${hits[0]!.theirFrom} (${hits[0]!.alike} %, lines ${hits[0]!.from}-${hits[0]!.to})`); return hits.length > 0 })
console.log(`our own pieces called copied: ${wrong.length} of ${mine.length}`)
console.log(`${((performance.now() - started) / 1000).toFixed(1)} s`)

/**
 * What comes out of the files when branches go into each other and out again by chance (BLD-9), with the code that joins them and no database. In each history every change
 * writes a line of its own. Many of them also write the one value, and the one paragraph, that all of them write. After each step the target has to have every line that
 * belongs there, once, and nothing else, and what stands at the shared places has to be the words of a change that is still there: never of one that somebody brought back.
 * As long as nobody had to decide anything, they have to be the last ones, too: of a change of which no other one knew that is there and wrote there.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { parse } from 'yaml'
import { closePackageReading } from '../../reading/index.ts'
import { BranchHistory, type Edge, type Point } from '../history.ts'
import { Trees, type SeenConflict, type SeenDecision, type Tree, type Versions } from '../trees.ts'

afterAll(closePackageReading)

const digest = (content: string): string => createHash('sha256').update(content).digest('hex')
type Texts = ReadonlyMap<string, string>

/** Branches in memory, each with the files of all its versions. */
class Branches implements Versions {
  readonly all = new Map<string, Texts[]>()
  readonly edges: Edge[] = []
  at({ branch, version }: Point): Texts { return this.all.get(branch)![version - 1]! }
  newest(branch: string): Point { return { branch, version: this.all.get(branch)!.length } }
  get trees(): Trees { return new Trees(this, new BranchHistory(this.edges), (branch) => this.all.has(branch)) }

  files = async (of: Point) => [...this.at(of)].map(([path, content]) => ({ path, sha256: digest(content), sizeBytes: content.length }))
  contents = async (of: Point, paths: readonly string[]) => paths.map((path) => ({ sha256: digest(this.at(of).get(path)!), content: this.at(of).get(path)! }))
  numbers = async (_: string, first: number, last: number) => Array.from({ length: Math.max(0, last - first + 1) }, (_, at) => first + at)
  past = async (path: string, branches: readonly string[]) => branches.flatMap((branch) => {
    const versions = this.all.get(branch)!.map((files) => files.get(path))
    const from = versions.flatMap((content, at) => (content !== undefined && content !== versions[at - 1] ? [at + 1] : []))
    return from.map((version) => {
      const end = versions.findIndex((content, at) => at >= version && content !== versions[version - 1])
      return { branch, from: version, to: end < 0 ? null : end + 1, sha256: digest(versions[version - 1]!) }
    })
  })
  words = async (branch: string, path: string, from: readonly number[]) => new Map(from.map((version) => [version, this.at({ branch, version }).get(path)!]))

  async save(branch: string, tree: Tree, trees: Trees): Promise<number> {
    return this.all.get(branch)!.push(await trees.texts(tree, tree.keys()))
  }
  make(from: string): string {
    const [{ version }, to] = [this.newest(from), `b${this.all.size}`]
    this.all.set(to, [this.at({ branch: from, version })])
    this.edges.push({ from, s: version, to, t: 1, undone: null, made: true })
    return to
  }
  async bring(from: string, into: string, decide: (one: SeenConflict) => 'theirs' | 'mine'): Promise<void> {
    const { trees } = this
    const [target, source] = [this.newest(into), this.newest(from)]
    const files = await joined(trees, await trees.sides(target, source), decide)
    this.edges.push({ from, s: source.version, to: into, t: await this.save(into, files, trees), undone: null, made: false })
  }
  async bringBack(edge: Edge, decide: (one: SeenConflict) => 'theirs' | 'mine'): Promise<boolean> {
    const { trees } = this
    if (new BranchHistory(this.edges).laterWith(edge).length > 0) return false
    const now = this.newest(edge.to)
    const files = await joined(trees, await trees.sidesOfUndo(edge, now), decide)
    edge.undone = await this.save(edge.to, await trees.afterUndo(files, edge, now), trees)
    return true
  }
}
async function joined(trees: Trees, sides: Awaited<ReturnType<Trees['sides']>>, decide: (one: SeenConflict) => 'theirs' | 'mine'): Promise<Tree> {
  const first = await trees.join(sides, [])
  if (first.conflicts.length === 0) return first.files
  const decisions = first.conflicts.map((one): SeenDecision => ({ file: one.file, path: one.path, what: one.what, ...(one.nth !== undefined && { nth: one.nth }), seen: one.seen, take: decide(one) }))
  const second = await trees.join(sides, decisions)
  expect(second.conflicts).toEqual([])
  return second.files
}

const chance = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

const [RULE, TEXT] = ['ontology/rules/costs.yaml', 'documents/costs.md']
interface Said { shared: number; lines: Record<string, { by: number }> }
const rule = ({ shared, lines }: Said): string => `# What sending costs\nid: costs\nlimits:\n  - { id: other, most: 7 }\n  - id: all   # everybody writes here\n    most: ${shared}\nlines:\n${Object.entries(lines).map(([name, { by }]) => `  ${name}:\n    by: ${by}\n`).join('')}`
const ruleIn = (files: Texts): Said => {
  const { limits, lines } = parse(files.get(RULE)!) as { limits: Array<{ id: string; most: number }>; lines: Said['lines'] }
  return { shared: limits[1]!.most, lines }
}
const text = (word: number): string => `---\nid: costs\ntitle: Costs\n---\nThe first words.\n\nIt costs ${word} euros.\n\nThe last words.\n`
const wordIn = (files: Texts): number => Number(/It costs (\d+) euros/.exec(files.get(TEXT)!)![1])

const [TIMES, FROM] = [Number(process.env.TIMES ?? 1), Number(process.env.SEED ?? 0)]
test('branches go into each other and out again by chance: every line is there once, and the shared words are the last ones that are still there', async () => {
  const counted = { brought: 0, back: 0, decided: 0, whole: 0, alone: 0 }
  for (let round = FROM; round < FROM + 60 * TIMES; round++) {
    const next = chance(round + 1)
    const below = (n: number): number => Math.floor(next() * n)
    const world = new Branches()
    world.all.set('b0', [new Map([[RULE, rule({ shared: 0, lines: { c0: { by: 0 } } })], [TEXT, text(0)]])])
    /** Where each change was made, and those that wrote at the two shared places. */
    const made = new Map<number, Point>([[0, { branch: 'b0', version: 1 }]])
    const wrote = { rule: new Set([0]), text: new Set([0]) }
    // a person who chose between two whole texts may have taken words that are gone
    let [isDecided, isWhole] = [false, false]
    const decide = (one: SeenConflict): 'theirs' | 'mine' => {
      counted.decided++
      isDecided = true
      if (one.file === TEXT && one.what !== 'value') {
        counted.whole++
        isWhole = true
      }
      return next() < 0.5 ? 'theirs' : 'mine'
    }
    const check = (branch: string, what: string): void => {
      const now = world.newest(branch)
      const history = new BranchHistory(world.edges)
      const has = history.has(now)
      const isThere = (change: number, of = has): boolean => (of.get(made.get(change)!.branch) ?? 0) >= made.get(change)!.version
      const [files, tell] = [world.at(now), (problem: string) => new Error(`round ${round}, ${what} of ${branch}@${now.version}: ${problem}: ${JSON.stringify(world.edges)}`)]
      const { shared, lines } = ruleIn(files)
      const [is, should] = [Object.keys(lines).sort().join(), [...made.keys()].filter((change) => isThere(change)).map((change) => `c${change}`).sort().join()]
      if (is !== should) throw tell(`${is} instead of ${should}`)
      for (const [place, word, all] of [['value', shared, wrote.rule], ['paragraph', wordIn(files), wrote.text]] as const) {
        if (place === 'paragraph' && isWhole) continue
        if (!isThere(word)) throw tell(`the ${place} says ${word}, which is gone`)
        if (isDecided) continue
        counted.alone++
        const later = [...all].filter((change) => change !== word && isThere(change) && isThere(word, history.has(made.get(change)!)))
        if (later.length > 0) throw tell(`the ${place} says ${word}, and ${later.join()} came later`)
      }
    }
    const word = 0.1 + 0.4 * next()
    for (let step = 40 + below(50); step > 0; step--) {
      const what = below(11)
      const branches = [...world.all.keys()]
      const branch = branches[below(branches.length)]!
      if (what < 3) {
        const change = made.size
        const files = world.at(world.newest(branch))
        const said = ruleIn(files)
        const [inRule, inText] = [next() < word, next() < word]
        if (inRule) wrote.rule.add(change)
        if (inText) wrote.text.add(change)
        made.set(change, { branch, version: world.all.get(branch)!.push(new Map([[RULE, rule({ shared: inRule ? change : said.shared, lines: { ...said.lines, [`c${change}`]: { by: change } } })], [TEXT, inText ? text(change) : files.get(TEXT)!]])) })
      } else if (what < 5) { if (branches.length < 5) world.make(branch) }
      else if (what < 9) {
        const into = branches[below(branches.length)]!
        if (into === branch) continue
        await world.bring(branch, into, decide)
        counted.brought++
        check(into, `${branch} brought`)
      } else {
        const open = world.edges.filter(({ made: isMade, undone }) => !isMade && undone === null)
        if (open.length === 0) continue
        const edge = open[below(open.length)]!
        if (!(await world.bringBack(edge, decide))) continue
        counted.back++
        check(edge.to, `${edge.t} brought back`)
      }
    }
  }
  if (process.env.TIMES) console.log(counted)
  expect(counted.brought).toBeGreaterThan(900)
  expect(counted.back).toBeGreaterThan(200)
  expect(counted.alone).toBeGreaterThan(300)
}, 600_000)

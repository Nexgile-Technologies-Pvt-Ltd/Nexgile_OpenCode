/**
 * What the branches of a project have of each other (BLD-9), with histories made by chance. The files of a version are a set of numbers here, one
 * for each change that somebody ever made. So what comes out of joining two of them can be compared with what the history says, change by change.
 * Some changes also write at one place that all of them share. What stands there has to be of a change that is still there.
 */
import { describe, expect, setDefaultTimeout, test } from 'bun:test'
import { BranchHistory, type Edge, type Has, type Part, type Point, type Rest } from '../history.ts'

// the long histories take three seconds, and more on a busy machine
setDefaultTimeout(60_000)

/** `word`: the change that wrote what stands at the one place which all of them write. */
interface Files {
  all: ReadonlySet<number>
  word: number
}
const chance = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
type Side = 'base' | 'theirs' | 'mine'
/** `take`: whose word stands there when both changed it. */
const join = (base: Files, theirs: Files, mine: Files, take: () => Side): Files => ({
  all: new Set([...new Set([...base.all, ...theirs.all, ...mine.all])].filter((x) => (theirs.all.has(x) === mine.all.has(x) ? theirs.all.has(x) : base.all.has(x) !== theirs.all.has(x) ? theirs.all.has(x) : mine.all.has(x)))),
  word: theirs.word === mine.word || mine.word === base.word ? theirs.word : theirs.word === base.word ? mine.word : { base, theirs, mine }[take()].word,
})
const EMPTY: Files = { all: new Set(), word: -1 }

class World {
  /** `side`: whose word a person takes. `writes`: whether a change also writes at the one place. */
  constructor(private readonly side: () => Side, private readonly writes: () => boolean) {}
  versions: Files[][] = [[EMPTY, { all: new Set([0]), word: 0 }]]
  edges: Edge[] = []
  /** Where each change was made. */
  made = new Map<number, Point>([[0, { branch: '0', version: 1 }]])
  get history(): BranchHistory { return new BranchHistory(this.edges) }
  files({ branch, version }: Point): Files { return this.versions[Number(branch)]![version]! }
  newest(branch: number): Point { return { branch: String(branch), version: this.versions[branch]!.length - 1 } }
  should(of: Point): ReadonlySet<number> {
    const has = this.history.has(of)
    return new Set([...this.made].filter(([, at]) => (has.get(at.branch) ?? 0) >= at.version).map(([change]) => change))
  }
  save(branch: number): void {
    const change = this.made.size
    const { version } = this.newest(branch)
    this.made.set(change, { branch: String(branch), version: version + 1 })
    const { all, word } = this.versions[branch]![version]!
    this.versions[branch]!.push({ all: new Set([...all, change]), word: this.writes() ? change : word })
  }
  make(from: number): void {
    const at = this.newest(from)
    this.edges.push({ from: at.branch, s: at.version, to: String(this.versions.length), t: 1, undone: null, made: true })
    this.versions.push([EMPTY, this.files(at)])
  }
  private as(of: Point, seen: Has): Files {
    let files = this.files(of)
    const { edges, ...rest } = this.history.toTakeOut(of, seen)
    for (const { to, t } of edges) files = join(this.files({ branch: to, version: t }), files, this.files({ branch: to, version: t - 1 }), () => 'theirs')
    return this.said(this.rest(files, rest), [this.files(of)], of, this.history.has(of, seen), rest.back)
  }
  /** Where one of the others says something else, the last word that is still there counts. */
  private said(files: Files, others: readonly Files[], of: Point, known: Has, again: readonly Part[] = []): Files {
    if (others.every(({ word }) => word === files.word)) return files
    const last = this.history.lastWords(of, known, (at) => ({ value: this.files(at).word, since: at.version }), again)
    return { all: files.all, word: last?.value ?? files.word }
  }
  private rest(files: Files, { parts, back }: Rest): Files {
    const at = (branch: string, version: number): Files => this.files({ branch, version })
    for (const { branch, after, upTo } of parts) for (let version = upTo; version > after; version--) if (!this.history.isJoint({ branch, version })) files = join(at(branch, version), files, at(branch, version - 1), () => 'theirs')
    for (const { branch, after, upTo } of back) for (let version = after + 1; version <= upTo; version++) if (!this.history.isJoint({ branch, version })) files = join(at(branch, version - 1), files, at(branch, version), () => 'theirs')
    return files
  }
  private base(a: Point, b: Point, seen: Has, depth = 0): Files {
    const [first, ...others] = this.history.basesOf(a, b, seen)
    let files = first ? this.as(first, seen) : EMPTY
    for (const other of others) files = join(depth > 6 ? EMPTY : this.base(first!, other, seen, depth + 1), files, this.as(other, seen), () => 'base')
    return files
  }
  /** `source` may be older than the newest version: somebody had to say yes first, and the branch went on meanwhile. */
  bring(source: Point, into: number): void {
    const target = this.newest(into)
    const seen = this.history.together(target, source)
    const base = this.base(target, source, seen)
    const [theirs, mine] = [this.as(target, seen), this.as(source, seen)]
    const sideOf = (of: Point, side: Files, other: Files): Files => {
      const { edges, parts, back } = this.history.toTakeOut(of, seen)
      return edges.length + parts.length + back.length === 0 ? side : this.said(side, [base, other], of, this.history.has(of, seen))
    }
    const files = join(base, sideOf(target, theirs, mine), sideOf(source, mine, theirs), this.side)
    this.versions[into]!.push(files)
    this.edges.push({ from: source.branch, s: source.version, to: target.branch, t: target.version + 1, undone: null, made: false })
  }
  bringBack(edge: Edge): boolean {
    if (this.history.laterWith(edge).length > 0) return false
    const now = this.newest(Number(edge.to))
    const at = (version: number) => this.files({ branch: edge.to, version })
    const known = this.history.knownAfter(edge, now)
    const [came, before] = [at(edge.t), at(edge.t - 1)]
    const files = join(came, this.said(this.files(now), [came, before], now, known), this.said(before, [came, this.files(now)], { branch: edge.to, version: edge.t - 1 }, known), this.side)
    const rest = this.history.afterUndo(edge, now)
    this.versions[Number(edge.to)]!.push(this.said(this.rest(files, rest), [files], now, known, rest.back))
    edge.undone = now.version + 1
    return true
  }
}

// short ones by the thousand, and long ones, in which something is brought back that knew of another one that was brought back
const [TIMES, FROM] = [Number(process.env.TIMES ?? 1), Number(process.env.SEED ?? 0)]
test.each([
  { rounds: 60_000, steps: 14, branches: 4 },
  { rounds: 1_500, steps: 90, branches: 5 },
])('of thousands of changes that go from one branch to another by chance, none is lost, none comes twice, and what was brought back stays away: $rounds times up to $steps steps', ({ rounds, steps, branches }) => {
  const counted = { brought: 0, back: 0, refused: 0, crosswise: 0, takenOut: 0 }
  for (let round = FROM; round < FROM + rounds * TIMES; round++) {
    const next = chance(round + 1)
    const below = (n: number): number => Math.floor(next() * n)
    const world = new World(() => (next() < 0.5 ? 'theirs' : 'mine'), () => next() < 0.5)
    const check = (now: Point): void => {
      const [{ all, word }, should] = [world.files(now), world.should(now)]
      if (!should.has(word)) throw new Error(`round ${round}: the word of ${word}, which is gone: ${JSON.stringify({ edges: world.edges, now })}`)
      if (all.symmetricDifference(should).size > 0) throw new Error(`round ${round}: ${JSON.stringify({ edges: world.edges, now, is: [...all], should: [...should] })}`)
    }
    for (let step = 4 + below(steps); step > 0; step--) {
      const [what, branch] = [below(11), below(world.versions.length)]
      if (what < 3) world.save(branch)
      else if (what < 5) { if (world.versions.length < branches) world.make(branch) }
      else if (what < 9) {
        const into = below(world.versions.length)
        if (into === branch) continue
        const { history } = world
        const [a, b] = [world.newest(into), world.newest(branch)]
        if (below(3) === 0) b.version = Math.max(1, b.version - 1 - below(2))
        const seen = history.together(a, b)
        if (history.basesOf(a, b, seen).length > 1) counted.crosswise++
        if ([a, b].some((one) => { const { edges, parts, back } = history.toTakeOut(one, seen); return edges.length + parts.length + back.length > 0 })) counted.takenOut++
        world.bring(b, into)
        counted.brought++
        check(world.newest(into))
      } else {
        const open = world.edges.filter(({ made, undone }) => !made && undone === null)
        if (open.length === 0) continue
        const edge = open[below(open.length)]!
        if (world.bringBack(edge)) {
          counted.back++
          check(world.newest(Number(edge.to)))
        } else counted.refused++
      }
    }
  }
  expect(counted.brought).toBeGreaterThan(rounds)
  for (const many of [counted.back, counted.refused, counted.crosswise, counted.takenOut]) expect(many).toBeGreaterThan(100)
})

describe('one after the other', () => {
  const made = (from: string, s: number, to: string): Edge => ({ from, s, to, t: 1, undone: null, made: true })
  const brought = (from: string, s: number, to: string, t: number, undone: number | null = null): Edge => ({ from, s, to, t, undone, made: false })
  const at = (branch: string, version: number): Point => ({ branch, version })
  const bases = (history: BranchHistory, a: Point, b: Point) => history.basesOf(a, b, history.together(a, b)).map(({ branch, version }) => `${branch}@${version}`)

  test('what both have is the version from which one was made, and after that what came in last', () => {
    const history = new BranchHistory([made('main', 3, 'form'), brought('form', 4, 'main', 6), brought('main', 8, 'form', 6)])
    expect(bases(new BranchHistory(history.edges.slice(0, 1)), at('main', 5), at('form', 4))).toEqual(['main@3'])
    expect(bases(new BranchHistory(history.edges.slice(0, 2)), at('main', 7), at('form', 5))).toEqual(['form@4'])
    expect(bases(history, at('main', 9), at('form', 7))).toEqual(['main@8'])
  })

  test('two branches of one that brought each other in crosswise have two', () => {
    const history = new BranchHistory([made('main', 1, 'a'), made('main', 1, 'b'), brought('a', 2, 'main', 2), brought('b', 2, 'main', 3), brought('a', 2, 'b', 3), brought('b', 2, 'a', 3)])
    expect(bases(history, at('a', 3), at('b', 3)).sort()).toEqual(['a@2', 'b@2'])
  })

  test('what was brought back is away, and comes in again as a whole', () => {
    const history = new BranchHistory([made('main', 1, 'form'), brought('form', 3, 'main', 2, 4)])
    expect([...history.has(at('main', 3))]).toEqual([['main', 3], ['form', 3]])
    expect([...history.has(at('main', 4))]).toEqual([['main', 4]])
    expect(bases(history, at('main', 4), at('form', 3))).toEqual(['main@1'])
    expect(history.more(history.has(at('form', 3)), history.has(at('main', 4)))).toEqual([{ branch: 'form', after: 0, upTo: 3 }])
  })

  test('a branch that took it before somebody brought it back loses it, when the two meet', () => {
    const history = new BranchHistory([made('main', 1, 'form'), brought('form', 3, 'main', 2, 4), made('main', 2, 'live')])
    const seen = history.together(at('live', 1), at('main', 4))
    expect(history.toTakeOut(at('live', 1), seen)).toMatchObject({ edges: [{ from: 'form', t: 2 }], parts: [], back: [] })
    expect(history.toTakeOut(at('live', 1), history.has(at('live', 1)))).toEqual({ edges: [], parts: [], back: [] })
  })

  test('of two that stand on each other the later one goes first', () => {
    const [first, second, other] = [brought('form', 2, 'main', 2), brought('form', 4, 'main', 3), brought('gifts', 2, 'main', 4)]
    const history = new BranchHistory([made('main', 1, 'form'), made('main', 1, 'gifts'), first, second, other])
    expect([history.laterWith(first), history.laterWith(second), history.laterWith(other)]).toEqual([[second], [], []])
    expect(history.isJoint(at('main', 3))).toBe(true)
    expect(history.isJoint(at('main', 1))).toBe(false)
  })

  test('what one brought goes with it, also when a later one knew that it was brought back elsewhere', () => {
    const edges = [made('main', 2, 'form'), brought('main', 3, 'form', 2, 3), { ...made('form', 2, 'live') }, brought('main', 3, 'live', 2), brought('form', 4, 'live', 4)]
    const history = new BranchHistory(edges)
    expect(history.laterWith(edges[3]!)).toEqual([])
    expect([...history.has(at('live', 4))]).toEqual([['live', 4], ['form', 4], ['main', 3]])
    // `live` had it from the beginning, and nobody else brings it now
    expect(history.afterUndo(edges[3]!, at('live', 4))).toEqual({ parts: [{ branch: 'main', after: 2, upTo: 3 }], back: [] })
    edges[3]!.undone = 5
    expect([...new BranchHistory(edges).has(at('live', 5))]).toEqual([['live', 5], ['form', 4], ['main', 2]])
  })

  test('one that goes may have brought what stood there for another reason too: that is taken out besides', () => {
    // `gifts` had the change of `form` from `main`, and got it a second time from `form` itself
    const history = new BranchHistory([made('main', 1, 'form'), brought('form', 2, 'main', 3, 4), made('main', 3, 'gifts'), brought('form', 5, 'gifts', 2, 3), brought('gifts', 2, 'main', 5)])
    const [main, gifts] = [at('main', 5), at('gifts', 3)]
    const seen = history.together(main, gifts)
    expect([...history.has(main, seen)]).toEqual([['main', 5], ['gifts', 2]])
    expect(history.toTakeOut(main, seen)).toEqual({ edges: [history.edges[3]!], parts: [{ branch: 'form', after: 0, upTo: 2 }], back: [] })
  })

  test('the clocks of two machines may say another order', () => {
    const edges = [made('main', 3, 'form'), brought('form', 4, 'main', 6, 8), brought('main', 8, 'form', 6)]
    const all = [[0, 1, 2], [2, 1, 0], [1, 2, 0]].map((order) => new BranchHistory(order.map((one) => edges[one]!)))
    for (const history of all) expect([history.edges, [...history.has(at('form', 6))]]).toEqual([edges, [['form', 6], ['main', 8]]])
  })

  test('a branch that is gone for good is no longer what both have', () => {
    const history = new BranchHistory([made('main', 1, 'form'), made('main', 1, 'other'), brought('form', 3, 'main', 2), brought('form', 3, 'other', 2)])
    const [a, b] = [at('main', 2), at('other', 2)]
    const seen = history.together(a, b)
    expect(history.basesOf(a, b, seen)).toEqual([at('form', 3)])
    expect(history.basesOf(a, b, seen, (branch) => branch !== 'form')).toEqual([at('main', 1)])
  })
})

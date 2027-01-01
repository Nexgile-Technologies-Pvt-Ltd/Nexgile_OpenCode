/**
 * PRQ-10 (#2324), its evaluation: random stacks of 2 to 6 parts against a real Git server, with changes below, squashes, merges, rebases, deleted branches,
 * pushes by hand and conflicts. After each step every pull request shows its own change and nothing else, and every commit of a person is there. And runs that
 * are cut off in the middle: the next one ends where an uncut one would.
 *
 * Each stack takes some seconds, so a usual run tries the first five and cuts at six points. After a change of how a stack is kept up to date run all of it:
 * `STACKS=50 ALL_CUTS=1 bun test …` (`FROM=10 STACKS=10` begins at the eleventh; `STACK=17` is one of them, and says what happened in it; `CUTS=0/3` cuts at each
 * third point).
 */
import { describe, expect, it, setDefaultTimeout } from 'bun:test'
import { StackWorld } from './stacks.test-support'

setDefaultTimeout(600_000)

const FROM = Number(process.env.FROM ?? 0)
const COUNT = Number(process.env.STACKS ?? 5)
const ONLY = process.env.STACK === undefined ? undefined : Number(process.env.STACK)
const LINES = 48
const FILES = ['one.txt', 'two.txt']

function randomOf(seed: number): (below: number) => number {
  let state = (seed * 2654435761) >>> 0 || 1
  return below => {
    state ^= state << 13; state >>>= 0
    state ^= state >>> 17
    state ^= state << 5; state >>>= 0
    return state % below
  }
}

/** What a part changes: by file, the lines and what they say; `null` is the whole of a small file of its own. */
type Change = Map<string, string>
const keyOf = (file: string, line: number) => `${file}:${line}`

/** One stack, what it should show, and what happened. */
class Story {
  readonly w = new StackWorld()
  readonly parts: string[] = []
  readonly own = new Map<string, Change>()
  readonly merged = new Set<string>()
  readonly people = new Map<string, string[]>()
  readonly log: string[] = []
  private word = 0
  conflicts = 0
  steps = 0

  constructor(readonly seed: number, private readonly random = randomOf(seed + 1)) {
    this.w.how = random(3) === 0 ? 'rebase' : 'merge'
    this.w.onDelete = (['retargets', 'closes', 'nothing'] as const)[random(3)]!
    this.w.byHand('main', Object.fromEntries(FILES.map(file => [file, Array.from({ length: LINES }, (_, i) => `${file} ${i + 1}`).join('\n') + '\n'])), 'files')
    const count = 2 + random(5)
    for (let i = 0; i < count; i++) {
      const id = `p${i + 1}`
      this.w.part(id, i ? this.parts[i - 1] : undefined)
      this.parts.push(id)
      this.own.set(id, new Map())
      this.people.set(id, [])
      this.edit(id)
    }
    for (const id of this.parts) this.w.open(id)
    this.log.push(`${count} parts, ${this.w.how}, a deleted branch ${this.w.onDelete}`)
  }

  private fileOf(ref: string, file: string): string[] {
    return (this.w.file(ref, file) ?? '').split('\n')
  }

  /** What is below a part, as its request has it: the branch that it goes into, at the commit that both share. */
  private sharedWith(id: string): string {
    const { head, into } = this.w.of(id)
    return this.w.sh(this.w.origin, 'merge-base', into, head)
  }

  /** New words in one to three lines, which others may have changed too. */
  private lines(at: string): { files: Record<string, string>; change: Change } {
    const change: Change = new Map()
    const files: Record<string, string> = {}
    for (let i = this.random(3); i >= 0; i--) {
      const file = FILES[this.random(FILES.length)]!
      const line = 4 * this.random(LINES / 4)
      const text = files[file]?.trimEnd().split('\n') ?? this.fileOf(at, file)
      const said = `said ${++this.word}`
      text[line] = said
      files[file] = text.join('\n') + '\n'
      change.set(keyOf(file, line), said)
    }
    return { files, change }
  }

  private edit(id: string): void {
    const { branch } = this.w.thread(id)
    const onServer = this.w.onServer(branch!)
    const { files, change } = this.lines(onServer ? branch! : this.w.thread(id).stack!.on ? this.w.thread(this.w.thread(id).stack!.on!).branch! : 'main')
    const at = this.w.thread(id).worktree!
    if (onServer) this.w.sh(at, 'pull', '-q', '--no-rebase', '--no-edit', 'origin', branch!)
    this.w.work(id, files)
    for (const [key, said] of change) this.own.get(id)!.set(key, said)
    this.log.push(`${id} writes ${[...change.keys()].join(' ')}`)
  }

  private byHand(id: string): void {
    const { files, change } = this.lines(this.w.thread(id).branch!)
    const commit = this.w.byHand(this.w.thread(id).branch!, files, 'by hand')
    this.people.get(id)!.push(commit)
    for (const [key, said] of change) this.own.get(id)!.set(key, said)
    this.log.push(`a person pushes ${[...change.keys()].join(' ')} to ${id}`)
  }

  private get open(): string[] {
    return this.parts.filter(id => !this.merged.has(id))
  }

  /** One thing that somebody does. */
  act(): void {
    const open = this.open
    if (open.length === 0) return
    const roll = this.random(10)
    if (roll < 4) this.edit(open[this.random(open.length)]!)
    else if (roll < 6) this.byHand(open[this.random(open.length)]!)
    else if (roll < 7) {
      const { files } = this.lines('main')
      this.w.byHand('main', files, 'somebody else')
      this.log.push(`main gets ${Object.keys(files).join(' ')}`)
    } else this.mergeLowest()
  }

  mergeLowest(): boolean {
    const id = this.open[0]
    if (!id || this.w.of(id).into !== 'main') return false
    const method = (['squash', 'merge', 'rebase'] as const)[this.random(3)]!
    const deletes = this.random(2) === 0
    const before = this.w.onServer('main')
    // now and then the app goes through the stack before it reads that one was merged
    this.w.isBehind = this.random(2) === 0
    try {
      this.w.merge(id, method, { deletes })
    } catch {
      this.w.isBehind = false
      // it conflicts with its base, which the host does not merge: its thread takes the base in first
      this.w.sh(this.w.person, 'reset', '-q', '--hard')
      expect(this.w.onServer('main')).toBe(before!)
      const at = this.w.thread(id).worktree!
      this.w.sh(at, 'pull', '-q', '--no-rebase', '--no-edit', 'origin', this.w.thread(id).branch!)
      this.w.sh(at, 'fetch', '-q', 'origin')
      try {
        this.w.sh(at, 'merge', '-q', '--no-edit', 'origin/main')
      } catch {
        const change = this.own.get(id)!
        this.w.commit(at, 'Merge main', Object.fromEntries(FILES.map(file => [file, this.with('main', file, change)])))
      }
      this.w.push(id)
      this.log.push(`${id} takes main in`)
      return false
    }
    this.merged.add(id)
    this.log.push(`${id} is merged (${method}${deletes ? ', its branch deleted' : ''})`)
    return true
  }

  private with(ref: string, file: string, change: Change): string {
    const text = this.fileOf(ref, file)
    for (const [key, said] of change) if (key.startsWith(`${file}:`)) text[Number(key.slice(file.length + 1))] = said
    return text.join('\n') + '\n'
  }

  /** The app goes through it, and threads that are asked resolve their conflicts: what is theirs wins. */
  async settle(): Promise<void> {
    const wasBehind = this.w.isBehind
    await this.w.settle()
    if (wasBehind) {
      this.w.isBehind = false
      this.w.read()
      await this.w.settle()
    }
    for (let seen = this.conflicts; this.w.told.length > seen; seen = this.conflicts) {
      if (this.conflicts > 60) throw new Error('it never ends')
      const { threadId: id } = this.w.told[this.conflicts++]!
      const onto = this.w.thread(id).stack!.conflict!.onto
      this.log.push(`${id} resolves a conflict`)
      this.w.sh(this.w.thread(id).worktree!, 'pull', '-q', '--no-rebase', '--no-edit', 'origin', this.w.thread(id).branch!)
      this.w.doAsTold(id, file => {
        const text = this.w.sh(this.w.repo, 'show', `${onto}:${file}`).split('\n')
        for (const [key, said] of this.own.get(id)!) if (key.startsWith(`${file}:`)) text[Number(key.slice(file.length + 1))] = said
        return text.join('\n') + '\n'
      })
      await this.w.settle()
    }
    this.steps++
  }

  /** Every open request shows its own change and nothing else. */
  check(): void {
    for (const id of this.open) {
      const { head, into, state } = this.w.of(id)
      const at = `stack ${this.seed}, ${id}:\n${this.log.join('\n')}`
      const below = this.open[this.open.indexOf(id) - 1]
      expect([state, into], at).toEqual(['open', below ? this.w.thread(below).branch! : 'main'])
      if (below) expect(this.w.sh(this.w.origin, 'merge-base', into, head), at).toBe(this.w.onServer(into)!)
      const from = this.sharedWith(id)
      const shown: Change = new Map()
      const own = this.own.get(id)!
      for (const file of FILES) {
        const [before, after] = [this.fileOf(from, file), this.fileOf(head, file)]
        expect(after.length, at).toBe(LINES)
        for (let line = 0; line < LINES; line++) if (before[line] !== after[line]) shown.set(keyOf(file, line), after[line]!)
        // what the part below says too is no change of this one any more
        for (let line = 0; line < LINES; line++) if (own.get(keyOf(file, line)) === before[line]) own.delete(keyOf(file, line))
      }
      expect(Object.fromEntries([...shown].sort()), at).toEqual(Object.fromEntries([...own].sort()))
      const history = this.w.sh(this.w.origin, 'rev-list', head)
      for (const commit of this.people.get(id)!) expect(history.includes(commit), `${at}\nlost ${commit}`).toBe(true)
      const here = this.w.thread(id)
      expect([here.stack!.problem, here.stack!.work, here.stack!.moving, here.stack!.conflict], at).toEqual([undefined, undefined, undefined, undefined])
      expect(this.w.sh(here.worktree!, 'rev-parse', 'HEAD'), at).toBe(this.w.onServer(head)!)
      expect(this.w.sh(here.worktree!, 'status', '--porcelain'), at).toBe('')
    }
  }

  /** What is there in the end, for a comparison. */
  state(): unknown {
    return {
      requests: this.w.requests.map(({ number, into, state, body }) => ({ number, into, state, body })),
      trees: this.w.threads.map(th => this.w.onServer(th.branch!) && this.w.sh(this.w.origin, 'rev-parse', `${th.branch}^{tree}`)),
      commits: this.w.threads.map(th => this.w.onServer(th.branch!) && Number(this.w.sh(this.w.origin, 'rev-list', '--count', th.branch!))),
      moved: this.w.news.filter(one => one.what !== 'updated').map(one => one.key),
      told: this.w.told.length,
    }
  }

  async play(acts = 8): Promise<void> {
    await this.settle()
    this.check()
    for (let i = 0; i < acts; i++) {
      for (let n = this.random(2); n >= 0; n--) {
        this.act()
        // a thread asks its host about itself after each turn: a second act on the same place would not be one step
      }
      await this.settle()
      this.check()
    }
    // in the end all of it is merged from below
    for (let tries = 0; this.open.length > 0 && tries < 20; tries++) {
      this.mergeLowest()
      await this.settle()
      this.check()
    }
    expect(this.open).toEqual([])
  }
}

describe('random stacks', () => {
  it(`${ONLY === undefined ? COUNT : 1}: every request shows its own change, and no commit of a person is lost`, async () => {
    const total = { parts: 0, steps: 0, conflicts: 0, rebase: 0 }
    for (let seed = ONLY ?? FROM; seed < (ONLY === undefined ? FROM + COUNT : ONLY + 1); seed++) {
      const story = new Story(seed)
      try {
        await story.play()
        total.parts += story.parts.length
        total.steps += story.steps
        total.conflicts += story.conflicts
        if (story.w.how === 'rebase') total.rebase++
        if (ONLY !== undefined) console.log(story.log.join('\n'))
      } finally {
        story.w.dispose()
      }
    }
    console.log(`stacks: ${ONLY === undefined ? COUNT : 1}, ${JSON.stringify(total)}`)
  })
})

describe('a run that is cut off', () => {
  class Killed extends Error {}

  /** The same stack twice: once without a cut, once cut off at the `n`th thing that it does, and then begun again. */
  async function story(how: 'merge' | 'rebase', cutAt?: number): Promise<{ state: unknown; points: string[] }> {
    const s = new Story(7)
    const { w } = s
    try {
      w.how = how
      await s.settle()
      w.work(s.parts[0]!, { 'new.txt': 'new\n' })
      if (s.parts.length < 3) throw new Error('the stack is too small for this test')
      w.byHand(w.thread(s.parts[1]!).branch!, { 'hand.txt': 'by hand\n' })
      await s.settle()
      w.merge(s.parts[0]!, 'squash', { deletes: true })
      const points: string[] = []
      let isDead = false
      w.cut = where => {
        if (isDead) throw new Killed()
        points.push(where)
        if (points.length !== cutAt) return
        isDead = true
        throw new Killed()
      }
      await w.settle()
      w.cut = undefined
      w.start()
      await s.settle()
      await s.settle()
      return { state: s.state(), points }
    } finally {
      w.dispose()
    }
  }

  for (const how of ['merge', 'rebase'] as const) {
    it(`at each point (${how}): nothing is lost and nothing is done twice`, async () => {
      const whole = await story(how)
      console.log(`${how}: ${whole.points.length} points: ${whole.points.join(' ')}`)
      const count = process.env.ALL_CUTS ? whole.points.length : 3
      const [share = 0, of = 1] = (process.env.CUTS ?? '').split('/').filter(Boolean).map(Number)
      for (let i = share; i < count; i += of) {
        const at = 1 + Math.floor((i * whole.points.length) / count)
        expect((await story(how, at)).state, `cut at ${at}: ${whole.points[at - 1]}`).toEqual(whole.state)
      }
    })
  }
})

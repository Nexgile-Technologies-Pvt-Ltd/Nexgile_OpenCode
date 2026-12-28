/**
 * Where the ways of a drawing meet again. A drawing has lines that go anywhere, and a procedure of ours has branches that end in one place, so
 * for each split this finds the first node through which all its ways go on. A way that comes to an end of its own does not count.
 */
import type { Line, Node } from './drawing.ts'

/** Something that is done again until it is right: from `first` up to `gate`, which decides whether it goes back. */
export interface Loop {
  first: string
  gate: Node
  /** The line that leads back to `first`, at once or over other steps. */
  back: Line
  exit: Line
}

export class Ways {
  /** Lines that lead back to a node on the way to them. */
  private readonly back = new Set<Line>()
  /** For each node the next one through which every way from it goes. Null: there is none. */
  private readonly next = new Map<string, string | null>()
  private readonly loops = new Map<string, Loop>()
  private readonly nodes: ReadonlyMap<string, Node>

  constructor(nodes: ReadonlyMap<string, Node>) {
    this.nodes = nodes
    for (const id of this.fromTheEnd()) this.next.set(id, this.meetOf(this.onward(nodes.get(id)!)))
    this.findLoops()
  }

  isBack(line: Line): boolean {
    return this.back.has(line)
  }

  loopAt(id: string): Loop | undefined {
    return this.loops.get(id)
  }

  /** Where these lines meet, or null. */
  meetOf(lines: readonly Line[]): string | null {
    const ways = lines.filter((line) => !this.back.has(line)).map(({ to }) => this.chain(to))
    if (ways.length === 0) return null
    if (ways.length === 1) return ways[0]![0]!
    // The first node that two ways have in common, and that no other way comes past without going through it
    const count = new Map<string, number>()
    for (const way of ways) for (const id of way) count.set(id, (count.get(id) ?? 0) + 1)
    const reaches = ways.map((way) => this.reachable(way[0]!))
    for (const way of ways) {
      const found = way.find((id) => count.get(id)! > 1 && ways.every((other, nth) => other.includes(id) || !reaches[nth]!.has(id)))
      if (found !== undefined && ways.filter((other) => other.includes(found)).length > 1) return found
    }
    return null
  }

  /** The node, and every node through which all ways from it go. */
  private chain(id: string): string[] {
    const chain: string[] = []
    for (let at: string | null | undefined = id; at !== null && at !== undefined && !chain.includes(at); at = this.next.get(at)) chain.push(at)
    return chain
  }

  private readonly reached = new Map<string, ReadonlySet<string>>()
  private reachable(id: string): ReadonlySet<string> {
    const known = this.reached.get(id)
    if (known) return known
    const found = new Set<string>()
    const open = [id]
    while (open.length > 0) {
      const at = open.pop()!
      if (found.has(at)) continue
      found.add(at)
      open.push(...this.onward(this.nodes.get(at)!).map(({ to }) => to))
    }
    this.reached.set(id, found)
    return found
  }

  private onward(node: Node): Line[] {
    return node.out.filter((line) => !this.back.has(line))
  }

  /** Every node after all nodes that come behind it. Finds the lines that lead back on the way. No recursion: a drawing can be long. */
  private fromTheEnd(): string[] {
    const order: string[] = []
    const state = new Map<string, 'open' | 'done'>()
    const first = [...this.nodes.values()].sort((a, b) => a.into.length - b.into.length)
    for (const start of first) {
      if (state.has(start.id)) continue
      const path: Array<{ node: Node; at: number }> = [{ node: start, at: 0 }]
      state.set(start.id, 'open')
      while (path.length > 0) {
        const here = path.at(-1)!
        // What happens on the edge of a step goes on somewhere too
        const lines = [...here.node.out, ...here.node.edge.flatMap(({ out }) => out)]
        const line = lines[here.at++]
        if (!line) {
          state.set(here.node.id, 'done')
          order.push(here.node.id)
          path.pop()
        } else if (state.get(line.to) === 'open') this.back.add(line)
        else if (!state.has(line.to)) {
          state.set(line.to, 'open')
          path.push({ node: this.nodes.get(line.to)!, at: 0 })
        }
      }
    }
    return order
  }

  /** The loops with one way in, one way out, and one gateway that decides. Any other one stays a line that leads back. */
  private findLoops(): void {
    const into = Map.groupBy(this.back, ({ to }) => to)
    for (const [first, lines] of into) {
      const [line, ...more] = lines
      if (!line || more.length > 0) continue
      const body = new Set([first])
      const open = [line.from]
      while (open.length > 0) {
        const at = open.pop()!
        if (body.has(at)) continue
        body.add(at)
        open.push(...(this.nodes.get(at)?.into.map(({ from }) => from) ?? []))
      }
      const exits = [...body].flatMap((id) => this.nodes.get(id)?.out ?? []).filter(({ to }) => !body.has(to))
      const [exit] = exits
      const gate = exit && this.nodes.get(exit.from)
      if (!gate || exits.length > 1 || gate.id === first || gate.type !== 'exclusiveGateway' || gate.out.length !== 2 || !this.chain(first).includes(gate.id)) continue
      // Another way into the middle of it, or out of it by an event
      if ([...body].some((id) => (this.nodes.get(id)?.edge.length ?? 0) > 0 || (id !== first && !this.nodes.get(id)?.into.length))) continue
      const back = gate.out.find((one) => one !== exit)!
      // The other way out of the gateway is the one that leads back, and to no other place on it
      if (back !== line && (this.back.has(back) || !this.chain(back.to).includes(line.from))) continue
      this.loops.set(first, { first, gate, back, exit })
    }
  }
}

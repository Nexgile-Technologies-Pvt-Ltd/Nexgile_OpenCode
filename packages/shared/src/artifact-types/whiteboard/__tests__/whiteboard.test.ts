import { describe, expect, it } from 'bun:test'
import {
  initialWhiteboardView,
  WHITEBOARD_DEFAULT_SIZE,
  WHITEBOARD_FIT_MAX_SCALE,
  WHITEBOARD_READABLE_SCALE,
  applyWhiteboardEdits,
  autoLayout,
  createVersionDebouncer,
  describeWhiteboardForAgent,
  boxesOverlap,
  drawnEdges,
  edgeRoute,
  mergeWhiteboardContents,
  overlappingNodes,
  parseWhiteboardContent,
  routeMidpoint,
  whiteboardBounds,
  type WhiteboardContent,
} from '../whiteboard.ts'

const RELEASE_NODES = [
  { id: 'plan', kind: 'shape', text: 'Plan the release' },
  { id: 'branch', kind: 'shape', text: 'Cut the branch' },
  { id: 'test', kind: 'shape', text: 'Run the tests' },
  { id: 'notes', kind: 'sticky', text: 'Write release notes', color: 'yellow' },
  { id: 'ship', kind: 'shape', text: 'Ship' },
  { id: 'announce', kind: 'text', text: 'Announce' },
]

/** The release flow with every node at (0, 0), as a board written with positions would be before a layout. */
const release = (): WhiteboardContent => {
  const r = parseWhiteboardContent({
    nodes: RELEASE_NODES.map((n) => ({ ...n, x: 0, y: 0 })),
    edges: [
      { id: 'e1', from: 'plan', to: 'branch' },
      { id: 'e2', from: 'branch', to: 'test' },
      { id: 'e3', from: 'branch', to: 'notes' },
      { id: 'e4', from: 'test', to: 'ship' },
      { id: 'e5', from: 'notes', to: 'ship' },
      { id: 'e6', from: 'ship', to: 'announce', label: 'after' },
    ],
  })
  if (!r.ok) throw new Error(r.error)
  return r.content
}

describe('content', () => {
  it('fills default sizes and checks references', () => {
    const board = release()
    expect(board.nodes[0]).toMatchObject({ w: 180, h: 80, x: 0, y: 0 })
    expect(parseWhiteboardContent({ nodes: [{ id: 'a', kind: 'sticky' }, { id: 'a', kind: 'sticky' }] }).ok).toBe(false)
    expect(parseWhiteboardContent({ nodes: [{ id: 'a', kind: 'sticky' }], edges: [{ id: 'e', from: 'a', to: 'b' }] }).ok).toBe(false)
    expect(parseWhiteboardContent({ nodes: [{ id: 'a', kind: 'sticky', frame: 'nope' }] }).ok).toBe(false)
    expect(parseWhiteboardContent({ nodes: [{ id: 'a b', kind: 'sticky' }] }).ok).toBe(false)
    expect(parseWhiteboardContent('{').ok).toBe(false)
  })

  it('lays out a board the agent wrote without positions, so nothing overlaps', () => {
    const r = parseWhiteboardContent({ nodes: RELEASE_NODES, edges: release().edges })
    expect(r.ok && r.laidOut).toBe(true)
    if (!r.ok) return
    expect(overlappingNodes(r.content)).toEqual([])
    const x = (id: string) => r.content.nodes.find((n) => n.id === id)!.x
    expect(x('plan')).toBeLessThan(x('ship'))
    // A board with positions keeps them
    const placed = parseWhiteboardContent(release())
    expect(placed.ok && placed.laidOut).toBeFalsy()
  })

  it("reads the guide's items form: frames, stickies with a tone, connectors, a layout", () => {
    const r = parseWhiteboardContent({
      title: 'Checkout retro',
      layout: 'columns',
      items: [
        { id: 'f1', type: 'frame', label: 'Went well' },
        { id: 'f2', type: 'frame', label: 'To change' },
        { id: 's1', type: 'sticky', frame: 'f1', text: 'Feature flags', tone: 'good' },
        { id: 's2', type: 'sticky', frame: 'f2', text: 'Slow tests', tone: 'bad' },
        { id: 'c1', type: 'connector', from: 's1', to: 's2', label: 'led to' },
      ],
    })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.content.nodes.map((n) => [n.id, n.kind, n.text, n.color])).toEqual([
      ['f1', 'frame', 'Went well', undefined],
      ['f2', 'frame', 'To change', undefined],
      ['s1', 'sticky', 'Feature flags', 'green'],
      ['s2', 'sticky', 'Slow tests', 'pink'],
    ])
    expect(r.content.edges).toEqual([{ id: 'c1', from: 's1', to: 's2', label: 'led to' }])
    // The title stays with the board, through edits and a layout
    expect(r.content.title).toBe('Checkout retro')
    const edited = applyWhiteboardEdits(r.content, [{ op: 'update_node', id: 's1', set: { text: 'Flags' } }, { op: 'layout', direction: 'TB' }])
    expect(edited.ok && edited.content.title).toBe('Checkout retro')
    expect(overlappingNodes(r.content)).toEqual([])
  })
})

describe('auto-layout', () => {
  it('"map our release flow" as a 6-node board has no overlaps, left to right', () => {
    const board = release()
    expect(overlappingNodes(board).length).toBeGreaterThan(0)
    const laid = autoLayout(board, 'LR')
    expect(overlappingNodes(laid)).toEqual([])
    const x = (id: string) => laid.nodes.find((n) => n.id === id)!.x
    expect(x('plan')).toBeLessThan(x('branch'))
    expect(x('branch')).toBeLessThan(x('test'))
    expect(x('test')).toBeLessThan(x('ship'))
    expect(x('ship')).toBeLessThan(x('announce'))
    // test and notes share a layer.
    expect(x('test')).toBe(x('notes') + (laid.nodes.find((n) => n.id === 'notes')!.w - laid.nodes.find((n) => n.id === 'test')!.w) / 2)
  })

  it('lays out top down too, and survives a cycle', () => {
    const board = release()
    board.edges.push({ id: 'back', from: 'announce', to: 'plan' })
    const laid = autoLayout(board, 'TB')
    expect(overlappingNodes(laid)).toEqual([])
    const y = (id: string) => laid.nodes.find((n) => n.id === id)!.y
    expect(y('plan')).toBeLessThan(y('ship'))
  })

  it('fits frames around their stickies, side by side, with nothing overlapping', () => {
    const r = parseWhiteboardContent({
      nodes: [
        { id: 'well', kind: 'frame', text: 'Went well' },
        { id: 'improve', kind: 'frame', text: 'To improve' },
        { id: 'actions', kind: 'frame', text: 'Actions' },
        ...Array.from({ length: 5 }, (_, i) => ({ id: `w${i}`, kind: 'sticky', text: `Good ${i}`, frame: 'well' })),
        ...Array.from({ length: 3 }, (_, i) => ({ id: `i${i}`, kind: 'sticky', text: `Fix ${i}`, frame: 'improve' })),
        { id: 'a0', kind: 'sticky', text: 'Do it', frame: 'actions' },
      ],
    })
    if (!r.ok) throw new Error(r.error)
    const laid = autoLayout(r.content)
    expect(overlappingNodes(laid)).toEqual([])
    const frame = laid.nodes.find((n) => n.id === 'well')!
    for (const n of laid.nodes.filter((n) => n.frame === 'well')) {
      expect(n.x).toBeGreaterThanOrEqual(frame.x)
      expect(n.y).toBeGreaterThanOrEqual(frame.y)
      expect(n.x + n.w).toBeLessThanOrEqual(frame.x + frame.w)
      expect(n.y + n.h).toBeLessThanOrEqual(frame.y + frame.h)
    }
    const improve = laid.nodes.find((n) => n.id === 'improve')!
    expect(improve.x).toBeGreaterThan(frame.x + frame.w)
  })

  it('reads membership from geometry when nodes carry no frame', () => {
    const r = parseWhiteboardContent({
      nodes: [
        { id: 'f', kind: 'frame', x: 0, y: 0, w: 400, h: 400, text: 'F' },
        { id: 's', kind: 'sticky', x: 50, y: 50, text: 'inside' },
        { id: 'o', kind: 'sticky', x: 1000, y: 1000, text: 'outside' },
      ],
    })
    if (!r.ok) throw new Error(r.error)
    const laid = autoLayout(r.content)
    expect(laid.nodes.find((n) => n.id === 's')!.frame).toBe('f')
    expect(laid.nodes.find((n) => n.id === 'o')!.frame).toBeUndefined()
    expect(overlappingNodes(laid)).toEqual([])
  })
})

describe('edges', () => {
  it('routes from side to side and follows a moved node', () => {
    const a = { x: 0, y: 0, w: 100, h: 50 }
    const b = { x: 300, y: 0, w: 100, h: 50 }
    expect(edgeRoute(a, b)).toEqual([{ x: 100, y: 25 }, { x: 300, y: 25 }])
    const moved = { ...b, y: 200 }
    const route = edgeRoute(a, moved)
    expect(route).toEqual([{ x: 100, y: 25 }, { x: 200, y: 25 }, { x: 200, y: 225 }, { x: 300, y: 225 }])
    // Straight below: vertical, from bottom side to top side.
    expect(edgeRoute(a, { x: 0, y: 200, w: 100, h: 50 })).toEqual([{ x: 50, y: 50 }, { x: 50, y: 200 }])
    expect(routeMidpoint([{ x: 0, y: 0 }, { x: 10, y: 0 }])).toEqual({ x: 5, y: 0 })
  })

  it('go over or under a box that stands between two on one line (#1791)', () => {
    const expired = { x: 0, y: 100, w: 180, h: 80 }
    const redeemed = { x: 400, y: 100, w: 180, h: 80 }
    const refunded = { x: 800, y: 100, w: 180, h: 80 }
    expect(edgeRoute(expired, refunded)).toEqual([{ x: 180, y: 140 }, { x: 800, y: 140 }])
    expect(edgeRoute(expired, refunded, [redeemed])).toEqual([{ x: 90, y: 100 }, { x: 90, y: 76 }, { x: 890, y: 76 }, { x: 890, y: 100 }])
    // Something stands above: under it
    const held = { x: 0, y: -28, w: 980, h: 116 }
    expect(edgeRoute(expired, refunded, [redeemed, held])).toEqual([{ x: 90, y: 180 }, { x: 90, y: 204 }, { x: 890, y: 204 }, { x: 890, y: 180 }])
    // One above the other: past its side
    expect(edgeRoute({ x: 0, y: 0, w: 100, h: 50 }, { x: 0, y: 400, w: 100, h: 50 }, [{ x: 0, y: 200, w: 100, h: 50 }])).toEqual([{ x: 0, y: 25 }, { x: -24, y: 25 }, { x: -24, y: 425 }, { x: 0, y: 425 }])
  })

  it('a text is never lower than its words: nothing shows that it goes on', () => {
    const long = 'Not shown as boxes: frontend-proxy (Envoy) only forwards the browser request to frontend; the browser/load-generator starts the flow.'
    const r = parseWhiteboardContent({ nodes: [{ id: 'long', kind: 'text', text: long, w: 220, h: 48 }, { id: 'short', kind: 'text', text: 'Orders', h: 60 }] })
    if (!r.ok) throw new Error(r.error)
    expect(r.content.nodes.map(node => node.h)).toEqual([220, 60])
  })

  describe('a sticky and a shape have room for their words (#1791)', () => {
    const held = 'HELD — Reserved\nHold reduces balance; ExpiresAt = now + 30 min\nSweep every 1 min; blocked after 30 min or card expiry'
    const board = (...nodes: object[]) => {
      const r = parseWhiteboardContent({ nodes: nodes.map((node, i) => ({ id: `n${i}`, ...node })) })
      if (!r.ok) throw new Error(r.error)
      return r.content.nodes
    }

    it('grow where no size was given, and keep the size of their kind for a few words', () => {
      const [shape, sticky, short, empty] = board({ kind: 'shape', text: held }, { kind: 'sticky', text: held }, { kind: 'shape', text: 'Paid' }, { kind: 'sticky' })
      // 7 lines of 15 px letters
      expect(shape!.h).toBeGreaterThanOrEqual(7 * 20 + 20)
      expect(sticky!.h).toBeGreaterThanOrEqual(7 * 20 + 20)
      expect([short!.w, short!.h, empty!.w, empty!.h]).toEqual([180, 80, 160, 120])
    })

    it('a long text gets a wider one before it gets a tower', () => {
      const [node] = board({ kind: 'sticky', text: 'word '.repeat(80) })
      expect(node!.w).toBeGreaterThan(160)
      expect(node!.h).toBeLessThanOrEqual(node!.w * 1.25)
    })

    it('an ellipse and a diamond are higher for the same words, and pictures and Chinese count as wide', () => {
      const words = 'On UTC date after ValidUntil, swept every 24 h'
      const [rect, ellipse, diamond] = board(...['roundRect', 'ellipse', 'diamond'].map(shape => ({ kind: 'shape', shape, text: words, w: 180 })))
      expect(ellipse!.h).toBeGreaterThan(rect!.h)
      expect(diamond!.h).toBeGreaterThan(ellipse!.h)
      const [latin, chinese] = board({ kind: 'shape', text: 'a'.repeat(100), w: 180 }, { kind: 'shape', text: '望'.repeat(100), w: 180 })
      expect(chinese!.h).toBeGreaterThan(latin!.h)
    })

    it('the layout makes room for them: none lies on another', () => {
      const nodes = board({ kind: 'shape', text: held }, { kind: 'shape', text: held }, { kind: 'sticky', text: held })
      for (const [i, a] of nodes.entries()) for (const b of nodes.slice(i + 1)) {
        expect(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y).toBe(true)
      }
    })

    it('a size that somebody gave stays, until the words change', () => {
      const [node] = board({ kind: 'shape', text: held, w: 180, h: 80 })
      expect([node!.w, node!.h]).toEqual([180, 80])
      const content = { nodes: [node!], edges: [] }
      const longer = applyWhiteboardEdits(content, [{ op: 'update_node', id: 'n0', set: { text: `${held}, or a refund` } }])
      if (!longer.ok) throw new Error(longer.error)
      expect(longer.content.nodes[0]!.h).toBeGreaterThan(150)
      const both = applyWhiteboardEdits(content, [{ op: 'update_node', id: 'n0', set: { text: `${held}!`, h: 90 } }])
      const colour = applyWhiteboardEdits(content, [{ op: 'update_node', id: 'n0', set: { color: 'blue' } }])
      expect([both.ok && both.content.nodes[0]!.h, colour.ok && colour.content.nodes[0]!.h]).toEqual([90, 80])
    })
  })

  it('go around the boxes between: a line behind a box looks like an arrow of that box', () => {
    const checkout = { x: 0, y: 300, w: 180, h: 80 }
    const cart = { x: 280, y: 0, w: 180, h: 80 }
    const shipping = { x: 280, y: 128, w: 180, h: 80 }
    // Alone, the line to a box far above goes up first and comes in from below, where shipping is.
    expect(edgeRoute(checkout, cart).at(-1)).toEqual({ x: 370, y: 80 })
    expect(edgeRoute(checkout, cart, [shipping])).toEqual([{ x: 180, y: 340 }, { x: 230, y: 340 }, { x: 230, y: 40 }, { x: 280, y: 40 }])
    // Past the box in the next column: under that box, not behind it.
    const frontend = { x: -400, y: 300, w: 180, h: 80 }
    const catalog = { x: 280, y: 420, w: 180, h: 80 }
    expect(edgeRoute(frontend, catalog, [checkout, shipping, cart])).toEqual([{ x: -310, y: 380 }, { x: -310, y: 400 }, { x: 370, y: 400 }, { x: 370, y: 420 }])
  })

  it('a laid out system keeps every line off the other boxes and every label readable', () => {
    const call = (from: string, to: string, label?: string) => ({ id: `${from}-${to}`, from, to, ...(label ? { label } : {}) })
    const names = ['frontend', 'checkout', 'cart', 'shipping', 'payment', 'kafka', 'catalog', 'currency', 'email', 'flagd', 'accounting']
    const r = parseWhiteboardContent({
      nodes: names.map(id => ({ id, kind: 'shape', text: id })),
      edges: [
        call('frontend', 'checkout', 'gRPC PlaceOrder (via POST /api/checkout)'),
        call('frontend', 'catalog', 'gRPC GetProduct per order item'),
        call('checkout', 'cart', 'gRPC GetCart, then EmptyCart'),
        call('checkout', 'shipping', 'HTTP POST /get-quote, then POST /ship-order'),
        call('checkout', 'payment', 'gRPC Charge'),
        call('checkout', 'kafka', 'publish OrderResult to topic "orders"'),
        call('checkout', 'catalog', 'gRPC GetProduct per cart item'),
        call('checkout', 'currency', 'gRPC Convert (item prices + shipping cost)'),
        call('checkout', 'email', 'HTTP POST /send_order_confirmation'),
        call('payment', 'flagd', 'OpenFeature flag lookups'),
        call('kafka', 'accounting', 'consume topic "orders"'),
      ],
    })
    if (!r.ok) throw new Error(r.error)
    const board = autoLayout(r.content)
    const drawn = drawnEdges(board)
    const label = (each: (typeof drawn)[number]) => {
      const w = each.edge.label!.length * 6.6
      return { x: each.label!.x - w / 2, y: each.label!.y - 12, w, h: 16 }
    }
    for (const each of drawn) {
      for (const node of board.nodes.filter(n => n.id !== each.edge.from && n.id !== each.edge.to)) {
        for (let i = 1; i < each.points.length; i++) {
          const [p, q] = [each.points[i - 1]!, each.points[i]!]
          const line = { x: Math.min(p.x, q.x), y: Math.min(p.y, q.y), w: Math.abs(p.x - q.x), h: Math.abs(p.y - q.y) }
          expect([each.edge.id, node.id, boxesOverlap(line, node)]).toEqual([each.edge.id, node.id, false])
        }
      }
      expect([each.edge.id, board.nodes.filter(node => boxesOverlap(label(each), node)).map(node => node.id)]).toEqual([each.edge.id, []])
      expect([each.edge.id, drawn.filter(other => other !== each && boxesOverlap(label(each), label(other))).map(other => other.edge.id)]).toEqual([each.edge.id, []])
    }
    // Eight lines leave checkout together: each label stands on the part of its line that no other shares.
    const labelOf = (id: string) => drawn.find(each => each.edge.id === id)!
    for (const id of ['checkout-cart', 'checkout-shipping', 'checkout-payment', 'checkout-email']) {
      const { edge, points, label: at } = labelOf(id)
      const target = board.nodes.find(node => node.id === edge.to)!
      expect([id, at!.y + 6]).toEqual([id, target.y + target.h / 2])
      expect([id, points.at(-1)!.y]).toEqual([id, target.y + target.h / 2])
    }
  })

  it('the largest board is drawn while a node is dragged', () => {
    const nodes = Array.from({ length: 500 }, (_, i) => ({ id: `n${i}`, kind: 'shape', x: (i % 25) * 300, y: Math.floor(i / 25) * 150, text: `Service ${i}` }))
    const edges = Array.from({ length: 1000 }, (_, i) => ({ id: `e${i}`, from: `n${i % 500}`, to: `n${(i * 7 + 13) % 500}`, label: `calls ${i}` }))
    const r = parseWhiteboardContent({ nodes, edges })
    if (!r.ok) throw new Error(r.error)
    const started = performance.now()
    expect(drawnEdges(r.content)).toHaveLength(1000)
    expect(performance.now() - started).toBeLessThan(1000)
  })
})

describe('agent edits', () => {
  it('targets nodes and edges by id', () => {
    const board = release()
    const r = applyWhiteboardEdits(board, [
      { op: 'add_node', node: { id: 'retro', kind: 'sticky', text: 'Retro', color: 'pink' } },
      { op: 'add_edge', edge: { id: 'e7', from: 'announce', to: 'retro' } },
      { op: 'update_node', id: 'ship', set: { text: 'Ship it' } },
      { op: 'remove_node', id: 'notes' },
      { op: 'layout', direction: 'LR' },
    ])
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.content.nodes.find((n) => n.id === 'ship')!.text).toBe('Ship it')
    expect(r.content.edges.map((e) => e.id)).toEqual(['e1', 'e2', 'e4', 'e6', 'e7'])
    expect(r.changed).toEqual(expect.arrayContaining(['retro', 'e7', 'ship', 'notes', 'e3', 'e5', 'layout']))
    expect(overlappingNodes(r.content)).toEqual([])
    expect(applyWhiteboardEdits(board, [{ op: 'update_node', id: 'ghost', set: { text: 'x' } }]).ok).toBe(false)
    expect(applyWhiteboardEdits(board, [{ op: 'add_edge', edge: { id: 'e9', from: 'plan', to: 'ghost' } }]).ok).toBe(false)
  })

  it('describes the board for read_artifact', () => {
    const text = describeWhiteboardForAgent(release())
    expect(text).toContain('Whiteboard: 6 nodes, 6 edges.')
    expect(text).toContain('- notes sticky yellow at (0, 0) 160×120: "Write release notes"')
    expect(text).toContain('- edge e6: ship → announce "after"')
  })

  it('bounds cover every node', () => {
    const laid = autoLayout(release())
    const b = whiteboardBounds(laid, 10)
    for (const n of laid.nodes) {
      expect(n.x).toBeGreaterThanOrEqual(b.x)
      expect(n.x + n.w).toBeLessThanOrEqual(b.x + b.w)
    }
  })
})

describe('version debounce', () => {
  it('saves at most once per window, the latest content, and flushes on demand', () => {
    const timers: Array<() => void> = []
    const saves: number[] = []
    const d = createVersionDebouncer<number>({
      wait: 10_000,
      save: (v) => saves.push(v),
      setTimer: (fn) => timers.push(fn) - 1,
      clearTimer: () => {},
    })
    d.edit(1)
    d.edit(2)
    d.edit(3)
    expect(timers).toHaveLength(1)
    expect(saves).toEqual([])
    timers[0]!()
    expect(saves).toEqual([3])
    d.edit(4)
    expect(timers).toHaveLength(2)
    d.flush()
    expect(saves).toEqual([3, 4])
    expect(d.pending).toBe(false)
    d.edit(5)
    d.cancel()
    d.flush()
    expect(saves).toEqual([3, 4])
  })
})

describe('the view a board opens with', () => {
  it('shows the whole board, centred, when it fits at a readable scale', () => {
    const view = initialWhiteboardView({ x: -40, y: -40, w: 1000, h: 600 }, { w: 1100, h: 760 })
    expect(view.scale).toBeCloseTo(1.1, 5)
    expect(view.x).toBeCloseTo((1100 - 1000 * 1.1) / 2 + 40 * 1.1, 5)
  })

  it('leaves room around the first notes: an empty board does not open at four times its size', () => {
    const area = { w: 1100, h: 700 }
    const empty = initialWhiteboardView(whiteboardBounds({ nodes: [], edges: [] }, 40), area)
    // Two notes side by side fit into what is seen
    expect(empty.scale * 2 * WHITEBOARD_DEFAULT_SIZE.sticky.w).toBeLessThan(area.w)
    expect(empty.scale * 2 * WHITEBOARD_DEFAULT_SIZE.sticky.h).toBeLessThan(area.h)
    expect(empty.scale).toBe(WHITEBOARD_FIT_MAX_SCALE)
  })

  it('opens a board too wide to read when fitted (four retro columns) at a readable scale, from its left edge', () => {
    // 2360 × 608 fitted into a 1100 px area is 0.47: notes about 75 px wide with 6 px text
    const view = initialWhiteboardView({ x: -40, y: -40, w: 2360, h: 608 }, { w: 1100, h: 760 })
    expect(view.scale).toBe(WHITEBOARD_READABLE_SCALE)
    expect(view.x).toBeCloseTo(40 * WHITEBOARD_READABLE_SCALE, 5)
    // It fits down, so it is centred that way
    expect(view.y).toBeCloseTo((760 - 608 * WHITEBOARD_READABLE_SCALE) / 2 + 40 * WHITEBOARD_READABLE_SCALE, 5)
  })
})

describe('two people on one board', () => {
  const note = (id: string, text: string, extra: object = {}) => ({ id, kind: 'sticky' as const, x: 0, y: 0, w: 160, h: 120, text, ...extra })
  const base = { nodes: [note('2', 'two'), note('1', 'one'), note('f', 'frame', { kind: 'frame' as const })], edges: [{ id: 'e', from: '1', to: '2' }] }

  it('keeps the notes of both in the order they lie, and no edge or frame that points nowhere', () => {
    const mine = { nodes: [note('2', 'two'), note('1', 'moved', { frame: 'f' }), note('f', 'frame', { kind: 'frame' as const }), note('m', 'mine')], edges: [...base.edges, { id: 'n', from: 'm', to: '2' }] }
    const theirs = { nodes: [note('1', 'one'), note('t', 'theirs')], edges: [] }
    const merged = mergeWhiteboardContents(base, mine, theirs)
    expect(merged.nodes.map(node => [node.id, node.text, node.frame])).toEqual([['1', 'moved', undefined], ['t', 'theirs', undefined], ['m', 'mine', undefined]])
    expect(merged.edges).toEqual([])
  })
})

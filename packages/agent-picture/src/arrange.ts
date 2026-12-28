/**
 * Where everything stands: from top to bottom, computed from the package alone. Positions are in no file, so nobody has to keep them, and
 * two people always see the same picture.
 *
 * Steps that follow each other stand below each other on one line. Branches, and the steps of `each` and `repeat`, stand in a frame below
 * the step that they belong to, side by side and in rows. So lines are only needed between the steps of one list, and none crosses a box.
 */
import { graphlib, layout } from '@dagrejs/dagre'
import type { Link, Picture, PictureLane, PictureStep } from './picture.ts'
import { CARD, type CardSize, cardSize, LANE, laneHead } from './size.ts'

export interface Box {
  x: number
  y: number
  width: number
  height: number
}
export interface Point {
  x: number
  y: number
}
export interface PlacedStep extends Box {
  step: PictureStep
  titleLines: number
  /** The frame around a step with others inside, its own card included. */
  frame: Box | null
}
export interface PlacedLane extends Box {
  lane: PictureLane
  titleLines: number
  whenLines: number
}
export interface PlacedLine {
  key: string
  kind: 'flow' | 'failure' | 'circle'
  /** The line goes down through these points. Between two that are not above each other it bends. */
  points: Point[]
}
export interface Arrangement {
  width: number
  height: number
  start: Box
  /** In the order of the file. */
  steps: PlacedStep[]
  lanes: PlacedLane[]
  lines: PlacedLine[]
}

const START = { width: 272, height: 64 } as const
/** Between two steps: room for a line and its point. */
const DOWN = 36
const BESIDE = 24
const FAILURE_GAP = 44
/** Branches beside each other are at most so wide together. Then the next row begins. */
const ROW = 1300
const MARGIN = 24

/** A part of the picture that has a size, and gets its place later. */
interface Block {
  key: string
  width: number
  height: number
  /** Where the line comes in and goes out, from the left. */
  axis: number
  /** Where the line goes out, from the top. Below it the block can go on, beside the line. */
  out: number
  place(x: number, y: number): void
}

/** `sizeOf`: the size of the card of a step, which is another one when something else stands on it. */
export function arrange(picture: Picture, sizeOf: (step: PictureStep) => CardSize = cardSize): Arrangement {
  const steps = new Map<string, PlacedStep>()
  const lanes: PlacedLane[] = []
  const lines: PlacedLine[] = []
  const start: Box = { x: 0, y: 0, ...START }

  const stepBlock = (step: PictureStep): Block => {
    const card = step.lanes.length > 0 ? framed(step) : plain(step)
    if (!step.failure) return card
    const failure = laneBlock(step.failure)
    return {
      ...card,
      width: card.width + FAILURE_GAP + failure.width,
      height: Math.max(card.height, failure.height),
      place(x, y) {
        card.place(x, y)
        failure.place(x + card.width + FAILURE_GAP, y)
        const level = y + LANE.pad + LANE.titleLine / 2
        lines.push({ key: `${step.key}!`, kind: 'failure', points: [{ x: x + card.width, y: level }, { x: x + card.width + FAILURE_GAP, y: level }] })
      },
    }
  }

  const plain = (step: PictureStep): Block => {
    const { width, height, titleLines } = sizeOf(step)
    return { key: step.key, width, height, axis: width / 2, out: height, place: (x, y) => void steps.set(step.key, { step, titleLines, x, y, width, height, frame: null }) }
  }

  const framed = (step: PictureStep): Block => {
    const card = sizeOf(step)
    const rows: Block[][] = []
    let wide = 0
    for (const lane of step.lanes) {
      const block = laneBlock(lane)
      if (rows.length === 0 || wide + BESIDE + block.width > ROW) {
        rows.push([])
        wide = -BESIDE
      }
      rows.at(-1)!.push(block)
      wide += BESIDE + block.width
    }
    const rowWidth = (row: Block[]) => row.reduce((sum, block) => sum + BESIDE + block.width, -BESIDE)
    const rowHeight = (row: Block[]) => Math.max(...row.map((block) => block.height))
    const width = Math.max(card.width, ...rows.map(rowWidth)) + 2 * LANE.pad
    const height = card.height + rows.reduce((sum, row) => sum + LANE.pad + rowHeight(row), 0) + LANE.pad
    return {
      key: step.key, width, height, axis: width / 2, out: height,
      place(x, y) {
        steps.set(step.key, { step, titleLines: card.titleLines, x, y, width, height: card.height, frame: { x, y, width, height } })
        let top = y + card.height + LANE.pad
        for (const row of rows) {
          let left = x + (width - rowWidth(row)) / 2
          for (const block of row) {
            block.place(left, top)
            left += block.width + BESIDE
          }
          top += rowHeight(row) + LANE.pad
        }
      },
    }
  }

  const laneBlock = (lane: PictureLane): Block => {
    const head = laneHead(lane)
    const inner = lane.steps.length > 0 ? listBlock(lane.steps.map(stepBlock), lane.links) : { width: CARD.width, height: 0, place: () => {} }
    const width = inner.width + 2 * LANE.pad
    const height = LANE.pad + head.height + inner.height + (inner.height > 0 ? LANE.pad : 0)
    return {
      key: lane.key, width, height, axis: width / 2, out: height,
      place(x, y) {
        lanes.push({ lane, titleLines: head.titleLines, whenLines: head.whenLines, x, y, width, height })
        inner.place(x + LANE.pad, y + LANE.pad + head.height)
      },
    }
  }

  const listBlock = (blocks: Block[], links: readonly Link[]): Pick<Block, 'width' | 'height' | 'place'> => {
    const isColumn = links.every(({ from, to, inCircle }) => !inCircle && blocks.findIndex(({ key }) => key === from) + 1 === blocks.findIndex(({ key }) => key === to))
    // Steps that begin at the same time have to stand beside each other, so a list with a gap in its line is no column
    const isLoose = blocks.some(({ key }, index) => index > 0 && !links.some(({ to }) => to === key) && Array.isArray(stepOfKey(key)?.value.after))
    return isColumn && !isLoose ? column(blocks, links) : graph(blocks, links)
  }
  const byKey = new Map(picture.steps.map((step) => [step.key, step]))
  const stepOfKey = (key: string) => byKey.get(key)

  const column = (blocks: Block[], links: readonly Link[]): Pick<Block, 'width' | 'height' | 'place'> => {
    const left = Math.max(...blocks.map(({ axis }) => axis))
    const right = Math.max(...blocks.map(({ axis, width }) => width - axis))
    const linked = new Set(links.map(({ to }) => to))
    return {
      width: left + right,
      height: blocks.reduce((sum, { height }) => sum + DOWN + height, -DOWN),
      place(x, y) {
        let top = y
        let out: number | null = null
        for (const block of blocks) {
          block.place(x + left - block.axis, top)
          if (out !== null && linked.has(block.key)) lines.push({ key: block.key, kind: 'flow', points: [{ x: x + left, y: out }, { x: x + left, y: top }] })
          out = top + block.out
          top += block.height + DOWN
        }
      },
    }
  }

  const graph = (blocks: Block[], links: readonly Link[]): Pick<Block, 'width' | 'height' | 'place'> => {
    // Dagre puts the line into the middle of a box, so each box is as wide as its wider side twice
    const half = (block: Block) => Math.max(block.axis, block.width - block.axis)
    const drawn = new graphlib.Graph({ multigraph: true }).setGraph({ rankdir: 'TB', nodesep: BESIDE, edgesep: BESIDE, ranksep: DOWN + 12 })
    drawn.setDefaultEdgeLabel(() => ({}))
    for (const block of blocks) drawn.setNode(block.key, { width: 2 * half(block), height: block.height })
    const drawable = links.filter(({ from, to }) => from !== to)
    for (const { from, to } of drawable) drawn.setEdge(from, to, {}, `${from}>${to}`)
    layout(drawn)
    const at = new Map(blocks.map((block) => [block.key, drawn.node(block.key) as Box]))
    /** The height of each row, by its middle. */
    const rows = new Map<number, number>()
    for (const { y, height } of at.values()) rows.set(Math.round(y), Math.max(rows.get(Math.round(y)) ?? 0, height))
    const paths = drawable.map((link) => ({ link, points: (drawn.edge(link.from, link.to, `${link.from}>${link.to}`) as { points: Point[] }).points }))
    const { width = 0, height = 0 } = drawn.graph()
    return {
      width, height,
      place(x, y) {
        const boxes = new Map(blocks.map((block) => {
          const { x: middle, y: center } = at.get(block.key)!
          // To the top of its row: then what follows a short step is not farther away than needed
          const top = center - rows.get(Math.round(center))! / 2
          block.place(x + middle - block.axis, y + top)
          return [block.key, { block, x: x + middle, top: y + top, center }]
        }))
        for (const { link, points } of paths) {
          const [from, to] = [boxes.get(link.from)!, boxes.get(link.to)!]
          const isDown = from.center < to.center
          const passed = points.slice(1, -1).flatMap((point) => {
            const row = rows.get(Math.round(point.y))
            if (row === undefined) return []
            // Straight down through the whole row, so that it only bends where no box is
            const [top, bottom] = [{ x: x + point.x, y: y + point.y - row / 2 }, { x: x + point.x, y: y + point.y + row / 2 }]
            return isDown ? [top, bottom] : [bottom, top]
          })
          const bottomOf = (box: typeof from): Point[] => [{ x: box.x, y: box.top + box.block.out }, { x: box.x, y: box.top + rows.get(Math.round(box.center))! }]
          const topOf = (box: typeof from): Point => ({ x: box.x, y: box.top })
          lines.push({
            key: `${link.from}>${link.to}`, kind: link.inCircle ? 'circle' : 'flow',
            points: isDown ? [...bottomOf(from), ...passed, topOf(to)] : [topOf(from), ...passed, ...bottomOf(to).reverse()],
          })
        }
      },
    }
  }

  // The start is the first step of the main list: those that wait for nothing come after it
  const startBlock: Block = { key: 'start', ...START, axis: START.width / 2, out: START.height, place: (x, y) => void Object.assign(start, { x, y }) }
  const waiting = new Set(picture.main.links.map(({ to }) => to))
  const first = picture.main.steps.filter(({ key }, index) => !waiting.has(key) && (index === 0 || Array.isArray(byKey.get(key)?.value.after)))
  const main = listBlock([startBlock, ...picture.main.steps.map(stepBlock)], [...first.map(({ key }) => ({ from: 'start', to: key, inCircle: false })), ...picture.main.links])
  const failure = picture.failure && laneBlock(picture.failure)
  main.place(MARGIN, MARGIN)
  failure?.place(MARGIN + main.width + FAILURE_GAP, MARGIN)

  const order = picture.steps.map(({ key }) => steps.get(key)!)
  return {
    width: 2 * MARGIN + main.width + (failure ? FAILURE_GAP + failure.width : 0),
    height: 2 * MARGIN + Math.max(main.height, failure?.height ?? 0),
    start, steps: order, lanes, lines,
  }
}

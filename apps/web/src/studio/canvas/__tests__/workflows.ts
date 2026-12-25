/** Workflows for the tests of the picture: made-up ones of any size, with every kind of step inside others. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { lookAt } from '@nexgile/agent-spec/files'
import { STEP_KINDS } from '@nexgile/agent-spec/schema'
import { pictureOf, type Fields, type Picture } from '../picture.ts'

export const FILE = 'workflows/w.yaml'

/** The same numbers for the same seed. */
export function randomFrom(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state)
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296
  }
}

const WORDS = ['Check', 'the', 'invoice', 'of', 'a customer', 'Rechnungsprüfungsverfahrensanweisung', 'مراجعة', 'الفاتورة', '確認する', '🧾', 'and', 'write', 'to', 'WAREHOUSE', 'iii']

/** A workflow with exactly `count` steps, those inside others counted too. */
export function madeUpWorkflow(count: number, seed = 1, options: { branching?: boolean } = {}): Fields {
  const random = randomFrom(seed)
  const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!
  let left = count
  let id = 0
  const title = () => Array.from({ length: 1 + Math.floor(random() * 8) }, () => pick(WORDS)).join(' ')
  const list = (most: number, depth: number): Fields[] => {
    const steps: Fields[] = []
    while (left > 0 && steps.length < most) steps.push(step(depth, steps))
    return steps
  }
  const step = (depth: number, before: Fields[]): Fields => {
    left--
    const own = `s${++id}`
    const canHold = depth < 3 && left > 3
    const kind = pick(STEP_KINDS.filter((name) => name !== 'end' && (canHold || !['choose', 'parallel', 'each', 'repeat'].includes(name))))
    const value: Record<string, unknown> = { id: own, title: title(), kind }
    if (options.branching !== false && before.length > 1 && random() < 0.4) {
      value.after = [...new Set(Array.from({ length: Math.floor(random() * 4) }, () => (pick(before) as { id: string }).id))]
    }
    if (random() < 0.2) value.when = '${input.amount} > 5'
    const inner = () => list(1 + Math.floor(random() * 4), depth + 1)
    if (kind === 'choose' || kind === 'parallel') {
      value.branches = Array.from({ length: 1 + Math.floor(random() * 5) }, (_, index) => ({ id: `b${index}`, title: title(), when: '${input.amount} > 5', steps: inner() }))
      if (kind === 'choose' && random() < 0.7) value.otherwise = { steps: inner() }
    }
    if (kind === 'each' || kind === 'repeat') value.steps = inner()
    if (canHold && random() < 0.15) value.on_failure = { steps: inner(), then: 'stop' }
    return value
  }
  return { id: 'w', title: 'Made up', steps: list(count, 0) }
}

export const picture = (content: unknown): Picture => pictureOf(FILE, content)
export const steps = (...list: Fields[]): Picture => picture({ id: 'w', title: 'W', steps: list })

/** A workflow of the examples of the package format. */
export function example(name: 'refund' | 'everything'): Picture {
  const path = `workflows/${name}.yaml`
  const folder = join(import.meta.dirname, '../../../../../../packages/agent-spec/fixtures/v1', name)
  return pictureOf(path, lookAt(new Map([[path, readFileSync(join(folder, path))]]), path)!.value)
}

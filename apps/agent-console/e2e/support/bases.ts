/** Knowledge bases for the browser tests (#1996), each test with one of its own. */
import type { BrowserContext } from '@playwright/test'
import type { Bench } from './bench.ts'

/** Its bases are searched by words. `papyrus` has a model for the meaning, `parchment` is empty, and `vellum` is full of them. */
export const BASE_AREA = 'scriptorium'

export interface GivenText {
  key: string
  title: string
  text: string
  changedOn?: string
  madeOn?: string
  address?: string
  readers?: string[]
  fields?: Record<string, string[]>
}

export interface GivenBase {
  area?: string
  title?: string
  about?: string
  owner?: string
  editors?: string[]
  searchers?: string[]
  agents?: string[]
  /** All bases with one of them can be searched as one (KNW-8), and these questions help to choose it. */
  labels?: string[]
  examples?: string[]
  /** Packages whose workflows bring documents. */
  writers?: string[]
  needsApproval?: boolean
  /** Each is a version of its own. */
  changes?: GivenText[][]
}

export const rule = (key: string, percent = 20): GivenText => ({ key, title: `Rule for ${key}`, text: `# ${key}\n\nAn order that comes late is refunded with ${percent} percent of its price.` })

/** Makes one, and gives its technical name. */
export async function madeBase(bench: Bench, { area = BASE_AREA, changes = [], searchers = ['support'], ...more }: GivenBase = {}): Promise<string> {
  const id = `rules-r${crypto.randomUUID().slice(0, 8)}`
  await bench.tell('base', { area, id, changes, searchers, ...more })
  return id
}

/** Somebody who is signed in hands in a file, as a program would, and waits until it is read. */
export async function handIn(bench: Bench, context: BrowserContext, base: string, file: string, data: string, area = BASE_AREA): Promise<void> {
  const answer = await context.request.put(`${bench.address}/api/v1/areas/${area}/knowledge-bases/${base}/documents?${new URLSearchParams({ name: file, file, wait: '15' })}`, {
    headers: { origin: new URL(bench.address).origin, 'content-type': 'application/octet-stream' },
    data: Buffer.from(data),
  })
  if (!answer.ok()) throw new Error(`${file}: ${answer.status()} ${await answer.text()}`)
}

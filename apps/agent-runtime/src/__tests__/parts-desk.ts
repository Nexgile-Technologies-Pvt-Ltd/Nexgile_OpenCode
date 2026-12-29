/**
 * The example "parts-offer" (FLW-7) for the browser tests, in areas of its own: an agent plans how it works out an offer, and workers look the parts up side
 * by side. Its model and the system of the warehouse are made up and answer over HTTP. The model does what the request says: "40 parts, 5 for a worker". A test
 * says which shares wait until it lets them go.
 */
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { SaidPlan } from '@nexgile/agent-spec/plans'
import type { ModelRequest } from '@nexgile/agent-runtime/contracts'
import { type MadeUpPlans, planReply } from '@nexgile/agent-runtime/testing'
import type { Program } from '../program.ts'
import { addPerson } from './callers.ts'
import { type Heard, HelpdeskWorld, type Says } from './helpdesk.ts'
import { installedRelease } from './installed-release.ts'

const OFFER = resolve(import.meta.dir, '../../../../packages/agent-spec/fixtures/v1/parts-offer')
/** In `parts-large` a plan can have two hundred workers, and nobody looks at it first. */
export const PARTS_AREAS = ['parts-one', 'parts-two', 'parts-three', 'parts-large']
/** Each with what a million tokens cost, in and out. */
const MODELS = { main: ['3.00', '15.00'], small: ['0.25', '1.25'] } as const

export const partsFiles = (): Map<string, Uint8Array> => new Map([...new Bun.Glob('**/*').scanSync(OFFER)].map((file) => [file.replaceAll('\\', '/'), new Uint8Array(readFileSync(join(OFFER, file)))]))
function filesFor(area: string): Map<string, Uint8Array> {
  const files = partsFiles()
  if (area !== 'parts-large') return files
  const path = 'workflows/offer.yaml'
  const larger = new TextDecoder().decode(files.get(path)).replace(/^ {4}approval: .*\n/m, '').replace('at_once: 8', 'at_once: 50').replace('max: 40', 'max: 200').replace('amount: "2.00"', 'amount: "20.00"')
  return files.set(path, new TextEncoder().encode(larger))
}

export const priceOf = (number: string): string => `${Number(number.slice(2))}.50`
/** What a test holds back: the workers whose share has one of these texts, and by the number of the request. */
type Held = Map<string, readonly string[]>

interface Wanted { number: string; parts: string[]; size: number }
/** "R-17: 40 parts, 5 for a worker". Such a part has a number from P-1 on. */
export function wantedIn(text: string): Wanted {
  const [, number = 'R-0', count = '3', size = '1'] = /(R-[\w-]+): (\d+) parts, (\d+) for a worker/.exec(text) ?? []
  return { number, parts: Array.from({ length: Number(count) }, (_, at) => `P-${at + 1}`), size: Number(size) }
}
const sharesOf = ({ parts, size }: Wanted): string[] => Array.from({ length: Math.ceil(parts.length / size) }, (_, at) => parts.slice(at * size, (at + 1) * size)).map((some) => (some.length === 1 ? some[0]! : `${some[0]} to ${some.at(-1)}`))
export const partsIn = (share: string): string[] => {
  const [, from, to] = /^P-(\d+)(?: to P-(\d+))?/.exec(share) ?? []
  return from === undefined ? [] : Array.from({ length: Number(to ?? from) - Number(from) + 1 }, (_, at) => `P-${Number(from) + at}`)
}

/** The same out of a request to a model. */
export const wantedOf = (request: ModelRequest): Wanted => wantedIn(request.messages.map((one) => ('text' in one ? one.text : '')).join('\n'))

/** What the model says to a request like this. `waits`: until the test lets a worker with this share go. */
export const partsModel = (waits: (number: string, share: string) => Promise<void>): MadeUpPlans => {
  const wanted = wantedOf
  return {
    plan: ({ request, told }): SaidPlan => {
      const all = wanted(request)
      return {
        why: told.length > 0 ? `A person wants it otherwise: ${told.at(-1)}` : `The prices of the ${all.parts.length} parts can be read side by side.`,
        jobs: [
          { id: 'prices', title: `Prices of ${all.parts.length} parts`, what: 'Read the price of each of these parts.', parts: sharesOf(all), tools: ['get-part'] },
          { id: 'days', title: 'Delivery days of the first part', what: `Read how many pieces of ${all.parts[0]} are there, and in how many days it can be sent.`, tools: ['get-stock'] },
          { id: 'discount', title: 'Rules for the discount', what: 'Say whether the customer gets a discount, from the prices.', needs: ['prices'], tools: [] },
        ],
      }
    },
    look: ({ came, told }): SaidPlan => {
      const packing = told.find((words) => /packing/i.test(words))
      if (packing && !came.some(({ id }) => id === 'packing')) {
        const open = came.some(({ id, state }) => id === 'discount' && state !== 'done')
        return {
          why: `A person has said: ${packing}`, enough: false,
          jobs: [
            { id: 'packing', title: 'Packing', what: 'Say how the parts are packed.', tools: [] },
            ...(open ? [{ id: 'discount', title: 'Rules for the discount', what: 'Say whether the customer gets a discount.', tools: [] }] : []),
          ],
        }
      }
      const missing = came.flatMap(({ title, workers }) => workers.flatMap(({ part, state }) => (state === 'done' ? [] : [`${title}${part ? `, ${part}` : ''}: nobody could find it out.`])))
      return { why: missing.length === 0 ? 'Everything is there.' : 'The rest is there, and nobody could find out more.', enough: true, jobs: [], missing }
    },
    job: async ({ request, share, job, place }) => {
      const { number } = wanted(request)
      await waits(number, share || job)
      if (share === '') return { result: job.startsWith('Rules for the discount') ? 'No discount: the customer has none agreed.' : job.startsWith('Packing') ? 'One box of cardboard for each ten parts.' : '40 pieces are there, so it is sent in 1 day.' }
      const parts = partsIn(share)
      if (place === 0) return { calls: parts.map((part) => ({ name: 'get-part', input: { number: part } })) }
      return { result: parts.map((part) => `${part}: ${priceOf(part)} EUR`).join('\n') }
    },
    whole: ({ request, results }) => {
      const found = results.flatMap(({ result }) => [...result.matchAll(/^(P-\d+): ([\d.]+) EUR$/gm)].map(([, number, price]) => ({ number: number!, pieces: 2, price: price!, days: 1 })))
      const { parts } = wanted(request)
      return { lines: found, ...(found.length < parts.length && { note: `${parts.length - found.length} parts have no price yet.` }) }
    },
  }
}

/** What stands in the settings of an area about the two models of the package. */
export const modelsOfParts = (connection: string): string =>
  `{ ${Object.entries(MODELS).map(([name, [input, output]]) => `${name}: { connection: ${connection}, model: ${name}, prices: { input: "${input}", output: "${output}" } }`).join(', ')} }`

export class PartsDesk {
  private readonly areas = new Set<string>()
  private readonly held: Held = new Map()
  readonly world = new HelpdeskWorld()
  /** The system of the warehouse. */
  private readonly stock = Bun.serve({
    port: 0, hostname: '127.0.0.1', idleTimeout: 0,
    fetch: (request) => {
      const [, kind, number = ''] = new URL(request.url).pathname.split('/')
      if (!/^P-\d+$/.test(number)) return Response.json({ error: 'not_found' }, { status: 404 })
      return kind === 'parts' ? Response.json({ number, name: `Part ${number.slice(2)}`, price: priceOf(number) }) : kind === 'stock' ? Response.json({ number, pieces: 40 }) : Response.json({ error: 'not_found' }, { status: 404 })
    },
  })

  constructor() {
    this.world.versionOf = (model) => model
    const plans = partsModel(async (number, share) => {
      while (this.held.get(number)?.some((one) => share.startsWith(one))) await Bun.sleep(40)
    })
    this.world.script = sayingOf(plans)
  }

  /** What stands in the settings about the models of such an area. */
  readonly models = modelsOfParts('parts-desk')
  get connection(): string {
    return `    parts-desk: { kind: openai-compatible, address: '${this.world.origin}/v1', key: none }\n`
  }
  systems(area: string): string {
    return PARTS_AREAS.includes(area) ? `      stock: { kind: http, settings: { url: '${this.stock.url.origin}', sign_in: none } }\n` : ''
  }

  /** The workers with these shares of a request wait from now on. An empty list lets all of them go. */
  hold(number: string, shares: readonly string[]): void {
    this.held.set(number, shares)
  }

  /** Installs it in an area, once. */
  async openIn(program: Program, area: string): Promise<void> {
    if (this.areas.has(area)) return
    this.areas.add(area)
    await offerIn(program, filesFor(area), area)
  }

  async stop(): Promise<void> {
    this.held.clear()
    await Promise.all([this.world.stop(), this.stock.stop(true)])
  }
}

/** Installs and activates the package, and gives its agent the system of the warehouse. */
export async function offerIn(program: Program, files: Map<string, Uint8Array>, areaId = 'finance'): Promise<string> {
  const actor = { kind: 'person', id: 'test' } as const
  const releaseId = await installedRelease(program, { files, models: Object.fromEntries(Object.keys(MODELS).map((name) => [name, name])) }, areaId)
  const result = await program.runtime.releases.activate({ areaId, releaseId, actor, reason: 'For a test' })
  if (result.kind === 'refused') throw new Error(result.message)
  const sponsor = await addPerson(program, 'Sponsor', { [areaId]: ['builder'] })
  const until = new Date(program.runtime.clock.now().getTime() + 30 * 86_400_000).toISOString().slice(0, 10)
  const given = await program.runtime.identities.put(areaId, { kind: 'agent', package: 'parts-offer', id: 'offer-writer', sponsor: sponsor.id, until, connections: { stock: 'stock' } }, actor)
  if (given.kind === 'refused') throw new Error(given.message)
  return releaseId
}

/** A model that answers over HTTP, for a `HelpdeskWorld`. What it has no answer for is refused. */
export const sayingOf = (plans: MadeUpPlans): HelpdeskWorld['script'] => async (heard) => saysOf(await planReply(requestOf(heard), plans))

/** As the model of the package gets it, from what came over HTTP. */
const requestOf = ({ asked, told, turns }: Heard): ModelRequest =>
  ({ instructions: told, messages: [...asked.map((text) => ({ role: 'user', text })), ...Array.from({ length: turns }, () => ({ role: 'assistant', text: '' }))] }) as unknown as ModelRequest
function saysOf(said: Awaited<ReturnType<typeof planReply>>): Says {
  if (typeof said === 'string') return said
  if (said && 'calls' in said) return { tools: said.calls!.map(({ name, input }) => ({ tool: name, input })) }
  return { status: 400 }
}

/**
 * What a browser does for one call, whoever runs it (`WebBrowser`). It begins anew each time and does all steps from the first one on, so a call
 * that is made again does the same, and nothing of one case is in the browser of another.
 */
import { WEB_STEPS } from '@nexgile/agent-spec/schema'
import { z } from 'zod'
import { type CameAlong, type FoundDocument, type Json, placeOfFile, type ToolCall, type ToolOutcome } from '../../contracts/index.ts'
import type { DataSchema } from '@nexgile/agent-spec/schema'
import { pageAddress, PageFailure } from '../../web-pages/index.ts'
import { CallFailure } from '../failure.ts'
import { fitted } from '../output.ts'
import { callFailureOf } from './page.ts'
import { UNKNOWN } from './search.ts'
import type { AllowedSites } from './sites.ts'

const words = z.string().max(2_000)
const StepSchema = z.object({ do: z.enum(WEB_STEPS), on: words.nullish(), with: words.nullish() })
/** `on`: what stands on the page. `with`: an address, a text or an entry of a list. */
export type BrowserStep = { do: 'open'; with: string } | { do: 'click' | 'enter'; on: string } | { do: 'fill' | 'choose'; on: string; with: string }

export interface BrowseAsked {
  address: string
  steps: readonly BrowserStep[]
  allowed: AllowedSites
  /** Only on these it may send what somebody filled in. */
  forms: readonly string[]
  inside: readonly string[]
  language: string | null
  /** For whom: the box of one run is not that of another. */
  of: Pick<ToolCall, 'areaId' | 'connection' | 'from'>
  withPictures: boolean
  /** Until nobody waits for the answer any more. */
  withinMs: number
}
export interface Control { kind: string; name: string; value?: string }
export interface Browsed {
  address: string
  title: string
  text: string
  controls: Control[]
  /** Why it did not do all steps. Null: it did. */
  stopped: string | null
  /** PNG, one after each step. Step 0 is the page with which it began. */
  pictures: Array<{ step: number; bytes: Uint8Array }>
  /** The hosts that the pages asked for and did not get. */
  refused: string[]
  notes: string[]
}
export interface WebBrowser {
  /** Rejects with a `CallFailure` when no browser could work. */
  browse(asked: BrowseAsked, signal: AbortSignal): Promise<Browsed>
}

const NEEDS = { open: ['with'], click: ['on'], fill: ['on', 'with'], choose: ['on', 'with'], enter: ['on'] } as const
const MISSING = { on: 'does not say on what ("on")', with: 'does not say with what ("with")' } as const

function stepsOf(given: Json | undefined): BrowserStep[] {
  const read = z.array(StepSchema).safeParse(given ?? [])
  if (!read.success) throw new CallFailure('refused', 'bad_input', `The steps of the browser cannot be read: step ${Number(read.error.issues[0]!.path[0] ?? 0) + 1} is not right.`)
  return read.data.map((step, at) => {
    // an empty text empties a field
    const missing = NEEDS[step.do].find((name) => (step[name] ?? '') === '' && !(step.do === 'fill' && name === 'with' && step.with === ''))
    if (missing) throw new CallFailure('refused', 'bad_input', `Step ${at + 1} ("${step.do}") ${MISSING[missing]}.`)
    return step as BrowserStep
  })
}

/** Before a browser is started for it. */
function held(address: string, allowed: AllowedSites): string {
  try {
    const at = pageAddress(address)
    if (at.protocol !== 'https:') throw new PageFailure('not_encrypted', `The page on "${at.hostname}" is not encrypted ("http:"), so anybody on the way could change what it says. It was not opened.`)
    if (!allowed.has(at.hostname)) throw new PageFailure('not_allowed', `The site "${at.hostname}" is not on the list of the sites that may be opened.`)
    return at.href
  } catch (error) {
    throw error instanceof PageFailure ? callFailureOf(error) : error
  }
}

const MOST_TEXT = 20_000
const MOST_CONTROLS = 200
const MOST_NAMED = 5

export async function browse(browser: WebBrowser, { address, steps: given, schema, at, system, ...asked }: Omit<BrowseAsked, 'steps' | 'withPictures'> & { steps: Json | undefined; schema: DataSchema | null; at: Date; system: string }, signal: AbortSignal): Promise<ToolOutcome> {
  const steps = stepsOf(given)
  const first = held(address, asked.allowed)
  for (const step of steps) if (step.do === 'open') held(step.with, asked.allowed)
  const withPictures = schema === null || (schema.type === 'object' && Object.hasOwn(schema.properties, 'pictures'))
  const seen = await browser.browse({ ...asked, address: first, steps, withPictures }, signal)
  const title = (seen.title || seen.address).slice(0, 500).toWellFormed()
  const files = seen.pictures.map(({ step, bytes }): CameAlong => ({ name: `${String(step).padStart(2, '0')} ${steps[step - 1]?.do ?? 'opened'}.png`, mediaType: 'image/png', bytes }))
  const others = [...new Set(seen.refused)]
  const output: Json = {
    title, address: seen.address, text: seen.text.slice(0, MOST_TEXT).toWellFormed(),
    controls: seen.controls.slice(0, MOST_CONTROLS).map(({ kind, name, value }) => ({ kind, name, ...(value !== undefined && { value }) })),
    ...(seen.stopped !== null && { stopped: seen.stopped }), ...(withPictures && { pictures: files.map((_, i) => placeOfFile(i)) }),
  }
  return {
    kind: 'done', output: fitted(schema, output, system), at: at.toISOString(), version: null, more: seen.text.length > MOST_TEXT || seen.controls.length > MOST_CONTROLS,
    documents: [{ page: seen.address, title, address: seen.address, version: UNKNOWN, changedAt: null, why: null, parts: [] } satisfies FoundDocument], ...(files.length > 0 && { files }),
    notes: [
      ...seen.notes, ...(seen.stopped === null ? [] : [`The browser stopped: ${seen.stopped}`]),
      ...(others.length > 0 ? [`The page asked for something on ${others.slice(0, MOST_NAMED).map((host) => `"${host}"`).join(', ')}${others.length > MOST_NAMED ? ` and ${others.length - MOST_NAMED} more` : ''}. ${others.length === 1 ? 'This site is' : 'These sites are'} not on the list, so nothing was asked there.`] : []),
    ],
  }
}

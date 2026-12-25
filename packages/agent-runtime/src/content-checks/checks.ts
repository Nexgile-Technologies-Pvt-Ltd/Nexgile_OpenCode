/**
 * The content checks of the Runtime (SHP-3), behind the interface `ContentChecks` of `../contracts/content.ts`: one call for
 * each of the four places where a value is looked at, and one that puts hidden values back into the input of an action.
 *
 * The same call with the same value gives the same answer, so it may stand in a step that is run again.
 */

import {
  CONTENT_GAPS,
  CONTENT_KINDS,
  CONTENT_MARKS,
  type Checked,
  type ContentAnswer,
  type ContentChecks,
  type ContentFinding,
  type ContentGapKind,
  type ContentKind,
  type ContentMarkKind,
  type ContentPlace,
  type ContentRequest,
  type Json,
  type RevealedValue,
} from '../contracts/index.ts'
import { cardInNumber, findInReading, sameValueKey } from './find.ts'
import type { CaseRef, HiddenValues, ValueToHide } from './hidden-values.ts'
import { OUTSIDE_PLACES, PATHS_MAX, type ContentHit } from './kinds.ts'
import { orderSigns } from './orders.ts'
import type { OutsideCheck, OutsideCheckAnswer } from './outside-checks.ts'
import type { ContentPolicy } from './policy.ts'
import { readingOf } from './reading.ts'
import { signsIn, withoutForeignSigns } from './signs.ts'

export interface ContentChecksOptions {
  values: HiddenValues
  policyOf(areaId: string): Promise<ContentPolicy> | ContentPolicy
  outside?: readonly OutsideCheck[]
}

/** Deeper than any form or answer of a system; a value that goes deeper is refused, not passed over. */
const DEPTH_MAX = 200
const REVEALED_KINDS: readonly ContentKind[] = CONTENT_KINDS.filter((kind) => kind !== 'secret')

/** One text of a value, with what was found in it. */
interface Piece {
  path: string
  text: string
  hits: ContentHit[]
  /** A number that a system gave as a number. */
  number?: true
}

/** Counts with their first places. */
class Places<K extends string> {
  private readonly of = new Map<string, { kind: K; by?: string; count: number; paths: string[] }>()

  add(kind: K, path: string, count = 1, by?: string): void {
    const id = `${kind} ${by ?? ''}`
    let entry = this.of.get(id)
    if (!entry) this.of.set(id, (entry = { kind, ...(by === undefined ? {} : { by }), count: 0, paths: [] }))
    entry.count += count
    if (entry.paths.length < PATHS_MAX && !entry.paths.includes(path)) entry.paths.push(path)
  }

  list(order: readonly K[]): Array<{ kind: K; by?: string; count: number; paths: string[] }> {
    return [...this.of.values()].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind))
  }
}

const pointer = (path: string, part: string | number) => `${path}/${String(part).replaceAll('~', '~0').replaceAll('/', '~1')}`

/** The text with other words in the places of the hits. */
function replaceAt(text: string, places: ReadonlyArray<{ start: number; end: number }>, by: (index: number) => string): string {
  if (places.length === 0) return text
  let out = ''
  let at = 0
  places.forEach((place, i) => {
    out += text.slice(at, place.start) + by(i)
    at = place.end
  })
  return out + text.slice(at)
}

export function createContentChecks({ values, policyOf, outside = [] }: ContentChecksOptions): ContentChecks {
  async function check<T extends Json>(request: ContentRequest<T>, signal?: AbortSignal): Promise<ContentAnswer<T>> {
    signal?.throwIfAborted()
    const { areaId, caseId, place, value } = request
    const policy = await policyOf(areaId)
    const rules = policy.places[place]
    const allowed = new Set(request.allowed)
    const goesThrough = (kind: ContentKind) => rules[kind] === 'let_through' || (rules[kind] === 'ask' && allowed.has(kind))

    const found = new Places<ContentKind>()
    const marks = new Places<ContentMarkKind>()
    const gaps = new Places<ContentGapKind>()
    const pieces: Piece[] = []

    /** What somebody outside wrote is looked at for hidden orders, once, when it comes in. Later it stands among our own words, which speak to a model too. */
    const comesIn = (written: string, path: string): string => {
      const { text, count } = withoutForeignSigns(written)
      if (count > 0) marks.add('foreign_sign', path, count)
      const signs = orderSigns(text, readingOf(text))
      if (signs.orders > 0) marks.add('speaks_to_model', path, signs.orders)
      if (signs.unseen > 0) marks.add('unseen_text', path, signs.unseen)
      if (signs.coded > 0) marks.add('coded_part', path, signs.coded)
      if (signs.pictures > 0) gaps.add('picture', path, signs.pictures)
      if (signs.invisible.length === 0) return text
      marks.add('invisible_characters', path, signs.invisible.length)
      // a person never saw them, so nothing is lost when a model does not either
      return replaceAt(text, signs.invisible.map(([start, end]) => ({ start, end })), () => '')
    }
    const take = (written: string, path: string, number?: true) => {
      const text = OUTSIDE_PLACES.has(place) ? comesIn(written, path) : written
      const all = findInReading(text, readingOf(text))
      const hits = all.filter((hit) => !goesThrough(hit.kind))
      for (const hit of hits) found.add(hit.kind, path)
      pieces.push({ path, text, hits, ...(number ? { number } : {}) })
      return all.length === 0
    }

    let tooDeep = false
    const walk = (node: Json, path: string, depth: number): void => {
      if (typeof node === 'string') return void take(node, path)
      if (typeof node === 'number') {
        const card = cardInNumber(node)
        if (card !== null) take(card, path, true)
        return
      }
      if (node === null || typeof node === 'boolean') return
      if (depth >= DEPTH_MAX) {
        tooDeep = true
        gaps.add('too_deep', path)
        return
      }
      if (Array.isArray(node)) return node.forEach((item, i) => walk(item, pointer(path, i), depth + 1))
      if (isPicture(node)) gaps.add('picture', path)
      for (const [key, item] of Object.entries(node)) {
        // a name of a field that holds a value itself must not stand in a path, which the record keeps
        const clean = take(key, path)
        walk(item, pointer(path, clean ? key.slice(0, 80) : '*'), depth + 1)
      }
    }
    walk(value, '', 0)
    for (const { kind, by } of request.marks ?? []) marks.add(kind, '', 1, by)

    const hide = async () => {
      const wanted = pieces.flatMap(({ hits }) => hits.map((hit): ValueToHide => ({ kind: hit.kind, key: sameValueKey(hit), value: hit.value })))
      const signs = await values.signsFor({ areaId, caseId }, wanted)
      let next = 0
      return pieces.map(({ text, hits }) => {
        const first = next
        next += hits.length
        return replaceAt(text, hits, (i) => signs[first + i]!)
      })
    }
    let texts = await hide()

    let refusedBy: ContentAnswer['refusedBy']
    let outsideRefuses = false
    let outsideRaises = false
    for (const other of outside) {
      if (!other.places.has(place) || texts.length === 0) continue
      const answer = await ask(other, { areaId, place, texts, signal })
      if (answer === null) {
        gaps.add('outside_check_failed', '', 1, other.name)
        if (policy.outsideCheckFails === 'refuse') outsideRefuses = true
        if (policy.outsideCheckFails === 'approval') outsideRaises = true
        continue
      }
      if (answer.refuse) refusedBy ??= { name: other.name, reason: answer.refuse.reason }
      for (const mark of answer.marks ?? []) marks.add(mark.kind, pieces[mark.text]?.path ?? '', 1, other.name)
      const more = (answer.values ?? []).filter((v) => !goesThrough(v.kind))
      if (more.length > 0) texts = await hideMore(values, { areaId, caseId }, texts, more, (v) => found.add(v.kind, pieces[v.text]!.path))
    }

    const findings = found.list(CONTENT_KINDS).map(({ kind, count, paths }): ContentFinding => ({ kind, rule: rules[kind], count, paths }))
    const marked = marks.list(CONTENT_MARKS)
    const refused = tooDeep || outsideRefuses || refusedBy !== undefined || findings.some((f) => f.rule === 'refuse')
    return {
      verdict: refused ? 'refuse' : findings.some((f) => f.rule === 'ask') ? 'ask' : 'pass',
      value: rebuild(value, pieces, texts) as Checked<T>,
      found: findings,
      marks: marked,
      raisesApproval: outsideRaises || marked.some((mark) => policy.marks[mark.kind] === 'approval'),
      gaps: gaps.list(CONTENT_GAPS),
      ...(refusedBy ? { refusedBy } : {}),
    }
  }

  async function reveal<T extends Json>({ areaId, caseId, value, kinds = REVEALED_KINDS }: CaseRef & { value: T; kinds?: readonly ContentKind[] }): Promise<RevealedValue<T>> {
    const wanted = new Set<string>()
    eachText(value, '', (text) => {
      for (const { sign } of signsIn(text)) wanted.add(sign)
    })
    const known = wanted.size === 0 ? new Map<string, string>() : await values.valuesOf({ areaId, caseId }, [...wanted])
    const revealed: RevealedValue['revealed'] = []
    const unknown: RevealedValue['unknown'] = []
    const out = mapTexts(value, '', (text, path) => {
      const signs = signsIn(text)
      return replaceAt(text, signs, (i) => {
        const { sign, kind } = signs[i]!
        const real = kinds.includes(kind) ? known.get(sign) : undefined
        ;(real === undefined ? unknown : revealed).push({ path, sign })
        return real ?? sign
      })
    })
    return { value: out as Checked<T>, revealed, unknown }
  }

  return { check, reveal }
}

/** A part of a message that is a picture, in the shapes of the model vendors and of a file. */
function isPicture(node: { [key: string]: Json }): boolean {
  const type = node.type ?? node.mimeType ?? node.mime_type ?? node.contentType
  return typeof type === 'string' && /^(?:image|input_image|image_url)$|^image\//i.test(type)
}

/** The answer of an outside check, or null when it failed or took too long. */
async function ask(other: OutsideCheck, request: { areaId: string; place: ContentPlace; texts: readonly string[]; signal: AbortSignal | undefined }): Promise<OutsideCheckAnswer | null> {
  // it may have been stopped before this line: then no event comes any more
  request.signal?.throwIfAborted()
  const over = new AbortController()
  const stop = () => over.abort(new Error('stopped'))
  const timer = setTimeout(stop, other.timeoutMs)
  request.signal?.addEventListener('abort', stop, { once: true })
  try {
    // a check that does not listen to the signal must not hold the run
    const stopped = new Promise<never>((_, reject) => over.signal.addEventListener('abort', () => reject(over.signal.reason), { once: true }))
    return await Promise.race([other.check({ ...request, signal: over.signal }), stopped])
  } catch {
    request.signal?.throwIfAborted()
    return null
  } finally {
    clearTimeout(timer)
    request.signal?.removeEventListener('abort', stop)
  }
}

/** Hides what an outside check found. A place that is not in the text, or lies over one of our signs, is moved out to the whole sign. */
async function hideMore(
  values: HiddenValues,
  ref: CaseRef,
  texts: readonly string[],
  more: ReadonlyArray<{ kind: ContentKind; text: number; start: number; end: number }>,
  hidden: (value: { kind: ContentKind; text: number }) => void,
): Promise<string[]> {
  const out = [...texts]
  for (const [index, text] of texts.entries()) {
    const signs = signsIn(text)
    const places = more
      .filter((v) => v.text === index && Number.isInteger(v.start) && Number.isInteger(v.end) && v.start >= 0 && v.end <= text.length && v.start < v.end)
      .filter((v) => !signs.some((s) => v.start < s.end && s.start < v.end))
      .sort((a, b) => a.start - b.start)
      .filter((v, i, all) => i === 0 || v.start >= all[i - 1]!.end)
    if (places.length === 0) continue
    const names = await values.signsFor(ref, places.map((v) => ({ kind: v.kind, key: sameValueKey({ kind: v.kind, value: text.slice(v.start, v.end) }), value: text.slice(v.start, v.end) })))
    out[index] = replaceAt(text, places, (i) => names[i]!)
    places.forEach(hidden)
  }
  return out
}

/** The value again, with the texts that were looked at in their order. */
function rebuild(value: Json, pieces: readonly Piece[], texts: readonly string[]): Json {
  let next = 0
  const build = (node: Json, depth: number): Json => {
    if (typeof node === 'string') return texts[next++]!
    if (typeof node === 'number') {
      if (cardInNumber(node) === null) return node
      const index = next++
      // a card that the area lets through stays a number
      return pieces[index]!.hits.length > 0 ? texts[index]! : node
    }
    if (node === null || typeof node === 'boolean') return node
    if (depth >= DEPTH_MAX) return null
    if (Array.isArray(node)) return node.map((item) => build(item, depth + 1))
    const out: { [key: string]: Json } = {}
    for (const item of Object.values(node)) {
      const key = texts[next++]!
      setOwn(out, freeKey(out, key), build(item, depth + 1))
    }
    return out
  }
  return build(value, 0)
}

/** `__proto__` as a field of an answer is a field, not the prototype. */
function setOwn(target: { [key: string]: Json }, key: string, value: Json): void {
  Object.defineProperty(target, key, { value, enumerable: true, configurable: true, writable: true })
}

/** Two spellings of one value as the names of two fields get the same sign: the second one gets a number, so that none is lost. */
function freeKey(target: object, key: string): string {
  if (!Object.hasOwn(target, key)) return key
  let n = 2
  while (Object.hasOwn(target, `${key} (${n})`)) n++
  return `${key} (${n})`
}

function eachText(node: Json, path: string, visit: (text: string, path: string) => void): void {
  mapTexts(node, path, (text, at) => {
    visit(text, at)
    return text
  })
}

/** The value with every text and every name of a field changed by `change`. */
function mapTexts(node: Json, path: string, change: (text: string, path: string) => string, depth = 0): Json {
  if (typeof node === 'string') return change(node, path)
  if (typeof node !== 'object' || node === null) return node
  if (depth >= DEPTH_MAX) throw new RangeError('the value has too many levels')
  if (Array.isArray(node)) return node.map((item, i) => mapTexts(item, pointer(path, i), change, depth + 1))
  const out: { [key: string]: Json } = {}
  for (const [key, item] of Object.entries(node)) setOwn(out, freeKey(out, change(key, path)), mapTexts(item, pointer(path, key), change, depth + 1))
  return out
}

/**
 * What an area hides stands in the steps of a run as a sign, such as `[iban 1 kfzqt]` (docs/agents/content-checks.md). A condition and a rule
 * are code of the package, and code has to decide about the value and not about its sign. What comes out of them has the sign again.
 */
import type { ExprType } from '@nexgile/agent-spec/expr'
import { openedIn } from '../content-checks/opened.ts'
import { signsIn } from '../content-checks/signs.ts'
import { type ContentChecks, type ContentKind, type ContentOpened, type Json, KINDS_FOR_WORK, type RunScope } from '../contracts/index.ts'
import { foundAgain } from './found-again.ts'

const looked = new WeakMap<object, boolean>()

/** Each value is looked through once: a loop asks about the same long list at every item. */
export function holdsSigns(value: unknown): boolean {
  if (typeof value === 'string') return signsIn(value).length > 0
  if (typeof value !== 'object' || value === null) return false
  let holds = looked.get(value)
  if (holds === undefined) looked.set(value, (holds = signsIn(JSON.stringify(value)).length > 0))
  return holds
}

export interface Known<T extends Json> {
  /** With the true values. A key or a token is still its sign. */
  value: T
  /** Whether something that the area hides stands in a text. Left out: it hides nothing here. */
  hides?: (text: string) => boolean
  /**
   * Something that was made with them, with the signs in their place. A number becomes the sign too. `names`: also in the names of fields, for
   * something whose names are not those of the package, such as what stood in an opened text.
   */
  hide<Made extends Json>(made: Made, names?: 'names too'): Made
  /** The same without what a step has opened: of that, the package says by its types where it stands (`signOpened`). A count of 3 is no opened 3. */
  hideOthers<Made extends Json>(made: Made, names?: 'names too'): Made
}

/**
 * Call it in a durable step. Whatever comes out of the step goes through `hide`, unless it cannot hold a value, such as yes or no. `forWork`: for a step
 * of the workflow, which gets what another step has opened too. What an agent does with a skill or a program gets its sign.
 */
export async function knownValues<T extends Json>(content: Pick<ContentChecks, 'reveal'>, { areaId, caseId }: Pick<RunScope, 'areaId' | 'caseId'>, value: T, forWork?: 'for work'): Promise<Known<T>> {
  const signs = [...new Set(signsIn(JSON.stringify(value)).map(({ sign }) => sign))]
  if (signs.length === 0) return { value, hide: made => made, hideOthers: made => made }
  const kinds: { kinds?: readonly ContentKind[] } = forWork ? { kinds: KINDS_FOR_WORK } : {}
  const [known, ...is] = (await content.reveal({ areaId, caseId, value: [value, ...signs], ...kinds })).value as [T, ...Array<string | number | boolean>]
  // a key or a token is its own sign here, and yes and no stand everywhere
  const all = signs.flatMap((sign, index) => (typeof is[index] === 'boolean' ? [] : [{ sign, value: String(is[index]) }]))
  const [hidden, others] = [hiding(all), hiding(all.filter(({ sign }) => openedIn(sign).length === 0))]
  return { value: known, hides: hidden.isIn, hide: hidden.hide, hideOthers: others.hide }
}

function hiding(signs: ReadonlyArray<{ sign: string; value: string }>) {
  const hidden = foundAgain(signs)
  const numbers = new Map(signs.map(({ sign, value }) => [value, sign]))
  const hide = (made: Json, names?: 'names too'): Json => {
    if (typeof made === 'string') return hidden.signed(made)
    if (typeof made === 'number') return numbers.get(String(made)) ?? made
    if (Array.isArray(made)) return made.map(one => hide(one, names))
    return made !== null && typeof made === 'object' ? Object.fromEntries(Object.entries(made).map(([name, one]) => [names ? hidden.signed(name) : name, hide(one, names)])) : made
  }
  return { isIn: hidden.isIn, hide: <Made extends Json>(made: Made, names?: 'names too'): Made => hide(made, names) as Made }
}

/** What a value is to the run, by its place in what a step gives: opened, and hidden for that, or not. */
export type HowOpened = (path: readonly string[], value: Json) => ContentOpened | null
/** As the types of the package say it. A list on the way has no name in the path. */
export const openedByType = (type: ExprType): HowOpened => path => {
  let at = withoutLists(type)
  for (const name of path) {
    if (at.kind !== 'object' || !Object.hasOwn(at.fields, name)) return null
    at = withoutLists(at.fields[name]!.type)
  }
  return 'isHidden' in at && at.isHidden !== undefined ? at.isHidden : null
}
const withoutLists = (type: ExprType): ExprType => (type.kind === 'list' ? withoutLists(type.of) : type)

/**
 * Keeps what was opened in a value with the hidden values of the case, and gives the value with their signs. Nothing and an empty text stay what they are.
 * `others`: the same value for the places where nothing was opened, when it is another one there.
 */
export async function signOpened(content: Pick<ContentChecks, 'keepOpened'>, { areaId, caseId }: Pick<RunScope, 'areaId' | 'caseId'>, value: Json, how: HowOpened, others: Json = value): Promise<Json> {
  const found: Array<{ value: string | number | boolean; kind: ContentOpened }> = []
  const look = (node: Json, path: readonly string[]): void => {
    if (Array.isArray(node)) return node.forEach(one => look(one, path))
    if (typeof node === 'object' && node !== null) return Object.entries(node).forEach(([name, one]) => look(one, [...path, name]))
    const kind = node === null || node === '' ? null : how(path, node)
    if (kind) found.push({ value: node as string | number | boolean, kind })
  }
  look(value, [])
  if (found.length === 0) return others
  if (!content.keepOpened) throw new Error('Nothing here keeps what a step has opened.')
  const signs = await content.keepOpened({ areaId, caseId, values: found })
  let next = 0
  const build = (node: Json, other: Json | undefined, path: readonly string[]): Json => {
    if (Array.isArray(node)) return node.map((one, index) => build(one, Array.isArray(other) ? other[index] : undefined, path))
    if (typeof node === 'object' && node !== null) {
      const [names, more] = [Object.entries(node), typeof other === 'object' && other !== null && !Array.isArray(other) ? Object.entries(other) : []]
      // a check can have written the name of a field in another way: they stand in the same order
      return Object.fromEntries(names.map(([name, one], index) => [more[index]?.[0] ?? name, build(one, more[index]?.[1], [...path, name])]))
    }
    return node !== null && node !== '' && how(path, node) ? signs[next++]! : (other ?? null)
  }
  return build(value, others, [])
}

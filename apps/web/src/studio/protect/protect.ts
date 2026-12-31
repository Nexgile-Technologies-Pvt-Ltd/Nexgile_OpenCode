/** What the form of a step `protect` works with (STP-1): which keys the package names already, and what "Try it" sends. */
import type { ProtectHere } from '@nexgile/agent-spec/forms'
import { purposeOf } from '@nexgile/agent-spec/protect'
import { keysOfPackage, type AgentPackage, type Json } from '@nexgile/agent-spec/schema'
import type { StudioProtectStep, StudioProtectTry } from '@nexgile/platform-client'

/** These are asked for here, so that the form of the step does not ask for them again. */
export const ASKED_OF_PROTECT: readonly string[] = ['do', 'way', 'key', 'agents_may_read']

export type Fields = Readonly<Record<string, Json | undefined>>
const textIn = (value: Json | undefined): string | null => (typeof value === 'string' && value !== '' ? value : null)
const namesIn = (value: Json | undefined): string[] | undefined => (Array.isArray(value) && value.length > 0 && value.every((one) => typeof one === 'string') ? value : undefined)

/** The keys of the area that other steps use for the same: with this one, each once, in the order of the alphabet. Nobody has to write a name twice. */
export function keysKnown(model: Pick<AgentPackage, 'workflows'>, { do: does, way }: Pick<ProtectHere, 'do' | 'way'>, now: string | null): string[] {
  const fitting = keysOfPackage(model).filter((one) => does !== null && one.purpose === purposeOf(does) && (way === null || one.way === way)).map(({ key }) => key)
  return [...new Set([...fitting, ...(now === null ? [] : [now])])].sort()
}

/** The step as "Try it" needs it. Null: something is still missing, and nobody can try it. */
export function stepToTry(step: Fields, { do: does, way }: Pick<ProtectHere, 'do' | 'way'>): StudioProtectStep | null {
  const key = textIn(step.key)
  if (does === null || way === null || key === null) return null
  const [more_keys, fields, sign_with, signed_by] = [namesIn(step.more_keys), namesIn(step.fields), textIn(step.sign_with), textIn(step.signed_by)]
  const layout = typeof step.layout === 'object' && step.layout !== null && !Array.isArray(step.layout) ? (step.layout as StudioProtectStep['layout']) : undefined
  return { do: does, way, key, ...(more_keys && { more_keys }), ...(fields && { fields }), ...(sign_with && { sign_with }), ...(signed_by && { signed_by }), ...(layout && Object.keys(layout).length > 0 && { layout }) }
}

/** The signature stands around the text and not beside it: then there is one thing to give, and not two. */
export const isInside = (step: Fields, { do: does, way }: Pick<ProtectHere, 'do' | 'way'>): boolean => does === 'check' && way === 'openpgp' && step.signature === undefined && step.fields === undefined

export interface TryDraft {
  /** The text, or an object as JSON when fields of it are signed. Null: the one of the page. */
  text: string | null
  /** A file of the person. Null: the made-up one. */
  file: { name: string; content: string } | null
  boundTo: string | null
  /** What the other side has made. Null: the page makes it. */
  theirs: string | null
  /** The file that the other side has made. */
  theirFile: { name: string; content: string } | null
  isTheirs: boolean
}
export const NEW_DRAFT: TryDraft = { text: null, file: null, boundTo: null, theirs: null, theirFile: null, isTheirs: false }

/** Made up, and in no language: nothing of it is a word of the page. */
export const SAMPLE_TEXT = 'Contract 4711, until 2027-12-31'
export const SAMPLE_FILE = { name: 'contract.txt', content: btoa(`${SAMPLE_TEXT}\n`) }
/** An object that has the fields which are signed: `{"iban":"iban 1","person":{"name":"name 1"}}`. */
export function sampleOf(fields: readonly string[]): string {
  const made: Record<string, unknown> = {}
  for (const field of fields) {
    const names = field.split('.')
    let at = made
    for (const name of names.slice(0, -1)) {
      const inside = Object.hasOwn(at, name) && typeof at[name] === 'object' ? (at[name] as Record<string, unknown>) : {}
      Object.defineProperty(at, name, { value: inside, enumerable: true, configurable: true, writable: true })
      at = inside
    }
    Object.defineProperty(at, names.at(-1)!, { value: `${names.at(-1)} 1`, enumerable: true, configurable: true, writable: true })
  }
  return JSON.stringify(made)
}
/** "contract ${input.number}" with something in the place of what only a run knows: "contract 1". */
export const boundSample = (template: Json | undefined): string | null => (textIn(template) === null ? null : (template as string).replace(/\$\{[^}]*\}/g, '1').trim() || '1')

/** What the first text of a draft is. */
export const textOf = (step: Fields, { text }: Pick<TryDraft, 'text'>, { do: does, fields: inIt }: Pick<ProtectHere, 'do' | 'fields'>): string => {
  if (text !== null) return text
  const fields = namesIn(step.fields)
  // what a step opens has the fields that it says itself, so that a partner sees what theirs has to look like
  if (does === 'decrypt') return !fields && step.output !== undefined && inIt.length > 0 ? sampleOf(inIt.map(({ path }) => path)) : SAMPLE_TEXT
  return fields && (does === 'sign' || does === 'check') ? sampleOf(fields) : SAMPLE_TEXT
}

export function tryOf(step: Fields, here: ProtectHere, draft: TryDraft): StudioProtectTry | null {
  const toTry = stepToTry(step, here)
  if (toTry === null) return null
  const inside = isInside(step, here)
  const isFile = here.isFile === true
  const isTheirs = draft.isTheirs && (here.do === 'decrypt' || here.do === 'check')
  // a signature beside a file is a text, and everything else that comes from a file is one
  const theirs = !isTheirs ? null : isFile && (here.do === 'decrypt' || inside) ? (draft.theirFile?.content ?? '') : (draft.theirs ?? '')
  const file = draft.file ?? SAMPLE_FILE
  // what is in the file of a partner has the name of that file, as in a run
  const name = theirs !== null && here.do === 'decrypt' && draft.theirFile ? nameOfOpened(draft.theirFile.name) : file.name
  return {
    step: toTry, clear: isFile ? file.content : textOf(step, draft, here), file: isFile ? name : null, isInside: inside, theirs,
    boundTo: here.do === 'encrypt' || here.do === 'decrypt' ? (draft.boundTo?.trim() || boundSample(step.bound_to)) : null,
  }
}

/** `contract.txt.pgp`, as the Runtime names it. */
export const nameOfLocked = (name: string, way: ProtectHere['way']): string => `${name}${way === 'openpgp' ? '.pgp' : '.locked'}`
/** `contract.txt` out of `contract.txt.pgp`, as the Runtime names it. */
export const nameOfOpened = (name: string): string => name.replace(/(?<=.)\.(?:pgp|gpg|asc|locked|enc|sig|signed)$/i, '')
/** The beginning of a long text, on one line. What stands around the bytes of OpenPGP says nothing about them. */
export function beginningOf(text: string, most = 18): string {
  const line = text.replace(/-----BEGIN PGP (?:MESSAGE|SIGNATURE|SIGNED MESSAGE)-----\s*(?:Hash:[^\n]*\s*)?/, '').replace(/\s+/g, ' ').trim()
  const letters = [...line]
  return letters.length > most ? `${letters.slice(0, most).join('')}…` : line
}

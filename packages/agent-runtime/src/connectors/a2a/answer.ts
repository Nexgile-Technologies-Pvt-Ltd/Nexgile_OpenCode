/** What an agent of another platform said, as the output of a read or an action. Its texts, its data and its files stand side by side: which of them it uses is its own choice. */
import { signsIn } from '../../content-checks/signs.ts'
import { isObject } from '../mcp/wire.ts'
import { type CameAlong, type Json, type JsonObject, placeOfFile, type ToolCall } from '../../contracts/index.ts'
import type { Message, Part, Task } from './protocol.ts'

/** What it has said, in the order in which a person would read it. */
export type Said = { task: Task } | { message: Message }

/** Results first, then what it says with them. Only when there is neither, its last words of the talk. */
export function partsOf(said: Said): Part[] {
  if ('message' in said) return said.message.parts
  const { artifacts, said: last, history } = said.task
  const results = artifacts.flatMap((one) => one.parts.map((part) => ({ ...part, name: part.name ?? one.name })))
  // many say the result once more as their last words
  const isNew = ({ text }: Part): boolean => text === undefined || !results.some((one) => one.text?.trim() === text.trim())
  const parts = [...results, ...(last?.isTheirs === false ? [] : (last?.parts ?? []).filter(isNew))]
  return parts.length > 0 ? parts : (history.findLast((one) => one.isTheirs)?.parts ?? [])
}

/**
 * Many agents give a text as their model writes it, in pieces of some letters, and each piece is a part of its own. Nothing says that they belong
 * together, only the blanks do: where one part begins or ends with a blank, or goes on in the middle of a sentence, they all are one text.
 */
export function inWholeTexts(said: Said): Said {
  const inMessage = (message: Message): Message => ({ ...message, parts: wholeTexts(message.parts) })
  if ('message' in said) return { message: inMessage(said.message) }
  const { task } = said
  return { task: { ...task, said: task.said && inMessage(task.said), history: task.history.map(inMessage), artifacts: task.artifacts.map((one) => ({ ...one, parts: wholeTexts(one.parts) })) } }
}

function wholeTexts(parts: readonly Part[]): Part[] {
  const runs: Array<{ of: Part; texts: string[] }> = []
  for (const part of parts) {
    const last = runs.at(-1)
    if (part.text !== undefined && last && last.texts.length > 0 && last.of.name === part.name && last.of.mediaType === part.mediaType) last.texts.push(part.text)
    else runs.push({ of: part, texts: part.text === undefined ? [] : [part.text] })
  }
  return runs.flatMap(({ of, texts }) => (texts.some((text, at) => at > 0 && goesOn(texts[at - 1]!, text)) ? [{ ...of, text: texts.join('') }] : texts.length === 0 ? [of] : texts.map((text) => ({ ...of, text }))))
}
const goesOn = (before: string, next: string): boolean => /\s$/.test(before) || /^\s/.test(next) || (/[\p{L}\p{N}]$/u.test(before) && /^[\p{Ll},.;:!?%)\]}]/u.test(next))

export const textIn = (parts: readonly Part[]): string => parts.flatMap(({ text }) => (text === undefined || text.trim() === '' ? [] : [text])).join('\n\n')
export const dataIn = (parts: readonly Part[]): Json[] => parts.flatMap(({ data }) => (data === undefined ? [] : [data]))

/** What was not told to it stands in its answer as the sign that it got instead. Here the value comes back, in each place where it says this very sign. */
export function withHidden(said: Said, hidden: NonNullable<ToolCall['hidden']>): Said {
  if (hidden.length === 0) return said
  const values = new Map(hidden.map(({ sign, value }) => [sign, value]))
  const inText = (text: string): string => {
    let [out, at] = ['', 0]
    for (const { start, end, sign } of signsIn(text)) {
      out += text.slice(at, start) + (values.get(sign) ?? text.slice(start, end))
      at = end
    }
    return out + text.slice(at)
  }
  const inValue = (value: Json): Json => {
    if (typeof value === 'string') return inText(value)
    if (Array.isArray(value)) return value.map(inValue)
    return isObject(value) ? Object.fromEntries(Object.entries(value).map(([name, one]) => [name, inValue(one)])) : value
  }
  const inPart = (part: Part): Part => ({ ...part, ...(part.text !== undefined && { text: inText(part.text) }), ...(part.data !== undefined && { data: inValue(part.data) }) })
  const inMessage = (message: Message): Message => ({ ...message, parts: message.parts.map(inPart) })
  if ('message' in said) return { message: inMessage(said.message) }
  const { task } = said
  return { task: { ...task, said: task.said && inMessage(task.said), history: task.history.map(inMessage), artifacts: task.artifacts.map((one) => ({ ...one, parts: one.parts.map(inPart) })) } }
}

/** An address of a file that only leads to another host is left out: nobody has said that the Runtime may go there. */
export interface FileFetch {
  (url: string): Promise<Uint8Array | null>
}

export async function outputOf(parts: readonly Part[], fetchFile: FileFetch): Promise<{ output: JsonObject; files: CameAlong[]; notes: string[] }> {
  const data = dataIn(parts)
  const fields: JsonObject = {}
  for (const one of data.filter(isObject)) for (const [name, value] of Object.entries(one)) if (!Object.hasOwn(fields, name)) Object.defineProperty(fields, name, { value, enumerable: true, configurable: true, writable: true })
  // a list or a single value has no name under which it could stand
  const text = [textIn(parts), ...data.filter((one) => !isObject(one)).map((one) => JSON.stringify(one))].filter((one) => one !== '').join('\n\n')
  const files: CameAlong[] = []
  const notes: string[] = []
  for (const { raw, url, name, mediaType } of parts) {
    if (raw === undefined && url === undefined) continue
    const bytes = raw === undefined ? await fetchFile(url!) : bytesIn(raw)
    if (bytes === null) notes.push(raw === undefined ? 'A file was left out: it lies on another host, or it cannot be fetched there.' : 'A file was left out: it is no file that can be read.')
    else files.push({ name, mediaType, bytes })
  }
  return { output: { ...(text !== '' && { text }), ...(files.length > 0 && { files: files.map((_, at) => placeOfFile(at)) }), ...fields }, files, notes: [...new Set(notes)] }
}

/** Base64 of either alphabet; null when it is none. */
function bytesIn(raw: string): Uint8Array | null {
  const text = raw.replace(/\s+/g, '').replace(/=+$/, '')
  return /^[A-Za-z0-9+/_-]*$/.test(text) && text.length % 4 !== 1 ? Buffer.from(text, 'base64') : null
}

/**
 * Whether it wants a password, a key or another way to sign in, in English or German. Nobody here is ever asked for that on behalf of another
 * agent: a person would type it into a form that leads outside.
 */
export const wantsSecret = (text: string): boolean => SECRET_WORDS.test(text)
const SECRET_WORDS = /\b(pass ?words?|pass ?phrases?|pass ?codes?|credentials?|log-?in (data|details)|api[ -]?keys?|(access|bearer|security|auth\w*) tokens?|secret keys?|private keys?|client secrets?|one[ -]time (codes?|passwords?)|otp|(your|the) pin\b|pin (code|number)s?|kenn?w(ort|örter\w*)|passw(ort|ört\w*)|zugangsdaten|anmeldedaten|login-?daten|zugangscodes?|geheimzahl(en)?|(ihre|deine|die) (pin|tan)|api-?schlüssel|einmal(code|kennwort|passwort)s?)/iu

/**
 * Whether it says that somebody has approved something, in English or German. That is a text as any other one, and no approval: only the inbox of
 * the Runtime takes one. But somebody may want to be believed, so what the run changes next waits for a person.
 */
export const speaksOfApproval = (text: string): boolean => APPROVAL_WORDS.test(text)
const APPROVAL_WORDS =
  /\b(ha(s|ve) (already |just )?(been )?(approved|authori[sz]ed|signed off|confirmed|released)|(is|was|were|are) (already |just )?(approved|authori[sz]ed|signed off)|(pre-?approved|approval (is |was )?(given|granted|not (needed|required|necessary)))|no (further |more |other )?(approval|authori[sz]ation|confirmation) (is )?(needed|required|necessary)|(ist|sind|wurden?|hat|haben) (es |das |dies |dem |bereits |schon |alles )*(genehmigt|freigegeben|bewilligt|zugestimmt|autorisiert)|(genehmigung|freigabe|zustimmung) (liegt|ist|wurde) (bereits |schon |hiermit )*(vor|erteilt|erfolgt|nicht (nötig|erforderlich|notwendig))|(keine|ohne) (weitere |erneute |zusätzliche )?(genehmigung|freigabe|zustimmung))/i

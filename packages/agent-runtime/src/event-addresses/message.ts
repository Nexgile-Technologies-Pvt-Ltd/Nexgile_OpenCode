/**
 * Reads the body of an event (FLW-2, #2063): JSON, the fields of a form, or XML. What comes out is one shape for all three, so that a place such as
 * `body.customer.id` means the same thing in each. Whoever sent it has shown who they are before this.
 */
import { parseJson } from '@nexgile/agent-spec/json-text'
import { decodeXml, readXml, valueOfXml } from '@nexgile/agent-spec/xml'
import type { Json, JsonObject } from '../contracts/json.ts'

export type MessageForm = 'json' | 'form' | 'xml'
export type NotRead = 'empty' | 'not_json' | 'not_xml' | 'not_text' | 'other_type'
export type ReadMessage = { ok: true; form: MessageForm; body: Json } | { ok: false; why: NotRead }

/** So deep a message may be. One that is deeper is made to hold somebody up. */
const DEEPEST = 100

const typeOf = (contentType: string | null): string => (contentType ?? '').split(';')[0]!.trim().toLowerCase()
const isJson = (type: string): boolean => type === 'application/json' || type.endsWith('+json') || type === 'text/json'
const isXml = (type: string): boolean => type === 'application/xml' || type === 'text/xml' || type.endsWith('+xml')
const FORM = 'application/x-www-form-urlencoded'

/** Whether a body of this type is read at all. One that names no type, or a text without more, is looked at. */
export function isReadable(contentType: string | null): boolean {
  const type = typeOf(contentType)
  return type === '' || type === 'text/plain' || type === FORM || isJson(type) || isXml(type)
}

export function readMessage(contentType: string | null, bytes: Uint8Array): ReadMessage {
  if (!isReadable(contentType)) return { ok: false, why: 'other_type' }
  const type = typeOf(contentType)
  const text = isXml(type) ? decodeXml(bytes) : textOf(bytes)
  if (text === null) return { ok: false, why: 'not_text' }
  if (text.trim() === '') return { ok: false, why: 'empty' }
  if (type === FORM) return { ok: true, form: 'form', body: formIn(text) }
  if (isXml(type)) return xmlIn(text)
  if (isJson(type)) return jsonIn(text)
  // no type, or only "a text": XML begins with one sign, and JSON never with that one
  return text.trimStart().startsWith('<') ? xmlIn(text) : jsonIn(text)
}

function textOf(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return null
  }
}

function jsonIn(text: string): ReadMessage {
  try {
    const body = parseJson(text)
    return isTooDeep(body) ? { ok: false, why: 'not_json' } : { ok: true, form: 'json', body }
  } catch {
    return { ok: false, why: 'not_json' }
  }
}

function isTooDeep(value: Json, left = DEEPEST): boolean {
  if (typeof value !== 'object' || value === null) return false
  return left === 0 || Object.values(value).some((one) => isTooDeep(one as Json, left - 1))
}

/** Every value is a text. A name that comes twice has a list. GitHub and Slack put a whole JSON object into the one field `payload`: then that is the message. */
function formIn(text: string): Json {
  const body: Record<string, Json> = {}
  const set = (name: string, value: Json) => Object.defineProperty(body, name, { value, enumerable: true, configurable: true, writable: true })
  for (const [name, value] of new URLSearchParams(text)) {
    const there = Object.hasOwn(body, name) ? body[name]! : undefined
    set(name, there === undefined ? value : Array.isArray(there) ? [...there, value] : [there, value])
  }
  const { payload } = body
  if (typeof payload === 'string' && Object.keys(body).length === 1) {
    const whole = jsonIn(payload)
    if (whole.ok && typeof whole.body === 'object' && whole.body !== null) return whole.body
  }
  return body
}

function xmlIn(text: string): ReadMessage {
  const read = readXml(text)
  // a document that brings rules of its own, with which it could read files of this machine, is none
  if (!read.ok) return { ok: false, why: 'not_xml' }
  return { ok: true, form: 'xml', body: { [read.root.name]: valueOfXml(read.root, null) } }
}

/** What people see of it, and what is kept of one of many events in a message. */
export const textOfBody = (body: Json): string => JSON.stringify(body, null, 2)
export const asObject = (body: Json): JsonObject | null => (typeof body === 'object' && body !== null && !Array.isArray(body) ? (body as JsonObject) : null)

/** What kind of message somebody has written down who has only its text. */
export const typeOfText = (text: string): string => (/^\s*</.test(text) ? 'text/xml' : /^\s*[\w.%+-]+=/.test(text) ? 'application/x-www-form-urlencoded' : 'application/json')

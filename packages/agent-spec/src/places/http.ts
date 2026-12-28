/**
 * What a call of a web service says about its address and about what it sends. `docs/agents/http.md` says how the request is made. A call that
 * can never be made is refused by the Runtime each time, before it leaves. This says so before the first run.
 */
import { checkValue, sayType, typeOfData } from '../expr/index.ts'
import type { ExprField, ExprProblem, ExprType } from '../expr/index.ts'
import type { Action } from '../schema/actions.ts'
import { pathFields } from '../schema/calls.ts'
import type { Read } from '../schema/reads.ts'
import type { Soap } from '../schema/xml.ts'
import { emptyElements, readTemplate } from '../xml/template.ts'
import { checkAnswer } from './answers.ts'
import type { PlacePath } from './index.ts'

type Problem = ExprProblem & { path: PlacePath }

const FORM = 'application/x-www-form-urlencoded'

/** How the service gets what is sent, by the "Content-Type" of the call. JSON when it says nothing. */
export function sentAs(contentType: string | null | undefined): 'json' | 'form' | 'text' {
  const type = (contentType ?? 'application/json').split(';')[0]!.trim()
  if (/^[\w.+-]+\/(json|[\w.+-]+\+json)$/i.test(type)) return 'json'
  return type.toLowerCase() === FORM ? 'form' : 'text'
}

/** Behind "?" and in a form stands one value, or the same name several times. What is not known is not refused. */
const isWritable = (type: ExprType): boolean => type.kind !== 'object' && (type.kind !== 'list' || (type.of.kind !== 'object' && type.of.kind !== 'list'))
const said = (type: ExprType): string => (type.kind === 'list' ? `a list, and each of its items is ${sayType(type.of)}` : sayType(type))

/** What can never be sent, and what is not sent while a value is missing. References that do not exist are found with the other places. */
export function checkHttpCall(entry: Read | Action): { errors: Problem[]; warnings: Problem[] } {
  const errors: Problem[] = []
  const warnings: Problem[] = []
  const { call } = entry
  if (!('method' in call)) return { errors, warnings }
  const isAction = 'check' in entry
  if (entry.output) {
    const about = checkAnswer(call, entry.output)
    errors.push(...about.errors)
    warnings.push(...about.warnings)
  }
  const input = typeOfData(entry.input)
  const fields: Readonly<Record<string, ExprField>> = input.kind === 'object' ? input.fields : {}
  const add = (to: Problem[], code: ExprProblem['code'], path: PlacePath, message: string, from = 0, length = 0) => to.push({ code, message, from, to: from + length, path })

  const inPath = pathFields(call.path)
  for (const name of new Set(inPath)) {
    const at = [['call', 'path'], call.path.indexOf(`{${name}}`), name.length + 2] as const
    const field = Object.hasOwn(fields, name) ? fields[name]! : undefined
    const say = (to: Problem[], code: ExprProblem['code'], message: string) => add(to, code, [...at[0]], message, at[1], at[2])
    if (!field) say(errors, 'unknown_reference', `There is no field "${name}" in the input of this ${isAction ? 'action' : 'read'}.`)
    else if (field.type.kind === 'list' || field.type.kind === 'object') say(errors, 'wrong_type', `"{${name}}" is a part of the address. It has to be one value, and it is ${sayType(field.type)}.`)
    else if (field.optional) say(warnings, 'may_be_missing', `\${input.${name}} may be missing, and it is a part of the address: then nothing is sent, and this stops the run.`)
  }

  const typeOf = (value: Parameters<typeof checkValue>[0]): ExprType | null => {
    const { type, errors: wrong } = checkValue(value, { input, hasNoRun: true })
    return wrong.length > 0 ? null : type
  }
  const each = (type: ExprType | null, path: PlacePath, where: string) => {
    if (type?.kind !== 'object') return
    for (const [name, field] of Object.entries(type.fields)) if (!isWritable(field.type)) add(errors, 'wrong_type', [...path, name], `${where} stands one value, or a list of single values. This is ${said(field.type)}.`)
  }
  // without "query" and "body", the inputs that are not in the path are what is sent
  const isWritten = call.query !== undefined || call.body !== undefined || call.xml !== undefined || call.soap !== undefined
  const others: ExprType = { kind: 'object', fields: Object.fromEntries(Object.entries(fields).filter(([name]) => !inPath.includes(name))) }
  if (call.query !== undefined) each(typeOf(call.query), ['call', 'query'], 'Behind "?"')
  else if (!isAction && !isWritten) each(others, ['input', 'properties'], 'This call has no "query", so this field stands behind "?". There')

  const keyField = isAction && typeof entry.key_sent_as === 'object' && 'field' in entry.key_sent_as ? entry.key_sent_as.field : undefined
  if (call.xml !== undefined || call.soap !== undefined) {
    if (keyField !== undefined) errors.push(...keyInXml(keyField, call))
    return { errors, warnings }
  }
  const nothing: ExprType | null = keyField === undefined ? null : { kind: 'object', fields: { [keyField]: { type: { kind: 'text' } } } }
  const sent = call.body !== undefined ? typeOf(call.body) : isAction && !isWritten && Object.keys(others.fields).length > 0 ? others : nothing
  if (sent === null || sent.kind === 'unknown') return { errors, warnings }
  const path: PlacePath = call.body !== undefined ? ['call', 'body'] : ['input', 'properties']
  if (keyField !== undefined && sent.kind !== 'object') {
    add(errors, 'wrong_type', ['key_sent_as', 'field'], `The key is written into the field "${keyField}" of what is sent. That has no fields: it is ${sayType(sent)}.`)
  }
  const type = Object.entries(call.headers ?? {}).find(([name]) => name.toLowerCase() === 'content-type')?.[1]
  const as = sentAs(type)
  if (as === 'form' && sent.kind === 'object') each(sent, path, 'In a form')
  else if (as !== 'json' && (sent.kind === 'object' || sent.kind === 'list' || sent.kind === 'whole' || sent.kind === 'boolean')) {
    add(errors, 'wrong_type', call.body !== undefined ? path : ['call', 'headers'], `The service gets "${type}". ${as === 'form' ? 'That is made of fields, or it is a finished text' : 'That is a text'}, and this is ${sayType(sent)}.`)
  }
  return { errors, warnings }
}

/** Our key goes into an element that the package has left empty for it, so that it stands where the system looks for it. */
function keyInXml(field: string, { xml, soap }: { xml?: string | undefined; soap?: Soap | undefined }): Problem[] {
  const texts = [xml, soap?.header, soap?.body].filter((one) => one !== undefined).map(readTemplate)
  if (texts.some(({ ok }) => !ok)) return []
  const count = texts.reduce((sum, read) => sum + (read.ok ? emptyElements(read.elements, field).length : 0), 0)
  if (count === 1) return []
  const message = count === 0 ? `The key is written into an empty element of this name, and there is none. Write "<${field}/>" where the system looks for it.` : `There are ${count} empty elements of this name, and the key belongs into one of them. Take the others out, or give them a value.`
  return [{ code: 'wrong_value', message, from: 0, to: field.length, path: ['key_sent_as', 'field'] }]
}

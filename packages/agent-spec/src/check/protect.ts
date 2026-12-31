/**
 * What a step `protect` says about its value (STP-1): whether its way can take it, whether the fields that it names are there, and whether what it has
 * opened goes to a place where it can be. That its key is one of the area says the area, when it takes the release.
 */
import { hiddenIn, hidesSomething, typeOfData, type CheckedExpression, type CheckedValue, type ExprType } from '../expr/index.ts'
import type { CheckedPlace, Place, PlaceCheck } from '../places/index.ts'
import { isFileType, itemOf, namesIn, typesAt } from '../protect/output.ts'
import { filePath, type Json, type PackageTest, pathText, type ProtectStep, type Step, type StepPath, testedBy } from '../schema/index.ts'
import { type ProtectInTest, SIGNATURE_FIELD } from '../schema/protect-step.ts'
import { HERE, type Add } from './finding.ts'
import type { Known } from './known.ts'

/** The kinds of steps in which a model reads what goes in, and the field that it goes into. */
const READ_BY_MODELS: Readonly<Partial<Record<Step['kind'], string>>> = { agent: 'with', improve: 'with', plan: 'with', computer: 'with', workbench: 'with', classify: 'of', rank: 'items' }
/** Where it would stand in the clear, or as a sign that means nothing in another case. */
const KEPT_BY: Readonly<Partial<Record<Step['kind'], string>>> = { remember: 'what a workflow keeps for its next run', 'keep-in-knowledge': 'a knowledge base, in which others search' }

export class Protecting {
  private readonly known: Known
  private readonly add: Add
  /** The steps of each file that has a step `protect`, by their path. */
  private readonly steps = new Map<string, Map<string, { step: Step; path: StepPath }>>()
  /** What each step `protect` works on, by the file and the path of the step. */
  private readonly values = new Map<string, ExprType>()
  private readonly used = new Set<string>()

  constructor(known: Known, add: Add) {
    this.known = known
    this.add = add
    for (const workflow of Object.values(known.pkg.workflows)) {
      const all = known.stepsOf(workflow)
      if (all.some(({ step }) => step.kind === 'protect')) this.steps.set(filePath('workflows', workflow.id), new Map(all.map(({ step, path }) => [pathText(path), { step, path }])))
    }
  }

  /** Takes each place of the package, as `checkExpressions` finds them. */
  see({ file, ...place }: Place & { file: string }, { references, checked }: Pick<PlaceCheck, 'references' | 'checked'>): void {
    const steps = this.steps.get(file)
    if (!steps) return
    for (const { text } of references) this.used.add(`${file} ${text}`)
    const found = holderOf(steps, place.path)
    if (!found) return
    const { step, path, field } = found
    if (step.kind === 'protect' && field === 'value' && checked?.form === 'expression') this.values.set(`${file} ${pathText(path)}`, checked.checked.type)
    for (const one of checked ? expressionsOf(checked, place.path) : []) if (hidesSomething(one.checked.type)) this.goesTo(step, field, file, one)
  }

  private goesTo(step: Step, field: string, file: string, { path, checked: { text, type } }: Expression): void {
    const kept = KEPT_BY[step.kind]
    if (kept !== undefined && field !== 'key') {
      this.add({
        code: 'OPENED_VALUE_NOT_HERE', file, path,
        message: `${text} was opened by a step "protect", and this would put it into ${kept}. There it would not be hidden any more.`,
        fix: `Put in what is not secret ${HERE}, or encrypt it again in a step "protect" before.`,
      })
      return
    }
    if (READ_BY_MODELS[step.kind] !== field) return
    const unread = [...hiddenIn(type)].filter(({ how }) => how === 'opened')
    const [one] = unread
    if (!one) return
    if (one.isFile) {
      this.add({
        code: 'OPENED_VALUE_NOT_HERE', file, path,
        message: `The file of ${text} was opened by a step "protect", and an agent would read all of it.`,
        fix: `Write "agents_may_read: true" into the step that opens it, when agents may read the whole file. Or read its rows in a step "data" with "rows_of", and give the agent only what it needs ${HERE}.`,
      })
      return
    }
    const names = [...new Set(unread.map(({ path: inside }) => [text, ...inside].join('.')))]
    this.add({
      code: 'OPENED_VALUE_IS_A_SIGN', file, path,
      message: `${names.slice(0, 3).join(', ')}${names.length > 3 ? ` and ${names.length - 3} more` : ''} ${names.length === 1 ? 'was' : 'were'} opened by a step "protect", and the model reads only a sign such as "[opened 1 kfzqt]" there.`,
      fix: 'Name the field in "agents_may_read" of the step that opens it, when agents may read it. Or leave it out here, when the model does not need it.',
    })
  }

  /** Runs after every place was seen. */
  check(): void {
    for (const [file, steps] of this.steps) {
      for (const [at, { step, path }] of steps) {
        if (step.kind !== 'protect') continue
        const type = this.values.get(`${file} ${at}`)
        if (type && type.kind !== 'unknown') this.fits(step, type, file, path)
        if (step.do === 'check') this.isAsked(step, file, path)
      }
    }
    for (const test of Object.values(this.known.pkg.tests)) if (test.protect) this.inTest(test, test.protect)
  }

  /** What a test encrypts and signs before it begins. A name that is not there would be seen only when it runs. */
  private inTest(test: PackageTest, entries: readonly ProtectInTest[]): void {
    const { kind, id } = testedBy(test)
    const { workflows, agents } = this.known.pkg
    const shape = (kind === 'workflow' ? workflows : agents)[id]?.input
    if (!shape) return
    const file = filePath('tests', test.id)
    const input = typeOfData(shape)
    for (const [index, { at, of, do: does, way, fields }] of entries.entries()) {
      const path = ['protect', index]
      const wrong = (field: string, message: string, fix: string) => this.add({ code: 'PROTECT_DOES_NOT_FIT', file, path: [...path, field], message, fix })
      const [there] = typesAt(input, at)
      if (!there) {
        this.unknown(at, [...path, 'at'], file, 'the input', namesIn(input))
        continue
      }
      const isEmpty = (field: string) => !holds(test.input, field.split('.'))
      if (isEmpty(at) && (does === 'encrypt' || fields)) wrong('at', `The input of the test has nothing in "${at}" that could be ${does === 'encrypt' ? 'encrypted' : 'signed'}.`, 'Give the value in "input", as it was before that, or take this entry out.')
      if (fields) {
        const names = namesIn(there.type)
        for (const [place, field] of fields.entries()) if (typesAt(there.type, field).length === 0) this.unknown(field, [...path, 'fields', place], file, `"${at}"`, names)
        continue
      }
      if (does === 'encrypt') {
        if (there.type.kind !== 'text' && !(there.type.kind === 'list' && isFileType(there.type.of))) wrong('at', `What is encrypted is a text, and "${at}" is ${what(there.type)}.`, `Name its encrypted fields in "fields" ${HERE}, or let the workflow take a text.`)
        continue
      }
      if (there.type.kind !== 'text') wrong('at', `A signature is a text, and "${at}" is ${what(there.type)}.`, `Write the name of the field that holds the signature ${HERE}.`)
      if (typesAt(input, of!).length === 0) this.unknown(of!, [...path, 'of'], file, 'the input', namesIn(input))
      else if (isEmpty(of!)) wrong('of', `The input of the test has nothing in "${of}" that could be signed.`, 'Give the value in "input", or take this entry out.')
      else if (of === at && way !== 'openpgp') wrong('of', 'Only OpenPGP can put a signature into the text that it signs. Here the signature would take the place of the text.', 'Write in "at" the field that gets the signature.')
    }
  }

  private fits(step: ProtectStep, type: ExprType, file: string, path: StepPath): void {
    const { do: does, way, fields, layout, agents_may_read: may } = step
    const wrong = (at: Place['path'], message: string, fix: string) => this.add({ code: 'PROTECT_DOES_NOT_FIT', file, path: [...path, ...at], message, fix })
    if (isFileType(type)) {
      if (way === 'rsa-oaep-256') wrong(['way'], 'RSA alone holds only a few letters, so a file cannot be encrypted with it.', `Write "way: openpgp" ${HERE}, which is made for files, or "way: aes-256-gcm".`)
      if (fields) wrong(['fields'], 'This is a file, and a file has no fields here.', `Take "fields" out ${HERE}. Or read the rows of the file in a step "data" with "rows_of", and work on their fields.`)
      if (step.output) wrong(['output'], 'What was in a file stays a file.', `Take "output" out ${HERE}, and read the rows of the file in a step "data" with "rows_of".`)
      if (layout?.as && (does === 'encrypt' || does === 'decrypt')) wrong(['layout', 'as'], 'A file holds the bytes themselves, and no letters for them.', `Take "as" out ${HERE}.`)
      if (does === 'encrypt' && layout?.order && layout.order.indexOf('tag') < layout.order.indexOf('text')) wrong(['layout', 'order'], 'The tag is known only when the whole file was gone through, so it cannot stand before its text.', `Write "order: [nonce, text, tag]" ${HERE}.`)
      return
    }
    if (step.file_name !== undefined) wrong(['file_name'], `This is ${what(type)} and no file, so there is no new file that could have a name.`, `Take "file_name" out ${HERE}.`)
    if (does === 'decrypt' && !fields && type.kind !== 'text') wrong(['value'], `An encrypted text is needed here, and this is ${what(type)}.`, `Name the encrypted fields in "fields", or give one text ${HERE}.`)
    if (!fields && Array.isArray(may)) this.mayRead(step, may, file, path)
    if (!fields) return
    const isList = type.kind === 'list'
    if (itemOf(type).kind !== 'object') return wrong(['fields'], `This is ${what(type)}, and it has no fields.`, `Take "fields" out ${HERE}.`)
    for (const [index, field] of fields.entries()) {
      const found = typesAt(type, field)
      if (found.length === 0) this.unknown(field, [...path, 'fields', index], file, 'the value', namesIn(type))
      else if (does === 'decrypt' && found.some((one) => one.type.kind !== 'text' && one.type.kind !== 'unknown')) wrong(['fields', index], `An encrypted text is needed in "${field}", and there is ${what(found[0]!.type)}.`, `Name a field with an encrypted text ${HERE}.`)
      else if (found.some((one) => isFileType(one.type))) wrong(['fields', index], `"${field}" is a file, and only its number would be ${does === 'encrypt' ? 'encrypted' : 'taken'}.`, `Give the file to a step of its own as "value", and take the field out ${HERE}.`)
    }
    if (does === 'check' && typesAt(type, SIGNATURE_FIELD).length === 0) wrong(['value'], `${isList ? 'Each item' : 'The object'} needs its signature in the field "${SIGNATURE_FIELD}", and there is none.`, `Give ${isList ? 'items' : 'an object'} with this field ${HERE}, as a step "protect" with "do: sign" and "fields" makes them.`)
  }

  private mayRead(step: ProtectStep, may: readonly string[], file: string, path: StepPath): void {
    const { output } = step
    for (const [index, field] of may.entries()) {
      const at = [...path, 'agents_may_read', index]
      if (!output) return this.add({
        code: 'PROTECT_DOES_NOT_FIT', file, path: at, message: `The opened value is one text, so it has no field "${field}".`,
        fix: `Write "agents_may_read: true" ${HERE}, or say in "output" which fields stand in the text.`,
      })
      const names = namesIn(typeOfData(output))
      if (!names.includes(field)) this.unknown(field, at, file, '"output"', names)
    }
  }

  private unknown(field: string, path: Place['path'], file: string, where: string, names: readonly string[]): void {
    this.add({
      code: 'PROTECT_FIELD_NOT_THERE', file, path, message: `There is no field "${field}" in ${where}.${names.length > 0 ? ` There are ${names.slice(0, 12).map((name) => `"${name}"`).join(', ')}${names.length > 12 ? ` and ${names.length - 12} more` : ''}.` : ''}`,
      fix: `Write the name of a field that is there ${HERE}, or take it out.`,
    })
  }

  /** A signature that nobody asks about protects nothing. */
  private isAsked(step: ProtectStep, file: string, path: StepPath): void {
    const names = ['output', 'output.valid', 'output.problem', 'output.wrong'].map((name) => `${file} \${steps.${step.id}.${name}}`)
    if (names.some((name) => this.used.has(name))) return
    this.add({
      code: 'SIGNATURE_NOT_ASKED', file, path: [...path, 'do'],
      message: `The step "${step.id}" looks whether the signature is right, and nothing after it asks for the answer. The case goes on in the same way when the signature is wrong.`,
      fix: `Add a step behind it that ends the case or asks a person, with "when: not \${steps.${step.id}.output.valid}".`,
    })
  }
}

/** The step in which a place stands, and its field there. The innermost one: a loop holds steps too. */
function holderOf(steps: ReadonlyMap<string, { step: Step; path: StepPath }>, path: Place['path']): { step: Step; path: StepPath; field: string } | null {
  for (let length = path.length - 1; length > 0; length--) {
    const found = steps.get(pathText(path.slice(0, length)))
    if (found) return { ...found, field: String(path[length]) }
  }
  return null
}

/** Whether something stands at this path. In a list on the way, one item is enough. */
function holds(value: Json, [name, ...rest]: readonly string[]): boolean {
  if (name === undefined) return value !== null
  if (Array.isArray(value)) return value.some((one) => holds(one, [name, ...rest]))
  return typeof value === 'object' && value !== null && Object.hasOwn(value, name) && holds(value[name]!, rest)
}

const WORDS: Readonly<Record<ExprType['kind'], string>> = { text: 'a text', whole: 'a number', decimal: 'a number', money: 'an amount', boolean: 'true or false', date: 'a day', time: 'a time', list: 'a list', object: 'an object', unknown: 'something unknown' }
const what = (type: ExprType): string => (isFileType(type) ? 'a file' : `${WORDS[type.kind]}`)

interface Expression {
  path: Place['path']
  checked: CheckedExpression
}
/** The single expressions of a place, each with where it stands. */
function* expressionsOf(place: CheckedPlace, path: Place['path']): Generator<Expression> {
  if (place.form === 'expression') yield { path, checked: place.checked }
  else yield* inValue(place.form === 'template' ? { kind: 'template', template: place.checked } : place.checked, path)
}
function* inValue(value: CheckedValue, path: Place['path']): Generator<Expression> {
  switch (value.kind) {
    case 'fixed':
      return
    case 'template':
      for (const part of value.template.parts) if (typeof part !== 'string') yield { path, checked: part }
      return
    case 'list':
      for (const [index, item] of value.items.entries()) yield* inValue(item, [...path, index])
      return
    case 'object':
      for (const [name, field] of value.fields) yield* inValue(field, [...path, name])
  }
}

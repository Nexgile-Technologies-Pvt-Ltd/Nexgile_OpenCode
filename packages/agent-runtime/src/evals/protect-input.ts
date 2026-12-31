/**
 * What somebody outside has encrypted or signed before a test begins (STP-1): the list `protect` of the test, one entry after the other. The keys come out of
 * their names, as those of the steps do in a test, so a test needs no key of anybody, and what it was given opens nothing outside of it.
 */
import type { PackageTest, ProtectInTest } from '@nexgile/agent-spec/schema'
import { type KeyRing, lockedByOthers, type Locking, once, ProtectProblem, type Signing, signInside, signText, utf8 } from '@nexgile/protect'
import type { Json, JsonObject } from '../contracts/index.ts'
import { bytesTold } from '../files/index.ts'
import { changeFields, fieldAt, isObject, lockedText, madeUpRing, nameOfLocked, nameSaysLocked, signaturesOf, textOfValue, withSignatures } from '../protect/index.ts'
import { CannotTest } from './check.ts'
import type { GivenFile } from './types.ts'

interface Begun {
  input: Json
  files: Map<string, GivenFile>
}

export async function protectInput<Test extends Pick<PackageTest, 'protect'> & { input: Json }>(test: Test, files: ReadonlyMap<string, GivenFile>, now: Date): Promise<{ test: Test; files: ReadonlyMap<string, GivenFile> }> {
  if (!test.protect) return { test, files }
  const begun: Begun = { input: test.input, files: new Map(files) }
  for (const [index, entry] of test.protect.entries()) {
    try {
      await (entry.do === 'encrypt' ? encrypt(begun, entry, now) : sign(begun, entry, now))
    } catch (error) {
      if (!(error instanceof ProtectProblem)) throw error
      throw new CannotTest('bad_test', `Entry ${index + 1} of "protect" of the test does not work. ${error.message}`)
    }
  }
  return { test: { ...test, input: begun.input }, files: begun.files }
}

const ringsOf = ({ key, more_keys = [], way }: ProtectInTest): Promise<KeyRing[]> => Promise.all([key, ...more_keys].map((name) => madeUpRing(name, way)))

async function encrypt(begun: Begun, entry: ProtectInTest, now: Date): Promise<void> {
  const { at, way, layout, sign_with, fields, bound_to } = entry
  const locking: Locking = {
    way: way as Locking['way'], rings: await ringsOf(entry), signer: sign_with === undefined ? null : await madeUpRing(sign_with, way), boundTo: bound_to ?? null, now,
    layout: layout ? { as: (layout.as ?? 'base64') as NonNullable<Locking['layout']>['as'], ...(layout.order && { order: layout.order }) } : null,
  }
  const lock = async (value: Json): Promise<Json> => {
    const file = fileOf(begun, value)
    if (!file) return (await lockedText(value, locking)).text
    begun.files.set(value as string, { ...file, name: nameSaysLocked(file.name) ? file.name : nameOfLocked(file.name, locking.way), bytes: await lockedByOthers(bytesOf(file), file.name, locking) })
    return value
  }
  const { value, count } = await changeFields(begun.input, [at], async (is) => {
    if (!fields) return each(begun, is, lock)
    const changed = await changeFields(is, fields, async (one) => (await lockedText(one, locking)).text)
    if (changed.count === 0) throw nothingAt(`${at}" with the fields "${fields.join('", "')}`)
    return changed.value
  })
  if (count === 0) throw nothingAt(at)
  begun.input = value
}

async function sign(begun: Begun, entry: ProtectInTest, now: Date): Promise<void> {
  const { at, of, way, layout, fields } = entry
  const signing: Signing = { way: way as Signing['way'], rings: await ringsOf(entry), as: layout?.as ?? 'base64', now }
  if (fields) {
    const { value, count } = await changeFields(begun.input, [at], async (is) => {
      const items = Array.isArray(is) ? is : [is]
      if (!items.every(isObject)) throw new CannotTest('bad_test', `"protect" of the test signs the fields of "${at}", and there is something without fields.`)
      const signed = withSignatures(items, (await signaturesOf(items, fields, signing)).signatures)
      return Array.isArray(is) ? signed : signed[0]!
    })
    if (count === 0) throw nothingAt(at)
    begun.input = value
    return
  }
  const signed = fieldAt(begun.input, of!.split('.'))
  if (signed === undefined || signed === null) throw nothingAt(of!)
  const file = fileOf(begun, signed)
  const text = file ? bytesOf(file) : utf8(textOfValue(signed))
  if (of === at) {
    const made = await signInside(text, signing)
    if (file) begun.files.set(signed as string, { ...file, name: nameSaysLocked(file.name) ? file.name : `${file.name}.asc`, bytes: made })
    else begun.input = withField(begun.input, at, new TextDecoder().decode(made))
    return
  }
  const { signature } = await signText(once(text), signing)
  const beside = fieldAt(begun.input, at.split('.'))
  const inFile = beside === undefined ? null : fileOf(begun, beside)
  if (inFile) begun.files.set(beside as string, { ...inFile, bytes: utf8(signature) })
  else begun.input = withField(begun.input, at, signature)
}

/** A list of files is a file after the other. Another list is one value. */
const each = async (begun: Begun, value: Json, change: (one: Json) => Promise<Json>): Promise<Json> => {
  if (!Array.isArray(value) || value.length === 0 || !value.every((one) => fileOf(begun, one))) return change(value)
  const all: Json[] = []
  for (const one of value) all.push(await change(one))
  return all
}
const fileOf = ({ files }: Begun, value: Json): GivenFile | null => (typeof value === 'string' ? (files.get(value) ?? null) : null)
const bytesOf = (file: GivenFile): Uint8Array => file.bytes ?? bytesTold(file).bytes
const nothingAt = (at: string): CannotTest => new CannotTest('bad_test', `"protect" of the test names "${at}", and there is nothing in its input.`)

function withField(value: Json, path: string, field: Json): Json {
  const [name, ...rest] = path.split('.')
  const is: JsonObject = isObject(value) ? value : {}
  return { ...is, [name!]: rest.length === 0 ? field : withField(is[name!] ?? {}, rest.join('.'), field) }
}

/** Something that a workflow encrypts, opens, signs or checks with a key of the area, in code (docs/agents/protect.md). */
import type { LockedPart, ProtectDoes, ProtectWay, SignatureForm, TextForm } from '@nexgile/agent-spec/protect'
import type { DataSchema } from '@nexgile/agent-spec/schema'
import { dataOf, type Field, type FieldSpec, type HoldsOf, type Shape } from './data.ts'
import { DescriptionError, inWords, isGroup, needs, only, said } from './entry.ts'
import { expressionText, schemaOfValue, templateText, type AnyExpr, type BooleanExpr, type ExprOf, type ListExpr, type NamedExpr, type TextExpr, type UnknownExpr } from './expr.ts'

/** The key is a secret of the area, by its name. The package never holds one. */
interface WithKey {
  /** The name of a secret of the area, such as `'salary-pgp'`. An administrator gives it, with the purpose to encrypt or to sign. */
  key: string
}
/** The bytes in the way of a partner: how they are written, and what stands behind what. */
interface OwnLayout<Form extends string> {
  /** `'base64'` when nothing is written. */
  as?: Form
  /** Only with `'aes-256-gcm'`: `['nonce', 'text', 'tag']` when nothing is written. */
  order?: readonly LockedPart[]
}
/** What it works on: a file, or a value. Of an object, or of each item of a list, `fields` names those that count. */
export type Protected =
  | { /** A file of the case. */ file: TextExpr | UnknownExpr | string; value?: never; fields?: never }
  | { /** A text, a number, an object or a list. */ value: AnyExpr | string; /** Only these: `['iban']`, or `['bank.code']` for one inside another. */ fields?: readonly string[]; file?: never }

type Locking = { /** With one key, which both sides have, or with the public key of the other side. */ way: 'aes-256-gcm' | 'rsa-oaep-256'; layout?: OwnLayout<TextForm>; /** It opens only when the same is said again: `` `contract ${w.input.number}` ``. */ boundTo?: string | AnyExpr }
type Pgp = { /** The usual form for files. */ way: 'openpgp'; layout?: never; boundTo?: never }
type Named = { /** How the new file is called. */ fileName?: string | AnyExpr }

export type Encrypting = Protected & WithKey & Named & ((Locking & { moreKeys?: never; signWith?: never }) | (Pgp & { /** Others who can open it too. */ moreKeys?: readonly string[]; /** The key that signs it too. */ signWith?: string }))
export type Decrypting = Protected & WithKey & Named & ((Locking & { signedBy?: never }) | (Pgp & { /** The key that has to have signed it. Without it nothing is opened. */ signedBy?: string })) & {
  /** What stands in the text, when it is JSON. */
  output?: FieldSpec
  /** What agents may read of it: `true`, or fields. They read a sign in place of everything else. Of a file, the headings of its columns. */
  agentsMayRead?: true | readonly string[]
}
type SigningWay = { way: 'hmac-sha256' | 'rsa-sha256' | 'rsa-pss-sha256' | 'ed25519'; layout?: Omit<OwnLayout<SignatureForm>, 'order'>; moreKeys?: never } | { way: 'openpgp'; layout?: never; /** Who signs it too, or has to have signed it too. */ moreKeys?: readonly string[] }
export type Signing = Protected & WithKey & SigningWay
export type CheckingSignature = Protected & WithKey & SigningWay & { /** The signature that stands beside it: a text, or a file. */ signature?: TextExpr | UnknownExpr | string } & Named

/** One thing that is encrypted or signed in the input of a test, with a key that is made up. */
export interface ProtectedInTest {
  /** The field of the input that is encrypted, or that gets the signature. */
  readonly at: string
  readonly do: 'encrypt' | 'sign'
  /** Of `'sign'`: the field of the input that is signed. With `fields`, each item of the list gets its signature. The same field as `at`, with `'openpgp'`: the text and its signature in one letter. */
  readonly of?: string
  readonly way: ProtectWay
  readonly key: string
  readonly moreKeys?: readonly string[]
  readonly signWith?: string
  readonly fields?: readonly string[]
  readonly layout?: OwnLayout<SignatureForm>
  readonly boundTo?: string
}

/** The same value with these fields as texts. */
type InItem<S extends Shape, Names extends string> = { readonly [Name in keyof S]: Name extends Names ? (S[Name] extends Field<any, true> ? Field<HoldsOf<'text'>, true> : 'text') : S[Name] }
type WithTexts<Value, Names extends string> = Value extends ListExpr<infer Item>
  ? HoldsOf<Item> extends { kind: 'object'; of: infer S extends Shape } ? ListExpr<InItem<S, Names>> : Value
  : { readonly [Name in keyof Value]: Name extends Names ? TextExpr : Value[Name] }
type WithSignature<Value> = Value extends ListExpr<infer Item> ? (HoldsOf<Item> extends { kind: 'object'; of: infer S extends Shape } ? ListExpr<S & { readonly signature: 'text' }> : Value) : Value
type NewFile = { file: TextExpr; name: TextExpr }

/** What `encrypt` gives: the new file, or the value with what was encrypted in it. `key` says with which key. */
export type Encrypted<What> = NamedExpr<{ key: TextExpr } & (What extends { file: unknown } ? NewFile : What extends { value: infer Value; fields: readonly (infer Names extends string)[] } ? { value: WithTexts<Value, Names> } : { value: TextExpr })>
/** What `decrypt` gives. It is hidden from people without the right for it, and from agents. */
export type Decrypted<What> = NamedExpr<
  { key: TextExpr } & (What extends { signedBy: string } ? { signedBy: ListExpr<'text'> } : unknown) &
  (What extends { file: unknown } ? NewFile : What extends { value: infer Value; fields: readonly (infer Names extends string)[] } ? { value: WithTexts<Value, Names> } : { value: What extends { output: infer Output extends FieldSpec } ? ExprOf<Output> : TextExpr })
>
/** What `sign` gives: the signature, or the list in which each item has its own. */
export type SignedValue<What> = NamedExpr<{ key: TextExpr } & (What extends { value: infer Value extends ListExpr<any>; fields: readonly string[] } ? { value: WithSignature<Value> } : { signature: TextExpr })>
/** What `checkSignature` gives. `wrong`: the items of a list whose signature is not right, by their place. */
export type CheckedSignature<What> = NamedExpr<
  { valid: BooleanExpr; problem: TextExpr; signedBy: ListExpr<'text'> } &
  (What extends { value: ListExpr<any>; fields: readonly string[] } ? { wrong: ListExpr<'integer'> } : What extends { fields: readonly string[] } | { signature: unknown } ? unknown : What extends { file: unknown } ? NewFile : { value: TextExpr })
>

const COMMON = ['value', 'file', 'fields', 'way', 'key', 'moreKeys', 'layout'] as const
export const PROTECT_FIELDS = {
  encrypt: [...COMMON, 'signWith', 'boundTo', 'fileName'],
  decrypt: [...COMMON, 'signedBy', 'boundTo', 'output', 'agentsMayRead', 'fileName'],
  sign: COMMON,
  checkSignature: [...COMMON, 'signature', 'fileName'],
} as const
export type ProtectMethod = keyof typeof PROTECT_FIELDS
const DOES: Readonly<Record<ProtectMethod, ProtectDoes>> = { encrypt: 'encrypt', decrypt: 'decrypt', sign: 'sign', checkSignature: 'check' }

const isFile = (value: unknown): boolean => {
  const schema = schemaOfValue(value)
  return schema?.type === 'string' && schema.format === 'file'
}

/** The fields of a step `protect`, as they stand in its workflow. */
export function protectFields(id: string, method: ProtectMethod, what: Record<string, unknown>): object {
  needs(what, 'way', 'key')
  const { value, file, fields, way, key, moreKeys, layout, signature, signWith, signedBy, boundTo, output, agentsMayRead, fileName } = what
  if ((value === undefined) === (file === undefined)) throw new DescriptionError(`The step "${id}" works on one thing: { value: w.input.receipt }, or { file: w.input.letter } for a file. ${value === undefined ? 'None is there.' : 'Here are both.'}`)
  if (value !== undefined && isFile(value)) throw new DescriptionError(`What the step "${id}" works on is a file, and what comes out is a file too: write { file: … } in place of { value: … }.`)
  if (file !== undefined && typeof file !== 'string' && schemaOfValue(file) !== undefined && !isFile(file)) throw new DescriptionError(`What the step "${id}" works on is no file: write { value: … } in place of { file: … }.`)
  if (layout !== undefined && !isGroup(layout)) throw new DescriptionError(`"layout" of the step "${id}" says how the partner writes it: { as: 'hex', order: ['nonce', 'text', 'tag'] }. This is ${inWords(layout)}.`)
  if (layout !== undefined) only(layout as object, `"layout" of the step "${id}"`, ['as', 'order'])
  return said({
    do: DOES[method],
    way,
    key,
    more_keys: moreKeys,
    value: expressionText(value ?? file, `"${value === undefined ? 'file' : 'value'}" of the step "${id}"`),
    fields,
    signature: signature === undefined ? undefined : expressionText(signature, `"signature" of the step "${id}"`),
    sign_with: signWith,
    signed_by: signedBy,
    layout,
    bound_to: boundTo === undefined ? undefined : templateText(boundTo, `"boundTo" of the step "${id}"`),
    output: output === undefined ? undefined : dataOf(output as FieldSpec),
    agents_may_read: agentsMayRead,
    file_name: fileName === undefined ? undefined : templateText(fileName, `"fileName" of the step "${id}"`),
  })
}

const TEXT = { type: 'string' } as const
const TEXTS = { type: 'array', items: TEXT } as const
const FILE = { type: 'string', format: 'file' } as const
const object = (properties: Record<string, DataSchema>, ...optional: string[]): DataSchema => ({ type: 'object', properties, required: Object.keys(properties).filter((name) => !optional.includes(name)) })

/** The shape of what the step gives. Undefined: nobody has said what it works on. */
export function givenByProtecting(method: ProtectMethod, { value, file, fields, signature, signedBy, output }: Record<string, unknown>): DataSchema {
  const names = Array.isArray(fields) ? (fields as string[]) : null
  const schema = schemaOfValue(value)
  const newFile = { file: FILE, name: TEXT }
  const changed = (): Record<string, DataSchema> => (schema ? { value: withFields(schema, names!, '') } : { value: { type: 'object', properties: {} } })
  switch (method) {
    case 'encrypt':
      return object({ ...(file !== undefined ? newFile : names ? changed() : { value: TEXT }), key: TEXT })
    case 'decrypt':
      return object({ ...(file !== undefined ? newFile : names ? changed() : { value: output === undefined ? TEXT : dataOf(output as FieldSpec) }), key: TEXT, ...(signedBy !== undefined && { signedBy: TEXTS }) })
    case 'sign':
      if (names && schema?.type === 'array' && schema.items.type === 'object') return object({ value: { ...schema, items: { ...schema.items, properties: { ...schema.items.properties, signature: TEXT }, required: [...new Set([...(schema.items.required ?? []), 'signature'])] } }, key: TEXT })
      return object({ signature: TEXT, key: TEXT })
    case 'checkSignature': {
      const all = { valid: { type: 'boolean' }, problem: TEXT, signedBy: TEXTS } satisfies Record<string, DataSchema>
      if (names) return object({ ...all, ...(schema?.type === 'array' && { wrong: { type: 'array', items: { type: 'integer' } } }) }, 'problem')
      if (signature !== undefined) return object(all, 'problem')
      return object({ ...all, ...(file !== undefined ? newFile : { value: TEXT }) }, 'problem', 'file', 'name', 'value')
    }
  }
}

function withFields(schema: DataSchema, names: readonly string[], before: string): DataSchema {
  if (schema.type === 'array') return { ...schema, items: withFields(schema.items, names, before) }
  if (schema.type !== 'object') return schema
  return { ...schema, properties: Object.fromEntries(Object.entries(schema.properties).map(([name, field]): [string, DataSchema] => {
    const path = `${before}${name}`
    return [name, names.includes(path) ? TEXT : names.some((one) => one.startsWith(`${path}.`)) ? withFields(field, names, `${path}.`) : field]
  })) }
}

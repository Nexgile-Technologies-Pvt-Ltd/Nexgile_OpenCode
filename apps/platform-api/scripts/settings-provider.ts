/**
 * Writes what the provider for Terraform and OpenTofu is made from (CLI-11): the list of all kinds of settings with their fields, and its documents, one page for
 * each kind. Both come from the settings API itself, so the provider has a new kind as soon as the API has it.
 *
 *   cd apps/platform-api && bun scripts/settings-provider.ts
 *
 * `src/modules/settings-api/__tests__/every-setting.test.ts` fails when they are not what this writes. A new kind also needs an example in
 * `integrations/terraform-provider-nexgile/examples/resources/<name>/resource.tf`, which the page shows and a test runs.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { SETTINGS_KIND_NAMES, SETTINGS_ONE, SETTINGS_PROTECTED_SCOPE, settingsScopes, type SettingsArea, type SettingsKind } from '@nexgile/platform-client'
import { SETTINGS_VALUES, settingsKind, type SettingsKindInfo } from '@nexgile/platform-client/schemas/settings-kinds'
import { z } from 'zod'
import { fieldWords } from '../src/modules/settings-api/kinds/field-words.ts'
import { KIND_WORDS } from '../src/modules/settings-api/kinds/words.ts'

export const PROVIDER = resolve(import.meta.dir, '../../../integrations/terraform-provider-nexgile')
const KINDS_FILE = 'internal/kinds/kinds.json'

type Json = Record<string, any>
export interface Shape {
  /** `any`: a value whose fields depend on another one, such as the settings of a database. */
  type: 'string' | 'bool' | 'int' | 'number' | 'list' | 'set' | 'map' | 'object' | 'any'
  /** With `any`: a field that is null says something, as in a file of the company map. */
  nulls?: true
  of?: Shape
  fields?: Field[]
  enum?: string[]
  min?: number
  max?: number
  minLength?: number
  maxLength?: number
  minItems?: number
  maxItems?: number
  pattern?: string
  /** An object that can be made in several ways, and no field says which: what each needs, and what it may have besides. */
  ways?: { needs: string[]; may: string[] }[]
}
export interface Field extends Shape {
  /** In the value of the API. */
  name: string
  /** In a file of Terraform. */
  as: string
  words: string
  /** What whoever sets it has to know besides. */
  more?: string
  required?: true
  nullable?: true
  /** What the platform takes when it is left out; not there: it says so in its answer. */
  default?: unknown
  /** Set when it is made, and never changed. */
  fixed?: true
  /** Never read back. */
  writeOnly?: true
  /** Of those, the ones that nobody may read in a plan or a log. */
  secret?: true
  /** The kind whose id it holds, or `=field`: the field of the setting that says which. */
  ref?: string
  /** The value can be text, or an object with this field: `url` and `url_secret_ref` are the same `url` of the API. */
  part?: string
  /** One of several shapes, told apart by the field `by`: for which of its values this one is there, and for which it is needed. */
  when?: { by: string; in: string[]; needed: string[] }
}
export interface Kind {
  kind: SettingsKind
  /** `nexgile_<name>`. */
  name: string
  title: string
  why?: string
  one: boolean
  may: readonly string[]
  isProtected: boolean
  scopes: { read: string; write: string }
  /** The attribute by which one finds it, and where the API has that: a field of the value, or `about.x`. */
  key?: { as: string; from: string }
  fields: Field[]
}

/** Words that Terraform keeps for itself at the top of a resource, and `for`, which begins something else inside braces. */
const OTHER_NAMES: Record<string, string> = { provider: 'git_provider', for: 'for_whom', count: 'how_many', connection: 'connection_slug', lifecycle: 'life', version: 'its_version' }
/** What the API writes and never reads back, and is no secret. */
const NO_SECRET = new Set(['sendEmail', 'cloneUrls', 'changesAt', 'acceptExcessRights', 'accepted'])

export const snake = (name: string): string => name.replace(/([a-z0-9])([A-Z])/g, '$1_$2').replaceAll('-', '_').toLowerCase()
/** `repositories` is `repository`, `security-searches` is `security_search`. */
export const singular = (kind: string): string => snake(kind).replace(/(ies|ches|s)$/, (end) => ({ ies: 'y', ches: 'ch', s: '' })[end]!)

class Reader {
  private readonly defs: Json
  constructor(private readonly kind: SettingsKind, private readonly info: SettingsKindInfo, private readonly whole: Json, private readonly heard: (path: string) => void) {
    this.defs = whole.$defs ?? {}
  }

  fields(): Field[] {
    return this.of(this.whole, '')
  }

  private at(schema: Json): Json {
    return schema.$ref ? this.at(this.defs[schema.$ref.split('/').at(-1)!]) : schema
  }

  private words(path: string): string {
    this.heard(path)
    const words = fieldWords(this.kind, path)
    if (words === undefined) throw new Error(`${this.kind}: nobody wrote what \`${path}\` is, in src/modules/settings-api/kinds/field-words.ts`)
    return words
  }

  /** The fields of an object. */
  private of(schema: Json, path: string): Field[] {
    return Object.entries<Json>(schema.properties).flatMap(([name, inner]) => this.field(name, inner, path ? `${path}.${name}` : name, (schema.required ?? []).includes(name)))
  }

  private field(name: string, inner: Json, path: string, required: boolean): Field[] {
    const { schema, nullable } = this.plain(inner)
    const top = !path.includes('.')
    const as = OTHER_NAMES[name] && (top || name === 'for') ? OTHER_NAMES[name] : snake(name)
    const ref = this.info.refs?.[path] ?? this.info.refs?.[`${path}[]`]
    // where the API wants to hear that there is nothing, that is what is left out
    const fallback = inner.default !== undefined ? inner.default : (schema.default ?? (nullable && required ? null : undefined))
    const more = {
      ...(nullable && { nullable: true as const }),
      ...(fallback !== undefined && { default: fallback }),
      ...(top && this.info.fixed?.includes(name) && { fixed: true as const }),
      ...(top && this.info.writeOnly?.includes(name) && { writeOnly: true as const, ...(!NO_SECRET.has(name) && { secret: true as const }) }),
      ...(ref && { ref: (this.info.refs![path] !== undefined || this.info.refs![`${path}[]`] !== undefined) && Object.hasOwn(this.whole.properties, ref) ? `=${snake(ref)}` : ref }),
    }
    const needed = required && !nullable && fallback === undefined ? { required: true as const } : {}
    const parts = this.parts(schema)
    if (parts) {
      const [text, object] = parts
      return [
        { name, as, words: this.words(path), ...this.shape(text, path, top), ...more },
        ...Object.keys(this.at(object).properties).map((part) => ({ name, part, as: `${as}_${snake(part)}`, words: this.words(schema.type === 'object' ? `${path}{}.${part}` : `${path}.${part}`), ...this.shape(this.partOf(schema, this.at(object).properties[part]), path, top), ...more, default: undefined })),
      ].map((f) => JSON.parse(JSON.stringify(f)) as Field)
    }
    return [{ name, as, words: this.words(path), ...this.shape(schema, path, top), ...needed, ...more }]
  }

  /** Without the `null` beside it. */
  private plain(inner: Json): { schema: Json; nullable: boolean } {
    const schema = this.at(inner)
    const any = (schema.anyOf ?? schema.oneOf) as Json[] | undefined
    if (!any) return { schema, nullable: false }
    const rest = any.filter((one) => one.type !== 'null')
    return rest.length === 1 ? { schema: this.at(rest[0]!), nullable: rest.length < any.length } : { schema: { ...schema, anyOf: undefined, oneOf: rest.map((one) => this.at(one)) }, nullable: rest.length < any.length }
  }

  /** Text or an object, alone or as the values of a map: the two. */
  private parts(schema: Json): [Json, Json] | null {
    const inner = schema.type === 'object' && schema.additionalProperties ? schema.additionalProperties : schema
    const any = inner.oneOf ?? inner.anyOf
    const [text, object] = [any?.find((one: Json) => this.at(one).type === 'string'), any?.find((one: Json) => this.at(one).type === 'object')]
    if (any?.length !== 2 || !text || !object) return null
    return [this.partOf(schema, text), object]
  }
  private partOf(schema: Json, one: Json): Json {
    return schema.type === 'object' && schema.additionalProperties ? { ...schema, additionalProperties: one } : one
  }

  private shape(inner: Json, path: string, top = false): Shape {
    const { schema } = this.plain(inner)
    const any = (schema.oneOf ?? schema.anyOf) as Json[] | undefined
    if (any) {
      const all = any.flatMap((one) => (one.anyOf ?? one.oneOf ?? [one]) as Json[]).map((one) => this.at(one))
      if (all.every((one) => one.type === 'object' && one.properties)) return { type: 'object', ...this.several(all, path) }
      // the id of something, or a word: both are text
      if (any.every((one) => one.type === 'string')) return { type: 'string' }
      return { type: 'any' }
    }
    if (schema.type === 'object') {
      if (schema.properties) return { type: 'object', fields: this.of(schema, path) }
      const of = this.shape(schema.additionalProperties, `${path}{}`)
      return of.type === 'any' ? of : { type: 'map', of }
    }
    if (schema.type === 'array') return { type: top && this.info.sets?.includes(path) ? 'set' : 'list', of: this.shape(schema.items, `${path}[]`), ...(schema.minItems && { minItems: schema.minItems }), ...(schema.maxItems && { maxItems: schema.maxItems }) }
    if (schema.type === 'integer' || schema.type === 'number') {
      const small = (n: unknown): n is number => typeof n === 'number' && Math.abs(n) < Number.MAX_SAFE_INTEGER
      return { type: schema.type === 'integer' ? 'int' : 'number', ...(small(schema.minimum) && { min: schema.minimum }), ...(small(schema.maximum) && { max: schema.maximum }) }
    }
    if (schema.type === 'boolean') return { type: 'bool' }
    // whatever somebody writes, such as the whole file of an entry of the company map
    if (schema.type === undefined && schema.enum === undefined && schema.const === undefined) return { type: 'any', nulls: true }
    const words = schema.enum ?? (schema.const !== undefined ? [schema.const] : undefined)
    const isId = schema.format === 'uuid'
    return {
      type: 'string',
      ...(words && { enum: words }),
      ...(schema.minLength && { minLength: schema.minLength }),
      ...(schema.maxLength && { maxLength: schema.maxLength }),
      ...(isId ? { pattern: 'id' } : schema.format === 'date-time' ? { pattern: 'time' } : schema.format === 'date' ? { pattern: 'day' } : schema.pattern && { pattern: schema.pattern }),
    }
  }

  /** One object with the fields of all shapes: each says for which of them it is there, or the object says what goes together. */
  private several(any: Json[], path: string): Pick<Shape, 'fields' | 'ways'> {
    const by = Object.keys(any[0]!.properties).find((name) => any.every((one) => one.properties[name]?.const !== undefined || one.properties[name]?.enum?.length === 1))
    const fields = new Map<string, Field>()
    if (!by) {
      const ways = any.map((one) => {
        const of = this.of(one, path)
        for (const { required: _, ...field } of of) if (!fields.has(field.as)) fields.set(field.as, field)
        return { needs: of.filter((f) => f.required).map((f) => f.as), may: of.filter((f) => !f.required).map((f) => f.as) }
      })
      return { fields: [...fields.values()], ways }
    }
    const words = any.map((one) => String(one.properties[by].const ?? one.properties[by].enum[0]))
    for (const [i, one] of any.entries()) {
      for (const field of this.of(one, path)) {
        const is = words[i]!
        const had = fields.get(field.as)
        if (field.name === by) { fields.set(field.as, { ...field, enum: [...new Set([...(had?.enum ?? []), is])] }); continue }
        const { required, ...rest } = field
        const when = { by: snake(by), in: [...(had?.when!.in ?? []), is], needed: [...(had?.when!.needed ?? []), ...(required ? [is] : [])] }
        // where two shapes have other limits, the platform says what is wrong
        fields.set(field.as, { ...(had && JSON.stringify(Object.keys(had)) !== JSON.stringify(Object.keys(rest)) ? { ...rest, minItems: undefined } : rest), when } as Field)
      }
    }
    return { fields: [...fields.values()].map((f) => JSON.parse(JSON.stringify(f)) as Field) }
  }
}

/** Every kind as the provider has it. `heard` gets each field whose words were asked for. */
export function providerKinds(heard: (kind: SettingsKind, path: string) => void = () => {}): Kind[] {
  return SETTINGS_KIND_NAMES.map((kind) => {
    const info: SettingsKindInfo = settingsKind(kind)
    const { title, why } = KIND_WORDS[kind]
    const from = info.key
    const about = from?.startsWith('about.') ? from.slice('about.'.length) : undefined
    return {
      kind,
      name: info.one ? snake(kind) : singular(kind),
      title,
      ...(why && { why }),
      one: info.one ?? false,
      may: info.may,
      isProtected: info.isProtected ?? false,
      scopes: settingsScopes(info.area),
      ...(from && { key: { as: snake(about ?? from), from } }),
      fields: new Reader(kind, info, z.toJSONSchema(SETTINGS_VALUES[kind], { io: 'input', unrepresentable: 'any' }) as Json, (path) => heard(kind, path)).fields().map((f) => sentences(f, info.may.includes('create'))),
    }
  })
}

const number = (n: number): string => n.toLocaleString('en-US', { maximumFractionDigits: 10 })
const ticked = (words: readonly string[], last = 'or'): string => {
  const all = words.map((w) => `\`${w}\``)
  return all.length > 1 ? `${all.slice(0, -1).join(', ')} ${last} ${all.at(-1)}` : (all[0] ?? '')
}
/** How a file says a value that the platform takes by itself. */
const said = (value: unknown): string => (typeof value === 'object' ? JSON.stringify(value).replaceAll('":', '" = ') : JSON.stringify(value))
/** Where a file gets the id from. */
const REFERENCE: Readonly<Record<string, string>> = { members: 'nexgile_member.x.user_id', repositories: 'data.nexgile_repository.x.id' }
const referenceTo = (kind: string): string => REFERENCE[kind] ?? `nexgile_${singular(kind)}.x.id`

/** The words of a field as a whole sentence, and in `more` what the schema says about whoever sets it: when it is there, which values, how much, and what holds when it is left out. */
function sentences(field: Field, isMade: boolean, top = true): Field {
  const inner: Shape = field.type === 'list' || field.type === 'set' || field.type === 'map' ? field.of! : field
  const out: string[] = []
  if (field.when) out.push(`Only with \`${field.when.by}\` = ${ticked(field.when.in)}${field.when.needed.length === field.when.in.length ? ', and needed there' : ''}.`)
  if (inner.enum && !inner.enum.every((word) => field.words.includes(`\`${word}\``))) out.push(`${inner === field ? 'One of' : 'Possible:'} ${ticked(inner.enum, inner === field ? 'or' : 'and')}.`)
  if (inner.ways) out.push(`Either ${inner.ways.map((w) => `${ticked(w.needs, 'and')}${w.may.length > 0 ? ` (and ${ticked(w.may)}, if there is one)` : ''}`).join(', or ')}.`)
  if (field.ref && !field.ref.startsWith('=')) out.push(`Such as \`${referenceTo(field.ref)}\`.`)
  const [least, most] = [field.min, field.max]
  if (least !== undefined && most !== undefined) out.push(`From ${number(least)} to ${number(most)}.`)
  else if (least !== undefined) out.push(`At least ${number(least)}.`)
  else if (most !== undefined) out.push(`At most ${number(most)}.`)
  if (field.maxItems !== undefined) out.push(`At most ${number(field.maxItems)}.`)
  if (field.type === 'string' && field.maxLength !== undefined && !field.enum && !field.pattern?.match(/^(id|time|day)$/)) out.push(`At most ${number(field.maxLength)} characters.`)
  if (field.default !== undefined && field.default !== null && (isMade || !top)) out.push(field.type === 'object' && top ? '' : `Left out: \`${said(field.default)}\`.`)
  if (field.fixed) out.push('Another one makes a new one and deletes the old one.')
  if (field.secret) out.push(`The state holds it; \`${field.as}_wo\` stands in no state.`)
  const inside = (s: Shape): Shape => ({ ...s, ...(s.fields && { fields: s.fields.map((f) => sentences(f, isMade, false)) }), ...(s.of && { of: inside(s.of) }) })
  return { ...field, ...inside(field), words: `${field.words}.`, ...(out.some(Boolean) && { more: out.filter(Boolean).join(' ') }) }
}

/** What a file says about a person, whom the platform has as an invitation first and then as a member. */
const MEMBER: readonly (Pick<Field, 'as' | 'type' | 'words'> & { is: 'required' | 'optional' | 'default' | 'read' })[] = [
  { as: 'email', type: 'string', is: 'required', words: 'The address the person signs in with. Another one is another person, unless this one has changed theirs.' },
  { as: 'role', type: 'string', is: 'required', words: '`admin`, `editor` or `viewer`. A role of your own comes on top with `nexgile_role_holder`. `owner` only for somebody who is one: who owns the organisation is decided on the page.' },
  { as: 'ends_on', type: 'string', is: 'optional', words: 'The last day of the person here, such as `2027-06-30`, at most a year away. Left out: there is none.' },
  { as: 'studio_approver', type: 'bool', is: 'default', words: 'Whether the person approves in Studio. Left out: `false`.' },
  { as: 'auditor', type: 'bool', is: 'default', words: 'Whether the person may read the audit log. Left out: `false`.' },
  { as: 'send_email', type: 'bool', is: 'optional', words: 'Whether the person gets an email with the invitation. With `false` you pass on the link of the page Members. Left out: `true`.' },
  { as: 'keep_on_destroy', type: 'bool', is: 'optional', words: 'When this goes out of the files: `true` leaves the person in the organisation. Otherwise they leave it, or their invitation ends.' },
  { as: 'id', type: 'string', is: 'read', words: 'The address in small letters.' },
  { as: 'user_id', type: 'string', is: 'read', words: 'The id of the person, as groups, rules and budgets want it. Empty until the invitation is accepted.' },
  { as: 'status', type: 'string', is: 'read', words: '`member`, `invited`, or `ended` when `ends_on` is over.' },
]
/** What a file says about every kind, beside its fields. `{…}` is filled in by the provider. */
const BESIDE = {
  id: 'The id at the platform.',
  idOrKey: 'The id at the platform. Give it or `{key}`.',
  key: 'Which one it is, by its name. Give it or `id`.',
  keep: 'When this goes out of the files: `true` leaves the setting as it is then. Otherwise it gets back what it had before the files.',
  cleared: 'Arguments that are to be empty: to leave one out keeps what is there. Possible: {names}.',
  unseen: 'As `{name}`, and it stands in no state and no plan. For Terraform and OpenTofu from 1.11 on. Raise `{name}_wo_version` to write it again.',
  version: 'Any number. Another one writes `{name}_wo` again.',
  details: 'What the platform says besides, and nobody can set.',
  organization: 'The id of the organisation.',
  person: 'The id of the person, as `id` here, by the name that it has where the files keep the person.',
  all: 'The ids of all of them.',
  ids: 'The id of each, by its `{key}`. A name that several have is left out.',
} as const

const AREAS: Readonly<Record<SettingsArea, string>> = { general: 'Organisation', people: 'People', git: 'Git', secrets: 'Secrets', network: 'Network', tools: 'AI, sources and systems', budgets: 'Budgets and limits', rules: 'Rules', workspaces: 'Workspaces and automations', company_map: 'Company map' }
const NAMES_OF_TYPES: Readonly<Record<Shape['type'], string>> = { string: 'String', bool: 'Boolean', int: 'Number', number: 'Number', list: 'List', set: 'Set', map: 'Map', object: 'Object', any: 'Any' }
const typeOf = (s: Shape): string => (s.of ? `${NAMES_OF_TYPES[s.type]} of ${typeOf(s.of)}` : NAMES_OF_TYPES[s.type])
const fill = (words: string, by: Record<string, string>): string => words.replace(/\{(\w+)\}/g, (_, name: string) => by[name]!)

interface Line { as: string; type: string; words: string; is: 'required' | 'optional' | 'read'; fields?: Field[]; mark?: string }
const whole = (f: Field): string => (f.more ? `${f.words} ${f.more}` : f.words)
function bullet(line: Line, deep = 0): string[] {
  const inside = (line.fields ?? []).flatMap((f) => bullet({ as: f.as, type: typeOf(f), words: line.is === 'read' ? f.words : whole(f), is: line.is, fields: fieldsIn(f), ...(f.required && line.is !== 'read' && { mark: 'needed' }) }, deep + 1))
  return [`${'  '.repeat(deep)}- \`${line.as}\` (${line.type}${line.mark ? `, ${line.mark}` : ''}) ${line.words}`, ...inside]
}
const fieldsIn = (s: Shape): Field[] | undefined => s.fields ?? (s.of ? fieldsIn(s.of) : undefined)

const page = (head: { title: string; area: string; description: string }, body: readonly string[]): string =>
  `---\npage_title: ${JSON.stringify(head.title)}\nsubcategory: ${JSON.stringify(head.area)}\ndescription: |-\n  ${head.description}\n---\n\n${body.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd()}\n`
const schema = (lines: readonly Line[]): string[] =>
  ([['required', 'Required'], ['optional', 'Optional'], ['read', 'Read-Only']] as const).flatMap(([is, title]) => {
    const some = lines.filter((l) => l.is === is).sort((a, b) => (a.as < b.as ? -1 : 1))
    return some.length === 0 ? [] : ['', `### ${title}`, '', ...some.flatMap((l) => bullet(l))]
  })

/** The names that the provider gives itself, beside the fields of a setting. */
const TAKEN = ['id', 'cleared', 'keep_on_destroy', 'details', 'organization_id']

const isResource = (k: Kind): boolean => k.kind !== 'members' && k.kind !== 'invitations' && (k.may.includes('create') || k.may.includes('change'))
const example = (path: string): string[] => ['```terraform', readFileSync(join(PROVIDER, 'examples', path), 'utf8').trimEnd(), '```']
const needsOf = (k: Kind, write: boolean): string => `The token needs the scope \`${write ? k.scopes.write : k.scopes.read}\`${write && k.isProtected ? ` and \`${SETTINGS_PROTECTED_SCOPE}\`: the page asks people to sign in again for this` : ''}.`

/** The attributes of the resource of a kind, as `internal/provider/schema.go` makes them; a test in Go compares the two. */
function linesOf(k: Kind): Line[] {
  const isMade = k.may.includes('create')
  const lines: Line[] = k.fields.flatMap((f): Line[] => {
    const line: Line = { as: f.as, type: typeOf(f), words: whole(f), is: isMade && f.required && !f.writeOnly ? 'required' : 'optional', fields: fieldsIn(f), ...(f.secret && { mark: 'sensitive' }) }
    if (!f.secret) return [line]
    return [line, { as: `${f.as}_wo`, type: typeOf(f), mark: 'write-only', words: fill(BESIDE.unseen, { name: f.as }), is: 'optional' }, { as: `${f.as}_wo_version`, type: 'Number', words: fill(BESIDE.version, { name: f.as }), is: 'optional' }]
  })
  if (isMade) return [...lines, { as: 'id', type: 'String', words: BESIDE.id, is: 'read' }]
  lines.push({ as: 'keep_on_destroy', type: 'Boolean', words: BESIDE.keep, is: 'optional' })
  const empty = k.fields.filter((f) => f.nullable && !f.writeOnly).map((f) => f.as).sort()
  if (empty.length > 0) lines.push({ as: 'cleared', type: 'Set of String', words: fill(BESIDE.cleared, { names: ticked(empty, 'and') }), is: 'optional' })
  if (k.one) return [...lines, { as: 'id', type: 'String', words: BESIDE.id, is: 'read' }]
  if (k.key!.from.startsWith('about.')) lines.push({ as: k.key!.as, type: 'String', words: BESIDE.key, is: 'optional' })
  return [...lines, { as: 'id', type: 'String', words: fill(BESIDE.idOrKey, { key: k.key!.as }), is: 'optional' }]
}

function resourcePage(k: Kind): string {
  const twice = k.fields.filter((f) => TAKEN.includes(f.as) || k.fields.some((g) => g !== f && (g.as === f.as || (g.secret && f.as.startsWith(`${g.as}_wo`)))))
  if (twice.length > 0) throw new Error(`${k.kind}: the provider has something else by the name of ${twice.map((f) => f.as).join(', ')}: give it another one in OTHER_NAMES`)

  const life = k.may.includes('create')
    ? 'What the files leave out is what the platform takes then.'
    : `${k.why ? '' : 'The platform has it from the start. '}The files change what they say and leave the rest as it is. When it goes out of the files it gets back what it had before.`
  const id = k.one ? SETTINGS_ONE : k.key ? `"<${k.key.as}>"` : '"<id>"'
  return page({ title: `nexgile_${k.name} Resource - nexgile`, area: AREAS[settingsKind(k.kind).area], description: `${k.title}.` }, [
    `# nexgile_${k.name} (Resource)`, '', `${k.title}.${k.why ? ` ${k.why[0]!.toUpperCase()}${k.why.slice(1)}.` : ''}`, '', `${life} ${needsOf(k, true)}`, '',
    '## Example Usage', '', ...example(`resources/nexgile_${k.name}/resource.tf`), '', '## Schema', ...schema(linesOf(k)), '',
    '## Import', '', `By ${k.one ? `\`${SETTINGS_ONE}\`` : k.key ? `its \`${k.key.as}\` or its id` : 'its id'}. The command \`write-files\` writes the blocks for everything that is there.`, '', '```shell', `terraform import nexgile_${k.name}.x ${id}`, '```',
  ])
}
function memberPage(): string {
  const lines: Line[] = MEMBER.map((m) => ({ as: m.as, type: NAMES_OF_TYPES[m.type], words: m.words, is: m.is === 'default' ? 'optional' : m.is }))
  return page({ title: 'nexgile_member Resource - nexgile', area: AREAS.people, description: 'A person of the organisation.' }, [
    '# nexgile_member (Resource)', '', 'A person of the organisation. Whoever is not there yet is invited, and what the files say counts from the moment they accept: apply once more then.', '',
    `An invitation that ended is made again with the next run. The token needs the scope \`${settingsScopes('people').write}\`.`, '',
    '## Example Usage', '', ...example('resources/nexgile_member/resource.tf'), '', '## Schema', ...schema(lines), '',
    '## Import', '', 'By the address, or by the id of the person.', '', '```shell', 'terraform import nexgile_member.x "mia@example.com"', '```',
  ])
}
function sourcePage(k: Kind): string {
  const lines: Line[] = k.fields.filter((f) => !f.writeOnly && f.as !== (k.one ? undefined : k.key?.as)).map((f) => ({ as: f.as, type: typeOf(f), words: f.words, is: 'read', fields: fieldsIn(f) }))
  const [name, how] = [`nexgile_${k.name}`, k.one ? '' : k.key ? `  ${k.key.as} = "…"\n` : '  id = "…"\n']
  if (k.one) lines.push({ as: 'organization_id', type: 'String', words: BESIDE.organization, is: 'read' })
  if (k.kind === 'members') lines.push({ as: 'user_id', type: 'String', words: BESIDE.person, is: 'read' })
  if (!k.one && k.key) lines.push({ as: k.key.as, type: 'String', words: BESIDE.key, is: 'optional' })
  lines.push({ as: 'details', type: 'Any', words: BESIDE.details, is: 'read' }, { as: 'id', type: 'String', words: !k.one && k.key ? fill(BESIDE.idOrKey, { key: k.key.as }) : BESIDE.id, is: k.one ? 'read' : k.key ? 'optional' : 'required' })
  return page({ title: `${name} Data Source - nexgile`, area: AREAS[settingsKind(k.kind).area], description: `${k.title}, as it is now.` }, [
    `# ${name} (Data Source)`, '', `${k.title}, as it is now, whoever made it. ${needsOf(k, false)}`, '', '## Example Usage', '', '```terraform', how ? `data "${name}" "x" {\n${how}}` : `data "${name}" "this" {}`, '```', '', '## Schema', ...schema(lines),
  ])
}
function namesPage(k: Kind): string {
  const name = `nexgile_${snake(k.kind)}`
  const lines: Line[] = [{ as: 'all', type: 'List of String', words: BESIDE.all, is: 'read' }]
  if (k.key) lines.push({ as: 'ids', type: 'Map of String', words: fill(BESIDE.ids, { key: k.key.as }), is: 'read' })
  return page({ title: `${name} Data Source - nexgile`, area: AREAS[settingsKind(k.kind).area], description: `${k.title}: all that there are.` }, [
    `# ${name} (Data Source)`, '', `${k.title}: all that there are, by their names. ${needsOf(k, false)}`, '', '## Example Usage', '', '```terraform', `data "${name}" "all" {}`, '```', '', '## Schema', ...schema(lines),
  ])
}
function indexPage(kinds: readonly Kind[]): string {
  const areas = Map.groupBy(kinds.filter((k) => isResource(k) || k.kind === 'members'), (k) => AREAS[settingsKind(k.kind).area])
  return page({ title: 'Provider: Nexgile', area: '', description: 'The settings of an organisation of Nexgile as files.' }, [
    '# Nexgile Provider', '', 'The settings of an organisation as files: with a review, a plan, and a way back. What a page under **Settings** can set, a file can set too, with the same rights, limits and rows in the audit log.', '',
    '## Example Usage', '', ...example('provider/provider.tf'), '',
    'The token is an [API token](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/docs/cloud/api-tokens.md) of a person or of the organisation. How to take over an organisation that exists, what happens to secrets and what to do when something fails stands in the [guide](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/docs/cloud/settings-as-code.md).', '',
    '## Schema', '', '### Optional', '',
    '- `organization` (String) The organisation: its name in the address of the page, or its id. Or `NEXGILE_ORG` in the environment.',
    '- `token` (String, sensitive) An API token with the scopes of what the files set, and `org:read` when `organization` is a name. Better `NEXGILE_TOKEN` in the environment than a file.',
    '- `url` (String) The address of the platform, such as `https://app.example.com`. Or `NEXGILE_URL` in the environment.', '',
    '## Resources', '', ...[...areas].flatMap(([area, some]) => [`### ${area}`, '', ...some.map((k) => `- [\`nexgile_${k.name}\`](resources/${k.name}.md) ${k.kind === 'members' ? 'People, and whoever is invited' : k.title}`), '']),
  ])
}

/** Every file that this script writes, by its path in the folder of the provider. */
export function providerFiles(): Map<string, string> {
  const kinds = providerKinds()
  const files = new Map([
    [KINDS_FILE, `${JSON.stringify({ one: SETTINGS_ONE, protectedScope: SETTINGS_PROTECTED_SCOPE, beside: BESIDE, member: MEMBER, kinds }, null, 1)}\n`],
    ['docs/index.md', indexPage(kinds)],
    ['docs/resources/member.md', memberPage()],
  ])
  for (const k of kinds) {
    if (isResource(k)) files.set(`docs/resources/${k.name}.md`, resourcePage(k))
    files.set(`docs/data-sources/${k.name}.md`, sourcePage(k))
    if (!k.one) files.set(`docs/data-sources/${snake(k.kind)}.md`, namesPage(k))
  }
  return files
}
/** The pages that are there, by the same paths. */
export function providerPages(): string[] {
  return ['docs/resources', 'docs/data-sources'].flatMap((folder) => (existsSync(join(PROVIDER, folder)) ? readdirSync(join(PROVIDER, folder)).map((name) => `${folder}/${name}`) : []))
}

if (import.meta.main) {
  const files = providerFiles()
  for (const [path, text] of files) {
    mkdirSync(dirname(join(PROVIDER, path)), { recursive: true })
    writeFileSync(join(PROVIDER, path), text)
  }
  for (const path of providerPages()) if (!files.has(path)) rmSync(join(PROVIDER, path))
  console.log(`wrote ${files.size} files in ${PROVIDER}`)
}

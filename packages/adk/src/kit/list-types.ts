/**
 * What the functions of a list give, as types: `input.lines.mergedWith(input.prices, 'part = number')` has the fields of both, and the editor
 * offers them. Where a name is not known, such as one that a program puts together, the type is a value without a schema.
 */
import type { Field, FieldSpec, HoldsOf, Shape } from './data.ts'

/** The fields of an item, or none when it is a simple value. */
export type FieldsOf<Item> = HoldsOf<Item> extends { kind: 'object'; of: infer Inside extends Shape } ? Inside : Record<never, never>
type Name<Fields> = keyof Fields & string

/** The name of a field of an item, or the path to one inside it: `'customer.country'`. */
export type FieldPath<Item> = [FieldSpec] extends [Item] ? string : Name<FieldsOf<Item>> | `${Name<FieldsOf<Item>>}.${string}`

type Trimmed<Text extends string> = Text extends ` ${infer Rest}` | `${infer Rest} ` ? Trimmed<Rest> : Text
/** `'part, plant = site'` as `'part' | 'plant = site'`. */
type Parts<Text extends string> = Text extends `${infer First},${infer Rest}` ? Trimmed<First> | Parts<Rest> : Trimmed<Text>
type LeftOf<Part extends string> = Part extends `${infer Left}=${string}` ? Trimmed<Left> : Part
type RightOf<Part extends string> = Part extends `${string}=${infer Right}` ? Trimmed<Right> : Part
type LastOf<Path extends string> = Path extends `${string}.${infer Rest}` ? LastOf<Rest> : Path

/** The field at a path. */
export type FieldAt<Fields, Path extends string> = Path extends keyof Fields
  ? Fields[Path] extends FieldSpec ? Fields[Path] : FieldSpec
  : Path extends `${infer First}.${infer Rest}` ? (First extends keyof Fields ? FieldAt<FieldsOf<Fields[First]>, Rest> : FieldSpec) : FieldSpec

type AsShape<Fields> = { readonly [Name in keyof Fields]: Fields[Name] extends FieldSpec ? Fields[Name] : FieldSpec }

/** Two items as one. A name that both have gets `_2` behind it in the second one, and a key stands once. */
export type Merged<Item, Other, Key extends string> = [FieldSpec] extends [Item] ? FieldSpec : [FieldSpec] extends [Other] ? FieldSpec : AsShape<
  FieldsOf<Item> & { [One in Exclude<Name<FieldsOf<Other>>, RightOf<Parts<Key>>> as One extends keyof FieldsOf<Item> ? `${One}_2` : One]: FieldsOf<Other>[One] }
>

/** The fields that are named in one text, each under its last name. */
type Named<Item, Paths extends string> = { [Path in Parts<Paths> as LastOf<Path>]: FieldAt<FieldsOf<Item>, Path> }

export type Grouped<Item, Key extends string> = [FieldSpec] extends [Item] ? FieldSpec : AsShape<Named<Item, Key> & { items: Item extends FieldSpec ? Field<{ kind: 'list'; of: Item }, false> : FieldSpec }>
export type Summed<Item, Key extends string, What extends string> = [FieldSpec] extends [Item] ? FieldSpec : AsShape<Named<Item, Key> & Named<Item, What>>

/** What an item holds when it is a list, or what stands in its field. */
export type Inside<Item, Path extends string> = HoldsOf<[Path] extends [''] ? Item : FieldAt<FieldsOf<Item>, Path>> extends { kind: 'list'; of: infer One extends FieldSpec } ? One : FieldSpec

/** What a step `data` adds to each item of a list, by the name of the field. */
export type With<Item, More extends object> = [FieldSpec] extends [Item] ? FieldSpec : AsShape<Omit<FieldsOf<Item>, keyof More> & More>

type CellKinds = { text: 'text'; whole: 'integer'; decimal: 'decimal'; date: 'date'; time: 'date-time'; boolean: 'boolean' }
type KindOf<Column extends string> = Column extends `${string}:${infer Kind}` ? (Trimmed<Kind> extends `${infer Is}?` ? CellOf<Trimmed<Is>> : CellOf<Trimmed<Kind>>) : 'text'
type CellOf<Kind extends string> = Kind extends keyof CellKinds ? CellKinds[Kind] : FieldSpec
type NameOf<Column extends string> = Trimmed<LeftOf<Column extends `${infer Before}:${string}` ? Before : Column>>

/** One row of a table: `'part = Part number, price: decimal'` is `{ part: 'text', price: 'decimal' }`. */
export type Row<Columns extends string> = string extends Columns ? FieldSpec : { readonly [Column in Parts<Columns> as NameOf<Column>]: KindOf<Column> }

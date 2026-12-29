/**
 * What the order `fields` says and brings (CNX-8): which fields the records of a company have in one of its systems, so that whoever builds an
 * agent chooses them and types no name. Studio has no way to a system of a customer.
 *
 * Only an area for tests takes it, and only for a connection that signs in by itself. What comes back are names, kinds, lengths and the
 * choices of a list: how the company has set its system up. No value of a record has a place in it.
 */
import { z } from 'zod'
import { ID_PATTERN } from '../schema/text.ts'

export const FIELDS_LIMITS = {
  /** Kinds of records, and fields of one kind. A system with more of them says that there are more. */
  kinds: 5_000,
  fields: 2_000,
  /** Choices of one field, as many as a package can hold, and of all fields together. */
  choices: 500,
  allChoices: 20_000,
  /** Kinds that a field for the number of another record can name. */
  to: 50,
  /** Characters of a name or a title, of the value of a choice, and of what people wrote about a field. */
  name: 300,
  value: 1_000,
  about: 500,
} as const
const L = FIELDS_LIMITS

const Id = z.string().max(100).regex(ID_PATTERN)
const Name = z.string().min(1).max(L.name)
const Count = z.int().min(0).max(1_000_000_000)

/** `kinds`: which kinds of records there are. `fields`: the fields of one of them. */
export const FieldsWork = z.discriminatedUnion('do', [z.object({ do: z.literal('kinds') }), z.object({ do: z.literal('fields'), kind: Name })])
export type FieldsWork = z.infer<typeof FieldsWork>

/** A ready connection of an area whose system says which fields a company has. `app` is the id of the system. */
export const SystemWithFields = z.object({ connection: Id, app: Id })
export type SystemWithFields = z.infer<typeof SystemWithFields>

const Kind = { /** As the system calls it: `Case`. */ kind: Name, title: Name }
export const CompanyKinds = z.object({
  /** Such as `Salesforce`. */
  system: Name,
  kinds: z.array(z.object(Kind)).max(L.kinds),
  /** Kinds that had no room in the list. */
  more: Count,
})
export type CompanyKinds = z.infer<typeof CompanyKinds>

export const COMPANY_FIELD_TYPES = ['text', 'integer', 'decimal', 'boolean', 'date', 'date-time', 'choice', 'choices', 'record', 'other'] as const
export const CompanyField = z.object({
  /** As a package writes it. */
  name: Name,
  title: Name,
  /** `record`: the number of another record. `other`: nothing that a package can hold, and also a kind of a newer program. */
  type: z.enum(COMPANY_FIELD_TYPES).catch('other'),
  /** Of a `choice` and of `choices`: what a package writes, and what people see. */
  choices: z.array(z.object({ value: z.string().min(1).max(L.value), title: Name })).max(L.choices).optional(),
  /** The list of choices is not whole, because it is too long: no package can hold it then. */
  hasMoreChoices: z.literal(true).optional(),
  /** Of a `record`: the kinds that it may name. */
  to: z.array(Name).max(L.to).optional(),
  /** The most characters of a text. */
  most: Count.optional(),
  /** A new record needs it. */
  isNeeded: z.literal(true).optional(),
  /** The account may read it and not write it. */
  isFixed: z.literal(true).optional(),
  /** What people wrote about it over there. It comes from outside: for the person who chooses, and never for a model. */
  about: z.string().max(L.about).optional(),
})
export type CompanyField = z.infer<typeof CompanyField>

export const CompanyFields = z.object({
  system: Name,
  ...Kind,
  /** Those that the account of the connection may see. */
  fields: z.array(CompanyField).max(L.fields),
  more: Count,
})
export type CompanyFields = z.infer<typeof CompanyFields>

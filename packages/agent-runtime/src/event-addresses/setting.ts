/**
 * What an area says about the addresses to which other systems send events (FLW-2, #2063), as settings `eventAddresses.<name>`. A start of a package
 * keeps its workflow, its case, its rights and its limits: the area says how the sender signs, which events are taken, and what of the message becomes
 * which value of the run. An area can also make addresses of its own, for a workflow that a package has. The secret is never a part of it.
 */
import { FieldNameSchema, IdSchema, JsonSchema } from '@nexgile/agent-spec/schema'
import { z } from 'zod'
import type { Json } from '../contracts/json.ts'
import { namedPlace } from '../secrets/places.ts'
import { certificateOf } from './certificate.ts'
import { secretOfForm, signedPieces } from './forms.ts'
import { LONGEST_PLACE, readPlace } from './place.ts'

/** In one area. The page finds one of them by its words. */
export const MOST_ADDRESSES = 500
export const MOST_KILOBYTES = 5_120
export const DEFAULT_PER_MINUTE = 6_000
export const MOST_PER_MINUTE = 60_000
/** So long the message of an event is kept, at most and without another word. */
export const MOST_KEEP_DAYS = 14
const MOST_CERTIFICATES = 10

export const SIGN_FORMS = ['standard', 'github', 'gitlab', 'stripe', 'shopify', 'slack', 'jira', 'salesforce', 'graph', 'hmac', 'header', 'basic', 'certificate'] as const
export type SignForm = (typeof SIGN_FORMS)[number]

/** Those that the server, the proxy or the message itself needs: a secret in one of them never arrives. */
const TAKEN_HEADERS = ['host', 'content-length', 'content-type', 'transfer-encoding', 'connection', 'upgrade', 'te', 'trailer', 'expect', 'cookie']
const HeaderName = z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9-]{0,99}$/, 'is no name of a header, such as "x-signature"')
  .refine((name) => !TAKEN_HEADERS.includes(name), 'is a header that the connection needs for itself')
const Before = z.string().max(40).regex(/^[\x20-\x7e]*$/, 'can only have letters without accents, digits and usual signs').describe('What stands in front of it in the header, such as "sha256=" or "Bearer ".')
const PlaceText = z.string().max(LONGEST_PLACE).refine((text) => readPlace(text) !== null, 'is no place in a message. Write "body.customer.id", "headers.x-event", "event", "id" or "at"')
const OwnPlace = PlaceText.refine((text) => /^(?:body|headers)\b/.test(text), 'has to stand in the message: "body.id" or "headers.x-event-id"')
const Names = z.array(z.string().trim().min(1).max(200)).min(1).max(20)
const certificateShape = {
  certificates: z.array(z.string().max(20_000).refine((pem) => certificateOf(pem) !== null, 'is no certificate. It begins with "-----BEGIN CERTIFICATE-----"')).min(1).max(MOST_CERTIFICATES).describe('The certificate of the sender itself, or that of who has issued it, as the text of a PEM file.'),
  names: Names.describe('One of these names has to stand in the certificate of the sender.').optional(),
}
/** Whoever issues certificates does it for others too. */
function saysWhose({ certificates, names }: { certificates: readonly string[]; names?: readonly string[] | undefined }, ctx: z.RefinementCtx): void {
  if (names === undefined && certificates.some((pem) => certificateOf(pem)?.ca)) ctx.addIssue({ code: 'custom', path: ['names'], message: 'is missing: the one that has issued the certificate issues them for others too, so say whose it has to be' })
}

const plain = <F extends SignForm>(form: F) => z.strictObject({ form: z.literal(form) })
const Signs = z.discriminatedUnion('form', [
  plain('standard'), plain('github'), plain('gitlab'), plain('stripe'), plain('shopify'), plain('slack'), plain('jira'), plain('graph'),
  z.strictObject({
    form: z.literal('salesforce'),
    organization: z.string().regex(/^00D[A-Za-z0-9]{12}(?:[A-Za-z0-9]{3})?$/, 'is no id of an organisation. It begins with 00D and has 15 or 18 letters and digits').describe('The id of the organisation at Salesforce.'),
    certificate: z.strictObject(certificateShape).superRefine(saysWhose).describe('When Salesforce signs in with its certificate. Without it, a key stands in the address.').optional(),
  }),
  z.strictObject({
    form: z.literal('hmac'),
    header: HeaderName.describe('Where the signature stands.'),
    hash: z.enum(['sha256', 'sha512', 'sha1']).optional(),
    encoding: z.enum(['hex', 'base64']).optional(),
    before: Before.optional(),
    signs: z.string().max(300).refine((text) => signedPieces(text) !== null, 'has to have {body} once, and beside it only headers such as {headers.x-time} and fixed signs').describe('What is signed. Without it, the body: "{headers.x-time}.{body}".').optional(),
    time: OwnPlace.describe('Where the time of the signature stands. An older one than five minutes is refused.').optional(),
  }).superRefine(({ header, time, signs = '{body}' }, ctx) => {
    const place = time === undefined ? null : readPlace(time)
    if (place?.of === 'headers' && !signedPieces(signs)?.some((piece) => 'header' in piece && piece.header === place.name)) ctx.addIssue({ code: 'custom', path: ['time'], message: `is not signed, so anybody could write another one. Add {headers.${place.name}} to what is signed` })
    if (signedPieces(signs)?.some((piece) => 'header' in piece && piece.header === header)) ctx.addIssue({ code: 'custom', path: ['signs'], message: 'names the header of the signature itself' })
  }),
  z.strictObject({ form: z.literal('header'), header: HeaderName.describe('Where the key stands.'), before: Before.optional() }),
  z.strictObject({ form: z.literal('basic'), user: z.string().min(1).max(100).regex(/^[^:\x00-\x1f\x7f]+$/, 'cannot have a colon') }),
  z.strictObject({ form: z.literal('certificate'), ...certificateShape }).superRefine(saysWhose),
])
export type Sign = z.output<typeof Signs>

/** Not a union: that would name the mistake of one of the two at both. */
const Given = z
  .strictObject({
    from: PlaceText.describe('Where it stands in the message: "body.customer.id".').optional(),
    or: JsonSchema.describe('What the run gets when nothing stands there.').optional(),
    value: JsonSchema.describe('The same for every event.').optional(),
  })
  .superRefine(({ from, or, value }, ctx) => {
    if ((from === undefined) === (value === undefined)) ctx.addIssue({ code: 'custom', message: 'has to be a place in the message, {"from": "body.id"}, or a fixed value, {"value": "web"}' })
    else if (value !== undefined && or !== undefined) ctx.addIssue({ code: 'custom', path: ['or'], message: 'belongs to a place in the message' })
  }) as unknown as z.ZodType<{ from: string; or?: Json } | { value: Json }>
export type GivenValue = z.output<typeof Given>

/** Never the word of the sender itself: an administrator has written down which choice belongs to which word. */
const MOST_WORDS = 1_000
const ChosenByEvent = z
  .strictObject({
    key: IdSchema.describe('The same choice for every event: "south".').optional(),
    from: PlaceText.describe('Where the word stands in the message that says it: "body.branch".').optional(),
    keys: z.record(z.string().min(1).max(200), IdSchema).refine((all) => Object.keys(all).length > 0 && Object.keys(all).length <= MOST_WORDS, `has between 1 and ${MOST_WORDS.toLocaleString('en-US')} words`)
      .describe('Which choice belongs to which word: {"DE-01": "south"}. An event with another word is refused.').optional(),
  })
  .superRefine(({ key, from, keys }, ctx) => {
    if (key !== undefined ? from !== undefined || keys !== undefined : from === undefined || keys === undefined) ctx.addIssue({ code: 'custom', message: 'has to be one choice, {"key": "south"}, or a place in the message with the words that stand there, {"from": "body.branch", "keys": {"DE-01": "south"}}' })
  })

/** The secret of before holds for so long after a new one is there, so that the other system can change without a hurry. */
export const OLD_SECRET_MS = 24 * 3_600_000

export const addressSchema = z.strictObject({
  title: z.string().trim().min(1).max(200).describe('What people call it.').optional(),
  sign: Signs.describe('How the other system shows that an event is from it.'),
  secret: namedPlace.describe('A secret of the area with which the other system signs, by its name: { named: "shop-key" }. Without it, the address has one of its own.').optional(),
  event: OwnPlace.describe('Where the name of what happened stands, for a system that is not known here.').optional(),
  id: OwnPlace.describe('Where the id of the event stands. The same id twice makes one run.').optional(),
  take: z.array(z.string().trim().min(1).max(200)).min(1).max(100).refine((all) => new Set(all).size === all.length, 'names an event twice')
    .describe('Only these events: "order.returned", or "order.*" for all that begin so. The others are answered and make no run.').optional(),
  input: z.record(FieldNameSchema, Given).describe('Which value of the run comes out of which place of the message. Without it, the message is the input.').optional(),
  connections: z.record(IdSchema, ChosenByEvent).describe('Which of several connections of the area the run works with, by what the package calls it. Without it, the usual one.').optional(),
  most: z.strictObject({
    kilobytes: z.int().min(1).max(MOST_KILOBYTES).describe(`The largest message. Without it, 1024, or 7850 where the area takes files.`).optional(),
    perMinute: z.int().min(1).max(MOST_PER_MINUTE).describe(`So many messages in a minute. Without it, ${DEFAULT_PER_MINUTE}.`).optional(),
  }).describe('Limits of this address.').optional(),
  keepDays: z.int().min(0).max(MOST_KEEP_DAYS).describe(`So many days the messages are kept. Without it, ${MOST_KEEP_DAYS}. 0 keeps none.`).optional(),
  case: z.enum(['workflow', 'each_event']).describe('For an address of the area: which events belong to one case. As the workflow says, or each event is a case of its own.').optional(),
}).superRefine((all, ctx) => {
  if (all.secret !== undefined && secretOfForm(all.sign as Sign) === 'none') ctx.addIssue({ code: 'custom', path: ['secret'], message: 'is not needed: the other system shows its certificate' })
  if (all.take !== undefined && ['hmac', 'header', 'basic', 'certificate'].includes(all.sign.form) && all.event === undefined) ctx.addIssue({ code: 'custom', path: ['event'], message: 'is missing: to take only some events, it has to be known where their name stands' })
})
export type EventAddress = z.output<typeof addressSchema>
export type EventAddresses = Readonly<Record<string, EventAddress>>

/** What an address of the area cannot leave out, and what one of a package cannot say. */
export function problemsOfAddress(isOwn: boolean, address: EventAddress): Array<{ path: string[]; message: string }> {
  if (!isOwn) return address.case ? [{ path: ['case'], message: 'belongs to an address that the area has made. One of a package has the case that the package names' }] : []
  return address.title === undefined ? [{ path: ['title'], message: 'is missing: an address that the area makes needs a title' }] : []
}

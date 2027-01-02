/**
 * `apps/<id>/app.yaml`: one ready connection. It says what a system can do for an agent, how somebody signs in, which right each action
 * needs, and how a call looks. From this alone come the choice in Studio, the check of a package, the page in the Console, the calls of the
 * Runtime and the common list of tests. A system needs no TypeScript, unless HTTP cannot say something (`code`).
 *
 * Whoever changes the input, the output or the meaning of an action gives it a new `version` and moves the old one into `older`: a release
 * names the version that it was tested with. (docs/agents/ready-connections.md)
 */
import { z } from 'zod'
import { CONTENT_SHAPES } from '@nexgile/agent-spec/content-rules'
import { DataSchemaSchema, DateSchema, DurationSchema, FieldNameSchema, HeaderNameSchema, IdSchema, ObjectDataSchema, PathSchema, text, type DataSchema, type ObjectData } from '@nexgile/agent-spec/schema'
import { FieldsSchema, PlaceSchema, type Place } from './places.ts'
import { ASKS_FIRST, entryOf, GROUPS, hoursOf, LANGUAGES, NO_WAY_BACK, rightsOf } from './parts.ts'
import { referencesIn } from '../references.ts'
import { type AppRequest, filesSentBy, RequestSchema, RUN_NAMES } from './request.ts'

const inBoth = <T extends z.ZodType>(one: T) => z.strictObject({ en: one, de: one })
const line = (max: number) => text({ max, lines: 'one' })
export const WordsSchema = inBoth(line(200))
export type Words = z.infer<typeof WordsSchema>
const SearchWordsSchema = inBoth(z.array(line(60)).max(40)).describe('Words that people use for it, beside those of the title.')

const address = line(2_000).refine((value) => /^https:\/\/[^\s/?#]+/.test(value.replace(/\$\{(?:settings\.\w+|account)\}/g, 'x')), { error: 'Write a full address that begins with "https:".' })
const link = address.describe('An address for a person.')
/** Every host below one name, and the name itself, for the files of a system that has many stores. Not below a name such as "com". */
const ANY_HOST = /^https:\/\/\*(?:\.[a-z0-9-]+){2,}$/
const isPattern = (value: string): boolean => { try { return new RegExp(value) instanceof RegExp } catch { return false } }

const SettingSchema = z.strictObject({
  title: WordsSchema,
  example: line(200),
  /** What the value has to look like. It stands in an address, so by default it is one part of the name of a host. */
  pattern: line(200).refine(isPattern, { error: 'This is no pattern.' }).optional(),
  optional: z.literal(true).describe('Everything works without it, only the system tells nothing by itself. It can stand in "event" of a start, in "own_server", in "own_tokens" and the address of such an interface, and beside a key or a program when there is another way to sign in: then whoever signs in like that needs it.').optional(),
}).describe('Something that an administrator fills in, such as the name of the site.')

const DayHeaderSchema = z.string().regex(/^[A-Za-z][A-Za-z0-9-]{0,99}$/, 'Write the name of a header: "Sforce-Limit-Info".')
/** Where a system says how many calls of the day the whole company has used. */
const SaysDaySchema = z
  .union([
    z.strictObject({ header: DayHeaderSchema, name: z.string().regex(/^[\w-]{1,60}$/).describe('What stands before "=" in it: "api-usage" in "api-usage=10018/100000".') }),
    z.strictObject({ all: DayHeaderSchema.describe('How many calls there are in a day.'), left: DayHeaderSchema.describe('How many of them are left.') }),
  ])
  .describe('The headers of each answer in which the system says how many calls the whole company has used of those that it takes in a day. The Runtime stops before the last ones and leaves them for the other programs of the company.')

/** What a system counts by the address on the internet from which it is asked. */
const TogetherSchema = z
  .strictObject({
    at: z.array(IdSchema).min(1).describe('The names in "addresses" that count as one.'),
    every: DurationSchema.describe('One call at a time, and the next one begins no sooner than so long after the one before: "3s".').optional(),
    per_hour: z.int().min(1).max(10_000_000).describe('So many calls in one hour.').optional(),
  })
  .refine(({ every, per_hour: perHour }) => (every === undefined) !== (perHour === undefined), { error: 'Say either "every" or "per_hour".' })
  .describe('The system knows us by our address on the internet and by no account. So this holds for all areas of the Runtime and all copies of its program together, however many connections there are.')

/** How the secret of a connection is sent when it is a key. */
const KeySignInSchema = z.strictObject({
  as: z.union([
    z.literal('bearer'),
    z.literal('user').describe('The key stands in the place of the name of the user (HTTP Basic), and the password says nothing.'),
    z.strictObject({
      header: z.union([z.literal('Authorization'), HeaderNameSchema]),
      with: line(500).refine((value) => value.split('${key}').length === 2, { error: 'Write ${key} once, where the key stands.' }).describe('What stands around the key, for a system that wants a word of its own in front of it, "Bot ${key}", or a setting beside it: OAuth app="${settings.app_key}", token="${key}".').optional(),
      in_address: z.strictObject({ name: z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,49}$/, { error: 'Write the name behind the "?", such as "key".' }), at: z.array(IdSchema).min(1) }).describe('These of the addresses take the key only behind the "?", under this name, and no header: { name: key, at: [maps] }.').optional(),
      signs: z
        .strictObject({ at: z.array(IdSchema).min(1), title: WordsSchema.describe('What these words are called for whoever fills in the secret.') })
        .describe('These of the addresses never get the key. Each request there brings a token for five minutes (JWT, HS256) that other words of the secret have signed, which both sides know: { at: [hooks], title: { en: ..., de: ... } }. A connection does without these words, and then nothing goes there.')
        .optional(),
      asks_itself: PathSchema.describe('A request to exactly this path of "api" gets the key behind it, for a system that answers there what a key may do: "/1/keys".').optional(),
    }).describe('The key stands in this header as it is. With "Authorization", there is no word in front of it.'),
    z.strictObject({ path: z.string().regex(/^\/[a-z][a-z0-9-]{0,29}$/, { error: 'Write what stands in front of the key in the address, such as "/bot".' }) }).describe('The key is a part of the address, right behind this: "https://api.example.com/bot<key>/messages".'),
    z.strictObject({ basic: line(200).describe('The name of the user, such as "${settings.mail}". The key is the password.') }),
  ]),
  title: WordsSchema.describe('What the key is called over there.'),
  from: link.describe('Where a person makes one.'),
  rights: z
    .union([z.enum(['all', 'not_told']), z.strictObject({ told_at: PlaceSchema.describe('Where the list of its rights stands in the answer of "account".') })])
    .describe('"all": a key may do everything that its owner may. "not_told": the system does not say what it may do. { told_at: acl }: it says so when it is asked for the account, and the test of a connection names what is missing.'),
  first: z
    .strictObject({ title: WordsSchema.describe('What this key is called over there.'), rights: z.array(line(500)).min(1).max(20) })
    .describe('A smaller key that is enough for some of the actions. The page asks for it first, and a new connection allows only what it opens.')
    .optional(),
})
/** The page on which a person agrees (OAuth 2.0 with PKCE). It connects each person, and also an account that belongs to the area. */
const ConsentSchema = z.strictObject({
  authorize_url: address,
  token_url: address,
  client_in: z.enum(['header', 'body']).describe('Where the client and its secret stand when a token is asked for. Without it, in the header.').optional(),
  between_rights: z.enum([' ', ',']).describe('What stands between two rights. Without it, a space.').optional(),
  always: z.array(line(500)).max(20).describe('What is asked for beside the rights of the actions, such as "offline_access".').optional(),
  optional_as: z.string().regex(/^[a-z_]{1,50}$/).describe('The name behind the "?" for the rights with "larger_plan". The service leaves out those that the account does not have, and refuses the whole sign-in when they stand among the others.').optional(),
  scope: line(500).describe('What is asked for in place of "always" and the rights of the actions, for a system with one right for all: "https://${settings.site}.example.com/use offline_access".').optional(),
  asks_rights: z.literal(false).describe('The rights of the actions are not asked for: whoever registers the program gives them to it.').optional(),
  extra: z.record(line(100), line(500)).describe('More for the address of the page, such as "access_type: offline".').optional(),
  asks_in: z.literal('json').describe('How a token is asked for, where the service takes no form.').optional(),
  pkce: z.literal(false).describe('The service knows nothing of PKCE (RFC 7636) and refuses a field that it does not know. Then the state and the secret of the client alone keep the answer safe.').optional(),
  told_in: z.enum(['scope', 'permissions', 'nowhere']).describe('Where the answer with the token says which rights it has. Without it, in "scope".').optional(),
  told_after: line(200).describe('What the answer with the token can write in front of a right, such as "https://graph.microsoft.com/". "rights" has them without it.').optional(),
  answer_at: PlaceSchema.describe('The answer for the code can stand at this place, and not at the top as everybody else has it.').optional(),
  renews_itself: z
    .strictObject({
      change: z.strictObject({ url: address, grant: line(100) }).describe('The access that a code gives ends soon. Here it is changed for a long one, with the secret of the client behind the "?".'),
      renew: z.strictObject({ url: address, grant: line(100) }).describe('Here a long access gets a new end. It alone stands behind the "?".'),
      after: DurationSchema.describe('How old an access has to be before that. It is renewed as soon as it is used after this time, so one that is used now and then never ends.'),
    })
    .describe('The service gives nothing beside an access with which a new one could be had: an access is renewed with itself, before its end.')
    .optional(),
})
/** The area signs in as a program, without a person (client credentials). */
const ProgramSignInSchema = z.strictObject({
  token_url: address,
  client_in: z.enum(['header', 'body']).optional(),
  scope: line(500).optional(),
  asks_rights: z.literal(true).describe('The rights of the actions are asked for with "scope", with a space between two. Without it, whoever registers the program gives them to it.').optional(),
  audience: line(500).optional(),
  extra: z.record(line(100), line(500)).describe('More that the system wants to hear when a token is asked for, such as "box_subject_id: ${settings.enterprise}".').optional(),
  told_in: z.enum(['scope', 'nowhere']).optional(),
  in_header: HeaderNameSchema.describe('The token goes in this header as it is, for a system that does not take it in "Authorization: Bearer".').optional(),
})
/** An account of a program that works in the name of people without asking them (a signed grant, RFC 7523). The settings hold it to a list of them. */
const ServiceAccountSchema = z.strictObject({
  token_url: address,
  person: FieldNameSchema.describe('The field of every action and every start that says in whose name: the address of a person.'),
  title: WordsSchema.describe('What the file with its key is called over there.'),
  from: link.describe('How an administrator makes one.'),
  page: link.describe('Where an administrator enters what it may do in the name of people.'),
})
/** A program shows who it is with a token that its own key has signed, so no secret goes over the line (RFC 7523). The system knows the certificate of this key, or has made it. */
const CertificateSignInSchema = z
  .strictObject({
    token_url: address,
    as: z.enum(['client', 'grant', 'bearer', 'saml']).describe('"client": the token stands for the secret of the program. "grant": the token is the permission itself, for one account that an administrator has allowed over there. "saml": so is this, and it is no token but a signed statement in SAML 2.0 (RFC 7522). "bearer": it goes in the header, nothing is in the body, and the system makes the key itself. So an app works that somebody has installed over there.'),
    algorithm: z.enum(['RS256', 'PS256', 'ES256']),
    certificate_as: z.enum(['x5t', 'x5t#S256', 'x5c']).describe('How the token names the certificate, for a system that finds the key by it.').optional(),
    audience: line(500).describe('For whom the token is, as an address or as the word that the system wants to read. Without it, for the address that gives the access.').optional(),
    seconds: z.int().min(30).max(3600).describe('How long the token holds, for a system that takes no longer ones.').optional(),
    account: z.strictObject({ title: WordsSchema, example: line(200), pattern: line(200).refine(isPattern, { error: 'This is no pattern.' }).optional() }).describe('For "grant" and "bearer": what the settings call the account, as "user". The address of a "bearer" has it as ${account}.').optional(),
    answer: z.strictObject({ token: PlaceSchema, ends_at: PlaceSchema.describe('Where the time stands at which it ends.') }).describe('Only for "bearer": where the token stands in the answer, which has words of its own.').optional(),
    statement: z
      .strictObject({
        issuer: line(200).describe('Who makes the statement, as the system wants to read it.'),
        says: z.record(line(100), line(500)).describe('What else it says, such as api_key: "${client}", the id of the program.'),
        beside: z.record(line(100), line(500)).describe('Fields beside it in the question for the token, such as company_id: "${settings.company}".').optional(),
      })
      .describe('Only for "saml".')
      .optional(),
    scope: line(500).optional(),
    scope_in: z.literal('token').describe('The system reads the scope in what is signed, and not beside it.').optional(),
    told_in: z.enum(['scope', 'nowhere']).optional(),
    page: link.describe('Where an administrator gives the certificate to the program, when this is another page than "rights_page".').optional(),
    makes_key: line(100).describe('What somebody presses over there, such as "Generate RSA", so that the system makes the key itself and shows it once. Without it, the system gets the certificate of a key that the company makes. A "bearer" says it with its name.').optional(),
    agree: link.describe('For a "grant": the page on which the user as whom the program works agrees to that once. "{client}" is the id of the program, and "{callback}" the address of the Runtime to come back to.').optional(),
  })
  .refine(({ as, account }) => (as !== 'client') === (account !== undefined), { error: 'A "grant", a "saml" and a "bearer" are for an account, so say with "account" what it is called. A "client" has none.', path: ['account'] })
  .refine(({ as, statement, audience, algorithm }) => (as === 'saml') === (statement !== undefined) && (as !== 'saml' || (audience !== undefined && algorithm === 'RS256')), { error: 'A "saml" is signed with RS256, and says in "statement" who makes it and in "audience" for whom. Nothing else has a "statement".', path: ['statement'] })
  .refine(({ as, audience, scope, certificate_as }) => as !== 'bearer' || [audience, scope, certificate_as].every((one) => one === undefined), { error: 'A "bearer" says only who the app is: it has no "audience", no "scope" and no "certificate_as".', path: ['as'] })
  .refine(({ as, makes_key, certificate_as }) => makes_key === undefined || (as !== 'bearer' && certificate_as === undefined), { error: 'The system of a "bearer" makes the key anyway, and one that makes the key has no certificate that a token could name.', path: ['makes_key'] })
  .refine(({ as, agree = '' }) => agree === '' || (as === 'grant' && agree.includes('{client}')), { error: 'Only the account of a "grant" agrees, and to one program: write {client} where its id stands.', path: ['agree'] })
  .refine(({ as, scope, scope_in }) => scope_in === undefined || (scope !== undefined && as !== 'saml'), { error: 'Say with "scope" what the token has to say. A "saml" says it in its "statement".', path: ['scope_in'] })
  .refine(({ as, answer }) => (as === 'bearer') === (answer !== undefined), { error: 'Say with "answer" where a "bearer" finds its token. The others get it as OAuth 2.0 has it.', path: ['answer'] })
  .refine(({ as, token_url }) => (as === 'bearer') === token_url.includes('${account}'), { error: 'The address of a "bearer" has the account in it, as ${account}. No other one has.', path: ['token_url'] })

/** What a field of an answer is called in it: `name`, or `manager.name` inside of another one. A list is as its entries. */
const PersonalSchema = z
  .record(z.string().regex(/^[A-Za-z]\w{0,59}(\.[A-Za-z]\w{0,59}){0,5}$/), z.enum(CONTENT_SHAPES))
  .refine((value) => Object.keys(value).length > 0, { error: 'Name at least one field.' })
  .describe('Fields of the output that say something about a person, and what: { name: name, "manager.name": name, birthDate: birth_date }. The content rules of an area then find it there also when the value itself does not show it.')

const RightSchema = z.strictObject({
  title: WordsSchema,
  includes: z.array(line(500)).max(40).describe('Smaller rights that this one has in it.').optional(),
  of_program: line(500).nullable().describe('What the same right is called for a program that signs in without a person, when it has another name there. Null: only a person can have it.').optional(),
  by_vendor: link.describe('The vendor gives it to a program only after it has looked at that program: the page on which one applies for it. Until then the system says no.').optional(),
  by_administrator: z.literal(true).describe('A person cannot agree to it alone: over there an administrator has to do it, also for the account of a person.').optional(),
  larger_plan: line(200).describe('Only accounts with this plan have it, such as "Enterprise". With "optional_as" of the sign-in, an account without it signs in all the same.').optional(),
})
/** An action for records of any kind needs the right of each kind. */
const NeededSchema = z.union([line(500), z.array(line(500)).max(20)])
/** The same action can need another right for something that is not the person's own. */
const RightWithSchema = z.record(FieldNameSchema, NeededSchema).describe('Fields of the input that change what it needs: when one of them says something, this right is needed in place of "right".')

/**
 * What a code of a system can mean. `day_used_up`: it takes no more calls until its next day begins. `still_running`: the same call came before with
 * the same key, and is not done yet, so nobody knows how it ends. `not_possible`: this cannot be done there, and no other right would help, such as when
 * its store is full. `in_use`: somebody has open what the call wants to change, or another program works on it, and it goes as soon as they are done.
 */
export const MEANINGS = ['not_allowed', 'not_possible', 'not_found', 'sign_in_needed', 'too_many_calls', 'day_used_up', 'version_changed', 'still_running', 'in_use'] as const
export type Meaning = (typeof MEANINGS)[number]
const MeaningsSchema = z.record(line(200), z.enum(MEANINGS)).describe('What its codes mean here.')

/** A good status with a refusal in the answer. */
const SaysNoSchema = z.strictObject({
  at: PlaceSchema.describe('Where the refusal stands. ${run.uuid} can be a name in it.'),
  yes: line(200).describe('The value there that means yes. With it, an answer without this place is no yes either. Without it, anything there is a refusal.').optional(),
  status: PlaceSchema.describe('Where the status of the refusal stands, behind "at".').optional(),
  code: PlaceSchema.describe('Where its code stands, behind "at". Without it, what stands at "at" is the code.').optional(),
  codes: MeaningsSchema.optional(),
  words: PlaceSchema.describe('Where its words for a person stand, behind "at".').optional(),
  beside: PlaceSchema.describe('Where its words stand when they are beside "at" and not behind it: their place in the whole answer.').optional(),
}).refine(({ words, beside }) => words === undefined || beside === undefined, { error: 'Say once where the words stand: behind it with "words", or beside it with "beside".', path: ['beside'] })
export type SaysNo = z.infer<typeof SaysNoSchema>

/** A bad status with a code that says more than the status: 403 for a day whose calls are used up. */
const RefusalsSchema = z.strictObject({
  code: PlaceSchema.describe('Where the code stands in the answer.'),
  finer: PlaceSchema.describe('Where a second code stands that some refusals have beside the first one and that says more, such as "error_subcode". It counts when it has a meaning in "codes".').optional(),
  between: line(5).describe('The code is several words with this between them, from the whole to its part, such as "path/not_found/..". Each of them can have a meaning in "codes", and the last one that has one counts.').optional(),
  codes: MeaningsSchema.refine((value) => Object.keys(value).length > 0, { error: 'Name at least one code.' }),
  unless: z.array(z.strictObject({
    code: line(200).optional(),
    status: z.int().min(400).max(499).describe('In place of the code, for an answer without one: some systems have a gate in front that writes in a form of its own.').optional(),
    says: line(200).describe('Words in the answer. Capitals do not count.'), means: z.enum(MEANINGS),
    only_changes: z.literal(true).describe('Only for a request that changes something. Some systems say "not found" to an account that may read a record and not change it.').optional(),
  }).refine(({ code, status }) => (code === undefined) !== (status === undefined), { error: 'Name a code or a status.' })).max(10).describe('When one code or one status means two things: the words that tell them apart.').optional(),
  statuses: z.record(z.string().regex(/^4\d\d$/, 'A status is a number such as "409".'), z.enum(MEANINGS)).describe('What a status means here when its code says nothing.').optional(),
  details: z.array(z.strictObject({ at: PlaceSchema.describe('Where they stand. "*" is each entry of a list, and each field of an object.'), says: line(500).describe('What a person reads of each one: "{fieldLabel}: {message}". Without it, what stands there is the text itself.').optional() })).max(5).describe('Where the answer says more than in its first sentence, such as which field is wrong.').optional(),
  says_no: SaysNoSchema.describe('For a system that answers every question of one kind with a good status, such as in GraphQL: it holds where an answer has no "says_no" of its own, and for each question of a function.').optional(),
  resets: z.array(z.strictObject({
    header: HeaderNameSchema.optional(),
    at: PlaceSchema.describe('In place of a header: where the answer itself says it.').optional(),
    in: z.enum(['seconds', 'milliseconds', 'seconds_from_now']).describe('It is the time as that many since 1970, or how many seconds are left.'),
    while: z.strictObject({ header: HeaderNameSchema, is: line(100) }).describe('Only when this header says this, such as that no call is left.').optional(),
  }).refine(({ header, at }) => (header === undefined) !== (at === undefined), { error: 'Say where the time stands: in a "header", or in the answer with "at".' })).min(1).max(3).describe('Where the time stands at which a limit ends, for a system that does not send "Retry-After".').optional(),
})
export type Refusals = z.infer<typeof RefusalsSchema>

/** Some systems always give a next page, and say beside it whether anything is on it. */
const goesOn = {
  while: PlaceSchema.describe('Where the answer says true when another page comes.').optional(),
  until: PlaceSchema.describe('Where the answer says true when this was the last page.').optional(),
}
const inBody = z.literal('body').describe('It is a field of the body, and not a name behind "?". A point leads inside: "pagination.per_page".').optional()
/** How the next page is asked for. */
const NextSchema = z.union(
  [
    z.strictObject({ cursor: PlaceSchema.describe('Where the cursor stands in the answer. Nothing there means: this was the last page.'), as: line(200).describe('The name behind "?" that takes it.'), in: inBody, ...goesOn }),
    z.strictObject({ link: PlaceSchema.describe('Where the whole address of the next page stands.'), ...goesOn }),
    z.strictObject({ link_header: z.literal(true).describe('The address stands in the header "Link", with rel="next".') }),
    z.strictObject({
      page: line(200).describe('The name behind "?" for the number of the page.'),
      first: z.union([z.literal(0), z.literal(1)]),
      in: inBody,
      full: z.int().min(1).max(10_000).describe('How many entries a full page has, when nobody can ask for another number.').optional(),
      pages: z.int().min(1).max(10_000).describe('The most pages that it gives, however long the list is.').optional(),
    }),
    z.strictObject({ skip: line(200).describe('The name behind "?" for the number of entries that come before.'), in: inBody }),
  ],
  { error: 'Say how the next page is asked for: { cursor: next_cursor, as: cursor }, { link: "…" }, { link_header: true }, { page: page, first: 1 }, or { skip: startAt }.' },
)
export type Next = z.infer<typeof NextSchema>
const SizeSchema = z.strictObject({ as: line(200).describe('The name behind "?" for the number of entries on a page.'), most: z.int().min(1).max(10_000), in: inBody })

const AnswerSchema = z.strictObject({
  list: PlaceSchema.describe('Where the list stands, for an action that gives one. Without it, the answer is the list.').optional(),
  no_list: z.literal('empty').describe('The system leaves an empty list out of its answer, so nothing at that place means that there is nothing. Without this line, an answer without its list is one that nobody can read.').optional(),
  value: PlaceSchema.describe('Where the entry stands, for an action that gives one. Without it, the answer is the entry.').optional(),
  fields: FieldsSchema.describe('What goes into which field. A field that is not named here has the same name over there.').optional(),
  next: NextSchema.optional(),
  size: SizeSchema.optional(),
  says_no: SaysNoSchema.optional(),
  version: z.union([PlaceSchema, z.strictObject({ http_date: PlaceSchema })]).describe('Where the version of the record stands. Without it, in the header "ETag". "http_date": it is the time of the last change, and the system takes it in "If-Unmodified-Since".').optional(),
})
export type AppAnswer = z.infer<typeof AnswerSchema>

/** Words of ours for signs of the system: `{ urgent: 4 }`. They hold for the input and for the output. */
const CodesSchema = z.record(FieldNameSchema, z.record(line(200), z.union([line(200), z.int()])).refine((value) => new Set(Object.values(value)).size === Object.keys(value).length, { error: 'Two words mean the same sign, so nobody can go back.' }))

const BoundSchema = z.strictObject({
  of: z.enum(['values', 'mail_domains', 'paths']).describe('"values": only the listed ones. "mail_domains": only addresses of the listed domains. "paths": only the listed files and folders, and everything in those folders.'),
  needed: z.literal(true).describe('Without a list in the settings of the area, nothing goes.').optional(),
  within: IdSchema.describe('For one with "values": the function of the system that says in what a value lies, such as a thread in its channel and a channel in its category. When one of those is on the list, the value may go too.').optional(),
}).refine(({ of, within }) => within === undefined || of === 'values', { path: ['within'], error: 'Only values of a list can lie in one another. Folders and files do so by themselves.' })

/** Fields that a company has added over there. No description can name them, so the package does. */
const OwnFieldsSchema = z
  .strictObject({
    of: z.union([z.strictObject({ field: FieldNameSchema }), z.strictObject({ kind: line(200) })]).describe('Of which kind of record: { field: object } when the input names it, or always the same one, { kind: ticket }.'),
    input: FieldNameSchema.describe('The field of the input that takes them. There it is an object without fields.').optional(),
    output: FieldNameSchema.describe('The field of the output, or of one of its entries, that gives them. There it is an object without fields.').optional(),
    at: PlaceSchema.describe('Where they stand in an entry of the answer. Without it, beside the other ones.').optional(),
    named: z.strictObject({ name: PlaceSchema, value: PlaceSchema }).describe('When they stand there as a list: where each has its name and its value.').optional(),
    is_new: z.literal(true).describe('The action makes a new record, so the fields that the company needs in one are needed here.').optional(),
    filled: z.record(FieldNameSchema, FieldNameSchema).describe('The fields over there that other fields of the input fill, by the names of those: { lastName: LastName }. Nobody has to choose them a second time.').optional(),
    texts: z.strictObject({ between: line(5).describe('What stands between two choices.') }).describe('Every value stands there as a text: "3", "true", and nothing as an empty one.').optional(),
  })
  .refine(({ input, output }) => input !== undefined || output !== undefined, { error: 'Say which field takes them ("input") or gives them ("output").' })
  .refine(({ input, is_new: isNew, filled }) => input !== undefined || (isNew === undefined && filled === undefined), { error: '"is_new" and "filled" are about the fields that go in, so they need "input".' })
export type OwnFields = z.infer<typeof OwnFieldsSchema>

/** What a system does with the same change twice. */
export const REPEATS = ['key', 'look', 'never'] as const
export type Repeat = (typeof REPEATS)[number]

const ChosenSchema = z.record(FieldNameSchema, IdSchema).describe('A field of the input, and which of the "choices" of the system it takes: { project: project, state: state }.')

const AskedWhenSchema = z.union(
  [
    z.strictObject({ field: FieldNameSchema, more_than: z.int().min(0).describe('A number above this, or a list with more entries.') }),
    z.strictObject({ field: FieldNameSchema, is: z.array(z.union([line(200), z.boolean(), z.int()])).min(1).max(20) }),
    z.strictObject({ see_each_other: z.array(FieldNameSchema).min(1).max(5).describe('Whoever gets it reads all the addresses in these fields: to and cc, and never bcc. Only for "strangers".') }),
    z.strictObject({ field: FieldNameSchema, given: z.boolean().describe('True: the field says anything at all. False: it says nothing, for a system that then takes a value of its own.') }),
  ],
  { error: 'Say when: { field: to, more_than: 1 }, { field: visibility, is: [public] } or { field: folder, given: true }.' },
)
const AsksFirstSchema = z
  .array(z.strictObject({ because: z.enum(ASKS_FIRST), when: AskedWhenSchema.describe('Without it, always.').optional() }))
  .min(1)
  .max(5)
  .describe('A person says yes before this, also when a package asks nobody: { because: public }, or { because: many, when: { field: to, more_than: 1 } }. Only an administrator can let it go without that, with "asks_nobody" in the settings of the connection, and nobody can for { because: for_good }. One that was there without it gets it only with a new version.')

/** The longest time in which an answer that has to leave can stay: a year. */
const MOST_STAYING_HOURS = 366 * 24
const StaysForSchema = z
  .string()
  .regex(/^(run|[1-9][0-9]{0,3}[hd])$/, { error: 'Write "run" (as soon as the run is over), or a time such as "48h" or "30d".' })
  .refine((after) => hoursOf(after) <= MOST_STAYING_HOURS, { error: 'At most a year. What may stay for longer goes with the record anyway.' })
const StayingFieldsSchema = z.array(FieldNameSchema).min(1).max(20).describe('The fields of the answer, wherever they stand in it, whose values may be kept for ever, such as the number of a place.')

export const ActionDescriptionSchema = z
  .strictObject({
    version: z.string().regex(/^[1-9][0-9]{0,3}$/, { error: 'A version is a whole number in quotes: "1".' }),
    title: WordsSchema,
    about: WordsSchema.describe('What somebody has to know before they use it.').optional(),
    words: SearchWordsSchema,
    part: IdSchema.describe('The heading of "parts" under which it stands on the pages. Where the system has parts, each action names one.').optional(),
    added: DateSchema.describe('The day on which it came into the catalogue. The pages mark it as new for 90 days.').optional(),
    docs: link.describe('The page of the vendor about this call.'),
    changes: z.boolean().describe('True when it changes something over there. Only then it can be an action of a package, and else a read.'),
    undo: IdSchema.describe('The action that takes it back. Null: nothing does. Only for one that changes something.').nullable().optional(),
    no_way_back: z.enum(NO_WAY_BACK).describe('Why nothing takes it back, for one with "undo: null". The page of the system says it. "sent": other people have it then. "gone": it takes something away for good. "bin": it lies in the bin of the system, where only a person gets it out. "before": the same action once more, with the values of before. "history": the system keeps the version of before, and a person goes back to it there. "one_way": the system has no way back from there. "by_hand": somebody takes it away over there. "takes_back": it is a way back itself. "spent": what it costs is spent.').optional(),
    repeat: z.enum(REPEATS).describe('What happens when it is sent twice. "key": the system knows our key and does it once. "look": our mark shows whether it was done. "never": nobody can tell. Only for one that changes something.').optional(),
    unseen: z.union([z.literal(true), z.strictObject({ without: z.array(IdSchema).min(1).max(5) })]).describe('Nobody can see over there afterwards that it was done, also not with a read of this system, or only with a right that a connection for this action need not have. `{ without: [page] }`: only a call in which none of these fields is given, such as a post in the own name of somebody. So its yes is the whole proof, the check of a package is not asked, and when each answer is lost a person says it. Not beside "repeat: look".').optional(),
    asks_first: AsksFirstSchema.optional(),
    shows: IdSchema.describe('The function in src/run/<app>.ts that says what a person sees before they say yes: the finished text, who gets it, who is left out. It only reads. What goes out afterwards is exactly that.').optional(),
    answered: z
      .strictObject({
        code: IdSchema.describe('The function in "ANSWERED" of src/run/<app>.ts. It only reads.'),
        shown_by: z.array(IdSchema).min(1).max(5).describe('The reads that show the conversation. Whoever has read it with one of them has seen what stands there.'),
      })
      .describe('For an answer to a customer: who says whether somebody else has written to them since this piece of work began, by hand or with another program. The Runtime asks it right before the answer goes out, and while it waits for a yes.')
      .optional(),
    came_back: z
      .strictObject({
        code: IdSchema.describe('The function in "CAME_BACK" of src/run/<app>.ts. It only reads.'),
        same: z.array(FieldNameSchema).min(1).max(3).describe('The function is asked once for all that have the same in these fields, such as the mailbox from which they went. Without it, once for all of a connection.').optional(),
      })
      .describe('For something that is sent: the system can say later that it did not arrive, such as with a report in the mailbox. The Runtime asks it for some days after the action, without a word in the package.')
      .optional(),
    appointment: IdSchema.describe('The function in "APPOINTMENTS" of src/run/<app>.ts, for one that makes or moves an appointment. It says when that would be and when those are busy who belong to it. It only reads. The Runtime asks it right before: two customers must not stand at the door at the same time.').optional(),
    below: FieldNameSchema.describe('The field with the text of an email that goes out. What the company wants to have below each of them stands in "parts.below", and the function writes it under this text. Only for one with "code".').optional(),
    fetches: z.array(FieldNameSchema).min(1).max(10).describe('The files of these fields go over as an address, where the system gets them by itself: it takes no bytes. The area has to give such addresses ("files: { links: … }"). Only for one with "code".').optional(),
    told_of: z.record(FieldNameSchema, FieldNameSchema).describe('A field with pictures, and the field that says what they show for people who cannot see them. A package that gives the first one alone gets a warning.').optional(),
    right: NeededSchema.describe('The right that the account needs, or all of them. An empty list: none.'),
    right_with: RightWithSchema.optional(),
    right_too: NeededSchema.describe('What it uses beside its own right when the connection has it anyway, because something else that the area allows needs it. Nobody is asked for it because of this action, and without it the action does the same and only says less. Only for one with "code".').optional(),
    when_named: z.literal(true).describe('What it reads or does is more private than the rest, so a connection that allows everything does not allow this: the settings of the area have to name it in "actions".').optional(),
    person_only: z.literal(true).describe('Over there only the account of a person can do it, although a program can have the right for something else. An action whose right only a person can have needs no such line.').optional(),
    input: ObjectDataSchema,
    output: DataSchemaSchema,
    personal: PersonalSchema.optional(),
    codes: CodesSchema.optional(),
    bounds: z.record(FieldNameSchema, BoundSchema).describe('Fields of the input that an area can hold to a list.').optional(),
    record: line(500).describe('Names the record that it reads or changes: "task/{task}". A read and a change with the same name are about the same record, and the change is refused when somebody else was faster.').optional(),
    holds_version: z.literal(true).describe('The system takes no version with a change. The function in "prepare" or "code" reads the record right before it and holds it against ${run.version}, as the request would say it elsewhere.').optional(),
    own_fields: OwnFieldsSchema.describe('Fields that a company has added over there.').optional(),
    leaves_record: z
      .union([z.literal(false), z.strictObject({ after: StaysForSchema, stays: StayingFieldsSchema.optional() })], { error: 'Write { after: 48h }, or false for an answer that may be kept.' })
      .describe('Where the terms say something else for this answer than for the others of the system: { after: 48h }, or false when it may be kept.')
      .optional(),
    choices: ChosenSchema.optional(),
    prepare: IdSchema.describe('The function in src/run/<app>.ts that makes ${made.…} from the input before the request. It may read something first.').optional(),
    request: RequestSchema.optional(),
    code: IdSchema.describe('The function in src/run/<app>.ts that does it, when one request cannot.').optional(),
    answer: AnswerSchema.optional(),
    look: z.strictObject({ request: RequestSchema.optional(), code: IdSchema.describe('The function in src/run/<app>.ts that looks for it, when one request cannot. It only reads.').optional(), answer: AnswerSchema, mark: PlaceSchema.describe('Where our mark stands in an entry, when others are in the list too. Those are not counted.').optional(), late: DurationSchema.describe('How long the system may need until it finds what is new, when this is longer than the 5 minutes that hold everywhere: "11m". An action of a package waits so long before it says that nobody knows.').optional() }).describe('For "repeat: look": how what was made is found again by ${run.attempt}.').optional(),
  })
  .superRefine((action, ctx) => actionProblems(action, ctx))
export type ActionDescription = z.infer<typeof ActionDescriptionSchema>

const PartNameSchema = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,29}$/)
const SignatureSchema = z
  .strictObject({
    header: HeaderNameSchema,
    form: z.enum(['base64', 'hex']),
    before: line(50).describe('What stands in front of it, such as "sha256=".').optional(),
    part: PartNameSchema.describe('The header says several things, with commas between them, as "t=1700000000,v1=5257a8". The signature is what it says under this name. It can say several, and one that is right is enough.').optional(),
    of: line(500).describe('What is signed: "{body}", or "{header:x-time}.{body}". "{part:t}" is what the header of the signature says under "t", and "{address}" is our address that gets the event.'),
    time: z
      .union([HeaderNameSchema, z.strictObject({ at: PlaceSchema.describe('The place in the body, when the whole body is signed.') }), z.strictObject({ part: PartNameSchema.describe('What the header of the signature calls it.') })])
      .describe('The header with the time that is signed, its place in the body, or its name in the header of the signature: in seconds or thousandths of a second since 1970, or as "2027-03-30T10:39:38Z". An event that is older than five minutes is refused.')
      .optional(),
    secret: z.enum(['client_secret', 'own']).describe('"client_secret": the one of the program. "own": one that is only for events.'),
  })
  .refine(({ of, time }) => typeof time !== 'object' || !('at' in time) || of.includes('{body}'), { path: ['time'], message: 'A time in the body counts only when the body is signed.' })
  .refine(({ of, time }) => typeof time !== 'object' || !('part' in time) || of.includes(`{part:${time.part}}`), { path: ['time'], message: 'A time counts only when it is signed: name it in "of", as "{part:t}".' })
  .refine(({ part, of }) => part !== undefined || !of.includes('{part:'), { path: ['part'], message: '"of" names something that the header says beside the signature. Say under which name the signature is.' })
  .describe('HMAC with SHA-256 over the bytes of the event.')
export type AppSignature = z.infer<typeof SignatureSchema>

const SenderTokenSchema = z
  .strictObject({
    issuer: line(300).describe('Who signs it, as the token says it.'),
    keys: link.describe('Where the issuer publishes its keys (JSON Web Key Set).'),
    email: FieldNameSchema.describe('The setting that names the account of the sender. It has to be the "email" of the token.'),
  })
  .describe('A token behind "Authorization: Bearer", as OpenID Connect has it: signed with RS256, made for our address, and valid now.')
export type AppSenderToken = z.infer<typeof SenderTokenSchema>

const RenewSchema = z
  .strictObject({
    every: DurationSchema,
    request: RequestSchema.optional(),
    code: IdSchema.describe('In place of a request: the function in src/run/<app>.ts that sees to it. It gets our address and the secret of the events in "told", so nobody writes the address down over there.').optional(),
    when: PlaceSchema.describe('An event with something at this place is about the telling itself, such as that it ends soon. It is asked again at once then.').optional(),
  })
  .describe('The system tells it only when it was asked to, and only for a time. It is asked again as often as this. Without the settings that the request names, or without the secret that the function needs, nobody asks.')

const EventSchema = z
  .strictObject({
    signature: SignatureSchema.optional(),
    token: SenderTokenSchema.optional(),
    secret_in: PlaceSchema.describe('Nothing is signed: the event itself brings the secret that is only for events, at this place. In a list, each of them does.').optional(),
    page: link.describe('Where somebody writes down the address that gets the events. Without it, the function in "renew" tells the system.').optional(),
    question: z.string().regex(/^[A-Za-z][A-Za-z0-9]{0,49}$/).describe('Before the system sends anything, it asks the address with this name behind the "?", and wants the text of it back.').optional(),
    inside: PlaceSchema.describe('The event comes in a message of another service, at this place, as JSON in Base64.').optional(),
    list: z.union([z.literal(true), PlaceSchema]).describe('The body is a list of events, or has one at this place, and what follows is about each of them.').optional(),
    is: z
      .union([z.strictObject({ at: PlaceSchema, one_of: z.array(line(200)).min(1).max(20) }), z.strictObject({ at: PlaceSchema, begins_with: line(200) })])
      .describe('Which events mean this start. Others are taken and forgotten. Without it, each one means it. "begins_with" is for a number of a record that says what kind of record it is.')
      .optional(),
    account: PlaceSchema.describe('Where the event says whose it is. It has to be the account of the connection.').optional(),
    account_by: z.literal('name').describe('The event says it as people do, such as with the address of a mailbox, and not with the id of the account.').optional(),
    value: PlaceSchema.describe('Where the entry stands in the event. Without it, the event is the entry.').optional(),
    tells_only: z.literal(true).describe('The event says only that something is new, and what it is comes with the next question. We ask at once then.').optional(),
    renew: RenewSchema.optional(),
  })
  .superRefine((event, ctx) => {
    const say = (path: string[], message: string) => ctx.addIssue({ code: 'custom', path, message })
    if ([event.signature, event.token, event.secret_in].filter((one) => one !== undefined).length !== 1) say([], 'Say how an event shows who sent it: with a "signature", with a "token", or with the secret in it ("secret_in"). One of the three.')
    if (event.account_by !== undefined && event.account === undefined) say(['account_by'], 'Say in "account" where the event names it.')
    const { renew } = event
    if (renew && (renew.request === undefined) === (renew.code === undefined)) say(['renew'], 'It is asked with a "request" or with a function in "code": one of the two.')
    if ((event.page === undefined) !== (renew?.code !== undefined)) say(['page'], 'Somebody writes our address down on a page of the system, or the function in "renew" tells it: one of the two.')
    if (renew?.code !== undefined && event.secret_in === undefined && event.signature?.secret !== 'own') say(['renew', 'code'], 'The function tells the system a secret that is only for events: "secret_in", or a signature with "secret: own".')
    // whoever holds the secret of one event has the one of all, so what stands in it starts nothing by itself
    if (event.secret_in !== undefined && !event.tells_only) say(['secret_in'], 'Nobody has signed what stands in such an event, so it can only tell that something is new. Write "tells_only: true".')
    if (renew?.when !== undefined && !event.tells_only) say(['renew', 'when'], 'Such an event holds no entry, so it needs "tells_only: true".')
  })
export type AppEvent = z.infer<typeof EventSchema>

export const StartDescriptionSchema = z
  .strictObject({
    version: z.string().regex(/^[1-9][0-9]{0,3}$/),
    part: IdSchema.describe('The heading of "parts" under which its actions stand. The page shows it beside them when somebody has chosen that heading.').optional(),
    title: WordsSchema,
    about: WordsSchema.describe('What somebody has to know before they use it, such as whose account it needs beside the right. Whoever reads that the system said no reads this too.').optional(),
    words: SearchWordsSchema,
    docs: link,
    right: NeededSchema,
    right_with: RightWithSchema.optional(),
    /** What somebody can choose: only this project. */
    input: ObjectDataSchema,
    output: ObjectDataSchema.describe('What the workflow gets.'),
    personal: PersonalSchema.optional(),
    codes: CodesSchema.optional(),
    fields: FieldsSchema.optional(),
    choices: ChosenSchema.optional(),
    only: z.record(FieldNameSchema, FieldNameSchema).describe('A field of the input, and the field of the output that has to be the same when it is given.').optional(),
    event: EventSchema.describe('The system tells us by itself.').optional(),
    circle: z
      .strictObject({
        of: z
          .array(z.record(FieldNameSchema, FieldNameSchema).refine((thing) => Object.keys(thing).length > 0, 'Name a field.'))
          .min(1)
          .max(4)
          .describe('What an entry is about, such as the ticket: what the actions call it, and the field of the output that has it. An entry can be about several, such as a message and the one that it answers.'),
        by: z.array(IdSchema).min(1).describe('Only these actions can bring about such an entry. Without it, each one that changes something and names the thing.').optional(),
      })
      .describe('How the Runtime sees that a workflow answers its own work, or another program that answers it, again and again.')
      .optional(),
    ask: z
      .strictObject({
        every: DurationSchema,
        prepare: IdSchema.describe('The function in src/run/<app>.ts that makes ${made.…} from the input before the request.').optional(),
        open_end: z.literal(true).describe('For a request that a function makes: it names no end, so a shorter time gives no fewer entries.').optional(),
        whole_minutes: z.literal(true).describe('The system tells a time only to the minute. What happens in the minute in which the workflow is switched on is then told too, also when it was some seconds before.').optional(),
        behind: DurationSchema.describe('So long the system may leave out of its answers what an event has already told. After an event, we then ask again a few times until this time is over.').optional(),
        remembers: z.literal(true).describe('For a function: the system does not say when something came, such as a row of a workbook. So the function keeps with "remember" what it has seen, and tells what was not there the last time. The first look tells nothing. The time of an entry is then the one at which it was seen.').optional(),
        request: RequestSchema.optional(),
        code: IdSchema.describe('In place of a request: the function in src/run/<app>.ts that gives the entries of this time.').optional(),
        answer: AnswerSchema.optional(),
        id: line(500).describe('What makes an entry new: "{id}/{finishedAt}", from fields of the output that are always there. An event and an answer about the same thing have to give the same.'),
        time: FieldNameSchema.describe('The field of the output that says when it happened. It is always there, with a date and a time.'),
      })
      .describe('We ask again and again, also when the system tells us by itself: an event can be lost.'),
  })
  .superRefine((start, ctx) => {
    const { request, code, prepare, answer } = start.ask
    if ((request === undefined) === (code === undefined)) ctx.addIssue({ code: 'custom', path: ['ask'], message: 'It is asked with a "request" or with a function in "code": one of the two.' })
    if (start.ask.remembers && code === undefined) ctx.addIssue({ code: 'custom', path: ['ask', 'remembers'], message: 'Only a function in "code" can keep something from look to look.' })
    if (code !== undefined && prepare !== undefined) ctx.addIssue({ code: 'custom', path: ['ask', 'prepare'], message: 'The function in "code" makes its requests itself.' })
    if (request) {
      // a function gets the time too, and its tests see that it asks for it
      if (prepare === undefined && !referencesIn(request).some(([root, name]) => root === 'run' && name === 'since')) ctx.addIssue({ code: 'custom', path: ['ask', 'request'], message: 'Ask only for what is new: ${run.since} has to stand in it.' })
      referencesAre(request, start.input, ['since', 'until'], ['ask', 'request'], ctx, prepare !== undefined)
      if (filesSentBy(request).length > 0) ctx.addIssue({ code: 'custom', path: ['ask', 'request', 'as'], message: 'A question sends no file.' })
    }
    const renew = start.event?.renew?.request
    if (renew) {
      referencesAre(renew, start.input, [], ['event', 'renew', 'request'], ctx)
      if (filesSentBy(renew).length > 0) ctx.addIssue({ code: 'custom', path: ['event', 'renew', 'request', 'as'], message: 'A question sends no file.' })
    }
    for (const path of Object.keys(start.personal ?? {})) if (!textsAt(start.output, path.split('.'))) ctx.addIssue({ code: 'custom', path: ['personal', path], message: 'No text of the output is called so.' })
    const { properties: names, required = [] } = start.output
    const inId = [...start.ask.id.matchAll(/\{([^{}]*)\}/g)].map((match) => match[1]!)
    for (const name of [start.ask.time, ...inId, ...Object.values(start.only ?? {})]) if (!Object.hasOwn(names, name)) ctx.addIssue({ code: 'custom', path: ['output'], message: `The output has no field "${name}".` })
    for (const name of new Set([start.ask.time, ...inId])) if (Object.hasOwn(names, name) && !required.includes(name)) ctx.addIssue({ code: 'custom', path: ['output', 'required'], message: `"${name}" says what is new, so it has to be there each time.` })
    start.circle?.of.forEach((thing, index) => {
      for (const [name, field] of Object.entries(thing)) if (!Object.hasOwn(names, field)) ctx.addIssue({ code: 'custom', path: ['circle', 'of', index, name], message: `The output has no field "${field}".` })
    })
    if (inId.length === 0) ctx.addIssue({ code: 'custom', path: ['ask', 'id'], message: 'Without a field, all entries would be the same one.' })
    const time = Object.hasOwn(names, start.ask.time) ? names[start.ask.time]! : null
    if (time && !(time.type === 'string' && time.format === 'date-time')) ctx.addIssue({ code: 'custom', path: ['ask', 'time'], message: `"${start.ask.time}" has to be a text with "format: date-time".` })
    if (start.ask.behind !== undefined && !start.event?.tells_only) ctx.addIssue({ code: 'custom', path: ['ask', 'behind'], message: 'Only a start whose event tells that something is new asks again after it.' })
    if (start.event?.tells_only && start.event.value !== undefined) ctx.addIssue({ code: 'custom', path: ['event', 'value'], message: 'An event that only tells that something is new holds no entry.' })
    if (request && answer === undefined) ctx.addIssue({ code: 'custom', path: ['ask', 'answer'], message: 'Say where the entries stand in the answer.' })
    if (answer && answer.list === undefined && answer.value !== undefined) ctx.addIssue({ code: 'custom', path: ['ask', 'answer'], message: 'The answer is a list. Write "list".' })
    for (const name of Object.keys(start.right_with ?? {})) if (!Object.hasOwn(start.input.properties, name)) ctx.addIssue({ code: 'custom', path: ['right_with', name], message: `The input has no field "${name}".` })
    for (const name of Object.keys(start.only ?? {})) if (!Object.hasOwn(start.input.properties, name)) ctx.addIssue({ code: 'custom', path: ['only', name], message: `The input has no field "${name}".` })
    fieldsAreThere(start.output, start.fields, ['fields'], ctx)
    titlesAreThere(start.input, ['input'], ctx)
    titlesAreThere(start.output, ['output'], ctx)
  })
export type StartDescription = z.infer<typeof StartDescriptionSchema>

/** Mailboxes and the like that one connection can work in beside its own account, or in place of one. */
const ActsForSchema = z
  .strictObject({
    field: FieldNameSchema.describe('The field of actions and starts that names one of them: the address of a person or a mailbox. Not everything has to have it.'),
    title: WordsSchema.describe('What they are called: "Mailboxes".'),
    looks: z
      .array(z.strictObject({ right: line(500).describe('Asked only when something that the area allows needs this right, or one that has it in it.'), request: RequestSchema }))
      .min(1)
      .max(5)
      .describe('Questions that change nothing and show whether the account gets into one of them, for the test of a connection. ${input.<field>} is its address.'),
  })
  .describe('An account can work in more than its own mailbox, and a program has none. So the settings name those in which it may work, whatever it could reach over there. For a program, the first one is meant when a call names none. An account of a person or of the area then works in its own.')
export type ActsFor = z.infer<typeof ActsForSchema>

const HeadersSchema = z.record(z.string(), line(200)).superRefine((value, ctx) => {
  for (const name of Object.keys(value)) for (const { message } of HeaderNameSchema.safeParse(name).error?.issues ?? []) ctx.addIssue({ code: 'custom', path: [name], message })
})

/** A server that a company runs itself. Everything that is not named here is as with the vendor. */
const OwnServerSchema = z
  .strictObject({
    setting: FieldNameSchema.describe('The setting with the name of the server. Without an entry there, the system of the vendor is meant.'),
    docs: link.describe('Where the vendor says what is different there.'),
    addresses: z.record(IdSchema, address).describe('In place of those of the vendor, or beside them: "https://${settings.host}/api/v3". One with another setting is left out when nobody has filled that in.'),
    stores: z.array(IdSchema).min(1).optional(),
    headers: HeadersSchema.describe('What such a server wants to read in a header in place of what the vendor does.').optional(),
    key: z.strictObject({ from: link }).optional(),
    consent: z.strictObject({ authorize_url: address, token_url: address }).optional(),
    certificate: z.strictObject({ token_url: address, page: link }).optional(),
    rights_page: link,
    account: RequestSchema.describe('Asks whose account it is, when it stands at another address there.').optional(),
  })
  .describe('A company can also run the system on a server of its own, with the same actions. So there is one description for both, and the settings of the area say which one it is. A system whose own servers have other actions, or another way to sign in, has a description of its own for them.')
export type OwnServer = z.infer<typeof OwnServerSchema>

export const AppDescriptionSchema = z
  .strictObject({
    id: IdSchema,
    name: line(60).describe('As the vendor writes it.'),
    group: z.enum(GROUPS),
    short: WordsSchema.describe('What it has, in a few words: "Tasks, projects, comments".'),
    words: SearchWordsSchema,
    docs: z.strictObject({ url: link, read: DateSchema.describe('The day on which its documents were read for this description.') }),
    tried_with: z.enum(['made_up_service', 'real_account']).describe('With what somebody has seen it work. The pages say so. "bun run connection:prove <system>" writes "real_account", together with "tried".'),
    tried: z
      .strictObject({
        on: DateSchema.describe('The day.'),
        version: line(100).describe('The version of the interface that answered, where the description names one.').optional(),
        without: z.array(IdSchema).min(1).max(1_000).describe('The actions and starts that nobody has seen work there, such as one that the plan of the account does not have.').optional(),
      })
      .describe('When a real account was tried, and with what. "bun run connection:prove <system>" writes it.')
      .optional(),
    addresses: z.record(IdSchema, address).refine((value) => 'api' in value, { error: 'One address has the name "api".' }),
    stores: z
      .array(IdSchema)
      .min(1)
      .describe('Those of the addresses where only files lie. The system gives a link to a file there, and the link holds the right to it: a function follows it, or sends a file to it with PUT, and nothing of our sign-in goes along. Such an address may begin with "*.", when the names of its hosts differ: "https://*.example.com", which is also "https://example.com".')
      .optional(),
    settings: z.record(FieldNameSchema, SettingSchema).optional(),
    own_tokens: z
      .record(
        IdSchema,
        z.strictObject({
          docs: link.describe('Where the vendor says that this interface wants a token of its own.'),
          scope: line(500).describe('With what the service of "sign_in" gives a token for this address: "https://${settings.site}.example.com/.default".'),
          rights_begin: z.string().regex(/^[A-Z][A-Za-z]{1,29}:$/, { error: 'Write a word with a colon behind it, such as "SharePoint:".' }).describe('How "rights" writes the rights of this interface: "SharePoint:Sites.Selected".'),
          asked_as: line(500).describe('What stands in place of that when a person is asked to agree: "https://${settings.site}.example.com/".'),
          not_with: z.array(z.enum(['program', 'certificate'])).min(1).describe('Ways to sign in that this interface refuses.').optional(),
        }),
      )
      .describe('Those of the addresses that do not take the token of "api": the vendor has two interfaces with one sign-in (Microsoft Graph and SharePoint). A setting that stands only here can be optional: without it, what needs this interface says so.')
      .optional(),
    own_server: OwnServerSchema.optional(),
    headers: HeadersSchema
      .describe('What stands in every request, such as the version of the API: { Example-Version: "2" }. A request that says the same header itself counts.')
      .optional(),
    address_signs: z
      .literal('rest.li')
      .describe('The system reads "(", ")", "," and ":" in an address as signs of its own (Rest.li 2.0). Those that the description writes stay as they are, a list in "List(${input.posts})" stands there with commas between its entries, and what a value has of these signs is written with percent signs.')
      .optional(),
    change_token: z
      .strictObject({
        header: HeaderNameSchema,
        ask: line(100).describe('What this header says in the question for a token. It goes to the address of the change, with "/" behind it.'),
        again: line(100).describe('What this header says in the refusal (403) of a change whose token holds no longer. Then nothing was changed, and it goes once more with a new one.'),
      })
      .describe('The system takes a change only with a token that it has given a moment before, and with the cookies of that answer (a guard against forged requests): { header: X-CSRF-Token, ask: Fetch, again: Required }.')
      .optional(),
    soap: z
      .strictObject({
        docs: link,
        space: line(300).describe('The namespace of the calls: "urn:partner.soap.sforce.com".'),
        session: z.tuple([line(60), line(60)]).describe('The header of the message and the field in it that take the token of the sign-in, in place of the header "Authorization": [SessionHeader, sessionId].'),
      })
      .describe('For the few calls that a system has only in SOAP 1.1, with "as: soap". The rest of it speaks JSON.')
      .optional(),
    pace: z.strictObject({ at_once: z.int().min(1).max(200).optional(), per_second: z.int().min(1).max(1_000).optional(), own_day: z.array(IdSchema).min(1).max(10).describe('The names in "addresses" whose calls the system counts for themselves, each with a limit of its own for the day. When that is used up, only they rest, and the others go on. Two names can have one address.').optional(), own_limit: z.array(IdSchema).min(1).max(10).describe('The names in "addresses" whose calls the system counts for themselves in a shorter time, such as in a minute. When it asks for a pause with one of them, only its calls rest, and the others go on.').optional(), together: z.array(TogetherSchema).min(1).max(5).optional(), says_day: SaysDaySchema.optional() }).describe('How fast the system lets us ask, when the settings say nothing else.').optional(),
    sign_in: z.strictObject({ none: z.literal(true).describe('Nobody signs in: the system tells everybody the same and knows no account. Then there is no other way beside it, nothing has a right, nothing changes anything, and "account" is only a question.').optional(), key: KeySignInSchema.optional(), channel: z.literal(true).describe('The bot with which people talk in a channel of the area signs in with such a key too, so one account can serve both. The channel has the id of this system.').optional(), consent: ConsentSchema.optional(), program: ProgramSignInSchema.optional(), certificate: CertificateSignInSchema.optional(), service_account: ServiceAccountSchema.optional() }).refine((value) => Object.keys(value).length > 0, { error: 'Say how somebody signs in: "key", "consent", "program", "certificate" or "service_account", or "none" when nobody does.' }),
    rights: z.record(line(500), RightSchema),
    acts_for: ActsForSchema.optional(),
    /** Where an administrator of that system gives a right. `{client}` is the id of the program. */
    rights_page: link,
    account: z
      .strictObject({
        request: RequestSchema,
        name: PlaceSchema.optional(),
        id: PlaceSchema,
        or: z.strictObject({ name: PlaceSchema, id: PlaceSchema }).describe('Where they stand when "name" and "id" have nothing: for a system that answers otherwise than its documents say.').optional(),
        also: RequestSchema.describe('Is asked too when somebody tests the connection, and only has to be answered: for a system where one service says who somebody is, and another one, with settings of its own, does the work.').optional(),
        of_program: z.literal('itself').describe('A program that signs in without a person has no account over there that it could ask for. It is itself, with the id of its client, or the account for which its certificate speaks.').optional(),
        as_xml: z.literal(true).describe('The answer is XML.').optional(),
        is_setting: FieldNameSchema.describe('The system tells nobody whose account it is, so it is the one that this setting names. "id" is then a place that the answer has only when the sign-in is right.').optional(),
      })
      .describe('Asks whose account this is. It changes nothing, so it is the test of a connection too. Where nobody signs in it is only that: it has no "name", and "id" is a place that the answer has whenever it is one of this system.'),
    refusals: RefusalsSchema.optional(),
    fields_of: z
      .strictObject({
        docs: link,
        right: NeededSchema,
        kinds: z.record(line(200), WordsSchema).describe('The kinds of records, by the name that the system has for them. Without it, the system says which there are.').optional(),
        by_name: z.literal(true).describe('Nobody can list the kinds, because each is found only by its address, such as a list of SharePoint. So a person writes which one.').optional(),
      })
      .refine(({ kinds, by_name: byName }) => kinds === undefined || byName === undefined, { error: 'Where the kinds are listed, nobody has to write one. Say "kinds" or "by_name".' })
      .describe('The system says which fields its records have in this company, and what can be chosen there. The functions are in src/run/<app>.ts.')
      .optional(),
    choices: z
      .record(
        IdSchema,
        z.strictObject({
          title: WordsSchema.describe('What one of them is called: "State".'),
          docs: link,
          right: NeededSchema.describe('What an account has to be allowed so that somebody can choose.'),
          within: z
            .record(IdSchema, z.enum(['needed', 'optional']))
            .describe('Of which other choice they are: the lists of one board. "needed": without it, nobody can say them. "optional": without it, they are those of all.')
            .optional(),
        }),
      )
      .describe('What a company has set up over there and what the input of an action names: its projects, its states. Whoever builds an agent chooses among them in place of typing a word. Never people, and never records. The functions are in src/run/<app>.ts.')
      .optional(),
    merged: z
      .strictObject({
        docs: link.describe('Where the vendor says what becomes of the numbers when somebody makes two records into one.'),
        code: IdSchema.describe('The function in src/run/<app>.ts that gets "kind" and "record", a number, and gives { into } with the number of the record that is left, or { into: null } when this one was not merged into another. It only reads.'),
        kinds: z.array(line(100)).min(1).max(20).describe('Of which kinds of records two can be made one, as the system or "record" of an action calls them: [accounts, contacts]. Leave it out when a number says itself of what kind it is, and the function looks at it.').optional(),
        fields: z.record(FieldNameSchema, line(100)).refine((value) => Object.keys(value).length > 0, { error: 'Name a field.' }).describe('The fields of the input of any action that hold the number of such a record, and its kind: { company: accounts }. "{object}" when the field "object" says it, and the first of "kinds" when nothing stands there. "any" without "kinds".'),
        stays: z.literal(true).describe('The record that was given up stays there, or the system takes its number without a word: a change would go to a record that nobody looks at any more, or to another one than a person has seen. So it is asked before each change.').optional(),
        seen_at: z.array(FieldNameSchema).min(1).max(5).describe('Where the answer to a read says it itself: the place of the number of the record that is left. When another number stands there than the one that was asked for, the record was merged.').optional(),
      })
      .describe('People make two records of the same customer into one over there, and the numbers of the others are gone then. A read by such a number gives the record that is left and says so, and a change is refused with its number.')
      .optional(),
    leaves_record: z
      .strictObject({
        after: StaysForSchema.describe('When it leaves the record: "run" as soon as the run is over, "48h" or "30d" after that.'),
        stays: StayingFieldsSchema.optional(),
        docs: link.describe('Where the vendor says what may be kept, and for how long.'),
        about: WordsSchema.describe('The same in a sentence or two, for the page of the system.'),
      })
      .describe('The terms of the vendor do not allow to keep what its reads answer. So the answers leave the record of a run after its end, with every copy that the steps of the run have made of them. What the run gave as its result stays, and what a person decided.')
      .optional(),
    parts: z.record(IdSchema, WordsSchema).refine((value) => Object.keys(value).length > 1, { error: 'One heading over everything says nothing. Write two or more, or none.' }).describe('The headings under which the pages show the actions, in this order: { cells: { en: Cells, de: Zellen } }. For a system with many actions.').optional(),
    actions: z.record(IdSchema, ActionDescriptionSchema),
    not_here: z.record(IdSchema, WordsSchema).describe('Actions of a sister system that this one offers to no program, each with a sentence that says so and what helps instead. The page of the system shows it, and whoever names such an action reads it.').optional(),
    older: z.record(IdSchema, z.array(ActionDescriptionSchema).min(1)).describe('Versions before, for releases that name them.').optional(),
    starts: z.record(IdSchema, StartDescriptionSchema).optional(),
    older_starts: z.record(IdSchema, z.array(StartDescriptionSchema).min(1)).describe('The same for the starts.').optional(),
  })
  .superRefine((app, ctx) => appProblems(app, ctx))
export type AppDescription = z.infer<typeof AppDescriptionSchema>

type Report = { addIssue(issue: { code: 'custom'; message: string; path: Array<string | number> }): void }

/** Whether a text, or a list of texts, stands there in an answer. */
function textsAt(schema: DataSchema | undefined, [field, ...inside]: readonly string[]): boolean {
  if (schema?.type === 'array') return textsAt(schema.items, field === undefined ? [] : [field, ...inside])
  if (field === undefined) return schema?.type === 'string'
  return schema?.type === 'object' && textsAt(schema.properties[field], inside)
}

/** Whether a field is called so, anywhere in an answer. */
function hasField(schema: DataSchema, name: string): boolean {
  if (schema.type === 'array') return hasField(schema.items, name)
  return schema.type === 'object' && Object.entries(schema.properties).some(([field, one]) => field === name || hasField(one, name))
}

function actionProblems(action: z.infer<typeof ActionDescriptionSchema>, ctx: Report): void {
  const say = (path: Array<string | number>, message: string) => ctx.addIssue({ code: 'custom', path, message })
  const { changes, undo, repeat, input, output, request, code, answer, look, codes, bounds, record, prepare, own_fields: own, personal = {} } = action
  for (const path of Object.keys(personal)) if (!textsAt(output, path.split('.'))) say(['personal', path], 'No text of the output is called so.')
  if (changes && undo === undefined) say(['undo'], 'Name the action that takes it back, or write null.')
  if (changes && repeat === undefined) say(['repeat'], 'Say what happens when it is sent twice: key, look or never.')
  if (action.unseen && (!changes || (repeat === 'look' && action.unseen === true))) say(['unseen'], changes ? 'What is found again leaves something to see. Leave out "unseen", or write another "repeat".' : 'It changes nothing, so there is nothing to see.')
  if (typeof action.unseen === 'object') for (const name of action.unseen.without) if (!Object.hasOwn(input.properties, name)) say(['unseen', 'without'], `The input has no field "${name}".`)
  if (!changes && (undo !== undefined || repeat !== undefined || look !== undefined)) say(['changes'], 'It changes nothing, so "undo", "repeat" and "look" say nothing.')
  if (changes && action.leaves_record !== undefined) say(['leaves_record'], 'It changes something, and what we have done over there stays in the record. Only the answer of a read leaves it.')
  if (action.no_way_back !== undefined && (!changes || typeof undo === 'string')) say(['no_way_back'], 'This is only for an action that changes something and that nothing takes back.')
  if (!changes && action.asks_first) say(['asks_first'], 'It changes nothing, so nobody has to say yes.')
  if (!changes && action.shows !== undefined) say(['shows'], 'It changes nothing, so nobody has to see before what it would do.')
  if (!changes && action.appointment !== undefined) say(['appointment'], 'It changes nothing, so it takes no time of anybody.')
  if (!changes && action.answered !== undefined) say(['answered'], 'It writes to nobody, so nobody can have been faster.')
  if (!changes && action.came_back !== undefined) say(['came_back'], 'It sends nothing, so nothing can come back.')
  if (action.below !== undefined) {
    if (!changes || code === undefined) say(['below'], 'Only a function writes something below the text of an email.')
    if (!Object.hasOwn(input.properties, action.below)) say(['below'], `There is no field "${action.below}".`)
  }
  for (const name of action.came_back?.same ?? []) if (!Object.hasOwn(input.properties, name)) say(['came_back', 'same'], `There is no field "${name}".`)
  asksAreRight(action.asks_first ?? [], input, say)
  for (const name of action.fetches ?? []) if (code === undefined || !isFileField(input.properties[name])) say(['fetches'], `"${name}" is no file of an action with "code".`)
  for (const [name, words] of Object.entries(action.told_of ?? {})) if (!isFileField(input.properties[name]) || !Object.hasOwn(input.properties, words)) say(['told_of', name], 'Name a field with "format: file", and the field with its words.')
  if ((request === undefined) === (code === undefined)) say(['request'], 'It has either a request or a function in "code".')
  if (request !== undefined) {
    if (changes && ['GET', 'HEAD'].includes(request.method)) say(['request', 'method'], `A "${request.method}" changes nothing.`)
    if (!changes && !['GET', 'HEAD', 'POST'].includes(request.method)) say(['request', 'method'], `A "${request.method}" may change something.`)
    referencesAre(request, input, ['key', 'uuid', 'uuid4', 'attempt', 'version'], ['request'], ctx, prepare !== undefined)
    const names = referencesIn(request).filter(([root]) => root === 'run').map(([, name]) => name)
    const hasKey = names.some((name) => ['key', 'uuid', 'uuid4'].includes(name!))
    if (repeat === 'key' && !hasKey) say(['repeat'], 'The request sends no key. Put ${run.key} or ${run.uuid} where the system looks for it.')
    // a UUID can be the number of what is made, and then it is found by it
    if (repeat !== 'key' && hasKey && !(repeat === 'look' && !names.includes('key'))) say(['repeat'], 'The request sends a key, so write "repeat: key".')
    // A function that looks for it knows by what, and of what is deleted its own number is the mark. A function that
    // makes the values can write the mark among them, and then the request that looks says it.
    const looksBy = look?.request === undefined ? [] : referencesIn(look.request).filter(([root]) => root === 'run')
    const madeWithMark = prepare !== undefined && looksBy.length > 0
    if (repeat === 'look' && look?.code === undefined && !madeWithMark && request.method !== 'DELETE' && !names.includes('attempt') && !names.includes('uuid')) say(['repeat'], 'Nothing marks what is made. Put ${run.attempt} into the request, or ${run.uuid} for a system that takes the number of a record from us.')
  }
  if (prepare !== undefined && request === undefined) say(['prepare'], 'It makes values for a request. A function in "code" makes its own.')
  if (prepare !== undefined && !referencesIn(request).some(([root]) => root === 'made')) say(['prepare'], 'Nothing in the request takes what it makes. Put ${made.…} where it belongs.')
  if (action.holds_version && (!changes || record === undefined || (prepare === undefined && code === undefined))) say(['holds_version'], 'Only a function can hold a record against its version. It needs "changes: true", "record", and "prepare" or "code".')
  if (look?.mark !== undefined && look.answer.list === undefined) say(['look', 'mark'], 'Only the entries of a list have a mark. Write "list" into the answer.')
  if (own) ownProblems(own, action, say)
  if ((repeat === 'look') !== (look !== undefined)) say(['look'], 'Beside "repeat: look" stands "look", and only there.')
  if (look !== undefined && (look.request === undefined) === (look.code === undefined)) say(['look'], 'It has either a request or a function in "code".')
  if (look?.request !== undefined) referencesAre(look.request, input, ['attempt', 'uuid'], ['look', 'request'], ctx)
  for (const one of [request, look?.request]) if (one !== undefined) filesAreSent(one, input, ctx)
  const isMany = (output).type === 'array'
  if (!isMany && (answer?.list !== undefined || answer?.next !== undefined || answer?.size !== undefined)) say(['answer'], '"list", "next" and "size" belong to an output that is a list.')
  if (isMany && answer?.value !== undefined) say(['answer', 'value'], 'The output is a list. Write "list".')
  if (answer?.no_list !== undefined && answer.list === undefined) say(['answer', 'no_list'], 'Say in "list" where the list stands when there is one.')
  if (isMany && changes) say(['output'], 'One that changes something gives one entry, not a list.')
  if (isMany && code !== undefined && (answer?.next !== undefined || answer?.size !== undefined)) say(['answer'], 'A function gives the whole list, so "next" and "size" say nothing.')
  fieldsAreThere(output, answer?.fields, ['answer', 'fields'], ctx)
  titlesAreThere(input, ['input'], ctx)
  titlesAreThere(output, ['output'], ctx)
  for (const name of Object.keys(codes ?? {})) if (!Object.hasOwn((input).properties, name) && !Object.hasOwn(entryOf(output), name)) say(['codes', name], `Neither the input nor the output has a field "${name}".`)
  for (const name of Object.keys(action.right_with ?? {})) if (!Object.hasOwn(input.properties, name)) say(['right_with', name], `The input has no field "${name}".`)
  for (const name of Object.keys(bounds ?? {})) if (!Object.hasOwn((input).properties, name)) say(['bounds', name], `The input has no field "${name}".`)
  for (const [, name] of (record ?? '').matchAll(/\{([^{}]*)\}/g)) if (!Object.hasOwn((input).properties, name!)) say(['record'], `The input has no field "${name}".`)
}

/** A condition that no input can meet would let everything go without a yes. */
function asksAreRight(asks: NonNullable<ActionDescription['asks_first']>, input: ObjectData, say: (path: Array<string | number>, message: string) => void): void {
  const isAddress = (field: DataSchema | undefined): boolean => field !== undefined && (field.type === 'array' ? isAddress(field.items) : field.type === 'string' && field.format === 'email')
  asks.forEach(({ because, when }, index) => {
    const at = ['asks_first', index, 'when']
    const areNamed = when !== undefined && 'see_each_other' in when
    if (areNamed !== (because === 'strangers')) return say(at, 'Only "strangers" says which addresses see each other, and it has to: { because: strangers, when: { see_each_other: [to, cc] } }.')
    if (when === undefined) return
    if ('see_each_other' in when) {
      for (const name of when.see_each_other) if (!isAddress(Object.hasOwn(input.properties, name) ? input.properties[name] : undefined)) say([...at, 'see_each_other'], `"${name}" is no field of the input with addresses ("format: email").`)
      return
    }
    const field = Object.hasOwn(input.properties, when.field) ? input.properties[when.field]! : undefined
    if (field === undefined) return say(at, `The input has no field "${when.field}".`)
    if ('more_than' in when && !['array', 'integer', 'number'].includes(field.type)) say(at, `"${when.field}" is no number and no list, so nobody can count it.`)
    if ('is' in when) {
      const possible = field.type === 'boolean' ? [true, false] : field.type === 'string' || field.type === 'integer' ? field.enum : []
      for (const one of when.is) if (possible !== undefined && !(possible as readonly unknown[]).includes(one)) say([...at, 'is'], `"${when.field}" never says "${String(one)}".`)
    }
  })
}

function ownProblems(own: OwnFields, { input, output }: Pick<ActionDescription, 'input' | 'output'>, say: (path: Array<string | number>, message: string) => void): void {
  const isOpen = (field: DataSchema | undefined): boolean => field?.type === 'object' && Object.keys(field.properties).length === 0
  const at = (name: string) => ['own_fields', name]
  if ('field' in own.of && !(input.properties[own.of.field]?.type === 'string' && input.required?.includes(own.of.field))) say(at('of'), `The input needs a text "${own.of.field}" that has to be there: it says which record these fields belong to.`)
  if (own.input !== undefined && !isOpen(input.properties[own.input])) say(at('input'), `"${own.input}" has to be a field of the input, with "type: object" and "properties: {}".`)
  for (const name of Object.keys(own.filled ?? {})) if (!Object.hasOwn(input.properties, name) || name === own.input) say([...at('filled'), name], `The input has no field "${name}".`)
  if (own.output !== undefined && !isOpen(entryOf(output)[own.output])) say(at('output'), `"${own.output}" has to be a field of the output, with "type: object" and "properties: {}".`)
}

/** People choose the fields by their titles, on a page. */
function titlesAreThere(data: DataSchema, path: string[], ctx: Report): void {
  for (const [name, field] of Object.entries(entryOf(data))) if (field.title === undefined) ctx.addIssue({ code: 'custom', path: [...path, name], message: `Say in "title" what "${name}" is called. People choose the fields by it.` })
}

function fieldsAreThere(output: DataSchema, fields: Record<string, unknown> | undefined, path: string[], ctx: Report): void {
  for (const name of Object.keys(fields ?? {})) if (!Object.hasOwn(entryOf(output), name)) ctx.addIssue({ code: 'custom', path: [...path, name], message: `The output has no field "${name}".` })
}

function referencesAre(request: AppRequest, input: ObjectData, run: readonly string[], path: string[], ctx: Report, isPrepared = false): void {
  const inPath = [...request.path.matchAll(/\{([^{}]*)\}/g)].map((match) => ['input', match[1]!])
  for (const [root = '', name = ''] of [...referencesIn(request), ...inPath]) {
    const isKnown = root === 'input' ? Object.hasOwn(input.properties, name) : root === 'run' ? (RUN_NAMES as readonly string[]).includes(name) && run.includes(name) : root === 'made' ? isPrepared : root === 'settings'
    if (!isKnown) ctx.addIssue({ code: 'custom', path, message: `Nothing here has the name "${root}.${name}".` })
  }
}

const isFileField = (field: DataSchema | undefined): boolean => (field?.type === 'array' ? isFileField(field.items) : field?.type === 'string' && field.format === 'file')

/** A system knows nothing of our numbers of files, so a file goes as a file and in no other way. */
function filesAreSent(request: AppRequest, input: ObjectData, ctx: Report): void {
  const sent = filesSentBy(request)
  const say = (message: string) => ctx.addIssue({ code: 'custom', path: ['request', 'body'], message })
  for (const name of sent) if (!isFileField(input.properties[name])) say(`"${name}" is no file. Its field needs "format: file".`)
  const named = [...referencesIn(request).filter(([root]) => root === 'input').map(([, name]) => name!), ...[...request.path.matchAll(/\{([^{}]*)\}/g)].map((match) => match[1]!)]
  for (const name of new Set(named)) {
    if (isFileField(input.properties[name]) && named.filter((one) => one === name).length > sent.filter((one) => one === name).length) say(`"${name}" is a file, and the system would get our number of it. Send it with "as: file" or "as: multipart".`)
  }
}

function appProblems(app: z.infer<typeof AppDescriptionSchema>, ctx: Report): void {
  const say = (path: Array<string | number>, message: string) => ctx.addIssue({ code: 'custom', path, message })
  if ((app.tried_with === 'real_account') !== (app.tried !== undefined)) say(['tried'], app.tried === undefined ? 'Say when somebody saw it work with a real account: { on: 2027-01-04, version: v1 }. "bun run connection:prove" writes it.' : 'Nobody has tried it with a real account, says "tried_with".')
  for (const [index, name] of (app.tried?.without ?? []).entries()) if (!Object.hasOwn(app.actions, name) && !Object.hasOwn(app.starts ?? {}, name)) say(['tried', 'without', index], `There is no action and no start "${name}".`)
  const each = [...Object.entries(app.actions).map(([id, one]) => ({ path: ['actions', id], one })), ...Object.entries(app.older ?? {}).flatMap(([id, olds]) => olds.map((one, index) => ({ path: ['older', id, index], one })))]
  for (const id of Object.keys(app.not_here ?? {})) if (Object.hasOwn(app.actions, id)) say(['not_here', id], `There is an action "${id}".`)
  if (app.merged) {
    const { kinds, fields } = app.merged
    for (const [name, kind] of Object.entries(fields)) {
      const by = /^\{(.+)\}$/.exec(kind)?.[1]
      const holders = each.filter(({ one }) => Object.hasOwn(one.input.properties, name))
      if (holders.length === 0) say(['merged', 'fields', name], `No action has a field "${name}".`)
      if (by !== undefined && !holders.some(({ one }) => Object.hasOwn(one.input.properties, by))) say(['merged', 'fields', name], `No action with "${name}" has a field "${by}".`)
      if (by === undefined && !(kinds ?? ['any']).includes(kind)) say(['merged', 'fields', name], kinds ? `"kinds" has no "${kind}".` : 'Without "kinds" it is "any": the number says it itself.')
    }
  }
  if (!app.leaves_record) for (const { path, one } of each) if (one.leaves_record) say([...path, 'leaves_record'], 'Say it for the system first, with the page of the vendor and a sentence for people.')
  for (const { path, names, outputs } of [
    { path: ['leaves_record'], names: app.leaves_record?.stays, outputs: each.filter(({ one }) => !one.changes).map(({ one }) => one.output) },
    ...each.map(({ path, one }) => ({ path: [...path, 'leaves_record'], names: one.leaves_record ? one.leaves_record.stays : undefined, outputs: [one.output] })),
  ]) for (const [index, name] of (names ?? []).entries()) if (!outputs.some((output) => hasField(output, name))) say([...path, 'stays', index], `No answer has a field "${name}".`)
  const rights = (path: Array<string | number>, right: string | string[]) => {
    for (const one of rightsOf({ right })) if (!Object.hasOwn(app.rights, one)) say([...path, 'right'], `"rights" does not say what "${one}" is.`)
  }
  const rightsWith = (path: Array<string | number>, { right_with: all = {} }: Pick<ActionDescription, 'right_with'>) => {
    for (const [field, right] of Object.entries(all)) rights([...path, 'right_with', field], right)
  }
  for (const [id, action] of Object.entries(app.actions)) if (action.right_too !== undefined) {
    rights(['actions', id, 'right_too'], action.right_too)
    if (action.code === undefined) say(['actions', id, 'right_too'], 'A request needs what it needs. Only a function can do without it.')
  }
  const isSoap = (one: unknown): boolean => typeof one === 'object' && one !== null && (('as' in one && one.as === 'soap' && 'method' in one) || Object.values(one).some(isSoap))
  const requests = (path: Array<string | number>, one: unknown, mayBeMissing = false) => {
    if (!app.soap && isSoap(one)) say(path, 'A request is a SOAP message. Say in "soap" of the system how its messages look.')
    for (const [root = '', name = ''] of referencesIn(one)) {
      if (root !== 'settings') continue
      if (!Object.hasOwn(app.settings ?? {}, name)) say(path, `"settings" has no field "${name}".`)
      else if (app.settings![name]!.optional && !mayBeMissing) say(path, `The setting "${name}" can be missing, so it can stand nowhere but in "event" of a start, in "own_tokens" and the address of such an interface, in an address that "signs" names, or beside a key or a program when there is another way to sign in.`)
    }
  }
  const startIsRight = (path: Array<string | number>, start: StartDescription) => {
    rights(path, start.right)
    for (const [index, id] of (start.circle?.by ?? []).entries()) if (!Object.hasOwn(app.actions, id) || !app.actions[id]!.changes) say([...path, 'circle', 'by', index], `There is no action "${id}" that changes something.`)
    start.circle?.of.forEach((thing, index) => {
      const named = Object.entries(app.actions).some(([id, action]) => action.changes && (start.circle!.by?.includes(id) ?? true) && Object.keys(thing).every((name) => Object.hasOwn(action.input.properties, name) || Object.hasOwn(entryOf(action.output), name)))
      if (!named) say([...path, 'circle', 'of', index], `No action names ${Object.keys(thing).map((name) => `"${name}"`).join(' and ')}, so nobody could ever see a circle with it.`)
    })
    rightsWith(path, start)
    choicesAreThere(path, start)
    requests(path, [start.ask, start.fields])
    if (referencesIn([start.fields, start.ask.answer]).some(([root]) => root === 'made') && (start.ask.prepare === undefined || start.event)) say([...path, 'fields'], 'Only a start that asks can name ${made.…} in a place, and "prepare" has to make it.')
    const { event, ask } = start
    for (const [where, at] of [[['ask', 'request'], ask.request?.at], [['event', 'renew', 'request'], event?.renew?.request?.at]] as const) if (at !== undefined && !Object.hasOwn(app.addresses, at)) say([...path, ...where, 'at'], `"addresses" has no "${at}".`)
    requests([...path, 'event', 'page'], event?.page)
    requests([...path, 'event', 'renew'], event?.renew, true)
    if (event?.signature?.secret === 'client_secret' && !app.sign_in.consent && !app.sign_in.program) say([...path, 'event', 'signature', 'secret'], 'Nobody signs in as a program here, so there is no such secret. Write "own".')
    // a service account works in names, and nobody can ask for the id of each
    if (event?.account !== undefined && event.account_by === undefined && app.sign_in.service_account) say([...path, 'event', 'account_by'], 'Somebody can sign in with a service account, which knows people by their names. Take a place that has the name, and write "account_by: name".')
    if (event?.token && !Object.hasOwn(app.settings ?? {}, event.token.email)) say([...path, 'event', 'token', 'email'], `"settings" has no field "${event.token.email}".`)
  }
  if (app.account.is_setting !== undefined) requests(['account', 'is_setting'], `\${settings.${app.account.is_setting}}`)
  if (app.fields_of) rights(['fields_of'], app.fields_of.right)
  for (const own of ['own_day', 'own_limit'] as const) for (const name of app.pace?.[own] ?? []) if (!Object.hasOwn(app.addresses, name)) say(['pace', own], `"addresses" has no "${name}".`)
  for (const [index, { at }] of (app.pace?.together ?? []).entries()) for (const name of at) if (!Object.hasOwn(app.addresses, name) || app.pace!.together!.some((other, before) => before < index && other.at.includes(name))) say(['pace', 'together', index, 'at'], Object.hasOwn(app.addresses, name) ? `"${name}" is counted once more above.` : `"addresses" has no "${name}".`)
  if (app.parts) {
    const named = new Set(Object.values(app.actions).map(({ part }) => part))
    for (const id of Object.keys(app.parts)) if (!named.has(id)) say(['parts', id], 'No action stands under it.')
  }
  const offered = new Set<string>()
  const choicesAreThere = (path: Array<string | number>, { choices = {}, input }: Pick<ActionDescription, 'choices' | 'input'>) => {
    for (const [field, choice] of Object.entries(choices)) {
      offered.add(choice)
      const shape = Object.hasOwn(input.properties, field) ? input.properties[field] : undefined
      const one = shape?.type === 'array' ? shape.items : shape
      if (one?.type !== 'string') say([...path, 'choices', field], `"${field}" has to be a field of the input, with a text or a list of texts.`)
      if (!Object.hasOwn(app.choices ?? {}, choice)) say([...path, 'choices', field], `"choices" of the system has no "${choice}".`)
    }
  }
  for (const [id, action] of Object.entries(app.actions)) {
    const path = ['actions', id]
    if (action.part === undefined ? app.parts !== undefined : !Object.hasOwn(app.parts ?? {}, action.part)) say([...path, 'part'], action.part === undefined ? 'Say under which heading of "parts" it stands.' : `"parts" of the system has no "${action.part}".`)
    rights(path, action.right)
    rightsWith(path, action)
    choicesAreThere(path, action)
    if (action.own_fields && !app.fields_of) say([...path, 'own_fields'], 'Nobody can say which fields there are. Write "fields_of".')
    if (action.own_fields && 'kind' in action.own_fields.of && app.fields_of?.kinds && !Object.hasOwn(app.fields_of.kinds, action.own_fields.of.kind)) say([...path, 'own_fields', 'of'], `"fields_of" has no kind "${action.own_fields.of.kind}".`)
    requests(path, [action.request, action.answer, action.look])
    for (const at of [action.request?.at, action.look?.request?.at]) if (at !== undefined && !Object.hasOwn(app.addresses, at)) say([...path, 'request', 'at'], `"addresses" has no "${at}".`)
    for (const at of [action.request?.at, action.look?.request?.at]) if (at !== undefined && app.stores?.includes(at)) say([...path, 'request', 'at'], `Only a function goes to "${at}", with a link that the system has given.`)
    for (const read of action.answered?.shown_by ?? []) if (!Object.hasOwn(app.actions, read) || app.actions[read]!.changes) say([...path, 'answered', 'shown_by'], `There is no read "${read}".`)
    if (typeof action.undo !== 'string') continue
    const undo = Object.hasOwn(app.actions, action.undo) ? app.actions[action.undo] : undefined
    if (undo?.changes !== true || action.undo === id) say([...path, 'undo'], `There is no other action "${action.undo}" that changes something.`)
    // the gateway fills the input of the undo with the fields of the same name (docs/agents/gateway.md)
    for (const name of undo?.input.required ?? []) {
      if (!Object.hasOwn(entryOf(action.output), name) && !Object.hasOwn(action.input.properties, name)) say([...path, 'undo'], `"${action.undo}" needs "${name}", and neither the output nor the input of this action has a field of this name.`)
    }
  }
  for (const [id, olds] of Object.entries(app.older ?? {})) {
    const versions = [app.actions[id]?.version, ...olds.map(({ version }) => version)]
    if (new Set(versions).size !== versions.length) say(['older', id], 'Two of its versions have the same number.')
    olds.forEach((action, index) => { rights(['older', id, index], action.right); rightsWith(['older', id, index], action); choicesAreThere(['older', id, index], action); requests(['older', id, index], [action.request, action.answer, action.look]) })
  }
  for (const [id, start] of Object.entries(app.starts ?? {})) {
    startIsRight(['starts', id], start)
    if (start.part !== undefined && !Object.hasOwn(app.parts ?? {}, start.part)) say(['starts', id, 'part'], `"parts" of the system has no "${start.part}".`)
    // the settings of an area name both in one list: `only`
    if (Object.hasOwn(app.actions, id)) say(['starts', id], 'An action has this id already.')
  }
  for (const [id, olds] of Object.entries(app.older_starts ?? {})) {
    const versions = [app.starts?.[id]?.version, ...olds.map(({ version }) => version)]
    if (new Set(versions).size !== versions.length) say(['older_starts', id], 'Two of its versions have the same number.')
    olds.forEach((start, index) => startIsRight(['older_starts', id, index], start))
  }
  for (const [id, { right, within = {} }] of Object.entries(app.choices ?? {})) {
    rights(['choices', id], right)
    for (const other of Object.keys(within)) {
      if (!Object.hasOwn(app.choices!, other) || other === id) say(['choices', id, 'within', other], `There is no other choice "${other}".`)
      // what a choice is within has to be asked for before it, so there is an end
      else if (Object.hasOwn(app.choices![other]!.within ?? {}, id)) say(['choices', id, 'within', other], `"${other}" is within "${id}" already.`)
      offered.add(other)
    }
  }
  for (const id of Object.keys(app.choices ?? {})) if (!offered.has(id)) say(['choices', id], 'No action and no start has a field for it.')
  const { person } = app.sign_in.service_account ?? {}
  const older = (all: Record<string, Array<ActionDescription | StartDescription>> | undefined, from: string) => Object.entries(all ?? {}).flatMap(([id, olds]) => olds.map((one, index) => [[from, id, index], one] as const))
  const all = [...Object.entries(app.actions).map(([id, one]) => [['actions', id], one] as const), ...Object.entries(app.starts ?? {}).map(([id, one]) => [['starts', id], one] as const), ...older(app.older, 'older'), ...older(app.older_starts, 'older_starts')]
  const isAddress = ({ input }: Pick<ActionDescription, 'input'>, name: string) => {
    const field = Object.hasOwn(input.properties, name) ? input.properties[name] : undefined
    return field?.type === 'string' && field.format === 'email' && !(input.required ?? []).includes(name)
  }
  if (person !== undefined) for (const [path, one] of all) if (!isAddress(one, person)) say([...path, 'input', person], `Somebody can sign in with a service account, so "${person}" says in whose name: a text with "format: email" that can be left out.`)
  if (app.acts_for) {
    const { field, looks } = app.acts_for
    const { consent, program, certificate, service_account: account } = app.sign_in
    if (account || !(consent || program || certificate)) say(['acts_for'], 'It is for a person who agrees and for a program. A service account has a list of its own.')
    for (const [path, one] of all) {
      if (!Object.hasOwn(one.input.properties, field)) continue
      if (!isAddress(one, field)) say([...path, 'input', field], `"acts_for" says that "${field}" names a mailbox: a text with "format: email" that can be left out.`)
      if (!Object.hasOwn(one.right_with ?? {}, field)) say([...path, 'right_with'], `Say which right it needs when "${field}" names a mailbox that is not the person's own.`)
    }
    if (!all.some(([, one]) => Object.hasOwn(one.input.properties, field))) say(['acts_for', 'field'], `No action has a field "${field}".`)
    looks.forEach(({ right, request }, index) => {
      rights(['acts_for', 'looks', index], right)
      requests(['acts_for', 'looks', index], request)
      if (!['GET', 'HEAD'].includes(request.method)) say(['acts_for', 'looks', index, 'request', 'method'], `A look changes nothing, and a "${request.method}" may.`)
      referencesAre(request, { type: 'object', properties: { [field]: { type: 'string' } } }, [], ['acts_for', 'looks', String(index), 'request'], ctx)
    })
  }
  const { of_program: isItself } = app.account
  if (app.sign_in.none) {
    if (Object.keys(app.sign_in).length > 1) say(['sign_in', 'none'], 'Nobody signs in, so there is no other way beside it.')
    for (const field of ['name', 'or', 'also', 'is_setting'] as const) if (app.account[field] !== undefined) say(['account', field], 'Nobody signs in, so there is no account that has a name.')
    if (Object.keys(app.rights).length > 0) say(['rights'], 'Nobody signs in, so nobody has a right.')
    for (const [id, { changes }] of Object.entries(app.actions)) if (changes) say(['actions', id, 'changes'], 'Nobody signs in, so nobody could say who has changed something.')
  } else if (app.account.name === undefined) say(['account', 'name'], 'Say where the answer has it.')
  if (isItself !== undefined && !app.sign_in.program && !app.sign_in.certificate) say(['account', 'of_program'], 'No program signs in here.')
  const first = app.sign_in.key?.first
  if (first !== undefined) {
    for (const one of first.rights) if (!Object.hasOwn(app.rights, one)) say(['sign_in', 'key', 'first', 'rights'], `"rights" does not say what "${one}" is.`)
    const opened = Object.values(app.actions).filter(({ right, when_named: named }) => !named && rightsOf({ right }).every((one) => first.rights.includes(one))).length
    if (opened === 0 || opened === Object.keys(app.actions).length) say(['sign_in', 'key', 'first', 'rights'], 'A smaller key opens some of the actions, and not all of them.')
  }
  if (Object.values(app.rights).some(({ of_program: name }) => name !== undefined) && !app.sign_in.program && !app.sign_in.certificate && !app.sign_in.channel) say(['rights'], 'No program signs in here, so no right has a name for one.')
  for (const [name, { includes = [] }] of Object.entries(app.rights)) for (const one of includes) if (!Object.hasOwn(app.rights, one) || one === name) say(['rights', name], `There is no other right "${one}".`)
  // an interface with a token of its own can be left out, so its address can stand on a setting that nobody has filled in
  const { in_address: inAddress, signs } = (typeof app.sign_in.key?.as === 'object' && 'header' in app.sign_in.key.as ? app.sign_in.key.as : {}) as { in_address?: { at: string[] }; signs?: { at: string[] } }
  const isOfOwn = (name: string): boolean => Object.hasOwn(app.own_tokens ?? {}, name) || signs?.at.includes(name) === true
  for (const [name, at] of Object.entries(app.addresses)) requests(['addresses', name], at, isOfOwn(name))
  for (const [name, at] of Object.entries(app.addresses)) if (at.includes('*') && !(app.stores?.includes(name) && ANY_HOST.test(at))) say(['addresses', name], 'Only an address among "stores" can begin with "*.", followed by a name of its own such as "files.example.com".')
  for (const one of inAddress?.at ?? []) if (!Object.hasOwn(app.addresses, one) || app.stores?.includes(one)) say(['sign_in', 'key', 'as', 'in_address', 'at'], Object.hasOwn(app.addresses, one) ? `The place for files "${one}" takes no sign-in.` : `"addresses" has no "${one}".`)
  for (const one of signs?.at ?? []) {
    if (one === 'api' || !Object.hasOwn(app.addresses, one) || app.stores?.includes(one)) say(['sign_in', 'key', 'as', 'signs', 'at'], one === 'api' ? 'The address "api" takes the key itself.' : Object.hasOwn(app.addresses, one) ? `The place for files "${one}" takes no sign-in.` : `"addresses" has no "${one}".`)
  }
  for (const [name, { rights_begin: begin }] of Object.entries(app.own_tokens ?? {})) {
    const at = ['own_tokens', name]
    if (name === 'api' || !Object.hasOwn(app.addresses, name) || app.stores?.includes(name)) say(at, name === 'api' ? 'The address "api" is the one whose token the others do not take.' : Object.hasOwn(app.addresses, name) ? `The place for files "${name}" takes no sign-in.` : `"addresses" has no "${name}".`)
    if (!app.sign_in.consent && !app.sign_in.certificate && !app.sign_in.program) say(at, 'A token of its own needs a service that gives one: "consent", "program" or "certificate".')
    if (!Object.keys(app.rights).some((right) => right.startsWith(begin))) say([...at, 'rights_begin'], `No right begins with "${begin}".`)
  }
  requests(['own_tokens'], app.own_tokens, true)
  for (const one of app.stores ?? []) if (one === 'api' || !Object.hasOwn(app.addresses, one)) say(['stores'], one === 'api' ? 'The address "api" takes our sign-in, so no store is there.' : `"addresses" has no "${one}".`)
  requests(['rights_page'], app.rights_page)
  const { key, program: { extra, ...program } = {}, ...others } = app.sign_in
  requests(['sign_in'], [others, program])
  // whoever signs in in another way does not have to say what only stands beside a key or a program
  const isOneOfSeveral = Object.keys(app.sign_in).length > 1
  requests(['sign_in', 'key'], key, isOneOfSeveral)
  requests(['sign_in', 'program', 'extra'], extra, isOneOfSeveral)
  if (referencesIn(extra).some(([root]) => root !== 'settings')) say(['sign_in', 'program', 'extra'], 'Only ${settings.…} can stand here.')
  requests(['account'], app.account.request)
  if (app.own_server) ownServerIsRight(app, app.own_server, say, requests)
  if (app.account.also) requests(['account', 'also'], app.account.also)
}

/** What is said twice, for the vendor and for a server of a company, has to fit together. */
function ownServerIsRight(app: z.infer<typeof AppDescriptionSchema>, own: OwnServer, say: (path: Array<string | number>, message: string) => void, requests: (path: Array<string | number>, one: unknown, mayBeMissing?: boolean) => void): void {
  const { setting, addresses, stores = [], account } = own
  const at = (...path: string[]) => ['own_server', ...path]
  if (app.settings?.[setting]?.optional !== true) say(at('setting'), `"settings" needs a field "${setting}" with "optional: true": without it, the system of the vendor is meant.`)
  if (!Object.hasOwn(addresses, 'api')) say(at('addresses'), 'One address has the name "api".')
  for (const name of Object.keys(app.addresses)) if (!Object.hasOwn(addresses, name)) say(at('addresses'), `Say where "${name}" is there. Otherwise a call would go to the vendor.`)
  for (const [name, one] of Object.entries(addresses)) {
    if (!referencesIn(one).some(([root]) => root === 'settings')) say(at('addresses', name), 'No setting stands in it, so it is not a server of the company.')
    // a setting can be the whole name of a host
    if (one.includes('*') && !(stores.includes(name) && ANY_HOST.test(one.replace(/\$\{settings\.\w+\}/g, 'host.example')))) say(at('addresses', name), 'Only an address among "stores" can begin with "*.", followed by a name of its own such as "files.example.com".')
  }
  for (const one of stores) if (one === 'api' || !Object.hasOwn(addresses, one)) say(at('stores'), one === 'api' ? 'The address "api" takes our sign-in, so no store is there.' : `"addresses" has no "${one}".`)
  for (const way of ['key', 'consent', 'certificate'] as const) if ((app.sign_in[way] === undefined) !== (own[way] === undefined)) say(at(way), own[way] === undefined ? `Say where somebody signs in there with "${way}".` : `"sign_in" has no "${way}".`)
  if (own.certificate && app.sign_in.certificate && (app.sign_in.certificate.as === 'bearer') !== own.certificate.token_url.includes('${account}')) say(at('certificate', 'token_url'), 'The address of a "bearer" has the account in it, as ${account}. No other one has.')
  if (account?.at !== undefined && !Object.hasOwn(addresses, account.at)) say(at('account', 'at'), `"addresses" has no "${account.at}".`)
  requests(['own_server'], own, true)
}

export type { Place }

/**
 * The ways to sign in over HTTP that need more than a word in a header: a token that the Runtime signs, the signature of AWS, a signature over
 * what is sent, and a name with a password inside of a SOAP message. (docs/agents/sign-ins.md)
 */
import { z } from 'zod'
import type { Place } from '@nexgile/agent-connectors/schema'
import { HeaderNameSchema } from '@nexgile/agent-spec/schema'
import { addressSchema, line, TokenServiceSchema } from '../../settings.ts'

/** A header that says how the request is written belongs to the call, and one that the line itself needs belongs to nobody. */
const NOT_FOR_SIGNING = /^(accept|content-type|content-length|if-match|host|connection|transfer-encoding|soapaction)$/i
const headerName = HeaderNameSchema.refine((name) => !NOT_FOR_SIGNING.test(name), 'This header belongs to the call.')

/** The names of the standard are written by the Runtime alone, each from its own field. */
const RESERVED_CLAIMS = ['iss', 'sub', 'aud', 'exp', 'nbf', 'iat', 'jti']
const ClaimsSchema = z
  .record(z.string().min(1).max(200), z.union([z.string().max(2000), z.number(), z.boolean(), z.array(z.string().max(2000)).max(100)]))
  .superRefine((claims, ctx) => {
    if (Object.keys(claims).length > 50) ctx.addIssue({ code: 'custom', message: 'These are more than 50.' })
    for (const name of Object.keys(claims)) if (RESERVED_CLAIMS.includes(name)) ctx.addIssue({ code: 'custom', message: `The Runtime writes "${name}" itself. "issuer", "subject", "audience" and "seconds" say what stands there.`, path: [name] })
  })

/** `usual`: what holds when nothing is written, for a page that says so. */
export const USUAL_TOKEN_SECONDS = 300

/** What stands in a JSON Web Token that the Runtime signs (RFC 7519), and with which algorithm (RFC 7518). */
export const SignedTokenSchema = z.strictObject({
  algorithm: z.enum(['RS256', 'ES256', 'PS256'], { error: 'Write the algorithm that the service wants: RS256, ES256 or PS256.' }),
  /** The name that the service has for our key. Without it, the one that stands in the key itself, if one does. */
  key_id: line.optional(),
  issuer: line.optional(),
  subject: line.optional(),
  audience: line.optional(),
  /** How long one token holds. Each request gets a new one. */
  seconds: z.int().min(30).max(3600).meta({ usual: USUAL_TOKEN_SECONDS }).optional(),
  /** More that the service wants to read in it. */
  claims: ClaimsSchema.optional(),
  /** Some services know our key by its certificate. This says how the certificate stands in the head of the token. */
  certificate_as: z.enum(['x5t', 'x5t#S256', 'x5c']).optional(),
})
export type SignedTokenSettings = z.infer<typeof SignedTokenSchema>

/** For an access token of OAuth: the Runtime proves who it is with a key, in place of a secret that the service knows too (RFC 7523). */
const ProofSchema = SignedTokenSchema.extend({
  /** `client`: the token stands for the secret of the client (2.2). `grant`: the token is the grant itself, for an account that it names (2.1). */
  as: z.enum(['client', 'grant']),
})
export type ProofSettings = z.infer<typeof ProofSchema>
/**
 * Only a description of the catalogue and a Git server have it: the token goes in the header of the question, for an app that somebody has installed over there. The
 * places say where the access and its end stand in the answer.
 */
export type OfInstalledApp = Omit<HttpTokenServiceSettings, 'signed'> & { signed: SignedTokenSettings & { as: 'bearer'; answer: { token: Place; ends_at: Place } }; /** A Git server takes the access as the password of this name, and in no other form. */ as_user?: string }
/** What stands in a statement in SAML 2.0. `says`: the names and values that the system wants to read beside the account. */
export interface StatementSettings {
  as: 'saml'
  issuer: string
  subject: string
  audience: string
  seconds: number
  says: Readonly<Record<string, string>>
  certificate_as?: SignedTokenSettings['certificate_as']
}
/** Only a description of the catalogue has it: a signed statement is the grant (RFC 7522), with these fields `beside` it in the question. */
export type OfStatement = Omit<HttpTokenServiceSettings, 'signed'> & { signed: StatementSettings & { beside: Readonly<Record<string, string>> } }
/** Only a description of the catalogue has it: the access of a program goes in this header as it is, and not in "Authorization: Bearer". */
export type InOwnHeader = HttpTokenServiceSettings & { in_header: string }
/** And what a program says beside its name when it asks for a token (`extra` of the description). */
export type OfProgram = HttpTokenServiceSettings & { asksBeside: Readonly<Record<string, string>> }
/** Only a description of the catalogue has it: a key in a header with something around it. */
export interface KeyInHeader {
  header: string
  around: readonly [before: string, after: string]
  /** Below these addresses the system takes no header: the key stands behind the "?" there, under this name. */
  in_address?: { name: string; below: readonly string[] }
  /** Below these addresses the key goes nowhere: a second word of the secret signs a token for each request there. */
  signs?: { below: readonly string[] }
  /** A request to exactly this address asks what the key may do, and has it behind the address. */
  asks_itself?: { at: string }
}
/** And one that is a part of the address, right behind this. */
export interface KeyInAddress { path: string }

export const HttpTokenServiceSchema = TokenServiceSchema.extend({
  /** `certificate`: the client certificate of the connection says who asks, and only the name of the client stands in the form (RFC 8705). */
  client_in: z.enum(['header', 'body', 'certificate']).meta({ usual: 'header' }).optional(),
  signed: ProofSchema.optional(),
}).superRefine(({ signed, client_in }, ctx) => {
  if (signed?.as === 'client' && client_in !== undefined) ctx.addIssue({ code: 'custom', message: 'The signed token stands for the secret of the client, so the client has no other place. Leave one of the two out.', path: ['client_in'] })
})
export type HttpTokenServiceSettings = z.infer<typeof HttpTokenServiceSchema>

/** The signature of the services of AWS, version 4. */
export const AwsSignInSchema = z.strictObject({
  /** As AWS signs with it: `execute-api`, `s3`, `lambda`. */
  service: z.string().regex(/^[a-z0-9-]{1,60}$/, 'Write the name with which AWS signs, such as "execute-api", "lambda" or "s3".'),
  region: z.string().regex(/^[a-z]{2}(-[a-z]+)+-\d$/, 'Write the name of a region of AWS, such as "eu-central-1".'),
  /** `keys`: an access key is the secret of the connection. `machine`: who the machine of the Runtime is in AWS. Nothing is stored then. */
  access: z.enum(['keys', 'machine']).optional(),
  /** Another account or right than the one that signs in: the Runtime takes this role first, for an hour at a time. */
  role: z.string().regex(/^arn:aws[a-z-]*:iam::\d{12}:role\/[\w+=,.@/-]{1,512}$/, 'Write the whole name of the role: "arn:aws:iam::123456789012:role/agents".').optional(),
  /** What the owner of the role gave us, so that nobody else can make us take it. */
  external_id: z.string().regex(/^[\w+=,.@:/-]{2,1224}$/, 'Write it as the owner of the role gave it to you.').optional(),
  /** Only for an address of its own, such as a private endpoint. Else the region says it. */
  sts_url: addressSchema('https://sts.eu-central-1.amazonaws.com').optional(),
}).superRefine(({ role, external_id, sts_url }, ctx) => {
  for (const [name, value] of Object.entries({ external_id, sts_url })) if (role === undefined && value !== undefined) ctx.addIssue({ code: 'custom', message: 'This is only for a role. Write "role", or leave it out.', path: [name] })
})
export type AwsSignInSettings = z.infer<typeof AwsSignInSchema>

/** What can stand in the text that is signed, and in the headers that tell the system how it was made. */
export const BODY_WORDS = ['method', 'path', 'query', 'path_and_query', 'url', 'time', 'number', 'key_id', 'body', 'body_sha256', 'body_sha256_base64'] as const
export type BodyWord = (typeof BODY_WORDS)[number]
const HEADER_WORDS = ['time', 'number', 'key_id', 'signature', 'body_sha256', 'body_sha256_base64'] as const
export const wordsOf = (pattern: string): string[] => [...pattern.matchAll(/\{([a-z0-9_]+)\}/g)].map(([, name]) => name!)
const patternOf = (words: readonly string[], most: number, onlyLine: boolean) =>
  z.string().min(1).max(most).superRefine((text, ctx) => {
    const wrong = wordsOf(text).find((name) => !words.includes(name))
    if (wrong !== undefined) ctx.addIssue({ code: 'custom', message: `"{${wrong}}" is nothing that can stand here. Possible are ${words.map((name) => `{${name}}`).join(', ')}.` })
    if (onlyLine && !/^[\x20-\x7e]*$/.test(text)) ctx.addIssue({ code: 'custom', message: 'A header is one line of simple signs.' })
  })

/** A signature over what is sent, with a key that both sides know (HMAC, RFC 2104). Every system builds its text in another way, so the settings write it down. */
export const SignedBodySchema = z
  .strictObject({
    /** Where the signature stands. */
    header: headerName,
    /** The whole value of this header. Without it, the signature alone. */
    value: patternOf(HEADER_WORDS, 500, true).optional(),
    /** The text that is signed, such as "{time}.{body}". A line break is written "\n". */
    over: patternOf(BODY_WORDS, 2000, false),
    digest: z.enum(['sha256', 'sha512']).meta({ usual: 'sha256' }).optional(),
    written: z.enum(['hex', 'base64']).meta({ usual: 'hex' }).optional(),
    /** How the system gave us the key. Without it, its letters are the key. */
    key_is: z.enum(['text', 'hex', 'base64']).meta({ usual: 'text' }).optional(),
    key_id: line.optional(),
    /** Other headers that the system needs to check it: `{ X-Time: "{time}", X-Number: "{number}" }`. */
    headers: z.record(headerName, patternOf(HEADER_WORDS, 500, true)).optional(),
    /** How a moment is written. */
    time_as: z.enum(['seconds', 'milliseconds', 'iso']).meta({ usual: 'seconds' }).optional(),
  })
  .superRefine((given, ctx) => {
    const { header, over, value = '{signature}', headers = {}, key_id } = given
    const signed = wordsOf(over)
    const sent = [value, ...Object.values(headers)].flatMap(wordsOf)
    const say = (message: string, ...path: string[]) => ctx.addIssue({ code: 'custom', message, path })
    if (Object.keys(headers).length > 20) say('These are more than 20.', 'headers')
    if (!wordsOf(value).includes('signature')) say('"{signature}" has to stand in it.', 'value')
    if (!signed.some((name) => name.startsWith('body'))) say('What is sent has to be a part of what is signed: "{body}", or "{body_sha256}" for its digest.', 'over')
    for (const name of ['time', 'number'] as const) if (signed.includes(name) && !sent.includes(name)) say(`"{${name}}" is signed, and nothing tells it to the system. Write a header for it: headers: { X-${name === 'time' ? 'Time' : 'Number'}: "{${name}}" }.`, 'headers')
    if (key_id === undefined && [...signed, ...sent].includes('key_id')) say('"{key_id}" stands for a name that is missing here.', 'key_id')
    for (const name of Object.keys(headers)) if (name.toLowerCase() === header.toLowerCase()) say('The signature stands in this header already.', 'headers', name)
  })
export type SignedBodySettings = z.infer<typeof SignedBodySchema>

/** A name and a password in the header of a SOAP message (WS-Security, UsernameToken). */
export const SoapHeaderSchema = z.strictObject({
  /** In a message, a name can have every letter. */
  user: z.string().max(2000).regex(/^[^\s\p{C}]([^\p{C}]*[^\s\p{C}])?$/u, 'Write one line, without a space at its ends.'),
  /** `digest`: the password itself never leaves, only a digest of it with a number that is used once and the time. */
  password_as: z.enum(['digest', 'text']).meta({ usual: 'digest' }).optional(),
  /** Some services also want to read until when a message holds. */
  seconds: z.int().min(10).max(3600).optional(),
})
export type SoapHeaderSettings = z.infer<typeof SoapHeaderSchema>

/** The new ways, each under its name in `sign_in`. */
export const SIGNED_WAYS = [
  z.strictObject({ signed_token: SignedTokenSchema }),
  z.strictObject({ aws: AwsSignInSchema }),
  z.strictObject({ signed_body: SignedBodySchema }),
  z.strictObject({ soap_header: SoapHeaderSchema }),
] as const

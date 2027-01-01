/**
 * The designs of an organisation for the emails that people outside get (STP-3, docs/agents/mail-designs.md): colours, a logo, what stands above
 * and below the text, and for those who want it their own HTML. Somebody changes a draft, sees how it looks, sends it to themselves, and takes it into
 * use. Then it is signed with the key that signs the releases, and every connected Runtime can take it.
 *
 * Under /api/v1/orgs/:orgId/studio, all of it behind the switch `studio.gaps.flw`:
 *
 * GET    /mail-designs                                    studio.mailDesigns.list          studio.project.view
 * POST   /mail-designs                                    studio.mailDesigns.create        studio.runtime.manage
 * GET    /mail-designs/:designId                          studio.mailDesigns.get           studio.project.view
 * DELETE /mail-designs/:designId                          studio.mailDesigns.delete        studio.runtime.manage
 * GET    /mail-designs/:designId/versions/:number         studio.mailDesigns.version       studio.project.view
 * GET    /mail-designs/:designId/versions/:number/file    studio.mailDesigns.file          studio.project.view
 * PUT    /mail-designs/:designId/draft                    studio.mailDesigns.save          studio.runtime.manage
 * POST   /mail-designs/:designId/draft/discard            studio.mailDesigns.discard       studio.runtime.manage
 * POST   /mail-designs/:designId/draft/back               studio.mailDesigns.goBack        studio.runtime.manage
 * POST   /mail-designs/:designId/draft/test               studio.mailDesigns.test          studio.runtime.manage    an email to the person who asks
 * POST   /mail-designs/:designId/draft/use                studio.mailDesigns.use           studio.runtime.manage    signed in lately
 * GET    /mail-designs/:designId/statement                studio.mailDesigns.statement     studio.runtime.manage    the bytes to sign, for a key that stays with the customer
 * POST   /mail-designs/:designId/sign                     studio.mailDesigns.sign          studio.runtime.manage    signed in lately
 * POST   /mail-designs/:designId/withdraw                 studio.mailDesigns.withdraw      studio.runtime.manage
 * POST   /mail-design-fronts                              studio.mailDesigns.allowFront    studio.runtime.manage    signed in lately
 * POST   /mail-design-fronts/remove                       studio.mailDesigns.removeFront   studio.runtime.manage
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Timestamp } from './common.ts'
import { STUDIO_KEY_HOLDERS } from './studio-releases.ts'
import { StudioPerson } from './studio-projects.ts'
import { studioPeople, studioRead } from './studio-rights.ts'

export const STUDIO_MAIL_DESIGN_LIMITS = {
  /** Designs of an organisation. `MAIL_DESIGNS_MOST` of `@nexgile/agent-spec/studio-link`. */
  designs: 100,
  /** Versions of a design that are kept. The one in use is the newest of them. */
  versions: 50,
  number: 1_000_000_000,
  title: 80,
  /** Pages that may stand in front of ours. */
  fronts: 50,
  address: 500,
  reason: 200,
  /** What was taken out of an HTML and is named. The rest is counted. */
  named: 100,
  /** The design with its pictures as JSON. */
  requestBytes: 400_000,
  /** Taking it into use, signing it and allowing a page need a sign-in that is not older. */
  recentMinutes: 15,
} as const
const L = STUDIO_MAIL_DESIGN_LIMITS

const Count = z.number().int().min(0)
const Revision = z.number().int().min(1)
const VersionNumber = z.number().int().min(1).max(L.number)
const Digest = z.string().regex(/^[0-9a-f]{64}$/)
const line = (max: number) => z.string().trim().min(1).max(max).refine(noBidiControls, BIDI_CONTROLS_MESSAGE).refine((text) => !/\p{Cc}/u.test(text), 'must not contain control characters')
const Signature = z.string().min(1).max(88).regex(/^[A-Za-z0-9+/]+={0,2}$/, 'must be base64')
const By = z.strictObject({ by: StudioPerson.nullable(), at: Timestamp })

/** By which a package names it: `design: suppliers`. It never changes. */
export const StudioMailDesignName = z.string().regex(/^[a-z][a-z0-9-]{0,63}$/, 'use small letters, digits and "-", and begin with a letter')
/** As `MailDesignSchema` of `@nexgile/agent-spec/mail-designs` says it. The service checks it, and says of what is wrong where it stands. */
export const StudioMailDesignContent = z.record(z.string().max(40), z.unknown())
export type StudioMailDesignContent = z.infer<typeof StudioMailDesignContent>

export const StudioMailDesignKey = z.strictObject({ id: Id, name: z.string(), heldBy: z.enum(STUDIO_KEY_HOLDERS) })

export const StudioMailDesignInfo = z.strictObject({
  id: Id,
  name: StudioMailDesignName,
  title: z.string(),
  /** The version that Runtimes can take. Null: none was taken into use yet. */
  number: VersionNumber.nullable(),
  /** The version that waits for a signature, because the key is not in Studio. */
  waiting: VersionNumber.nullable(),
  /** Somebody has changed it since. */
  hasDraft: z.boolean(),
  /** As it is in use, or in the draft of a new one. */
  colours: z.strictObject({ header: z.string(), button: z.string() }),
  changed: By,
})
export type StudioMailDesignInfo = z.infer<typeof StudioMailDesignInfo>

export const StudioMailDesignFront = z.strictObject({ address: z.string(), reason: z.string(), added: By, /** Titles of the designs that lead there, in use or in a draft. */ usedBy: z.array(z.string()) })
export type StudioMailDesignFront = z.infer<typeof StudioMailDesignFront>

export const StudioMailDesignList = z.strictObject({
  designs: z.array(StudioMailDesignInfo),
  limit: Count,
  fronts: z.array(StudioMailDesignFront),
  /** The key that signs now. Null: there is none yet, and nothing can be taken into use. */
  key: StudioMailDesignKey.nullable(),
  /** The person may change designs. */
  mayWrite: z.boolean(),
})
export type StudioMailDesignList = z.infer<typeof StudioMailDesignList>

/** What was found in the HTML of a design, as `cleanMailHtml` says it. */
export const StudioMailDesignChecked = z.strictObject({
  taken: z.array(z.strictObject({ line: Count, what: z.string(), text: z.string() })),
  more: Count,
  problems: z.array(z.strictObject({ place: z.string(), why: z.string(), line: Count.optional() })),
  /** An email in this design, about. */
  bytes: Count,
  /** Nothing stands in the way of taking it into use. */
  isReady: z.boolean(),
})
export type StudioMailDesignChecked = z.infer<typeof StudioMailDesignChecked>

export const StudioMailDesignVersion = z.strictObject({
  number: VersionNumber,
  title: z.string(),
  taken: By,
  /** Null: it waits for its signature. */
  signed: By.extend({ key: z.string(), digest: Digest, bytes: Count }).nullable(),
})
export type StudioMailDesignVersion = z.infer<typeof StudioMailDesignVersion>

export const StudioMailDesign = z.strictObject({
  info: StudioMailDesignInfo,
  /** Counts every step. Whoever takes the next one says which one they saw, so nobody overwrites or sends out what they did not see. */
  revision: Revision,
  /** What is changed, and not in use yet. Null: nothing. */
  draft: z.strictObject({
    title: z.string(),
    design: StudioMailDesignContent,
    /** The older version whose content it began with. */
    backTo: VersionNumber.nullable(),
    checked: StudioMailDesignChecked,
    changed: By,
  }).nullable(),
  /** The one that Runtimes can take. */
  used: z.strictObject({ number: VersionNumber, design: StudioMailDesignContent }).nullable(),
  /** The newest one first. */
  versions: z.array(StudioMailDesignVersion),
  /** The number of the next one that is taken into use. */
  next: VersionNumber,
  /** The addresses that may stand in front of our page. */
  fronts: z.array(z.string()),
  key: StudioMailDesignKey.nullable(),
  mayWrite: z.boolean(),
})
export type StudioMailDesign = z.infer<typeof StudioMailDesign>

export const StudioMailDesignNew = z.strictObject({
  name: StudioMailDesignName,
  title: line(L.title),
  /** The design from which it begins. Left out: the plain one. */
  from: Id.optional(),
})
export type StudioMailDesignNew = z.input<typeof StudioMailDesignNew>

/** `StudioMailDesign.revision` as the person saw it. */
const seen = { revision: Revision } as const
export const StudioMailDesignSave = z.strictObject({ ...seen, title: line(L.title), design: StudioMailDesignContent })
export type StudioMailDesignSave = z.input<typeof StudioMailDesignSave>

export const STUDIO_MAIL_DESIGN_TEST_LANGUAGES = ['en', 'de'] as const
export const StudioMailDesignTested = z.strictObject({ /** Where the email went. */ to: z.string() })

/** 409 of a step, `details.reason`. */
export const STUDIO_MAIL_DESIGN_REFUSALS = [
  /** Somebody else has a design with this name. */
  'name_taken',
  /** Somebody took a step meanwhile. */
  'changed',
  /** There is nothing to take into use, to throw away or to sign. */
  'no_draft', 'not_waiting',
  /** A version waits for its signature: sign it, or take it back. */
  'is_waiting',
  /** Something in it stands in the way, and the message says what. */
  'not_ready',
  /** Its page in front of ours is not on the list. */
  'front_not_allowed',
  'no_key', 'key_changed', 'signature',
  /** A design leads to this page. */
  'front_in_use',
] as const
export type StudioMailDesignRefusal = (typeof STUDIO_MAIL_DESIGN_REFUSALS)[number]
export const StudioMailDesignConflict = z.object({ reason: z.enum(STUDIO_MAIL_DESIGN_REFUSALS) })

/** What has to be signed with Ed25519, as bytes and not a hash of them, when the key stays with the customer. */
export const StudioMailDesignStatement = z.strictObject({ ...seen, number: VersionNumber, keyId: Id, key: z.string(), toSign: z.string() })
export type StudioMailDesignStatement = z.infer<typeof StudioMailDesignStatement>

const ALL = '/api/v1/orgs/:orgId/studio/mail-designs'
const FRONTS = '/api/v1/orgs/:orgId/studio/mail-design-fronts'
const ONE = `${ALL}/:designId`
const DRAFT = `${ONE}/draft`
const ofOrg = z.strictObject({ orgId: Id })
const ofDesign = z.strictObject({ orgId: Id, designId: Id })
const ofVersion = z.strictObject({ orgId: Id, designId: Id, number: z.coerce.number().int().min(1).max(L.number) })
const change = { params: ofDesign, response: StudioMailDesign, ...studioPeople('settings') } as const

/** The address of the signed file, for a link that a browser loads by itself. */
export const studioMailDesignFilePath = ({ orgId, designId, number }: z.infer<typeof ofVersion>): string =>
  `${ONE}/versions/${number}/file`.replace(':orgId', encodeURIComponent(orgId)).replace(':designId', encodeURIComponent(designId))

export const STUDIO_MAIL_DESIGN_ROUTES = {
  'studio.mailDesigns.list': defineRoute({ ...studioRead, id: 'studio.mailDesigns.list', method: 'GET', path: ALL, params: ofOrg, response: StudioMailDesignList }),
  'studio.mailDesigns.create': defineRoute({ ...change, id: 'studio.mailDesigns.create', method: 'POST', path: ALL, params: ofOrg, body: StudioMailDesignNew, status: 201, idempotency: 'supported' }),
  'studio.mailDesigns.get': defineRoute({ ...studioRead, id: 'studio.mailDesigns.get', method: 'GET', path: ONE, params: ofDesign, response: StudioMailDesign }),
  /** For good, with its versions. Runtimes stop using it with their next question. */
  'studio.mailDesigns.delete': defineRoute({ ...change, id: 'studio.mailDesigns.delete', method: 'DELETE', repeatable: true, path: ONE, response: z.undefined(), status: 204 }),
  'studio.mailDesigns.version': defineRoute({
    ...studioRead, id: 'studio.mailDesigns.version', method: 'GET', path: `${ONE}/versions/:number`, params: ofVersion,
    response: z.strictObject({ version: StudioMailDesignVersion, design: StudioMailDesignContent }),
  }),
  'studio.mailDesigns.file': defineRoute({ ...studioRead, id: 'studio.mailDesigns.file', method: 'GET', path: `${ONE}/versions/:number/file`, params: ofVersion, response: { kind: 'stream', contentTypes: ['application/json'] } }),
  'studio.mailDesigns.save': defineRoute({ ...change, id: 'studio.mailDesigns.save', method: 'PUT', repeatable: true, path: DRAFT, body: StudioMailDesignSave, maxBodyBytes: L.requestBytes }),
  'studio.mailDesigns.discard': defineRoute({ ...change, id: 'studio.mailDesigns.discard', method: 'POST', repeatable: true, path: `${DRAFT}/discard`, body: z.strictObject(seen) }),
  /** A draft with the content of an older version. */
  'studio.mailDesigns.goBack': defineRoute({ ...change, id: 'studio.mailDesigns.goBack', method: 'POST', repeatable: true, path: `${DRAFT}/back`, body: z.strictObject({ ...seen, to: VersionNumber }) }),
  'studio.mailDesigns.test': defineRoute({
    ...change, id: 'studio.mailDesigns.test', method: 'POST', path: `${DRAFT}/test`, body: z.strictObject({ ...seen, language: z.enum(STUDIO_MAIL_DESIGN_TEST_LANGUAGES) }), response: StudioMailDesignTested, idempotency: 'supported',
  }),
  'studio.mailDesigns.use': defineRoute({ ...change, id: 'studio.mailDesigns.use', method: 'POST', repeatable: true, path: `${DRAFT}/use`, body: z.strictObject(seen) }),
  'studio.mailDesigns.statement': defineRoute({ ...change, id: 'studio.mailDesigns.statement', method: 'GET', path: `${ONE}/statement`, response: StudioMailDesignStatement }),
  /** `keyId`: the key that the person saw. `signature`: 64 bytes, only for a key that stays with the customer. */
  'studio.mailDesigns.sign': defineRoute({ ...change, id: 'studio.mailDesigns.sign', method: 'POST', repeatable: true, path: `${ONE}/sign`, body: z.strictObject({ ...seen, keyId: Id, signature: Signature.optional() }) }),
  /** The version that waits for its signature is a draft again. */
  'studio.mailDesigns.withdraw': defineRoute({ ...change, id: 'studio.mailDesigns.withdraw', method: 'POST', repeatable: true, path: `${ONE}/withdraw`, body: z.strictObject(seen) }),
  'studio.mailDesigns.allowFront': defineRoute({
    ...studioPeople('settings'), id: 'studio.mailDesigns.allowFront', method: 'POST', repeatable: true, path: FRONTS, params: ofOrg, body: z.strictObject({ address: z.string().trim().min(1).max(L.address), reason: line(L.reason) }), response: StudioMailDesignList,
  }),
  'studio.mailDesigns.removeFront': defineRoute({
    ...studioPeople('settings'), id: 'studio.mailDesigns.removeFront', method: 'POST', repeatable: true, path: `${FRONTS}/remove`, params: ofOrg, body: z.strictObject({ address: z.string().min(1).max(L.address) }), response: StudioMailDesignList,
  }),
} as const

/**
 * The designs of the organisation for emails, for an area (STP-3, #2171): which one its emails have, and which pages of the organisation may stand in front of
 * the page for answers. The designs themselves are of the whole Runtime. They come from Studio, or as a signed file from whoever administers every area.
 * docs/agents/mail-designs.md is the page.
 */
import { type DesignStep, type DesignsOfArea, NOT_USED } from '@nexgile/agent-runtime/mail-designs'
import { PAGE_POLICY } from '@nexgile/agent-runtime/sheets'
import { getStudioLink, getStudioReleases } from '@nexgile/agent-runtime/store'
import { DESIGN_FILE_MOST_BYTES, DESIGN_REFUSALS, DESIGN_TYPE, drawMail, frontPageProblem, MAIL_DESIGN_LIMITS, sampleToDesign, wordsToDesign } from '@nexgile/agent-spec/mail-designs'
import { MAIL_LANGUAGES } from '@nexgile/agent-spec/mails'
import { z } from 'zod'
import { HttpError } from '../http/errors.ts'
import { Id, reason, Time } from '../http/fields.ts'
import { route, type RouteContext } from '../http/routes.ts'
import { isStudioOnPages } from '../studio-trust-part.ts'
import { administersAll } from './organization-rules.ts'
import { namesIn, personOf } from './people.ts'
import { isSignerTrusted } from './studio-page.ts'

const AREA = '/api/v1/areas/:area/mail-designs'
const FEATURE = 'flows'
const DECIDES = { kind: 'roles', roles: ['administrator'], people: true } as const
const LOOKS = { kind: 'roles', roles: ['administrator', 'operator', 'builder', 'auditor'] } as const

const Designs = z.object({
  designs: z.array(z.object({
    /** By which a package names it: `design: suppliers`. */
    name: z.string(),
    title: z.string(),
    /** Of the version, as the organisation counts them. */
    number: z.int(),
    takenAt: Time,
    /** Through whom this version came: Studio, or a person with its file. */
    through: z.object({ kind: z.enum(['studio', 'person']), name: z.string().nullable() }),
    /** Null: `notUsed` says why no email has it. */
    look: z.object({ colours: z.object({ header: z.string(), button: z.string() }), hasLogo: z.boolean(), /** Its form is own HTML of the organisation. */ isOwnHtml: z.boolean(), /** The page of the organisation that it wants in front of ours. */ front: z.string().nullable() }).nullable(),
    notUsed: z.enum(NOT_USED).nullable(),
  })),
  /** What this area has chosen. Null: nobody has chosen yet, and its emails look as they do without a design. */
  choice: z.object({ design: z.string().nullable(), reason: z.string(), setBy: z.string(), setAt: Time }).nullable(),
  /** The pages of the organisation that this area allows in front of the page for answers. */
  fronts: z.array(z.object({ address: z.string(), reason: z.string(), addedBy: z.string(), addedAt: Time })),
  /** Emails go out. */
  sends: z.boolean(),
  /** The organisation in Studio with which this Runtime is connected. Null: with none, and designs come as files. */
  studio: z.object({
    organization: z.string(),
    /** Whether the key that signs in Studio now counts here. Null: Studio has not said which it is, or it has none. */
    isSignerTrusted: z.boolean().nullable(),
    /** Two people who administer every area trust a key on the page Studio. If not, the settings file of the installation names it. */
    isOnPages: z.boolean(),
    /** The versions that are in use there and that this Runtime does not have. Until they are here, the emails look as they did. */
    waiting: z.array(z.object({ name: z.string(), title: z.string(), number: z.int() })),
  }).nullable(),
  /** Whoever asks is an administrator of every area, and may bring a file or take a design away. */
  mayBring: z.boolean(),
})

type InArea = Pick<RouteContext, 'runtime' | 'area' | 'caller'>
async function designsOf({ runtime, area, caller }: InArea, known?: DesignsOfArea): Promise<z.input<typeof Designs>> {
  const { mailDesigns, store, settings } = runtime
  const { designs, choice, fronts } = known ?? (await mailDesigns.look(area))
  const [link, releases] = runtime.studio ? await store.asAdministrator(async (tx) => [await getStudioLink(tx), await getStudioReleases(tx)] as const, 'studio.link') : [null, null]
  const has = new Set(designs.map(({ digest }) => digest))
  const names = await namesIn(runtime, area, designs.flatMap(({ by }) => (by === 'studio' ? [] : [by])))
  return {
    designs: designs.map(({ name, title, number, at, by, design, notUsed }) => ({
      name, title, number, takenAt: at, through: by === 'studio' ? { kind: 'studio', name: null } : { kind: 'person', name: names.get(by) ?? null }, notUsed,
      look: design && { colours: design.colours, hasLogo: design.logo !== undefined, isOwnHtml: design.html !== undefined, front: design.front ?? null },
    })),
    choice: choice && { design: choice.design, reason: choice.reason, setBy: choice.setByName, setAt: choice.setAt },
    fronts: fronts.map(({ address, reason, addedByName, addedAt }) => ({ address, reason, addedBy: addedByName, addedAt })),
    sends: settings.mail !== null, mayBring: administersAll(runtime, caller),
    studio: link && {
      organization: link.organization, isSignerTrusted: await isSignerTrusted(runtime, releases), isOnPages: isStudioOnPages(settings),
      waiting: (link.mailDesigns?.designs ?? []).filter(({ digest }) => !has.has(digest)).map(({ id, title, number }) => ({ name: id, title, number })),
    },
  }
}

/** `changed`: somebody else was faster, and nothing was written. `same`: it stood so already. `gone`: there is no such design here any more. */
const Written = z.object({ outcome: z.enum(['done', 'same', 'changed', 'gone']), designs: Designs })
const written = async (ctx: InArea, outcome: Exclude<DesignStep, 'no_page'>, what: Record<string, unknown>): Promise<z.input<typeof Written>> => {
  if (outcome === 'done') ctx.runtime.log.info('mail_designs_changed', { area: ctx.area, by: personOf(ctx.caller).id, ...what })
  return { outcome, designs: await designsOf(ctx) }
}
const Why = reason('says nothing: write why, for the record')
const DesignPath = z.object({ area: z.string(), design: Id })
const Front = z.string().max(MAIL_DESIGN_LIMITS.address)

function assertBrings({ runtime, caller }: Pick<InArea, 'runtime' | 'caller'>): void {
  if (!administersAll(runtime, caller)) throw new HttpError('forbidden', 'The designs are there for every area of this Runtime, so this needs the role administrator in all of them.', { reason: 'not_every_area' })
}

export const mailDesignRoutes = [
  route({
    id: 'mail_designs.get',
    method: 'GET',
    path: AREA,
    who: LOOKS,
    feature: FEATURE,
    summary: 'The designs of the organisation for emails, which one this area has chosen, and which pages of the organisation may stand in front of the page for answers.',
    answer: Designs,
    handle: designsOf,
  }),
  route({
    id: 'mail_designs.choose',
    method: 'PUT',
    path: `${AREA}/choice`,
    who: DECIDES,
    feature: FEATURE,
    summary: 'Which design the emails of this area and the page behind their button have from now on. `design: null`: none. A package that names another design of the organisation has that one. `seen`: `choice.setAt` of what the person has before them.',
    body: z.strictObject({ design: Id.nullable(), seen: z.iso.datetime({ offset: true }).transform((at) => new Date(at)).nullable(), reason: Why }),
    answer: Written,
    async handle(ctx) {
      const { runtime, area, caller, body } = ctx
      const outcome = await runtime.mailDesigns.choose(area, { ...body, actor: personOf(caller) })
      return await written(ctx, outcome as Exclude<DesignStep, 'no_page'>, { design: body.design })
    },
  }),
  route({
    id: 'mail_designs.allow_front',
    method: 'PUT',
    path: `${AREA}/fronts`,
    who: DECIDES,
    feature: FEATURE,
    summary: 'Allows that this page of the organisation stands in front of the page for answers, where a design names it. The link behind it and the code stay as they are.',
    body: z.strictObject({ address: Front, reason: Why }),
    anyText: 'the address is checked before anything is kept, and is refused with words for the page',
    answer: Written,
    async handle(ctx) {
      const { runtime, area, caller, body } = ctx
      const outcome = await runtime.mailDesigns.allowFront(area, { ...body, actor: personOf(caller) })
      if (outcome === 'no_page') {
        const message = frontPageProblem(body.address)!
        throw new HttpError('bad_request', message, { fields: [{ field: 'address', message }], reason: 'no_page' })
      }
      return await written(ctx, outcome, { front: body.address })
    },
  }),
  route({
    id: 'mail_designs.forbid_front',
    method: 'POST',
    path: `${AREA}/fronts/forbid`,
    who: DECIDES,
    feature: FEATURE,
    summary: 'This page stands in front of ours no more. From the next email on the button leads to our page at once.',
    body: z.strictObject({ address: Front, reason: Why }),
    answer: Written,
    async handle(ctx) {
      const { runtime, area, caller, body } = ctx
      const outcome = await runtime.mailDesigns.forbidFront(area, { ...body, actor: personOf(caller) })
      return await written(ctx, outcome as Exclude<DesignStep, 'no_page'>, { front: body.address })
    },
  }),
  route({
    id: 'mail_designs.take',
    method: 'POST',
    path: `${AREA}/versions`,
    who: DECIDES,
    feature: FEATURE,
    summary: `Takes a version of a design from its signed file, for every area of this Runtime: only for an administrator of all of them. Its signature has to be of a key that is trusted here. \`error.reason\` says why one is refused: ${DESIGN_REFUSALS.join(', ')} or older_number. No email has it before an area chooses it or a package names it.`,
    file: { type: ['application/json', DESIGN_TYPE], max: DESIGN_FILE_MOST_BYTES },
    errors: ['bad_request', 'conflict'],
    answer: Designs,
    async handle(ctx) {
      assertBrings(ctx)
      const { runtime, area, caller, file } = ctx
      const result = await runtime.mailDesigns.take(area, file, personOf(caller))
      if (result.kind === 'refused') throw new HttpError(result.reason === 'older_number' || result.reason === 'other_organization' ? 'conflict' : 'bad_request', result.message, { reason: result.reason })
      return await designsOf(ctx)
    },
  }),
  route({
    id: 'mail_designs.remove',
    method: 'POST',
    path: `${AREA}/:design/remove`,
    who: DECIDES,
    feature: FEATURE,
    summary: 'Takes a design away that somebody has brought as a file: only for an administrator of every area. Emails that wanted it look as they do without one. One of Studio goes when it is deleted there (`of_studio`).',
    params: DesignPath,
    body: z.strictObject({ reason: Why }),
    errors: ['conflict'],
    answer: Written,
    async handle(ctx) {
      assertBrings(ctx)
      const { runtime, area, caller, params: { design }, body } = ctx
      const outcome = await runtime.mailDesigns.remove(area, { name: design, ...body, actor: personOf(caller) })
      if (outcome === 'of_studio') throw new HttpError('conflict', 'This design comes from Studio. Delete it there, and it goes here too.', { reason: 'of_studio' })
      return await written(ctx, outcome as Exclude<DesignStep, 'no_page'>, { design })
    },
  }),
  route({
    id: 'mail_designs.shown',
    method: 'GET',
    path: `${AREA}/:design/shown`,
    who: LOOKS,
    feature: FEATURE,
    summary: 'An email with made-up words in this design, as a browser shows it. The page is closed: it has no program, no origin of its own and no network, and its links lead nowhere. Only a frame gets it so; whoever opens the address by itself gets a file.',
    params: DesignPath,
    query: z.object({ language: z.enum(MAIL_LANGUAGES).default('en') }),
    answer: { own: 'The page as `text/html` with a policy that closes it' },
    errors: ['not_found'],
    async handle({ runtime, area, request, params, query: { language } }) {
      const { designs } = await runtime.mailDesigns.look(area)
      const design = designs.find(({ name }) => name === params.design)?.design
      if (!design) throw new HttpError('not_found', 'There is no such design here, or no email has it.')
      const timeZone = runtime.settings.areas.find(({ id }) => id === area)!.timeZone
      const html = drawMail(design, wordsToDesign(sampleToDesign(language, { now: runtime.clock.now(), timeZone }), null), (_, { type, data }) => `data:${type};base64,${data}`)
      const isFrame = ['iframe', 'empty', null].includes(request.headers.get('sec-fetch-dest'))
      return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': PAGE_POLICY, 'cross-origin-resource-policy': 'same-origin', ...(!isFrame && { 'content-disposition': 'attachment; filename="design.html"' }) } })
    },
  }),
]

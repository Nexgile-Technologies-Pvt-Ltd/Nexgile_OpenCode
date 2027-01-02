/**
 * People outside the company who may answer (FLW-9): their page, which needs no account, and what the area allows with them.
 * docs/agents/outside-answers.md is the page.
 *
 * The page is open to a link and a code. The link stands behind the "#" of its address, so no server and no log has it: a browser sends it in
 * the body of a request. The right code opens the page in one browser, which keeps a cookie for this one question or approval. A stranger
 * hears the same about a link that nobody has made, one of an area with the part switched off, and one of an area that does not exist.
 */
import { type JsonObject, NOT_ASKED } from '@nexgile/agent-runtime/contracts'
import { FORM_LIMITS, type OutsideAnswer, type RuleResult } from '@nexgile/agent-runtime/people'
import { getOutside, releaseSpace } from '@nexgile/agent-runtime/store'
import { MAIL_KINDS, MAIL_LANGUAGES } from '@nexgile/agent-spec/mails'
import { z } from 'zod'
import { HttpError } from '../http/errors.ts'
import { Id, reason, Time } from '../http/fields.ts'
import { isOwnPage } from '../http/handler.ts'
import { route, type RouteContext } from '../http/routes.ts'
import { approvalView } from '../inbox/approval-view.ts'
import type { OutsideRuleView, OutsideView } from '../inbox/outside-view.ts'
import { FormDetails, QuestionFileView, questionView } from '../inbox/question-view.ts'
import type { Runtime } from '../runtime.ts'
import { cookieName, readCookie } from '../sign-in/session.ts'
import { fileAnswer } from './files.ts'
import { Outcome, Problem, problemOf } from './inbox.ts'
import { personOf } from './people.ts'

const PAGE = '/api/v1/outside/:place/:invitation'
const AREA = '/api/v1/areas/:area/outside'
const STRANGER = { kind: 'anyone', why: 'a link that only one email has, and a code to the same address, open one page for one person' } as const
/** `place` is the area, as everywhere outside of it. */
const PagePath = z.object({ place: z.string().max(200), invitation: Id })
const FilePath = PagePath.extend({ file: Id })
const LINK = { /** It counts the links that were sent to this person. */ number: z.int().min(1), secret: z.string().min(1).max(200) }

/** `closed`: it opens for nobody any more, and whoever asked can send a new one. `replaced`: a newer email has another link. */
const Standing = z.enum(['open', 'answered', 'not_needed', 'taken_back', 'over', 'replaced', 'closed'])
const WHERE = {
  standing: Standing,
  language: z.enum(MAIL_LANGUAGES),
  /** `isForTests`: it is there for tests, and the page says so. */
  area: z.object({ name: z.string(), timeZone: z.string(), isForTests: z.literal(true).optional() }),
  /** The link is good until then. */
  until: Time.nullable(),
  /** Of the organisation, as in the email (docs/agents/mail-designs.md). Null: the page looks as it always did. */
  design: z.object({
    /** `headerWords`, `buttonWords`: what can be read best on them. */
    colours: z.object({ header: z.string(), headerWords: z.string(), button: z.string(), buttonWords: z.string() }),
    /** Its address is the picture itself: `data:image/png;base64,…`. */
    logo: z.object({ address: z.string(), alt: z.string(), width: z.int() }).nullable(),
    header: z.string(),
    footer: z.string(),
  }).nullable(),
}
const Door = z.object({ ...WHERE, /** Where the code goes, with stars in it. */ address: z.string().nullable(), /** This browser has typed the code, and may ask for the page. */ isOpen: z.boolean() })
const Page = z.object({
  ...WHERE,
  about: z.enum(['approval', 'question']),
  name: z.string().nullable(),
  /** The title of the package that asks. */
  from: z.string(),
  text: z.string(),
  /** What it is about, a line for each. */
  facts: z.array(z.object({ label: z.string(), value: z.string() })),
  /** The answer of the form that is a yes. Null: the package names none, or it is an approval. */
  yes: z.object({ field: z.string(), is: z.string() }).nullable(),
  /** They can say that they do not answer the question, without the form: `outside_page.answer` with `no`. */
  mayDecline: z.boolean(),
  /** What stood on the button of the email, and on the link below it. */
  words: z.object({ yes: z.string().nullable(), no: z.string().nullable() }),
  /** Of a question: an object of a package, as in `questions.get`, and what its fields are called in the language of the person. */
  form: z.object({
    form: z.record(z.string(), z.unknown()),
    details: FormDetails,
    words: z.record(z.string(), z.object({ label: z.string().optional(), help: z.string().optional(), options: z.record(z.string(), z.string()).optional() })),
  }).nullable(),
  /** What they may open. */
  files: z.array(z.object({ id: Id, name: z.string(), type: z.string(), size: z.int() })),
  /** The files that they have given for an answer. */
  given: z.array(QuestionFileView),
  /** Of an approval: something else came for the case after the work had begun, the last time then. What it says stands on no page outside. Whoever says yes sends `came` with it. Null: nothing came. */
  cameAgain: z.object({ came: z.int(), at: Time }).nullable(),
  /** So long this browser may show it. */
  openUntil: Time,
  answered: z.object({ at: Time, answer: z.enum(['yes', 'no']).nullable(), reason: z.string().nullable() }).nullable(),
  /** They can take back their yes or no, because nothing has come of it (`outside_page.take_back`). `until`: then it counts. Null: nobody knows when, such as while others have not answered. */
  takeBack: z.object({ until: Time.nullable() }).nullable(),
  /** So many seconds after their yes or no to an approval it counts, and until then they can take it back. 0: at once. */
  takeBackSeconds: z.int(),
})

type Stranger = Pick<RouteContext<z.output<typeof PagePath>>, 'runtime' | 'request' | 'params'>
const nothing = () => new HttpError('not_found', 'There is no such link, or it is not complete.')
const closed = () => new HttpError('not_signed_in', 'This page is not open in this browser. Ask for a code first.')

const nameOfCookie = (runtime: Runtime): string => `${cookieName(runtime.settings.address)}-outside`
/** Only for this page and its files, never from another site, and no script reads it. */
function cookieFor({ runtime: { settings: { address } } , params: { place, invitation } }: Stranger, name: string, value: string, seconds: number): string {
  const path = `${address.path}${PAGE.replace(':place', encodeURIComponent(place)).replace(':invitation', encodeURIComponent(invitation))}`
  return `${name}=${value}; Path=${path}; Max-Age=${seconds}; HttpOnly; SameSite=Strict${address.secure ? '; Secure' : ''}`
}
const sessionOf = ({ runtime, request, params: { place, invitation } }: Stranger) => ({ areaId: place, id: invitation, session: readCookie(request, nameOfCookie(runtime)) ?? '' })

/** A request that changes something comes from our own page: a page elsewhere that knows a link sends nothing with it. */
function ownPage({ runtime, request }: Stranger): void {
  if (!isOwnPage(request, runtime)) throw new HttpError('forbidden', 'This request came from another site, or the address in the settings is not the one that the browser shows.')
}

async function pageOf(ctx: Stranger): Promise<z.input<typeof Page>> {
  const page = await ctx.runtime.outside.desk.page(sessionOf(ctx))
  if (page === null) throw closed()
  return page
}

function answered(result: OutsideAnswer): Pick<z.input<typeof Answered>, 'outcome' | 'problem'> {
  if (result.kind === 'signed_out') throw closed()
  return { outcome: result.kind, problem: result.kind === 'refused' ? problemOf(result) : null }
}
const Answered = z.object({ outcome: Outcome, problem: Problem.nullable(), page: Page })

/** What the area allows, and who has allowed it. */
const Rules = z.object({
  domains: z.array(z.object({ domain: z.string(), /** Null: every package of the area may ask people there. */ packages: z.array(Id).nullable(), reason: z.string(), addedBy: z.string(), addedAt: Time })),
  /** The values that an email may say. Null: nobody has decided it yet, and an email says none of them. */
  kinds: z.object({ kinds: z.array(z.enum(MAIL_KINDS)), reason: z.string(), setBy: z.string(), setAt: Time }).nullable(),
  /** The packages of the area, by name, for a rule about some of them. */
  packages: z.array(Id),
  /** Emails go out. Without a mail server nobody outside is asked. */
  sends: z.boolean(),
})
/** `changed`: somebody else was faster, and nothing was written. `same`: it stood so already. */
const Written = z.object({ outcome: z.enum(['done', 'same', 'changed']), rules: Rules })
/** The time of what the person has before them, or null when there was nothing. */
const Before = z.iso.datetime({ offset: true }).transform((at) => new Date(at)).nullable()
const Why = reason('says nothing: write why, for the record')
const DomainPath = z.object({ area: z.string(), domain: z.string().max(253) })

type InArea = Pick<RouteContext, 'runtime' | 'area' | 'caller'>

async function rulesOf({ runtime: { outside, store, settings }, area }: Pick<InArea, 'runtime' | 'area'>): Promise<z.input<typeof Rules>> {
  const { domains, kinds } = await outside.rules.look(area)
  const { packages } = await store.inArea(area, releaseSpace, 'outside.packages')
  return {
    domains: domains.map(({ addedByName, ...one }) => ({ ...one, addedBy: addedByName })), packages, sends: settings.mail !== null,
    kinds: kinds && { kinds: MAIL_KINDS.filter((kind) => kinds.kinds.includes(kind)), reason: kinds.reason, setBy: kinds.setByName, setAt: kinds.setAt },
  }
}

async function written(ctx: InArea, result: RuleResult, what: Record<string, unknown>): Promise<z.input<typeof Written>> {
  if (result === 'no_domain') throw new HttpError('bad_request', 'The domain is not one: write it as in "example.com".', { fields: [{ field: 'domain', message: 'is not a domain such as example.com' }], reason: 'no_domain' })
  if (result === 'done') ctx.runtime.log.info('outside_rules_changed', { area: ctx.area, by: personOf(ctx.caller).id, ...what })
  return { outcome: result, rules: await rulesOf(ctx) }
}

const InvitationPath = z.object({ area: z.string(), invitation: Id })
/** The number of the link that the person has before them: two who press at the same time send one email. */
const Seen = z.strictObject({ link: z.int().min(1) })

/** Somebody outside, for who decides about the question or the approval, or looks after the area. */
async function invitationOf({ runtime, area, caller }: InArea, id: string): Promise<z.input<typeof OutsideView>> {
  const one = await runtime.store.inArea(area, (tx) => getOutside(tx, id), 'outside.get')
  const view = one && (await (one.about === 'approval' ? approvalView : questionView)(runtime, area, personOf(caller).id, one.aboutId))
  const found = view?.outside.find((each) => each.id === id)
  if (!found?.mayAct) throw notYours()
  return found
}
type Asked = { about: 'approval' | 'question'; id: string }
/** All those outside who were asked about one thing, for whoever may do something about it. */
async function ruleOf({ runtime, area, caller }: InArea, { about, id }: Asked): Promise<z.input<typeof OutsideRuleView>> {
  const view = await (about === 'approval' ? approvalView : questionView)(runtime, area, personOf(caller).id, id)
  if (!view?.outsideRule || !view.outside[0]?.mayAct) throw notYours()
  return view.outsideRule
}
const AskedPath = z.object({ area: z.string(), about: z.enum(['approval', 'question']), id: Id })
const notYours = () => new HttpError('not_found', 'This does not exist here, or it is not for you.')

export const outsideRoutes = [
  route({
    id: 'outside_page.look',
    method: 'POST',
    path: `${PAGE}/look`,
    who: STRANGER,
    summary: 'What the page behind a link says before the code: whether it still waits for an answer, and at which mailbox the code arrives. It says nothing about the case, and uses nothing up.',
    params: PagePath,
    body: z.strictObject(LINK),
    answer: Door,
    errors: ['not_found', 'forbidden'],
    async handle(ctx) {
      ownPage(ctx)
      const { runtime: { outside: { desk } }, params: { place, invitation }, body } = ctx
      const door = await desk.look({ areaId: place, id: invitation, ...body })
      if (!door) throw nothing()
      return { ...door, isOpen: (await desk.page(sessionOf(ctx))) !== null }
    },
  }),
  route({
    id: 'outside_page.code',
    method: 'POST',
    path: `${PAGE}/code`,
    who: STRANGER,
    summary: 'Sends a code to the address that was asked. `sent`: it is good until `until`. `wait`: the next one can be sent at `until`. `not_sent`: the mail server did not take it. `ended`: the link opens nothing any more.',
    params: PagePath,
    body: z.strictObject(LINK),
    answer: z.object({ outcome: z.enum(['sent', 'wait', 'not_sent', 'ended']), until: Time.nullable() }),
    errors: ['not_found', 'forbidden'],
    async handle(ctx) {
      ownPage(ctx)
      const { runtime, params: { place, invitation }, body } = ctx
      const sent = await runtime.outside.desk.sendCode({ areaId: place, id: invitation, ...body })
      if (sent.kind === 'unknown') throw nothing()
      return { outcome: sent.kind, until: 'until' in sent ? sent.until : null }
    },
  }),
  route({
    id: 'outside_page.open',
    method: 'POST',
    path: `${PAGE}/open`,
    who: STRANGER,
    summary: 'Opens the page in this browser with the code, for an hour. A code opens it once. `wrong`: `left` says how many more tries the link has, and `until` when the next one is taken. `no_code`: the code is too old or used, so ask for another one.',
    params: PagePath,
    body: z.strictObject({ ...LINK, code: z.string().max(40) }),
    answer: {
      own: 'What became of it. When it is `opened`, a cookie for this page comes with it',
      json: { 200: z.object({ outcome: z.enum(['opened', 'wrong', 'wait', 'no_code', 'ended']), left: z.int().nullable(), until: z.iso.datetime().nullable() }) },
    },
    errors: ['not_found', 'forbidden'],
    async handle(ctx) {
      ownPage(ctx)
      const { runtime, params: { place, invitation }, body } = ctx
      const opened = await runtime.outside.desk.open({ areaId: place, id: invitation, ...body })
      if (opened.kind === 'unknown') throw nothing()
      const until = opened.kind === 'wrong' ? opened.wait : 'until' in opened ? opened.until : null
      const headers = opened.kind === 'opened' ? { 'set-cookie': cookieFor(ctx, nameOfCookie(runtime), opened.session, Math.floor((opened.until.getTime() - runtime.clock.now().getTime()) / 1000)) } : undefined
      return Response.json({ outcome: opened.kind, left: opened.kind === 'wrong' ? opened.left : null, until }, { headers })
    },
  }),
  route({
    id: 'outside_page.get',
    method: 'GET',
    path: PAGE,
    who: STRANGER,
    summary: 'The page itself, for the browser that has typed the code: what is asked, the form, the files, and afterwards what was answered.',
    params: PagePath,
    answer: Page,
    errors: ['not_signed_in'],
    async handle(ctx) {
      // it says how long an answer can be taken back
      await ctx.runtime.areaSettings.look()
      return await pageOf(ctx)
    },
  }),
  route({
    id: 'outside_page.answer',
    method: 'POST',
    path: `${PAGE}/answer`,
    who: STRANGER,
    summary: 'Answers a question with its form, or an approval with yes, or no with a reason. A `no` to a question says that this person does not answer it, where `mayDecline` allows that. It counts once, and a yes or no for an approval after the seconds of the area (`takeBack` of the page). `late`: somebody was first, or it is over.',
    params: PagePath,
    body: z.union([z.strictObject({ form: z.record(z.string(), z.unknown()) }), z.strictObject({ answer: z.enum(['yes', 'no']), reason: z.string().nullable().default(null), /** With a yes: `cameAgain.came` of the page. Left out: nothing had come. */ cameAgain: z.int().min(0).max(1_000).optional() })]),
    anyText: 'what the person wrote is refused with words for the page, and stays in its field',
    answer: Answered,
    errors: ['not_signed_in', 'forbidden'],
    async handle(ctx) {
      ownPage(ctx)
      const { runtime, body } = ctx
      const result = await runtime.outside.desk.answer(sessionOf(ctx), 'form' in body ? { form: body.form as JsonObject } : body)
      return { ...answered(result), page: await pageOf(ctx) }
    },
  }),
  route({
    id: 'outside_page.take_back',
    method: 'POST',
    path: `${PAGE}/take-back`,
    who: STRANGER,
    summary: 'Takes back the yes or the no to an approval, as long as nothing has come of it: then the page asks again, with the same link and until the same time. `late`: it counts already. The answer to a question cannot be taken back.',
    params: PagePath,
    answer: Answered,
    errors: ['not_signed_in', 'forbidden'],
    async handle(ctx) {
      ownPage(ctx)
      const result = await ctx.runtime.outside.desk.takeBackAnswer(sessionOf(ctx))
      return { ...answered(result), page: await pageOf(ctx) }
    },
  }),
  route({
    id: 'outside_page.add_file',
    method: 'POST',
    path: `${PAGE}/files`,
    who: STRANGER,
    summary: 'Keeps a file for a field of the form. The body is the file itself. The answer names it by the id that comes back.',
    params: PagePath,
    query: z.object({ field: z.string().min(1).max(200), name: z.string().min(1).max(1000), type: z.string().max(200).default('') }),
    file: { type: 'application/octet-stream', max: FORM_LIMITS.fileBytes },
    answer: z.object({ outcome: Outcome, problem: Problem.nullable(), file: QuestionFileView.nullable() }),
    errors: ['not_signed_in', 'forbidden'],
    async handle(ctx) {
      ownPage(ctx)
      const result = await ctx.runtime.outside.desk.addFile(sessionOf(ctx), { ...ctx.query, bytes: ctx.file })
      return { ...answered(result.kind === 'taken' ? { kind: 'taken' } : result), file: result.kind === 'taken' ? result.file : null }
    },
  }),
  route({
    id: 'outside_page.file',
    method: 'GET',
    path: `${PAGE}/files/:file/content`,
    who: STRANGER,
    summary: 'A file that this person may open, or has given themselves.',
    params: FilePath,
    answer: { own: 'The bytes of the file, as `application/octet-stream` with its name', type: 'application/octet-stream' },
    errors: ['not_signed_in', 'forbidden', 'not_found', 'conflict'],
    async handle(ctx) {
      const { runtime, params: { place, file } } = ctx
      await pageOf(ctx)
      const found = await runtime.outside.desk.file(sessionOf(ctx), file)
      if (!found) throw new HttpError('not_found', 'There is no such file on this page.')
      return await fileAnswer(runtime, place, found)
    },
  }),

  route({
    id: 'outside_rules.get',
    method: 'GET',
    path: AREA,
    who: { kind: 'roles', roles: ['administrator', 'operator', 'builder', 'auditor'] },
    feature: 'flows',
    summary: 'At which domains people outside the company may be asked, by which packages, and which values an email may say. At the beginning: none.',
    answer: Rules,
    handle: rulesOf,
  }),
  route({
    id: 'outside_rules.allow_domain',
    method: 'PUT',
    path: `${AREA}/domains/:domain`,
    who: { kind: 'roles', roles: ['administrator'], people: true },
    feature: 'flows',
    summary: 'Allows that people with an address at this domain are asked, by some packages or by all. A domain below it is another one. Who did it and why stands in the record of the area.',
    params: DomainPath,
    body: z.strictObject({ packages: z.array(Id).min(1).max(200).nullable(), seen: Before, reason: Why }),
    answer: Written,
    async handle(ctx) {
      const { runtime, area, caller, params: { domain }, body } = ctx
      return await written(ctx, await runtime.outside.rules.allowDomain(area, { domain, ...body, actor: personOf(caller) }), { domain })
    },
  }),
  route({
    id: 'outside_rules.forbid_domain',
    method: 'POST',
    path: `${AREA}/domains/:domain/forbid`,
    who: { kind: 'roles', roles: ['administrator'], people: true },
    feature: 'flows',
    summary: 'Nobody at this domain is asked any more, and whoever was asked and has not answered cannot answer now. People of the area are asked in their place.',
    params: DomainPath,
    body: z.strictObject({ reason: Why }),
    answer: Written,
    async handle(ctx) {
      const { runtime, area, caller, params: { domain }, body } = ctx
      return await written(ctx, await runtime.outside.rules.forbidDomain(area, { domain, ...body, actor: personOf(caller) }), { domain })
    },
  }),
  route({
    id: 'outside_rules.allow_kinds',
    method: 'PUT',
    path: `${AREA}/kinds`,
    who: { kind: 'roles', roles: ['administrator'], people: true },
    feature: 'flows',
    summary: 'Which values of a case an email may say, when its package asks for it: amounts, what a person is called and how they are reached, other texts. It holds for the emails from now on.',
    body: z.strictObject({ kinds: z.array(z.enum(MAIL_KINDS)).max(MAIL_KINDS.length), seen: Before, reason: Why }),
    answer: Written,
    async handle(ctx) {
      const { runtime, area, caller, body } = ctx
      return await written(ctx, await runtime.outside.rules.allowKinds(area, { ...body, actor: personOf(caller) }), { kinds: body.kinds })
    },
  }),
  route({
    id: 'outside_people.renew',
    method: 'POST',
    path: `${AREA}/people/:invitation/renew`,
    who: { kind: 'any_role', people: true },
    feature: 'flows',
    summary: 'Sends a new link to somebody outside, and ends the one before. For who decides there, and for an operator. `late`: somebody was faster, or it is over. `not_asked`: `why` says what speaks against it now.',
    params: InvitationPath,
    body: Seen,
    answer: z.object({ outcome: z.enum(['done', 'late', 'not_asked']), why: z.enum(NOT_ASKED).nullable() }),
    async handle(ctx) {
      const { runtime, area, caller, params: { invitation }, body: { link } } = ctx
      const { mayRenew } = await invitationOf(ctx, invitation)
      const person = personOf(caller).id
      const result = mayRenew ? await runtime.outside.desk.renew({ areaId: area, id: invitation, number: link, person }) : ({ kind: 'late' } as const)
      if (result.kind === 'unknown') throw notYours()
      if (result.kind === 'done') runtime.log.info('outside_link_renewed', { area, outside: invitation, by: person })
      return { outcome: result.kind, why: result.kind === 'not_asked' ? result.why : null }
    },
  }),
  route({
    id: 'outside_people.take_back',
    method: 'POST',
    path: `${AREA}/people/:invitation/take-back`,
    who: { kind: 'any_role', people: true },
    feature: 'flows',
    summary: 'Ends the link of somebody outside, who gets an email that no answer is needed. People of the area are asked in their place. For who decides there, and for an operator.',
    params: InvitationPath,
    body: Seen,
    answer: z.object({ outcome: z.enum(['done', 'late']) }),
    async handle(ctx) {
      const { runtime, area, caller, params: { invitation }, body: { link } } = ctx
      await invitationOf(ctx, invitation)
      const person = personOf(caller).id
      const result = await runtime.outside.desk.takeBack({ areaId: area, id: invitation, number: link, person })
      if (result.kind === 'unknown') throw notYours()
      if (result.kind === 'done') runtime.log.info('outside_link_ended', { area, outside: invitation, by: person })
      return { outcome: result.kind }
    },
  }),
  route({
    id: 'outside_people.add',
    method: 'POST',
    path: `${AREA}/asked/:about/:id/people`,
    who: { kind: 'any_role', people: true },
    feature: 'flows',
    summary: 'Asks one more person outside about a question or an approval, or another address in the place of somebody who was not reached. They read the words of the package in their language. For who decides there; whoever does it for an approval cannot decide it themselves any more. `not_asked`: `why` says what speaks against it. `many`: no more can be asked. `late`: it is over, or somebody was faster.',
    params: AskedPath,
    body: z.strictObject({ email: z.string().max(320), name: z.string().max(200).nullable().default(null), language: z.enum(MAIL_LANGUAGES), group: z.string().max(200).nullable().default(null), insteadOf: Id.nullable().default(null) }),
    anyText: 'the name and the address are checked before anything is kept, and are refused with words for the page',
    answer: z.object({ outcome: z.enum(['done', 'late', 'many', 'not_asked', 'refused']), why: z.enum(NOT_ASKED).nullable(), problem: Problem.nullable() }),
    async handle(ctx) {
      const { runtime, area, caller, params: { about, id }, body } = ctx
      const { mayAdd } = await ruleOf(ctx, { about, id })
      const replaced = body.insteadOf === null ? null : await invitationOf(ctx, body.insteadOf)
      const person = personOf(caller).id
      const result = mayAdd || replaced?.mayReplace ? await runtime.outside.desk.add({ areaId: area, about, id, person, asks: body }) : ({ kind: 'late' } as const)
      if (result.kind === 'unknown') throw notYours()
      if (result.kind === 'done') runtime.log.info('outside_person_added', { area, about, id, outside: result.id, by: person })
      return { outcome: result.kind, why: result.kind === 'not_asked' ? result.why : null, problem: result.kind === 'refused' ? problemOf(result) : null }
    },
  }),
  route({
    id: 'outside_people.remind',
    method: 'POST',
    path: `${AREA}/asked/:about/:id/remind`,
    who: { kind: 'any_role', people: true },
    feature: 'flows',
    summary: 'Sends the reminder now to everybody outside who has not answered and has had none. It is the only one that they get. For who decides there, and for an operator. `people`: to how many.',
    params: AskedPath,
    answer: z.object({ outcome: z.enum(['done', 'late']), people: z.int() }),
    async handle(ctx) {
      const { runtime, area, caller, params: { about, id } } = ctx
      const { mayRemind } = await ruleOf(ctx, { about, id })
      const result = mayRemind ? await runtime.outside.desk.remindNow({ areaId: area, about, id }) : ({ kind: 'late' } as const)
      if (result.kind === 'unknown') throw notYours()
      if (result.kind === 'done') runtime.log.info('outside_reminded', { area, about, id, people: result.people, by: personOf(caller).id })
      return { outcome: result.kind, people: result.kind === 'done' ? result.people : 0 }
    },
  }),
]

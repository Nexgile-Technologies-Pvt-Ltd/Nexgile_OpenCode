/**
 * Salesforce: a question in SOQL, the fields of a record as the company has made them, mails and comments of a case, and the kinds of records.
 *
 * - SOQL: https://developer.salesforce.com/docs/atlas.en-us.soql_sosl.meta/soql_sosl/sforce_api_calls_soql_select.htm
 * - The fields: https://developer.salesforce.com/docs/platform/api-rest/guide/resources-sobject-describe.html
 * - A record for a key: https://developer.salesforce.com/docs/platform/user-interface/guide/ui-api-features-records-idempotent.html
 * - A mail: https://developer.salesforce.com/docs/atlas.en-us.api_action.meta/api_action/actions_obj_email_simple.htm
 *
 * A question is put together here and nowhere else. A name in it is one that Salesforce itself has named for this account, and a value stands in
 * quotes with every sign escaped, or has the form of its kind. So nothing of an input can become a part of the question.
 *
 * One field that the account may not see would make Salesforce refuse the whole question. So each question names only those that are there for it.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { withoutMark } from '@nexgile/agent-spec/mail-text'
import { mediaTypeOf } from '@nexgile/agent-spec/schema'
import { BadInput, NotAllowed } from '../calls/fill.ts'
import type { Json, JsonObject } from '../json.ts'
import { attemptAt, CLOCKS_MS, inAnswer, isText, isTooEarly, squeezed } from './common.ts'
import { type FieldType, noKind, type RecordField, type RecordKind, writtenFields } from './fields.ts'
import { base64Of, fits, MOST_OF_A_FILE, wholeOf } from './files.ts'
import { type Answered, answersOf } from './answered.ts'
import { type CameBack, type CameBackThere, lastTo, whyOf } from './came-back.ts'
import type { AppFunction, FieldReader, FunctionParts, Prepare, PrepareParts } from './index.ts'
import type { Show } from './shown.ts'
import { ANY, asked, changed, changes, deleted, formsOf, idOf, isSeen, KINDS, type Kind, leftOf, like, made, merges, moment, NAME, news, objectOf, question, quoted, read, rowsOf, seenOf, since } from './salesforce/records.ts'
import * as campaigns from './salesforce/campaigns.ts'
import * as emails from './salesforce/emails.ts'
import * as leads from './salesforce/leads.ts'
import * as offers from './salesforce/offers.ts'
import * as owners from './salesforce/owners.ts'
import * as reports from './salesforce/reports.ts'
import * as ask from './salesforce/ask.ts'
import * as search from './salesforce/search.ts'
import * as work from './salesforce/work.ts'
import { htmlWith, wordsWith } from './texts/below.ts'
import { htmlIn, isOurs, pageOf } from './texts/letter.ts'
import { apartBy, NO_LETTER, saidApart, saidIn, wholeGiven } from './texts/mail.ts'
import { pictureByNumber } from './texts/mail-pictures.ts'

// ── A case and its customer ────────────────────────────────────────────────────────────────

const MAIL_FIELDS = ['Id', 'Subject', 'TextBody', 'FromAddress', 'FromName', 'ToAddress', 'CcAddress', 'Incoming', 'HasAttachment', 'MessageDate', 'CreatedDate']
const COMMENT_FIELDS = ['Id', 'CommentBody', 'IsPublished', 'CreatedDate']
/** So many of the newest messages are read. */
const MOST_MESSAGES = 500
/** One page has up to 131,072 signs. */
const [MOST_PAGES, PAGES_AT_ONCE] = [100, 25]
/**
 * With the pages, which are what people see in Salesforce. They are long, so only some come at a time, and only those of the first mails. No page of a
 * company whose account may not see them.
 */
async function withPages(parts: PrepareParts, all: readonly JsonObject[], needsPage: (mail: JsonObject) => boolean = () => true, most = MOST_PAGES): Promise<JsonObject[]> {
  const [column] = await seenOf(parts, 'EmailMessage', ['HtmlBody'])
  const wanted = column === undefined ? [] : all.filter(needsPage).slice(0, most)
  const pages = new Map<Json | undefined, Json>()
  for (let at = 0; at < wanted.length; at += PAGES_AT_ONCE) {
    const some = wanted.slice(at, at + PAGES_AT_ONCE).map((one) => quoted(String(inAnswer(one.Id, 'the number of a mail'))))
    for (const one of await rowsOf(parts, `SELECT Id, HtmlBody FROM EmailMessage WHERE Id IN (${some.join(', ')}) LIMIT ${PAGES_AT_ONCE}`)) pages.set(one.Id, one.HtmlBody ?? null)
  }
  return all.map((one) => (pages.has(one.Id) ? { ...one, HtmlBody: pages.get(one.Id) ?? null } : one))
}
/**
 * The mails of a case, the newest first. One that was sent from somewhere else in Salesforce is only related to it. `besides`: fields that only some want.
 * `needsPage`: the other mails come without their page.
 */
async function mailsOf(parts: PrepareParts, id: string, more: readonly string[] = [], most = MOST_MESSAGES, { besides = [], needsPage }: { besides?: readonly string[]; needsPage?: (mail: JsonObject) => boolean } = {}): Promise<JsonObject[]> {
  const columns = [...(await seenOf(parts, 'EmailMessage', [...MAIL_FIELDS, ...besides])), ...(besides.length > 0 ? ['CreatedBy.Name'] : [])]
  const all = await rowsOf(parts, asked(columns, 'EmailMessage', [`(ParentId = ${quoted(id)} OR RelatedToId = ${quoted(id)})`, ...more], ` ORDER BY CreatedDate DESC LIMIT ${most}`))
  return withPages(parts, all, needsPage)
}
async function commentsOf(parts: PrepareParts, id: string, more: readonly string[] = [], most = MOST_MESSAGES): Promise<JsonObject[]> {
  const columns = await seenOf(parts, 'CaseComment', COMMENT_FIELDS)
  return rowsOf(parts, asked([...columns, 'CreatedBy.Name'], 'CaseComment', [`ParentId = ${quoted(id)}`, ...more], ` ORDER BY CreatedDate DESC LIMIT ${most}`))
}
/** What we look through for an answer of our own, or of a colleague, needs no more than its text. */
const hasNoText = ({ TextBody: text }: JsonObject): boolean => !isText(text)
const textOf = ({ TextBody: plain, HtmlBody: page }: JsonObject): string => wholeGiven({ plain, page, pictureOf: pictureByNumber() })

const readMessages: AppFunction = async (parts) => {
  const id = idOf(parts.input.case, 'case')
  let mails: JsonObject[] = []
  try {
    mails = await mailsOf(parts, id)
  } catch (error) {
    // a company without mails for its cases has no such kind of record
    if (!(error instanceof BadInput)) throw error
  }
  const comments = await commentsOf(parts, id)
  // nothing was said yet, or there is no such case. Salesforce knows which
  if (mails.length + comments.length === 0) await parts.ask({ method: 'GET', path: '/sobjects/Case/{id}', query: { fields: 'Id' } }, { id })
  if (mails.length === MOST_MESSAGES || comments.length === MOST_MESSAGES) parts.note(`This case has very many messages: only the newest ${MOST_MESSAGES} mails and comments are here.`)
  const messages = [
    ...mails.map((one) => ({ message: one.Id!, kind: 'mail', subject: one.Subject ?? null, text: textOf(one), given: { plain: one.TextBody, page: one.HtmlBody, subject: one.Subject, pictureOf: pictureByNumber() }, from: one.FromName ?? null, mail: one.FromAddress ?? null, to: one.ToAddress ?? null, isFromCustomer: one.Incoming === true, isPublic: true, hasFiles: one.HasAttachment === true, at: one.CreatedDate! })),
    ...comments.map((one) => ({ message: one.Id!, kind: 'comment', subject: null, text: one.CommentBody ?? '', given: { plain: one.CommentBody }, from: (one.CreatedBy as JsonObject | null)?.Name ?? null, mail: null, to: null, isFromCustomer: false, isPublic: one.IsPublished === true, hasFiles: false, at: one.CreatedDate! })),
  ]
  return { messages: saidApart(messages.sort((a, b) => String(a.at).localeCompare(String(b.at))), apartBy(parts)) }
}

const cameSince = (parts: Pick<FunctionParts, 'run'>): string => `SELECT Id, ParentId, Parent.CaseNumber, Parent.Subject, Parent.ContactId, Parent.OwnerId, Subject, TextBody, FromAddress, FromName, HasAttachment, CreatedDate FROM EmailMessage WHERE Incoming = true AND ParentId != null AND CreatedDate >= ${since(parts)}`
/** What customers have written in this time. Without the pages when there are more than fit: then a shorter time is asked about. */
const mailsCame: AppFunction = async (parts) => {
  const all = await rowsOf(parts, `${cameSince(parts)} AND CreatedDate < ${moment(parts.run.until!, 'until')} ORDER BY CreatedDate ASC LIMIT ${parts.limit + 1}`)
  if (all.length > parts.limit) return { mails: all.map((one) => ({ ...one, older: [], passesOn: false, letter: NO_LETTER })) }
  return { mails: (await withPages(parts, all, undefined, all.length)).map((one) => ({ ...one, ...saidIn({ plain: one.TextBody, page: one.HtmlBody, subject: one.Subject, pictureOf: pictureByNumber() }, apartBy(parts)) })) }
}

/** An answer goes to the customer of the case, and to nobody else: neither an input nor a model names an address. */
async function customerOf(parts: PrepareParts, id: string): Promise<{ to: string; subject: string }> {
  const there = new Set((await parts.fields('Case')).fields.map(({ name }) => name))
  const hasContact = there.has('ContactId') && (await isSeen(parts, 'Contact', 'Email'))
  const columns = ['Id', ...['Subject', 'SuppliedEmail'].filter((name) => there.has(name)), ...(hasContact ? ['Contact.Email'] : [])]
  const [found] = await rowsOf(parts, `SELECT ${columns.join(', ')} FROM Case WHERE Id = ${quoted(id)}`)
  if (!found) {
    await parts.ask({ method: 'GET', path: '/sobjects/Case/{id}', query: { fields: 'Id' } }, { id })
    throw new TypeError('a case that is there and cannot be found')
  }
  const to = [(found.Contact as JsonObject | null | undefined)?.Email, found.SuppliedEmail].find(isText)
  if (to === undefined) throw new BadInput('This case has no customer with a mail address that the account of the connection may see, so nobody knows where an answer would go.')
  return { to, subject: isText(found.Subject) ? withoutMark(found.Subject).subject : 'Your request' }
}
const answerCase: AppFunction = async (parts) => {
  const { input } = parts
  const id = idOf(input.case, 'case')
  const { to, subject } = await customerOf(parts, id)
  const isOurs = isText(input.from)
  const { value } = await parts.ask({
    method: 'POST', path: '/actions/standard/emailSimple',
    body: { inputs: [{ recipientAddresses: '${input.to}', emailSubject: '${input.subject}', emailBody: '${input.text}', ...(input.marked === true && { sendRichBody: true }), relatedRecordId: '${input.id}', logEmailOnSend: true, addThreadingTokenToSubject: true, ...(isOurs && { senderType: 'OrgWideEmailAddress', senderAddress: '${input.from}' }) }] },
  }, { to, id, text: input.marked === true ? pageOf(htmlWith(htmlIn(input), parts.below)) : wordsWith(String(input.text), parts.below), subject: isText(input.subject) ? input.subject : /^re:/i.test(subject) ? subject : `Re: ${subject}`, ...(isOurs && { from: input.from! }) })
  const [first] = value as unknown as Array<{ isSuccess?: boolean }>
  if (first?.isSuccess !== true) throw new TypeError('no word that it was sent')
  return { to }
}
/** What our attempt wrote: the same text, and not older than the attempt. The clock over there may be a little behind. */
async function writtenSince(parts: FunctionParts, all: (more: string) => Promise<JsonObject[]>, isOurs: (one: JsonObject) => boolean): Promise<JsonObject> {
  const from = moment(new Date(Date.parse(attemptAt(parts.run)) - CLOCKS_MS).toISOString(), 'attempt')
  const [found] = (await all(`CreatedDate >= ${from}`)).filter(isOurs)
  if (!found && isTooEarly(parts, CLOCKS_MS)) throw new BadInput('It may stand there in a moment. Nobody can say yet that it was not done.')
  return { found: found ? [found] : [] }
}
const answered: AppFunction = async (parts) => {
  const id = idOf(parts.input.case, 'case')
  const { found } = await writtenSince(parts, (more) => mailsOf(parts, id, ['Incoming = false', more], 200, { needsPage: hasNoText }), (one) => isOurs(parts.input, textOf(one), true)) as { found: JsonObject[] }
  return { found: found.map(({ ToAddress: to }) => ({ to: to ?? null })) }
}
/** https://developer.salesforce.com/docs/platform/object-reference/references/standard-objects/object-emailmessage.html */
const DRAFT = '5'
/** Mails from the case to its customer, and comments that the customer can read and that somebody of the company has written. */
const answeredSince: Answered = async (parts) => {
  const id = idOf(parts.input.case, 'case')
  const from = moment(parts.since, 'since')
  let mails: JsonObject[] = []
  try {
    // somebody can have begun it before, and sent it since
    mails = await mailsOf(parts, id, ['Incoming = false', `LastModifiedDate >= ${from}`], 200, { besides: ['Status'], needsPage: hasNoText })
  } catch (error) {
    // a company without mails for its cases has no such kind of record
    if (!(error instanceof BadInput)) throw error
  }
  const { to } = await customerOf(parts, id)
  const reaches = ({ ToAddress: one, CcAddress: other }: JsonObject): boolean => [one, other].filter(isText).some((all) => all.toLowerCase().split(/[\s;,<>]+/).includes(to.toLowerCase()))
  const comments = await commentsOf(parts, id, ['IsPublished = true', "CreatedBy.UserType = 'Standard'", `CreatedDate >= ${from}`], 200)
  const nameOf = ({ CreatedBy: by, FromName: name }: JsonObject): string | null => [(by as JsonObject | null | undefined)?.Name, name].find(isText) ?? null
  return answersOf(id, [
    ...mails.filter((one) => one.Status !== DRAFT && reaches(one)).map((one) => ({ message: String(one.Id), by: nameOf(one), text: textOf(one), at: Date.parse(String(one.MessageDate ?? one.CreatedDate)) })),
    ...comments.map((one) => ({ message: String(one.Id), by: nameOf(one), text: String(one.CommentBody ?? ''), at: Date.parse(String(one.CreatedDate)) })),
  ], parts)
}
export const ANSWERED: Readonly<Record<string, Answered>> = { 'answered-since': answeredSince }

/** To whom it went, as the answer of the action says it. */
const wentTo = (output: Json): string[] => {
  const { to, sent = [] } = (output ?? {}) as { to?: string | null; sent?: Array<{ to?: string }> }
  return [to, ...sent.map((one) => one.to)].filter(isText)
}
const ADDRESSES_AT_ONCE = 100
/**
 * Salesforce writes it to the person, when the company has switched that on: https://help.salesforce.com/s/articleView?id=sales.emailadmin_deliverability_bounce_management.htm
 * Where the account may not see these fields, nobody hears of it, and that has to be said.
 */
const cameBack: CameBack = async (parts) => {
  const all = [...new Set(parts.sent.flatMap(({ output }) => wentTo(output)).map((one) => one.toLowerCase()))]
  const found: CameBackThere[] = []
  let canSee = false
  for (const object of ['Contact', 'Lead']) {
    if (!(await isSeen(parts, object, 'Email')) || !(await isSeen(parts, object, 'EmailBouncedDate')) || !(await isSeen(parts, object, 'EmailBouncedReason'))) continue
    canSee = true
    for (let at = 0; at < all.length; at += ADDRESSES_AT_ONCE) {
      const rows = await rowsOf(parts, `SELECT Email, EmailBouncedReason, EmailBouncedDate FROM ${object} WHERE Email IN (${all.slice(at, at + ADDRESSES_AT_ONCE).map(quoted).join(', ')}) AND EmailBouncedDate >= ${moment(parts.since, 'since')} ORDER BY EmailBouncedDate ASC LIMIT 500`)
      for (const { Email: address, EmailBouncedReason: reason, EmailBouncedDate: date } of rows) {
        const when = Date.parse(String(date))
        const ours = lastTo(parts.sent, ({ output }) => wentTo(output), String(address), when)
        // the same person can be there twice, as a contact and as a lead
        if (ours === undefined || found.some(({ attempt, who }) => attempt === ours.attempt && who.includes(String(address)))) continue
        const said = isText(reason) ? startOf(reason.replace(/\s+/g, ' ').trim(), 500) : ''
        found.push({ attempt: ours.attempt, at: new Date(when).toISOString(), isLate: false, why: whyOf(/\b5\.\d{1,3}\.\d{1,3}\b/.exec(said)?.[0] ?? '', said), who: [String(address)], said })
      }
    }
  }
  if (!canSee) throw new NotAllowed('The account of this connection may not see in Salesforce whether mail to a contact or a lead came back.')
  return found
}
export const CAME_BACK: Readonly<Record<string, CameBack>> = { 'came-back': cameBack }

const commented = (isPublic: boolean): AppFunction => async (parts) => {
  const text = squeezed(String(parts.input.text))
  const id = idOf(parts.input.case, 'case')
  return writtenSince(parts, (more) => commentsOf(parts, id, [`IsPublished = ${isPublic}`, more], 200), (one) => squeezed(String(one.CommentBody ?? '')) === text)
}
/** The limit counts bytes, so a letter with an accent counts as two. */
const MOST_COMMENT_BYTES = 4_000
const comment: Prepare = ({ input }) => {
  if (new TextEncoder().encode(String(input.text)).length > MOST_COMMENT_BYTES) throw new BadInput(`"text" is too long: a comment in Salesforce has room for ${MOST_COMMENT_BYTES} bytes.`)
  return { case: idOf(input.case, 'case') }
}

const caseFiles: Prepare = ({ input }) => {
  const id = idOf(input.record, 'record')
  return { question: `SELECT ContentDocumentId, ContentDocument.Title, ContentDocument.FileExtension, ContentDocument.ContentSize, ContentDocument.LatestPublishedVersionId, ContentDocument.CreatedDate FROM ContentDocumentLink WHERE LinkedEntityId = ${quoted(id)} ORDER BY SystemModstamp DESC` }
}

/** 37 MB fit into one field as base64, and such a text lies whole in the memory. */
const MOST_FILE_BYTES = 20_000_000
/** A file is there in versions. The number of the file, or of one version, and the newest one is read. */
const readFile: AppFunction = async (parts) => {
  const id = idOf(parts.input.file, 'file')
  const isVersion = id.startsWith('068')
  const [found] = await rowsOf(parts, `SELECT Id, ContentDocumentId, Title, PathOnClient, FileExtension, ContentSize FROM ContentVersion WHERE ${isVersion ? `Id = ${quoted(id)}` : `ContentDocumentId = ${quoted(id)} AND IsLatest = true`}`)
  if (!found) {
    await parts.ask({ method: 'GET', path: `/sobjects/${isVersion ? 'ContentVersion' : 'ContentDocument'}/{id}`, query: { fields: 'Id' } }, { id })
    throw new TypeError('a file that is there and cannot be found')
  }
  // it calls every file a row of bytes
  const name = nameOfFile(found)
  fits(Number(found.ContentSize ?? 0), `"${name}"`)
  const { file } = await parts.ask({ method: 'GET', path: '/sobjects/ContentVersion/{version}/VersionData' }, { version: inAnswer(found.Id, 'the number of the file') }, { asFile: MOST_OF_A_FILE, goesOn: () => ({ name, type: mediaTypeOf(name) }) })
  if (!file) throw new TypeError('no file')
  return { file: found.ContentDocumentId!, content: parts.keep(file) }
}
function nameOfFile({ Title: title, PathOnClient: path, FileExtension: end }: JsonObject): string {
  if (isText(path)) return path.slice(path.lastIndexOf('/') + 1)
  const name = isText(title) ? title : 'file'
  return isText(end) && !name.toLowerCase().endsWith(`.${end.toLowerCase()}`) ? `${name}.${end}` : name
}
/** The file and its place at the record are made in one step, and once for one key. */
const addFile: AppFunction = async ({ input, ask, file }) => {
  const [record, given] = [idOf(input.record, 'record'), file(input.content)]
  const data = base64Of(await wholeOf(given, MOST_FILE_BYTES))
  const title = isText(input.title) ? input.title.trim() : given.name.replace(/\.[^.]{1,10}$/, '')
  const { value } = await ask(
    { method: 'POST', path: '/ui-api/records', headers: { 'Idempotency-Key': '${run.uuid4}' }, body: { apiName: 'ContentVersion', fields: { Title: '${input.title}', PathOnClient: '${input.name}', VersionData: '${input.data}', FirstPublishLocationId: '${input.record}' } } },
    { record, title: startOf(title, 255), name: given.name, data },
  )
  return value as JsonObject
}

const task: Prepare = async (parts) => {
  const { title, text, dueOn, person, about, owner, priority } = parts.input
  const given = { Subject: title, Description: text, ActivityDate: dueOn, WhoId: person, WhatId: about, OwnerId: owner, Priority: priority }
  const there = await parts.fields('Task')
  const values = writtenFields({ ...there, fields: there.fields.map((one) => (one.name === 'Subject' ? { ...one, type: 'text' as const } : one)) }, Object.fromEntries(Object.entries(given).filter((one): one is [string, Json] => one[1] !== undefined)), { isNew: true })
  for (const name of ['WhoId', 'WhatId', 'OwnerId']) if (isText(values[name])) values[name] = idOf(values[name], name)
  return { fields: values }
}

// ── What there is to choose ─────────────────────────────────────────────────────────────────

const colleagues: Prepare = ({ input }) => ({
  question: `SELECT Id, Name, Username, Email, Title FROM User WHERE ${[
    "IsActive = true AND UserType = 'Standard'",
    ...(isText(input.words) ? input.words.trim().split(/\s+/).slice(0, 20).map((word) => `Name LIKE ${like(word)}`) : []),
    ...(isText(input.mail) ? [`Email = ${quoted(input.mail.trim())}`] : []),
  ].join(' AND ')} ORDER BY Name ASC`,
})
const forms: AppFunction = async (parts) => ({ forms: (await formsOf(parts, objectOf(ANY, parts.input))).map(({ name, title, isUsual }) => ({ form: name, title, isUsual })) })

interface ObjectName { name: string; label: string; queryable?: boolean; createable?: boolean; layoutable?: boolean; deprecatedAndHidden?: boolean; custom?: boolean }
async function objectsOf(ask: PrepareParts['ask']): Promise<ObjectName[]> {
  const { value } = await ask({ method: 'GET', path: '/sobjects' })
  // beside those that people work with, there are hundreds for the history, the shares and the feeds of each
  const all = (value as unknown as { sobjects: ObjectName[] }).sobjects.filter(({ queryable, layoutable, deprecatedAndHidden }) => queryable === true && layoutable === true && deprecatedAndHidden !== true)
  return [...all.filter(({ custom }) => custom), ...all.filter(({ custom }) => !custom)]
}
const objects: AppFunction = async ({ ask }) => ({ objects: (await objectsOf(ask)).map(({ name, label, custom }) => ({ object: name, title: label, isOwn: custom === true })) })

const each = <T>(prefix: string, make: (kind: Kind) => T): Record<string, T> => Object.fromEntries(KINDS.map((kind) => [`${prefix}${kind.one}`, make(kind)]))

export const PREPARE: Readonly<Record<string, Prepare>> = {
  ...reports.PREPARE, ...campaigns.PREPARE, ...emails.PREPARE, ...offers.PREPARE, ...leads.PREPARE, ...work.PREPARE,
  ...each('find-', question), ...each('make-', made),
  ...each('change-', (kind): Prepare => async (parts) => ({ ...(await changes(kind, parts)) })),
  comment, 'list-files': caseFiles, 'make-task': task, 'find-colleagues': colleagues,
  'mail-came': (parts) => ({ question: `${cameSince(parts)} ORDER BY CreatedDate ASC` }),
  ...Object.fromEntries(KINDS.flatMap((kind) => [[`${kind.one}-made`, news(kind, false)], [`${kind.one}-changed`, news(kind, true)]])),
}
export const RUN: Readonly<Record<string, AppFunction>> = {
  ...reports.RUN, ...campaigns.RUN, ...emails.RUN, ...offers.RUN, ...leads.RUN, ...owners.RUN, ...ask.RUN, ...search.RUN, ...work.RUN,
  ...each('read-', read), ...each('changed-', changed), ...each('deleted-', ({ object, one }) => deleted(object, one)), 'deleted-task': deleted('Task', 'task'),
  'read-case-messages': readMessages, 'mails-came': mailsCame, 'answer-case': answerCase, answered, noted: commented(false), 'commented-publicly': commented(true),
  'read-file': readFile, 'add-file': addFile, 'list-forms': forms, 'list-objects': objects, 'merged-into': leftOf, 'records-merged': merges,
}

export const SHOW: Readonly<Record<string, Show>> = { ...emails.SHOW, ...leads.SHOW, ...owners.SHOW }

interface Described {
  name: string
  label: string
  type: string
  length?: number
  nillable?: boolean
  createable?: boolean
  updateable?: boolean
  defaultedOnCreate?: boolean
  deprecatedAndHidden?: boolean
  picklistValues?: Array<{ value: string; label: string | null; active: boolean }>
  /** The kinds of records that it may name. */
  referenceTo?: string[]
  /** How SOQL goes on to the record that it names. */
  relationshipName?: string | null
  inlineHelpText?: string | null
}
const TYPES: Readonly<Record<string, FieldType>> = {
  id: 'record', string: 'text', textarea: 'text', email: 'text', phone: 'text', url: 'text', combobox: 'text', encryptedstring: 'text', int: 'integer', long: 'integer', double: 'decimal', currency: 'decimal', percent: 'decimal',
  boolean: 'boolean', date: 'date', datetime: 'date-time', picklist: 'choice', multipicklist: 'choices', reference: 'record',
}

export const FIELDS: FieldReader = {
  async kinds({ ask }) {
    return (await objectsOf(ask)).map(({ name, label }) => ({ kind: name, title: label }))
  },
  async of(kind, { ask }): Promise<RecordKind> {
    if (!NAME.test(kind)) throw noKind('Salesforce', kind)
    const { status, value } = await ask({ method: 'GET', path: '/sobjects/{kind}/describe' }, { kind }, { takes: [404] })
    // it says the same of a kind that is turned off, and of one that the account may not see
    if (status === 404) throw noKind('Salesforce', kind)
    const { label, fields } = value as unknown as { label: string; fields: Described[] }
    const all = fields.filter(({ deprecatedAndHidden }) => deprecatedAndHidden !== true)
    // those of the company come first
    const isOwn = ({ name }: Described) => name.endsWith('__c')
    return { kind, title: label, fields: [...all.filter(isOwn), ...all.filter((one) => !isOwn(one))].map(fieldOf) }
  },
}
function fieldOf({ name, label, type, length = 0, nillable, createable, updateable, defaultedOnCreate, picklistValues = [], referenceTo = [], relationshipName, inlineHelpText }: Described): RecordField {
  const choices = picklistValues.filter(({ active }) => active).map(({ value, label: title }) => ({ value, title: title ?? value }))
  const known = TYPES[type] ?? 'other'
  // a field for choices without any takes every text
  const kind = known === 'choice' && choices.length === 0 ? 'text' : known
  return {
    name, title: label, type: kind,
    ...((kind === 'choice' || kind === 'choices') && { choices }),
    ...(kind === 'record' && referenceTo.length > 0 && { to: referenceTo.map((one) => ({ kind: one, key: one })) }),
    ...(kind === 'text' && length > 0 && { most: length }),
    ...(createable === true && nillable === false && defaultedOnCreate !== true && type !== 'boolean' && { isNeeded: true as const }),
    ...(createable !== true && updateable !== true && { isFixed: true as const }),
    ...(typeof relationshipName === 'string' && { way: relationshipName }),
    ...(type === 'currency' && { isAmount: true as const }),
    ...(typeof inlineHelpText === 'string' && inlineHelpText !== '' && { about: inlineHelpText }),
  }
}

/**
 * Emails to contacts and leads, with a text of our own or from a template, and what is written down about a mail or a call that was somewhere else.
 *
 * - https://developer.salesforce.com/docs/atlas.en-us.api_action.meta/api_action/actions_obj_email_simple.htm
 * - https://developer.salesforce.com/docs/atlas.en-us.object_reference.meta/object_reference/sforce_api_objects_emailmessage.htm
 *
 * Each person gets a mail of their own, so nobody sees who else got it. Salesforce writes each down at the person and at the record, and that is also
 * where we look when an answer was lost: a mail that has gone out does not go out again.
 */
import { BadInput, NotAllowed, NotDone, NotYet } from '../../calls/fill.ts'
import type { Json, JsonObject } from '../../json.ts'
import { CLOCKS_MS, isText, squeezed } from '../common.ts'
import { writtenFields } from '../fields.ts'
import { base64Of, wholeOf } from '../files.ts'
import type { AppFunction, FunctionParts, Prepare, PrepareParts } from '../index.ts'
import type { Show, ShownBefore, ShownPart, ShowParts } from '../shown.ts'
import { type About, type Letter, letterOf, readingOf, seenOf, type Template, templateAt, textOf, valuesFor } from './letters.ts'
import { idsIn } from './many.ts'
import { kindOfPerson, peopleIn, type Somebody } from './people.ts'
import { among, asked, deleted, idOf, like, listOf, moment, quoted, rowsOf } from './records.ts'

// ── Templates ───────────────────────────────────────────────────────────────────────────────

const LISTED = ['Id', 'Name', 'DeveloperName', 'Subject', 'TemplateType', 'UiType', 'IsActive', 'FolderName', 'Description', 'RelatedEntityType']
const listTemplates: AppFunction = async (parts) => {
  const { input, limit } = parts
  const where = [
    ...(input.alsoInactive === true ? [] : ['IsActive = true']),
    ...(isText(input.folder) ? [`FolderName = ${quoted(input.folder.trim())}`] : []),
    ...(isText(input.words) ? input.words.trim().split(/\s+/).slice(0, 20).map((word) => `Name LIKE ${like(word)}`) : []),
  ]
  const rows = await rowsOf(parts, asked(await seenOf(parts, 'EmailTemplate', LISTED), 'EmailTemplate', where, ` ORDER BY Name ASC, Id ASC LIMIT ${limit + 1}`))
  return { found: rows.map((row) => ({ ...row, IsNewer: isText(row.UiType) && row.UiType.startsWith('SFX') })) }
}

interface FileThere { version: string; name: string; bytes: number }
/** A newer template has files of Salesforce, an older one has attachments of its own. */
async function filesOf(parts: Pick<PrepareParts, 'ask'>, { id, isLightning }: Template): Promise<FileThere[]> {
  if (!isLightning) return (await rowsOf(parts, `SELECT Id, Name, BodyLength FROM Attachment WHERE ParentId = ${quoted(id)} ORDER BY Name ASC, Id ASC`)).map(({ Id, Name, BodyLength }) => ({ version: String(Id), name: String(Name), bytes: Number(BodyLength ?? 0) }))
  const links = await rowsOf(parts, `SELECT ContentDocumentId, ContentDocument.Title, ContentDocument.FileExtension, ContentDocument.ContentSize, ContentDocument.LatestPublishedVersionId FROM ContentDocumentLink WHERE LinkedEntityId = ${quoted(id)}`)
  return links.map(({ ContentDocument: document }) => {
    const { Title, FileExtension, ContentSize, LatestPublishedVersionId } = document as JsonObject
    return { version: String(LatestPublishedVersionId), name: `${String(Title)}${isText(FileExtension) ? `.${FileExtension}` : ''}`, bytes: Number(ContentSize ?? 0) }
  }).sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version))
}
const readTemplate: AppFunction = async (parts) => {
  const template = await templateAt(parts, parts.input.template)
  const { values, whyNot } = readingOf(template)
  return {
    ...template.row, IsNewer: template.isLightning, text: template.html === null ? template.text : textOf(template.html), canBeSent: whyNot === null, whyNot,
    values: values.map(({ whose, kind, field }) => ({ value: `${kind}.${field}`, whose, kind: whose === 'about' ? kind : null })), files: (await filesOf(parts, template)).map(({ name, bytes }) => ({ name, bytes })),
  }
}

// ── What goes out ───────────────────────────────────────────────────────────────────────────

/** The first three signs of a number say what it is. Those of a company's own kinds only the list of all kinds knows. */
const KNOWN_KINDS: Readonly<Record<string, string>> = { '001': 'Account', '006': 'Opportunity', '500': 'Case', '701': 'Campaign', '800': 'Contract', '801': 'Order', '02i': 'Asset', '0Q0': 'Quote' }
const NAMES = ['Name', 'CaseNumber', 'ContractNumber', 'OrderNumber', 'Subject', 'Title']
interface Named extends About { name: string }
async function kindBegins({ ask }: Pick<PrepareParts, 'ask'>, signs: string): Promise<string | undefined> {
  const { sobjects } = (await ask({ method: 'GET', path: '/sobjects' })).value as unknown as { sobjects: Array<{ name: string; keyPrefix?: string | null }> }
  return sobjects.find(({ keyPrefix }) => keyPrefix === signs)?.name
}
export async function recordNamed(parts: Pick<PrepareParts, 'ask' | 'fields'>, value: Json | undefined, what: string): Promise<Named> {
  const id = idOf(value, what)
  if (['003', '00Q', '005'].includes(id.slice(0, 3))) throw new BadInput(`"${what}" has to be a record that is no person, such as an opportunity or a case.`)
  const kind = KNOWN_KINDS[id.slice(0, 3)] ?? (await kindBegins(parts, id.slice(0, 3)))
  if (kind === undefined) throw new BadInput(`"${what}" is the number of nothing that Salesforce knows here.`)
  const [column = 'Id'] = await seenOf(parts, kind, NAMES)
  const [row] = await rowsOf(parts, `SELECT ${[...new Set(['Id', column])].join(', ')} FROM ${kind} WHERE Id = ${quoted(id)}`)
  if (!row) {
    await parts.ask({ method: 'GET', path: '/sobjects/{kind}/{id}', query: { fields: 'Id' } }, { kind, id })
    throw new TypeError('a record that is there and cannot be found')
  }
  return { id: String(row.Id), kind, name: isText(row[column]) ? row[column] : String(row.Id) }
}

/** Who gets one, and who does not. An address stands behind two records at times, and nobody wants the same mail twice. */
function sortedOut(there: readonly Somebody[], missing: readonly string[]): { people: Somebody[]; leftOut: NonNullable<ShownBefore['leftOut']> } {
  const people: Somebody[] = []
  const leftOut: NonNullable<ShownBefore['leftOut']> = missing.map((name) => ({ name, why: 'not_there' }))
  const addresses = new Set<string>()
  for (const one of there) {
    const address = one.mail?.trim().toLowerCase() ?? ''
    const why = one.wantsNoMail ? 'wants_none' : one.isConverted ? 'closed' : address === '' ? 'no_address' : one.isBounced ? 'bounced' : addresses.has(address) ? 'twice' : null
    if (why !== null) leftOut.push({ name: one.name, why })
    else { people.push(one); addresses.add(address) }
  }
  return { people, leftOut }
}
const WHY = { wants_none: 'want no mail', no_address: 'have no address', bounced: 'have an address from which mail comes back', not_there: 'are not there, or the account of the connection may not see them', twice: 'have the address of somebody before them', closed: 'are leads that have become customers: take the contact', not_allowed: 'may not be written to', is_so_already: 'have it already' } as const

/** In whose name it goes out: that of the account, or an address that the company has set up for all. */
async function senderOf(parts: ShowParts): Promise<NonNullable<ShownBefore['as']>> {
  const { input } = parts
  if (isText(input.from)) {
    const address = input.from.trim()
    // only an administrator over there may see the list, and Salesforce checks the address when the mail goes out
    const all = await rowsOf(parts, 'SELECT Address, DisplayName FROM OrgWideEmailAddress').catch(() => null)
    const found = all?.find((one) => String(one.Address).toLowerCase() === address.toLowerCase())
    if (all && !found) throw new BadInput(`Salesforce has no address "${address.slice(0, 80)}" that is set up for the whole company.${all.length === 0 ? '' : ` There is ${all.map((one) => `"${String(one.Address)}"`).join(', ')}.`}`)
    return { name: isText(found?.DisplayName) ? found.DisplayName : address, handle: isText(found?.Address) ? found.Address : address }
  }
  const [me] = await rowsOf(parts, asked(await seenOf(parts, 'User', ['Name', 'Email', 'SenderName', 'SenderEmail']), 'User', [`Id = ${quoted(await parts.me())}`], ''))
  if (!me) throw new TypeError('no account')
  const [name, handle] = [[me.SenderName, me.Name].find(isText) ?? 'The account of the connection', [me.SenderEmail, me.Email].find(isText)]
  return { name, ...(handle !== undefined && { handle }) }
}

/** "SingleEmail": what may go out in a day through the interfaces. How much is left stands nowhere in what a person sees, because it changes from one minute to the next. */
async function isRoomFor({ ask }: Pick<PrepareParts, 'ask'>, count: number): Promise<void> {
  const { SingleEmail } = (await ask({ method: 'GET', path: '/limits' })).value as { SingleEmail?: { Remaining?: number; Max?: number } }
  if (SingleEmail?.Remaining !== undefined && SingleEmail.Remaining < count) throw new BadInput(`Salesforce sends ${String(SingleEmail.Max)} single mails a day at the most, ${SingleEmail.Remaining} are left today, and this needs ${count}. Take fewer people, or do it tomorrow.`)
}

/** What the function that sends needs beside what people read. The page with its places stands in the first one alone, or it would be there 200 times. */
interface Raw { person: string; mail: string; values?: string[]; page?: { html: string; isLightning: boolean; values: Array<[string, string]> }; files?: string[] }
const wholeMail: Show = async (parts) => {
  const { input } = parts
  const { there, missing } = await peopleIn(parts, input.to, 'to', { forMail: true })
  const { people, leftOut } = sortedOut(there, missing)
  if (people.length === 0) throw new BadInput(`Nobody gets this mail. They ${[...new Set(leftOut.map(({ why }) => WHY[why]))].join(', or ')}.`)
  const about = input.about === undefined ? null : await recordNamed(parts, input.about, 'about')
  const as = await senderOf(parts)
  await isRoomFor(parts, people.length)
  const facts: NonNullable<ShownBefore['facts']> = []
  let letters: Array<Letter & Pick<Raw, 'values'>>
  let first: Pick<Raw, 'page' | 'files'> = {}
  if (input.template === undefined) {
    const letter: Letter = { subject: String(input.subject).trim(), html: null, text: String(input.text) }
    letters = people.map(() => letter)
  } else {
    const template = await templateAt(parts, input.template)
    const reading = readingOf(template)
    if (reading.whyNot !== null) throw new BadInput(`The template "${template.name}" cannot be sent from here. ${reading.whyNot}`)
    const [files, values] = [await filesOf(parts, template), await valuesFor(parts, reading, people, about)]
    facts.push({ kind: 'from_template', value: template.name }, ...(files.length > 0 ? [{ kind: 'with_files' as const, value: files.map(({ name }) => name).join(', ') }] : []))
    letters = values.map((theirs) => ({ ...letterOf(template, reading, theirs), values: theirs }))
    const empty = letters.findIndex(({ subject, text }) => subject === '' || text === '')
    if (empty >= 0) throw new BadInput(`With the values of ${people[empty]!.name}, this template has no ${letters[empty]!.subject === '' ? 'subject' : 'text'}.`)
    first = { ...(template.html !== null && { page: { html: template.html, isLightning: template.isLightning, values: reading.values.map(({ kind, field }): [string, string] => [kind, field]) } }), ...(files.length > 0 && { files: files.map(({ version }) => version) }) }
  }
  const isAnyContact = people.some(({ kind }) => kind === 'Contact')
  if (about && isAnyContact) facts.push({ kind: 'written_down_at', value: `${about.name} (${about.kind})` })
  if (about && people.some(({ kind }) => kind === 'Lead')) parts.note('Salesforce writes down a mail to a lead only at the lead, and not at the record that it is about.')
  const own = listOf<string>(input.files)
  const raws: Raw[] = people.map(({ id, mail }, at) => ({ person: id, mail: mail!.trim(), ...(first.page && { values: letters[at]!.values! }), ...(at === 0 && first) }))
  return {
    as, people: people.length, leftOut, facts,
    parts: people.map(({ name }, at): ShownPart => ({ to: `${name}, ${raws[at]!.mail}`, title: letters[at]!.subject, text: letters[at]!.text, ...(own.length > 0 && { files: own }), raw: raws[at] as unknown as JsonObject })),
  }
}

// ── Sending ─────────────────────────────────────────────────────────────────────────────────

/** Not documented how many it takes at once. In one transaction ten calls that send are the most, so ten is what always works. */
const MAILS_AT_ONCE = 10
/** These say something about all that follow too. */
const NO_MORE = ['SINGLE_EMAIL_LIMIT_EXCEEDED', 'MASS_MAIL_LIMIT_EXCEEDED', 'LIMIT_EXCEEDED', 'NO_SINGLE_MAIL_PERMISSION', 'NO_MASS_MAIL_PERMISSION']
const MOST_REASONS = 8
const REASON_SIGNS = 200

/** What is written down before each step, by the places of the people in the list. `going`: they were sent, and nobody has heard yet what came of it. */
interface Way { sent: number[]; refused: Record<string, number[]>; going: number[]; since: string | null; files: string[] }
function wayFrom(known: JsonObject | null): Way {
  const { sent = [], refused = {}, going = [], since = null, files = [] } = (known ?? {}) as Partial<Way>
  return { sent: [...sent], refused: structuredClone(refused), going: [...going], since, files: [...files] }
}
interface Mail { to: string; person: string; mail: string; subject: string; body: string; isPage: boolean }
function mailsIn({ parts }: ShownBefore): { mails: Mail[]; files: string[] } {
  const raws = parts.map(({ raw }) => raw as unknown as Raw)
  const { page, files = [] } = raws[0]!
  const reading = { values: (page?.values ?? []).map(([kind, field]) => ({ whose: 'about' as const, kind, field })), whyNot: null }
  return {
    files,
    mails: parts.map(({ to, title, text }, at) => {
      const { person, mail, values = [] } = raws[at]!
      return { to: to!, person, mail, subject: title!, isPage: page !== undefined, body: page ? letterOf({ subject: '', text: '', ...page }, reading, values).html! : text! }
    }),
  }
}
interface Sent { isSuccess?: boolean; errors?: Array<{ statusCode?: string; message?: string }> | null; errorCode?: string; message?: string }

const sendMail: AppFunction = async (parts) => {
  const { input, ask, agreed, known, now, writeDown } = parts
  if (!agreed) throw new TypeError('nothing that was agreed')
  const { mails, files } = mailsIn(agreed)
  const way = wayFrom(known)
  if (way.going.length > 0) {
    const gone = await goneOut(parts, way.going.map((at) => mails[at]!), way.since!)
    way.sent.push(...way.going.filter((at) => gone.has(mails[at]!.person)))
    way.going = []
  }
  const about = input.about === undefined ? null : idOf(input.about, 'about')
  const all = [...files, ...(await ownFiles(parts, way))]
  const isDone = new Set([...way.sent, ...Object.values(way.refused).flat()])
  let rest = mails.flatMap((_, at) => (isDone.has(at) ? [] : [at]))
  const refuse = (at: number, why: string): void => {
    const words = why.trim().slice(0, REASON_SIGNS) || 'Salesforce does not say why.'
    ;(way.refused[Object.hasOwn(way.refused, words) || Object.keys(way.refused).length < MOST_REASONS ? words : 'For another reason.'] ??= []).push(at)
  }
  let isAllowed = true
  while (rest.length > 0) {
    const some = rest.slice(0, MAILS_AT_ONCE)
    rest = rest.slice(MAILS_AT_ONCE)
    await writeDown({ ...way, going: some, since: now().toISOString() } as unknown as JsonObject)
    const inputs = some.map((at) => {
      const { person, subject, body, isPage } = mails[at]!
      return {
        recipientId: person, emailSubject: subject, emailBody: body, sendRichBody: isPage, logEmailOnSend: true, ...(isText(input.from) && { senderType: 'OrgWideEmailAddress', senderAddress: input.from.trim() }),
        ...(about !== null && kindOfPerson(person, 'to') === 'Contact' && { relatedRecordId: about }), ...(all.length > 0 && { attachmentIdCollection: all }),
      }
    })
    const isOut = (value: Json | undefined): boolean => !Array.isArray(value) || value.some((one) => (one as Sent).isSuccess === true)
    // with one that is refused among them, the whole answer has the status of a mistake. For one mail alone it is one
    const { value } = await ask({ method: 'POST', path: '/actions/standard/emailSimple', body: { inputs: '${input.inputs}' } }, { inputs: inputs as unknown as Json }, { ...(mails.length > 1 && { takes: [400] }), hasDone: isOut })
    const results = value as unknown as Sent[]
    if (!Array.isArray(results)) throw new TypeError('no results')
    const [first] = results
    if (first?.isSuccess === undefined && isText(first?.errorCode)) throw new NotDone(first.message ?? first.errorCode)
    if (results.length !== some.length) throw new TypeError('not one result for each mail')
    let isOver: string | null = null
    for (const [index, { isSuccess, errors }] of results.entries()) {
      if (isSuccess === true) { way.sent.push(some[index]!); continue }
      const { statusCode = '', message = '' } = errors?.[0] ?? {}
      refuse(some[index]!, message)
      if (statusCode.startsWith('INSUFFICIENT_ACCESS')) isAllowed = false
      if (NO_MORE.includes(statusCode)) isOver = message
    }
    if (isOver !== null) { for (const at of rest) refuse(at, isOver); rest = [] }
    // none of them, and none before: the whole of it is refused
    if (way.sent.length === 0 && rest.length === 0) throw isAllowed ? new NotDone(Object.keys(way.refused)[0]!) : new NotAllowed(Object.keys(way.refused)[0]!)
    await writeDown({ ...way, going: [] } as unknown as JsonObject)
  }
  const nameOf = ({ to, mail }: Mail): string => to.slice(0, -(mail.length + 2))
  const inOrder = (one: readonly number[]): number[] => [...one].sort((a, b) => a - b)
  return {
    sent: inOrder(way.sent).map((at) => ({ person: mails[at]!.person, to: mails[at]!.mail })), leftOut: (agreed.leftOut ?? []) as unknown as Json,
    refused: Object.entries(way.refused).flatMap(([why, places]) => places.map((at) => ({ at, person: mails[at]!.person, name: nameOf(mails[at]!), why }))).sort((a, b) => a.at - b.at).map(({ at: _, ...one }) => one),
  }
}

/** To whom of them this mail has gone out: Salesforce has written it down at each person in the same moment in which it was sent. */
async function goneOut(parts: FunctionParts, mails: readonly Mail[], since: string): Promise<Set<string>> {
  let rows: JsonObject[]
  const nobodyKnows = 'Its answer was lost, and nobody can say yet to whom the last mails have gone out.'
  try {
    rows = await rowsOf(parts, `SELECT RelationId, EmailMessage.Subject FROM EmailMessageRelation WHERE RelationType = 'ToAddress' AND ${among('RelationId', mails.map(({ person }) => person))} AND CreatedDate >= ${moment(new Date(Date.parse(since) - CLOCKS_MS).toISOString(), 'since')}`)
  } catch {
    // whatever is in the way of the question: some of them may have it
    throw new NotYet(nobodyKnows)
  }
  const isIt = (one: Mail) => ({ RelationId, EmailMessage }: JsonObject): boolean => String(RelationId).slice(0, 15) === one.person.slice(0, 15) && squeezed(String((EmailMessage as JsonObject | null)?.Subject ?? '')) === squeezed(one.subject)
  const found = new Set(mails.filter((one) => rows.some(isIt(one))).map(({ person }) => person))
  if (found.size < mails.length && parts.now().getTime() - Date.parse(since) < CLOCKS_MS) throw new NotYet(nobodyKnows)
  return found
}

const MOST_FILE_BYTES = 20_000_000
/** Files of the case go along from the files of the account in Salesforce, where nobody else sees them. */
async function ownFiles(parts: FunctionParts, way: Way): Promise<string[]> {
  const files = listOf<Json>(parts.input.files).map((id) => parts.file(id))
  if (files.reduce((sum, { size }) => sum + size, 0) > MOST_FILE_BYTES) throw new BadInput(`These files have more than ${MOST_FILE_BYTES / 1_000_000} MB together. No mail is as large as that.`)
  for (const one of files.slice(way.files.length)) {
    const { value } = await parts.ask({ method: 'POST', path: '/sobjects/ContentVersion', body: { Title: '${input.title}', PathOnClient: '${input.name}', VersionData: '${input.data}' } }, { title: one.name.replace(/\.[^.]{1,10}$/, '').slice(0, 255), name: one.name, data: base64Of(await wholeOf(one, MOST_FILE_BYTES)) }, { prepares: true })
    way.files.push(idOf((value as JsonObject).id, 'id'))
    await parts.writeDown(way as unknown as JsonObject)
  }
  return way.files
}

// ── What was somewhere else ─────────────────────────────────────────────────────────────────

/** In the place for the number that a mail has among mail programs. No other mail has one that ends like this, so it says that we have written it down. */
const MARK = '@written-down.invalid>'
const markOf = (run: PrepareParts['run']): string => `<${String(run.attempt)}${MARK}`
const someone = (value: Json | undefined, what: string): string => { const id = idOf(value, what); kindOfPerson(id, what); return id }
/** "If the WhoId refers to a lead, the WhatId has to be empty", and for a mail it is the same. */
function aboutBeside(input: JsonObject, people: readonly string[]): string | null {
  if (input.about === undefined) return null
  if (people.some((id) => kindOfPerson(id, 'people') === 'Lead')) throw new BadInput('With a lead there can be no other record in Salesforce. Leave "about" out, or take the contact.')
  return idOf(input.about, 'about')
}
const writeDownMail: Prepare = async (parts) => {
  const { input, run } = parts
  const people = idsIn(input.people, 'people')
  if (people.length > 50) throw new BadInput('"people" has more than 50 numbers.')
  for (const id of people) kindOfPerson(id, 'people')
  const [about, cameIn] = [aboutBeside(input, people), input.cameIn === true]
  if (cameIn && people.length > 1) throw new BadInput('A mail that came in is from one person: name only that one.')
  const [me] = await rowsOf(parts, asked(await seenOf(parts, 'User', ['Name', 'Email']), 'User', [`Id = ${quoted(await parts.me())}`], ''))
  const { there } = await peopleIn(parts, input.people, 'people')
  if (there.length < people.length) throw new BadInput(`Salesforce has nobody with the number ${people.filter((id) => !there.some((one) => one.id.slice(0, 15) === id.slice(0, 15))).join(', ')}, or the account of the connection may not see them.`)
  const [them] = there
  return {
    fields: {
      Subject: input.subject!, TextBody: input.text!, Incoming: cameIn, Status: cameIn ? '1' : '3', MessageDate: moment(String(input.at), 'at'), MessageIdentifier: markOf(run), ...(about !== null && { RelatedToId: about, ...(about.startsWith('500') && { ParentId: about }) }),
      ...(cameIn ? { FromId: them!.id, FromName: them!.name, ...(them!.mail !== null && { FromAddress: them!.mail }), ToAddress: me?.Email ?? null } : { ToIds: there.map(({ id }) => id), FromName: me?.Name ?? null, FromAddress: me?.Email ?? null }),
    },
  }
}
const writtenMail: AppFunction = async (parts) => ({ found: await rowsOf(parts, `SELECT Id FROM EmailMessage WHERE MessageIdentifier = ${quoted(markOf(parts.run))}`) })
/** A mail that has really gone out or come in is what was said, and no agent takes that away. */
const deleteMail: AppFunction = async (parts) => {
  const id = idOf(parts.input.mail, 'mail')
  const [found] = await rowsOf(parts, `SELECT Id, MessageIdentifier FROM EmailMessage WHERE Id = ${quoted(id)}`)
  if (found && !(isText(found.MessageIdentifier) && found.MessageIdentifier.endsWith(MARK))) throw new NotAllowed('No agent has written down this mail: it has really gone out or come in. A person can delete it in Salesforce.')
  await parts.ask({ method: 'DELETE', path: '/sobjects/EmailMessage/{id}' }, { id })
  return {}
}

const CALLS = { outgoing: 'Outbound', incoming: 'Inbound', internal: 'Internal' } as const
/** In Salesforce, a call is a task that is done. Which state says so, each company has set up itself. */
const writeDownCall: Prepare = async (parts) => {
  const { input } = parts
  const person = input.person === undefined ? null : someone(input.person, 'person')
  const about = aboutBeside(input, person === null ? [] : [person])
  const [state] = await rowsOf(parts, 'SELECT ApiName FROM TaskStatus WHERE IsClosed = true ORDER BY SortOrder ASC')
  if (!state) throw new BadInput('Salesforce has no state here that says that a task is done.')
  const there = await parts.fields('Task')
  const seen = new Set(there.fields.map(({ name }) => name))
  const wanted: Record<string, Json | undefined> = { Subject: input.title, Description: input.text, TaskSubtype: 'Call', CallType: CALLS[String(input.kind ?? 'outgoing') as keyof typeof CALLS], CallDurationInSeconds: input.seconds, CallDisposition: input.result, ActivityDate: input.calledOn, Status: state.ApiName!, ...(person !== null && { WhoId: person }), ...(about !== null && { WhatId: about }) }
  // that it was a call stands in the kind too, which an older company does not have
  const given = Object.fromEntries(Object.entries(wanted).filter((one): one is [string, Json] => one[1] !== undefined && (one[0] !== 'TaskSubtype' || seen.has('TaskSubtype'))))
  return { fields: writtenFields({ ...there, fields: there.fields.map((one) => (['Subject', 'CallDisposition'].includes(one.name) ? { ...one, type: 'text' as const } : one)) }, given, { isNew: true }) }
}

export const PREPARE: Readonly<Record<string, Prepare>> = { 'write-down-email': writeDownMail, 'write-down-call': writeDownCall }
export const RUN: Readonly<Record<string, AppFunction>> = {
  'list-email-templates': listTemplates, 'read-email-template': readTemplate, 'send-email': sendMail, 'written-email': writtenMail, 'delete-written-email': deleteMail, 'deleted-written-email': deleted('EmailMessage', 'mail'),
}
export const SHOW: Readonly<Record<string, Show>> = { 'whole-email': wholeMail }

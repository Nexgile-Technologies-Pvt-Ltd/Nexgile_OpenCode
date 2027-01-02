/**
 * Docusign: envelopes, templates and signed documents, over version 2.1 of the eSignature REST API.
 * https://developers.docusign.com/docs/esign-rest-api/reference/
 *
 * Docusign makes an envelope as often as it is asked, and a mail that has gone out cannot be taken back. So an envelope is made as a draft first, which
 * reaches nobody, its number is written down, and only then it is sent. The next try looks how far this one is. When the answer with the number was
 * lost, the draft is found by its `transactionId`, which Docusign has for this and knows for seven days:
 * https://developers.docusign.com/docs/esign-rest-api/reference/envelopes/envelopes/create/
 *
 * The bin takes a draft. An envelope that is on its way would be voided there, so nothing goes into it that was not a draft a moment ago.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { BadInput } from '../calls/fill.ts'
import type { Json, JsonObject } from '../json.ts'
import { type Asks, got, instant, isAddress, type Query, refusalIn, sent, textsIn, timeIn } from './asking.ts'
import { type CameBack, type CameBackThere, whyOf } from './came-back.ts'
import { type ChoicesOf, MOST_CHOICES, nameOrNumber } from './choices.ts'
import { isText, squeezed } from './common.ts'
import { base64Of, wholeOf } from './files.ts'
import type { AppFunction, FunctionParts } from './index.ts'

type Text = string | null | undefined
/** What Docusign says of an envelope. Yes, no and numbers are texts there. */
interface Envelope {
  envelopeId?: string; status?: string; emailSubject?: Text; emailBlurb?: Text; sender?: { email?: Text } | null; sentDateTime?: Text; statusChangedDateTime?: Text; lastModifiedDateTime?: Text; completedDateTime?: Text; voidedReason?: Text
  expireEnabled?: Text; expireDateTime?: Text; recipients?: JsonObject; envelopeDocuments?: Array<{ documentId?: string; name?: Text; type?: Text }>
}
type Tab = { tabLabel?: Text; value?: Text; selected?: Text; required?: Text; listItems?: Array<{ text?: Text; value?: Text }> | null }
interface Recipient { roleName?: Text; name?: Text; email?: Text; routingOrder?: Text; status?: Text; signedDateTime?: Text; deliveredDateTime?: Text; declinedReason?: Text; autoRespondedReason?: Text; tabs?: Record<string, Tab[] | null> | null }
interface Template { templateId?: string; name?: Text; description?: Text; emailSubject?: Text; emailBlurb?: Text; lastModified?: Text; recipients?: JsonObject; documents?: Array<{ name?: Text }> }

const MB = 1024 * 1024
/** As much as one file of a case can have. */
const MOST_LOADED = 50 * MB
/** More documents as Base64 do not fit into one request, which has at most 35 MB: https://developers.docusign.com/docs/esign-rest-api/esign101/rules-and-limits */
const MOST_SENT = 25 * MB
const DAY = 86_400_000
const USUAL_DAYS = 90
const PAGE = 100

const GUID = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/i
const isYes = (value: Json | undefined): boolean => String(value).toLowerCase() === 'true'
const textOf = (value: Json | undefined): string | null => (isText(value) ? value : null)
/** `2021-05-14T23:15:56.3570000Z` */
const timeOf = (value: Text): string | null => (isText(value ?? undefined) ? instant(value!.replace(/(\.\d{3})\d+/, '$1')) : null)

// ── What Docusign says ────────────────────────────────────────────────────────────────

const STATES: Readonly<Record<string, string>> = {
  created: 'draft', sent: 'sent', delivered: 'seen', correct: 'correcting', signed: 'completing', processing: 'completing', completed: 'completed', declined: 'declined', voided: 'voided',
  // words of an older version, for envelopes that are over
  timedout: 'voided', deleted: 'voided',
}
/** The kinds of people in an envelope, by the names of their lists. */
const DOES: Readonly<Record<string, string>> = { signers: 'signs', inPersonSigners: 'signs', witnesses: 'signs', notaries: 'signs', seals: 'signs', carbonCopies: 'gets_a_copy', certifiedDeliveries: 'has_to_read', participants: 'has_to_read', agents: 'helps', editors: 'helps', intermediaries: 'helps' }
const PEOPLE: Readonly<Record<string, string>> = { created: 'waits', sent: 'asked', faxpending: 'asked', delivered: 'seen', signed: 'done', completed: 'done', declined: 'declined', autoresponded: 'mail_came_back' }

const everybodyIn = (lists: JsonObject | undefined): Array<Recipient & { does: string }> =>
  Object.entries(DOES).flatMap(([list, does]) => (Array.isArray(lists?.[list]) ? (lists[list] as unknown as Recipient[]) : []).map((one) => ({ ...one, does }))).sort((a, b) => turnOf(a) - turnOf(b))
const turnOf = ({ routingOrder }: Recipient): number => Math.max(1, Math.trunc(Number(routingOrder)) || 1)

/** Null: it is in a state that nobody has described, or it is no envelope. */
function shown(one: Envelope): (JsonObject & { envelope: string; state: string }) | null {
  const state = STATES[String(one.status).toLowerCase()]
  if (!isText(one.envelopeId) || state === undefined) return null
  const declined = everybodyIn(one.recipients).find(({ declinedReason }) => isText(declinedReason ?? undefined))
  return {
    envelope: one.envelopeId, subject: one.emailSubject ?? '', state, senderMail: textOf(one.sender?.email ?? undefined), sentAt: timeOf(one.sentDateTime), changedAt: timeOf(one.statusChangedDateTime ?? one.lastModifiedDateTime), completedAt: timeOf(one.completedDateTime),
    reason: textOf(one.voidedReason ?? declined?.declinedReason ?? undefined),
  }
}
function envelopeShown(value: Json): JsonObject & { envelope: string; state: string } {
  const one = shown(value as unknown as Envelope)
  if (one === null) throw new TypeError('This is no envelope of Docusign.')
  return one
}

/** By its number, or by the address that the browser shows: https://apps.docusign.com/send/documents/details/… */
function numberIn(value: Json | undefined, name: 'envelope' | 'template'): string | null {
  const text = String(value ?? '').trim()
  if (new RegExp(`^\\{?${GUID.source}\\}?$`, 'i').test(text)) return GUID.exec(text)![0].toLowerCase()
  const [, path] = /^https:\/\/(?:[a-z0-9-]+\.)+docusign\.(?:com|net)(\/[^?#]*)/i.exec(text) ?? []
  return path !== undefined && /\/templates?\//i.test(path) === (name === 'template') ? (GUID.exec(path)?.[0].toLowerCase() ?? null) : null
}
function envelopeIn(value: Json | undefined): string {
  const number = numberIn(value, 'envelope')
  if (number === null) throw new BadInput(`"${startOf(String(value ?? ''), 100)}" is no number of an envelope. It looks like 93be49ab-1234-4321-abcd-f752070d71ec, and stands in the address that the browser shows for it.`)
  return number
}

// ── Finding ──────────────────────────────────────────────────────────────────────────

/** Page by page, until there are more than `most`. While somebody changes one, it can come on two pages. */
async function listed<One>(parts: Asks, path: string, name: string, query: Query, most: number, keyOf: (one: One) => string | undefined): Promise<One[]> {
  const found = new Map<string, One>()
  for (let start = 0; found.size <= most; ) {
    const answer = await got(parts, path, { query: { ...query, count: String(PAGE), start_position: String(start) } })
    if (typeof answer !== 'object' || answer === null || Array.isArray(answer) || !isText(answer.resultSetSize)) throw new TypeError('This is no list of Docusign.')
    // where nothing is found, the list itself is missing
    const all = (answer[name] ?? []) as unknown as One[]
    if (!Array.isArray(all)) throw new TypeError('This is no list of Docusign.')
    for (const one of all) if (isText(keyOf(one))) found.set(keyOf(one)!, one)
    start += all.length
    if (all.length === 0 || !isText(answer.nextUri)) break
  }
  return [...found.values()]
}
const envelopesWith = async (parts: Asks, query: Query, most: number): Promise<Array<NonNullable<ReturnType<typeof shown>>>> =>
  (await listed<Envelope>(parts, '/envelopes', 'envelopes', query, most, ({ envelopeId }) => envelopeId)).map(shown).filter((one) => one !== null)

const ASKED: Readonly<Record<string, string>> = { draft: 'created', open: 'sent,delivered,correct', completed: 'completed', declined: 'declined', voided: 'voided' }
const findEnvelopes: AppFunction = async (parts) => {
  const { input, limit, now } = parts
  const since = isText(input.since) ? timeIn(input.since, 'since') : now().getTime() - USUAL_DAYS * DAY
  const words = isText(input.words) ? squeezed(input.words) : undefined
  return { envelopes: await envelopesWith(parts, { from_date: instant(since), status: isText(input.state) ? ASKED[input.state] : undefined, search_text: words, order_by: 'last_modified', order: 'desc', include: 'recipients' }, limit) }
}

const finished: AppFunction = async (parts) => {
  const { input, run, limit } = parts
  const [since, until] = [timeIn(run.since, 'since'), timeIn(run.until, 'until')]
  const all = await envelopesWith(parts, { from_date: instant(since), from_to_status: 'changed', status: isText(input.state) ? input.state : 'completed,declined,voided', order_by: 'status_changed', order: 'desc', include: 'recipients' }, limit)
  return { envelopes: all.flatMap((one) => { const at = Date.parse(String(one.changedAt)); return at >= since && at < until ? [{ ...one, at: one.changedAt! }] : [] }) }
}

// ── Reading ──────────────────────────────────────────────────────────────────────────

const readEnvelope: AppFunction = async (parts) => {
  const value = await got(parts, '/envelopes/{envelope}', { values: { envelope: envelopeIn(parts.input.envelope) }, query: { include: 'recipients,documents' } })
  const { emailBlurb, expireEnabled, expireDateTime, recipients, envelopeDocuments } = value as unknown as Envelope
  const one = envelopeShown(value)
  if (!Array.isArray(envelopeDocuments)) throw new TypeError('Docusign does not say what lies in this envelope.')
  const isOpen = ['sent', 'seen', 'correcting'].includes(one.state)
  return {
    ...one, message: textOf(emailBlurb ?? undefined), expiresAt: isOpen && isYes(expireEnabled ?? undefined) ? timeOf(expireDateTime) : null,
    people: everybodyIn(recipients).map((person) => ({
      name: person.name ?? '', mail: textOf(person.email ?? undefined), does: person.does, turn: turnOf(person), state: PEOPLE[String(person.status).toLowerCase()] ?? 'waits',
      doneAt: ['signed', 'completed'].includes(String(person.status).toLowerCase()) ? timeOf(person.signedDateTime ?? person.deliveredDateTime) : null, reason: textOf(person.declinedReason ?? undefined),
    })),
    // the certificate stands among them, and is no document that somebody has put in
    documents: envelopeDocuments.filter(({ type, documentId }) => type !== 'summary' && documentId !== 'certificate').map(({ documentId = '', name }) => ({ document: documentId, name: name ?? '' })),
  }
}

const loadDocuments: AppFunction = async (parts) => {
  const { input, ask, keep, note } = parts
  const envelope = envelopeIn(input.envelope)
  const document = isText(input.document) ? input.document.trim() : 'combined'
  if (!/^(\d{1,10}|certificate|combined)$/.test(document)) throw new BadInput(`"${startOf(document, 20)}" is no number of a document. Look at the envelope: each of its documents has one, such as "1".`)
  if (input.withCertificate === true && document !== 'combined') throw new BadInput('The certificate comes only behind all documents. Leave "document" out, or load the certificate alone with "document": "certificate".')
  const one = envelopeShown(await got(parts, '/envelopes/{envelope}', { values: { envelope }, query: { include: 'recipients' } }))
  const { file } = await ask({ method: 'GET', path: '/envelopes/{envelope}/documents/{document}', ...(document === 'combined' && { query: { certificate: '${input.certificate}' } }) }, { envelope, document, certificate: String(input.withCertificate === true) }, { asFile: MOST_LOADED })
  if (new TextDecoder().decode(file!.bytes.subarray(0, 5)) !== '%PDF-') throw new TypeError('This is no PDF.')
  if (one.state !== 'completed') note(`Not everybody has signed: the state of this envelope is "${one.state}".`)
  return { ...one, content: keep({ name: file!.name ?? `${String(one.subject).replace(/[/\\:*?"<>|\u0000-\u001f]+/g, ' ').trim() || 'Documents'}.pdf`, type: 'application/pdf', bytes: file!.bytes }) }
}

// ── Templates ────────────────────────────────────────────────────────────────────────

const templatesWith = (parts: Asks, words: string | undefined, most: number): Promise<Template[]> => listed<Template>(parts, '/templates', 'envelopeTemplates', { search_text: words, order_by: 'name', order: 'asc' }, most, ({ templateId }) => templateId)
const templateShown = ({ templateId, name, description, emailSubject, lastModified }: Template): JsonObject => ({ template: templateId!, name: name ?? '', about: textOf(description ?? undefined), subject: textOf(emailSubject ?? undefined), changedAt: timeOf(lastModified) })

const findTemplates: AppFunction = async (parts) => ({ templates: (await templatesWith(parts, isText(parts.input.words) ? squeezed(parts.input.words) : undefined, parts.limit)).map(templateShown) })

/** The search takes at most 48 signs, and finds a name also in the middle of another one. */
const MOST_WORDS = 48
async function templateIn(parts: Asks, value: Json | undefined): Promise<Template> {
  let number = numberIn(value, 'template')
  if (number === null) {
    const name = String(value ?? '').trim()
    const all = (await templatesWith(parts, startOf(name, MOST_WORDS).trim(), MOST_CHOICES)).filter((one) => one.name?.trim().toLowerCase() === name.toLowerCase())
    if (all.length === 0) throw new BadInput(`There is no template "${startOf(name, 100)}" that this account may see.`)
    if (all.length > 1) throw new BadInput(`${all.length} templates are called "${startOf(name, 100)}". Name the right one by its number.`)
    number = all[0]!.templateId!
  }
  const found = (await got(parts, '/templates/{number}', { values: { number }, query: { include: 'tabs,documents' } })) as unknown as Template
  if (!isText(found?.templateId) || typeof found.recipients !== 'object') throw new TypeError('This is no template of Docusign.')
  return found
}

/** The fields that somebody can fill before it goes out, by the names of their lists. Signatures, dates of signing and radio buttons are for whoever signs. */
const KINDS: Readonly<Record<string, string>> = { textTabs: 'text', emailTabs: 'text', zipTabs: 'text', ssnTabs: 'text', numberTabs: 'number', numericalTabs: 'number', dateTabs: 'date', listTabs: 'choice', checkboxTabs: 'yes_no' }
interface Field { list: string; kind: string; label: string; role: string; tab: Tab }
const fieldsOf = (person: Recipient): Field[] => Object.entries(KINDS).flatMap(([list, kind]) => (person.tabs?.[list] ?? []).flatMap((tab) => (isText(tab.tabLabel ?? undefined) ? [{ list, kind, label: tab.tabLabel!, role: person.roleName ?? '', tab }] : [])))
const choicesOf = ({ listItems }: Tab): string[] => (listItems ?? []).map(({ text, value }) => text ?? value ?? '').filter((one) => one !== '')
/** The same name in several places of the documents is one field. */
const eachFieldOnce = (fields: readonly Field[]): Field[] => [...new Map(fields.map((one) => [JSON.stringify([one.role, one.label]), one])).values()]

const readTemplate: AppFunction = async (parts) => {
  const template = await templateIn(parts, parts.input.template)
  const people = everybodyIn(template.recipients)
  return {
    ...templateShown(template), message: textOf(template.emailBlurb ?? undefined),
    roles: people.map((one) => ({ role: one.roleName ?? '', does: one.does, turn: turnOf(one), name: textOf(one.name ?? undefined), mail: textOf(one.email ?? undefined) })),
    fields: eachFieldOnce(people.flatMap(fieldsOf)).map(({ label, role, kind, tab }) => ({ field: label, role, kind, isNeeded: isYes(tab.required ?? undefined), value: kind === 'yes_no' ? String(isYes(tab.selected ?? undefined)) : textOf(tab.value ?? undefined), choices: choicesOf(tab) })),
    documents: (template.documents ?? []).map(({ name }) => name ?? ''),
  }
}

// ── Sending ──────────────────────────────────────────────────────────────────────────

interface Person { name: string; mail: string; turn: number; signsAt: string | null; role: string }
function peopleIn(value: Json | undefined): Person[] {
  return (Array.isArray(value) ? (value as JsonObject[]) : []).map((one) => {
    const [name, mail] = [squeezed(String(one.name ?? '')), String(one.mail ?? '').trim()]
    if (name === '') throw new BadInput('Everybody needs a name. It stands in the mail and in the certificate.')
    if (!isAddress(mail)) throw new BadInput(`"${startOf(mail, 100)}" is no mail address.`)
    return { name, mail, turn: typeof one.turn === 'number' ? one.turn : 1, signsAt: isText(one.signsAt) ? one.signsAt.trim() : null, role: squeezed(String(one.role ?? '')) }
  })
}
function twice(all: readonly string[]): string | undefined {
  const seen = new Set<string>()
  return all.find((one) => seen.size === seen.add(one.toLowerCase()).size)
}

async function documentsFor(parts: Pick<FunctionParts, 'input' | 'file'>): Promise<JsonObject[]> {
  const files = textsIn(parts.input.files).map((id) => parts.file(id))
  const size = files.reduce((sum, file) => sum + file.size, 0)
  if (size > MOST_SENT) throw new BadInput(`These documents have ${Math.ceil(size / 100_000) / 10} MB together, and an envelope takes at most 25 MB from here.`)
  const documents: JsonObject[] = []
  for (const [index, file] of files.entries()) {
    const ending = /\.([a-z0-9]{1,10})$/i.exec(file.name)?.[1]?.toLowerCase() ?? (file.type === 'application/pdf' ? 'pdf' : undefined)
    if (ending === undefined) throw new BadInput(`Docusign has to know what kind of document "${file.name}" is. Its name needs an ending, such as .pdf or .docx.`)
    if (file.size === 0) throw new BadInput(`"${file.name}" is empty.`)
    documents.push({ documentId: String(index + 1), order: String(index + 1), name: file.name, fileExtension: ending, documentBase64: base64Of(await wholeOf(file, MOST_SENT)) })
  }
  return documents
}

/** Yes and no and numbers are texts there. */
function timesFor({ expiresAfterDays: expires, remindAfterDays: reminds }: JsonObject): JsonObject {
  if (typeof expires !== 'number' && typeof reminds !== 'number') return {}
  return {
    notification: {
      useAccountDefaults: 'false',
      ...(typeof reminds === 'number' && { reminders: { reminderEnabled: 'true', reminderDelay: String(reminds), reminderFrequency: String(reminds) } }),
      ...(typeof expires === 'number' && { expirations: { expireEnabled: 'true', expireAfter: String(expires), expireWarn: '0' } }),
    },
  }
}

interface Found { envelope: string; state: string }
/** What came of the tries before this one. In which of the two lists Docusign gives it is not written down, so both count. */
async function ofThisCall(parts: FunctionParts): Promise<Found[]> {
  const answer = (await got(parts, '/envelopes', { query: { transaction_ids: parts.run.uuid!, count: String(PAGE) } })) as unknown as { resultSetSize?: string; envelopes?: Envelope[]; envelopeTransactionStatuses?: Envelope[] } | null
  if (!isText(answer?.resultSetSize) && !Array.isArray(answer?.envelopeTransactionStatuses)) throw new TypeError('This is no list of Docusign.')
  const gone = textsIn(parts.known?.gone)
  const all = [...(answer!.envelopes ?? []), ...(answer!.envelopeTransactionStatuses ?? [])].flatMap(({ envelopeId, status }) => (isText(envelopeId) && !gone.includes(envelopeId) ? [[envelopeId, STATES[String(status).toLowerCase()] ?? 'sent'] as const] : []))
  return [...new Map(all)].map(([envelope, state]) => ({ envelope, state }))
}
/** Drafts that nobody has got. They are written down first, because the bin can still show them. */
async function thrownAway(parts: FunctionParts, all: readonly Found[]): Promise<void> {
  const drafts = all.filter(({ state }) => state === 'draft').map(({ envelope }) => envelope)
  if (drafts.length === 0) return
  await parts.writeDown({ begun: true, gone: [...textsIn(parts.known?.gone), ...drafts] })
  await sent(parts, 'PUT', '/folders/recyclebin', { body: { envelopeIds: drafts }, how: { prepares: true, mayRepeat: true } })
}

/** Null: it is not there any more. */
async function stateOf({ ask }: Asks, envelope: string): Promise<string | null> {
  const { status, value } = await ask({ method: 'GET', path: '/envelopes/{envelope}' }, { envelope }, { takes: [404] })
  return status === 404 ? null : envelopeShown(value!).state
}

async function drafted(parts: FunctionParts, body: JsonObject): Promise<string> {
  try {
    const { value } = await sent(parts, 'POST', '/envelopes', { body: { ...body, status: 'created', transactionId: parts.run.uuid! }, how: { prepares: true } })
    const { envelopeId } = value as unknown as Envelope
    if (!isText(envelopeId)) throw new TypeError('This is no envelope of Docusign.')
    return envelopeId
  } catch (error) {
    // perhaps only the answer was lost, and the next try can be another call that does not know of this draft
    if (refusalIn(error) === null) await ofThisCall(parts).then((all) => thrownAway(parts, all)).catch(() => undefined)
    throw error
  }
}

/** Soon it can be taken, as it is. */
const LATER = new Set(['too_many_calls', 'sign_in_needed'])
/** Makes the envelope and sends it, both once, however often the call runs. */
async function sentOnce(parts: FunctionParts, bodyFor: () => Promise<JsonObject>): Promise<Json> {
  const { known, writeDown, note } = parts
  let [envelope, isNew] = [isText(known?.envelope) ? known.envelope : null, false]
  if (envelope === null && known !== null) {
    const all = await ofThisCall(parts)
    // one that is on its way counts before a draft
    envelope = (all.find(({ state }) => state !== 'draft') ?? all[0])?.envelope ?? null
  }
  if (envelope === null) {
    const body = await bodyFor()
    if (known === null) await writeDown({ begun: true })
    envelope = await drafted(parts, body)
    isNew = true
  }
  if (known?.envelope !== envelope) await writeDown({ ...known, begun: true, envelope })
  if (!isNew) {
    const state = await stateOf(parts, envelope)
    if (state === null) note('This envelope is gone: the try before this one has sent it and somebody has deleted it, or its draft was deleted. Look among the sent envelopes.')
    if (state !== 'draft') return { envelope }
  }
  try {
    await sent(parts, 'PUT', '/envelopes/{envelope}', { values: { envelope }, body: { status: 'sent' } })
  } catch (error) {
    const code = refusalIn(error)
    if (code === null || LATER.has(code)) throw error
    if (isNew) await thrownAway(parts, [{ envelope, state: 'draft' }]).catch(() => undefined)
    // the sending of the try before this one can have come between the look and this
    else if (![null, 'draft'].includes(await stateOf(parts, envelope))) return { envelope }
    throw error
  }
  return { envelope }
}

const sendForSigning: AppFunction = (parts) =>
  sentOnce(parts, async () => {
    const { input } = parts
    const [signers, copies] = [peopleIn(input.signers), peopleIn(input.copies)]
    if (signers.length === 0) throw new BadInput('Say who signs.')
    const double = twice(signers.map(({ name, mail }) => `${name} <${mail}>`)) ?? twice(copies.map(({ name, mail }) => `${name} <${mail}>`))
    if (double !== undefined) throw new BadInput(`${double} stands there twice.`)
    if (!isText(input.subject)) throw new BadInput('The mail needs a subject.')
    const documents = await documentsFor(parts)
    const after = Math.max(...signers.map(({ turn }) => turn)) + 1
    return {
      emailSubject: squeezed(input.subject), ...(isText(input.message) && { emailBlurb: input.message }), documents,
      recipients: {
        signers: signers.map(({ name, mail, turn, signsAt }, index) => ({
          recipientId: String(index + 1), routingOrder: String(turn), name, email: mail,
          ...(signsAt !== null && { tabs: { signHereTabs: [{ anchorString: signsAt, anchorUnits: 'pixels', anchorXOffset: '0', anchorYOffset: '0', anchorIgnoreIfNotPresent: 'false' }] } }),
        })),
        ...(copies.length > 0 && { carbonCopies: copies.map(({ name, mail }, index) => ({ recipientId: String(signers.length + index + 1), routingOrder: String(after), name, email: mail })) }),
      },
      ...timesFor(input),
    }
  })

const listOf = (names: readonly string[]): string => (names.length === 0 ? 'none' : [...new Set(names)].slice(0, 30).map((one) => `"${one}"`).join(', '))
const isSame = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase()

/** One value as the tab of its kind takes it. */
function tabWith({ kind, label, tab }: Field, value: string): JsonObject {
  if (kind === 'yes_no') {
    if (!/^(true|false|yes|no)$/i.test(value.trim())) throw new BadInput(`"${label}" is a box to tick, so its value is "true" or "false".`)
    return { tabLabel: label, selected: String(/^(true|yes)$/i.test(value.trim())) }
  }
  if (kind !== 'choice') return { tabLabel: label, value }
  const item = (tab.listItems ?? []).find((one) => isSame(one.text ?? '', value) || isSame(one.value ?? '', value))
  if (!item) throw new BadInput(`"${label}" does not have "${startOf(value, 100)}" to choose. It has ${listOf(choicesOf(tab))}.`)
  return { tabLabel: label, value: item.value ?? item.text ?? '' }
}

/** Docusign would send a template also when something in it stayed open. So what does not fit is said before anything is made. */
function rolesFor(template: Template, input: JsonObject): JsonObject[] {
  const all = everybodyIn(template.recipients)
  const people = peopleIn(input.people)
  const roles = all.map(({ roleName }) => roleName ?? '').filter((one) => one !== '')
  const unknown = people.find(({ role }) => !roles.some((one) => isSame(one, role)))
  if (unknown) throw new BadInput(`The template has no role "${unknown.role}". It has ${listOf(roles)}.`)
  const double = twice(people.map(({ role }) => role))
  if (double !== undefined) throw new BadInput(`The role "${double}" can have one person, and two are named.`)
  const values = (Array.isArray(input.fields) ? (input.fields as JsonObject[]) : []).map(({ field, value, role }) => ({ field: String(field ?? ''), value: String(value ?? ''), role: textOf(role) }))
  const fields = all.flatMap(fieldsOf)
  for (const { field, role } of values) {
    if (!fields.some((one) => isSame(one.label, field) && (role === null || isSame(one.role, role)))) throw new BadInput(`The template has no field "${startOf(field, 100)}"${role === null ? '' : ` of the role "${role}"`}. It has ${listOf(fields.map(({ label }) => label))}.`)
  }
  const same = twice(values.map(({ field, role }) => JSON.stringify([field.trim(), role?.trim() ?? ''])))
  if (same !== undefined) throw new BadInput(`The field "${(JSON.parse(same) as string[])[0]}" has two values.`)
  return all.flatMap((one): JsonObject[] => {
    const person = people.find(({ role }) => isSame(role, one.roleName ?? ''))
    const [name, email] = person ? [person.name, person.mail] : [one.name ?? '', one.email ?? '']
    if (name === '' || email === '') throw new BadInput(`Nobody has the role "${one.roleName ?? ''}" of the template. Say who it is.`)
    const tabs: Record<string, JsonObject[]> = {}
    for (const field of fieldsOf(one)) {
      // the value for this role counts before the one for all
      const value = values.find(({ field: label, role }) => role !== null && isSame(label, field.label) && isSame(role, field.role)) ?? values.find(({ field: label, role }) => role === null && isSame(label, field.label))
      if (value && !tabs[field.list]?.some(({ tabLabel }) => tabLabel === field.label)) (tabs[field.list] ??= []).push(tabWith(field, value.value))
    }
    const hasValues = Object.keys(tabs).length > 0
    if (hasValues && !isText(one.roleName ?? undefined)) throw new BadInput(`${name} has no role in the template, so nobody can fill a field of theirs from here.`)
    return person || hasValues ? [{ roleName: one.roleName!, name, email, ...(hasValues && { tabs }) }] : []
  })
}

const sendTemplate: AppFunction = (parts) =>
  sentOnce(parts, async () => {
    const { input } = parts
    const template = await templateIn(parts, input.template)
    const templateRoles = rolesFor(template, input)
    if (!isText(input.subject) && !isText(template.emailSubject ?? undefined)) throw new BadInput('The template has no subject for the mail. Say one in "subject".')
    return { templateId: template.templateId!, templateRoles, ...(isText(input.subject) && { emailSubject: squeezed(input.subject) }), ...(isText(input.message) && { emailBlurb: input.message }), ...timesFor(input) }
  })

// ── Taking back ──────────────────────────────────────────────────────────────────────

const TOO_LATE: Readonly<Record<string, string>> = {
  completed: 'All have signed this envelope, so it can no longer be voided.', completing: 'All have signed this envelope, so it can no longer be voided.', declined: 'Somebody has declined this envelope, so it is over already.',
  voided: 'This envelope was voided before.', draft: 'This envelope is a draft, and nobody has got it. A person can delete it at Docusign.',
}
const voidEnvelope: AppFunction = async (parts) => {
  const { input, known, writeDown } = parts
  const envelope = envelopeIn(input.envelope)
  const { state } = envelopeShown(await got(parts, '/envelopes/{envelope}', { values: { envelope } }))
  if (state === 'voided' && known !== null) return { envelope }
  if (TOO_LATE[state] !== undefined) throw new BadInput(TOO_LATE[state]!)
  if (known === null) await writeDown({ begun: true })
  // it can be over since the look, and it says the same when the question before this one has voided it
  const body = { status: 'voided', voidedReason: isText(input.reason) ? squeezed(input.reason) : 'The sender has taken it back.' }
  const { status } = await sent(parts, 'PUT', '/envelopes/{envelope}', { values: { envelope }, body, how: { takes: [400], only: ['ENVELOPE_CANNOT_VOID_INVALID_STATE'], mayRepeat: true } })
  if (status === 400) {
    const now = await stateOf(parts, envelope)
    if (now !== 'voided') throw new BadInput(TOO_LATE[now ?? ''] ?? 'Docusign cannot void this envelope now. Perhaps somebody is correcting it.')
  }
  return { envelope }
}

/** So many envelopes in one question, because all their numbers stand in its address. */
const ENVELOPES_AT_ONCE = 40
/**
 * The mail to one of its people came back. It stands at this person, and the envelope itself goes on waiting: https://developers.docusign.com/docs/esign-rest-api/reference/envelopes/envelopes/liststatuschanges/
 * Nobody waits for one that is voided or declined. Docusign does not say when the mail came back, so it is the time at which we have seen it.
 */
const cameBack: CameBack = async (parts) => {
  const ours = new Map(parts.sent.flatMap((one) => { const id = (one.output as JsonObject | null)?.envelope; return isText(id) ? [[id.toLowerCase(), one] as const] : [] }))
  const ids = [...ours.keys()]
  const found = new Map<string, CameBackThere>()
  for (let from = 0; from < ids.length; from += ENVELOPES_AT_ONCE) {
    const some = ids.slice(from, from + ENVELOPES_AT_ONCE)
    for (const { envelopeId = '', status, recipients } of await listed<Envelope>(parts, '/envelopes', 'envelopes', { envelope_ids: some.join(','), include: 'recipients' }, some.length, (one) => one.envelopeId)) {
      const one = ours.get(envelopeId.toLowerCase())
      const those = everybodyIn(recipients).filter((person) => PEOPLE[String(person.status).toLowerCase()] === 'mail_came_back')
      if (one === undefined || those.length === 0 || ['voided', 'declined'].includes(STATES[String(status).toLowerCase()] ?? '')) continue
      const said = startOf((textOf(those[0]!.autoRespondedReason ?? undefined) ?? '').replace(/\s+/g, ' ').trim(), 500)
      found.set(one.attempt, { attempt: one.attempt, at: parts.now().toISOString(), isLate: false, why: whyOf(/\b5\.\d{1,3}\.\d{1,3}\b/.exec(said)?.[0] ?? '', said), who: [...new Set(those.flatMap(({ email }) => (isAddress(email ?? '') ? [email!] : [])))], said })
    }
  }
  return parts.sent.flatMap(({ attempt }) => found.get(attempt) ?? [])
}
export const CAME_BACK: Readonly<Record<string, CameBack>> = { 'came-back': cameBack }

export const RUN: Readonly<Record<string, AppFunction>> = {
  'find-envelopes': findEnvelopes, 'read-envelope': readEnvelope, 'load-documents': loadDocuments, 'send-for-signing': sendForSigning, 'find-templates': findTemplates, 'read-template': readTemplate, 'send-template': sendTemplate, 'void-envelope': voidEnvelope,
  'envelopes-finished': finished,
}
export const CHOICES: ChoicesOf = {
  template: async (parts) => nameOrNumber((await templatesWith(parts, undefined, MOST_CHOICES)).map(({ templateId, name, description }) => ({ id: templateId!, name: name ?? '', about: description ?? null }))),
}

/**
 * A made-up Docusign (CNX-9, #2017): envelopes with their documents and people, templates, signed documents and events of one account, over
 * version 2.1 of the eSignature REST API.
 *
 * What goes wrong with a signature goes wrong here too. **An envelope is made as often as it is asked for**: a `transactionId` only helps to find it
 * again, and nobody is refused because of it. Whoever gets a mail got it for good, so the state counts each one. An envelope that everybody has signed
 * can no longer be voided, and moving one that is on its way to the bin voids it.
 *
 * Sources: `guide` at the end of this file. Where a document leaves something open, the code says `Not documented` and takes the stricter way.
 */
import { createHmac, createPublicKey, generateKeyPairSync, type KeyObject } from 'node:crypto'
import { appAddress, BadCommand, bearerOf, formOf, isRecord, jsonOf, onlyFields, partsOf, PEOPLE, personOf, textIn, uuidOf, type Answer, type AppCall, type AppService, type Around, type Input, type Person } from './core.ts'
import { DeskSignIn, deskToken, maybeText, sizeOf } from './desk.ts'
import { readJwt, signedBy } from './oauth.ts'
import { refusedAt } from './undelivered.ts'

const SIGN_IN = 'account-d.docusign.com'
const API = 'demo.docusign.net'
export const DEV_DOCUSIGN = {
  signIn: SIGN_IN, host: API, account: uuidOf('docusign/account/acme'), clientId: uuidOf('docusign/integration-key'), clientSecret: 'made-up-docusign-secret-key', hmacKey: 'made-up-docusign-connect-key',
} as const
export const docusignToken = (person: string): string => deskToken('docusign', person)
/** The "User ID" on the page "Apps and Keys". */
export const docusignUser = (person: string): string => uuidOf(`docusign/user/${person}`)

const DOCS = 'https://developers.docusign.com'
const REFERENCE = `${DOCS}/docs/esign-rest-api/reference`
const E101 = `${DOCS}/docs/esign-rest-api/esign101`
const TROUBLE = `${E101}/error-codes/troubleshooting-common-errors`
const LIMITS = 'https://community.docusign.com/developer-tools-175/updated-api-error-messages-and-http-status-codes-26920'
const JWT_GRANT = 'urn:ietf:params:oauth:grant-type:jwt-bearer'
const SCOPES = ['signature', 'extended', 'impersonation', 'openid'] as const
const MB = 1024 * 1024
const DAY = 86_400_000
/** "valid in the Docusign system for 7 days" */
const TRANSACTIONS_KEPT = 7 * DAY
const [MOST_BODY, MOST_ALL, MOST_PEOPLE, MOST_DOCUMENTS] = [35_651_584, 200 * MB, 100, 130]
/** In the developer environment. */
const BURST = { times: 200, seconds: 30 }

const STATES = ['created', 'sent', 'delivered', 'signed', 'completed', 'declined', 'voided', 'deleted', 'timedout', 'processing', 'correct', 'template'] as const
type State = 'created' | 'sent' | 'delivered' | 'completed' | 'declined' | 'voided' | 'correct'
const KINDS = ['signers', 'carbonCopies', 'certifiedDeliveries', 'inPersonSigners', 'agents', 'editors', 'intermediaries', 'witnesses'] as const
type Kind = (typeof KINDS)[number]
type Tabs = Record<string, Array<Record<string, any>>>

interface Paper { id: string; name: string; type: string; bytes: Uint8Array; order: number }
interface Recipient {
  id: string; kind: Kind; name: string; email: string; order: number; role: string | null; note: string | null; tabs: Tabs
  status: 'created' | 'sent' | 'delivered' | 'completed' | 'declined' | 'autoresponded'; sentAt: number | null; seenAt: number | null; doneAt: number | null; declinedAt: number | null; reason: string | null
}
interface Envelope {
  id: string; transaction: string | null; state: State; subject: string; text: string; by: Person; papers: Paper[]; people: Recipient[]; notification: Record<string, any>; template: string | null; isDeleted: boolean; lockedBy: Person | null
  createdAt: number; changedAt: number; sentAt: number | null; seenAt: number | null; doneAt: number | null; declinedAt: number | null; voidedAt: number | null; voidReason: string | null
}
interface Template { id: string; name: string; description: string; by: Person; isShared: boolean; subject: string; text: string; papers: Paper[]; people: Recipient[]; changedAt: number }

/** `{ "errorCode": "ENVELOPE_DOES_NOT_EXIST", "message": "…" }` */
class No extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message)
  }
}
const parameter = (what: string) => new No(400, 'INVALID_REQUEST_PARAMETER', `The request contained at least one invalid parameter. ${what}`)
/** `2021-05-14T23:15:56.3570000Z` */
const iso = (at: number): string => new Date(at).toISOString().replace('Z', '0000Z')
const isGuid = (text: string): boolean => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(text)
const isMail = (text: string): boolean => /^[^\s@,;<>]{1,64}@[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(text) && text.length <= 100
/** The API writes and reads yes and no as texts. */
const isYes = (value: unknown): boolean => value === true || String(value).toLowerCase() === 'true'
/** What a text file or a PDF that is not packed says. A PDF of a western language is no UTF-8. */
const saidIn = (bytes: Uint8Array): string => `${Buffer.from(bytes).toString('utf8')}\n${Buffer.from(bytes).toString('latin1')}`.toLowerCase()

/** A PDF with one page and these lines, that a program can open. */
export function pdfWith(lines: readonly string[]): Buffer {
  const text = lines.map((line, i) => `${i === 0 ? '' : '0 -16 Td '}(${line.replace(/[\\()]/g, '\\$&')}) Tj`).join('\n')
  const stream = `BT /F1 11 Tf 50 780 Td ${text} ET`
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >> >> >> >>',
    `<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`,
  ]
  let out = '%PDF-1.4\n'
  const at: number[] = []
  objects.forEach((one, i) => {
    at.push(Buffer.byteLength(out, 'latin1'))
    out += `${i + 1} 0 obj\n${one}\nendobj\n`
  })
  const begin = Buffer.byteLength(out, 'latin1')
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map((one) => `${String(one).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${begin}\n%%EOF\n`
  return Buffer.from(out, 'latin1')
}
export const docusignSignature = (key: string, body: string): string => createHmac('sha256', key).update(body).digest('base64')

export function createDocusign(around: Around): AppService {
  const { now, limits, at: here } = around
  const signIn = new DeskSignIn(now, { system: 'docusign', title: 'Docusign', clientId: DEV_DOCUSIGN.clientId, clientSecret: DEV_DOCUSIGN.clientSecret, scopes: SCOPES, between: ' ', lasts: 28_800, replacesRefresh: true, itself: null })
  let envelopes: Envelope[] = []
  let templates: Template[] = []
  let mails: Array<{ to: string; about: string; envelope: string; at: string }> = []
  /** Which users of the account may do what. Grace works in another account, and Victor only reads. */
  let users: Person[] = []
  let [readers, administrators]: [Person[], Person[]] = [[], []]
  /** Who has agreed that the program works in their name while they are not there ("impersonation"). */
  let agreed = new Set<string>()
  let keys: KeyObject[] = []
  let settings = { free_place: true, credits: 1_000, drafts: 1_000, transactions: 'envelopes' as 'envelopes' | 'statuses' }
  let hook = { url: '', key: DEV_DOCUSIGN.hmacKey as string }
  let count = 0

  const time = (): number => now().getTime()
  const nextId = (): string => uuidOf(`docusign/made/${++count}`)

  // ── What is there ─────────────────────────────────────────────────────────────────────────

  const recipient = (kind: Kind, id: string, name: string, email: string, more: Partial<Recipient> = {}): Recipient => ({ id, kind, name, email, order: 1, role: null, note: null, tabs: {}, status: 'created', sentAt: null, seenAt: null, doneAt: null, declinedAt: null, reason: null, ...more })
  const paper = (id: string, name: string, lines: readonly string[]): Paper => ({ id, name, type: 'pdf', bytes: pdfWith(lines), order: Number(id) })
  function newEnvelope(by: Person, more: Partial<Envelope>): Envelope {
    const made: Envelope = {
      id: nextId(), transaction: null, state: 'created', subject: '', text: '', by, papers: [], people: [], notification: { useAccountDefaults: 'false', reminders: { reminderEnabled: 'false', reminderDelay: '0', reminderFrequency: '0' }, expirations: { expireEnabled: 'true', expireAfter: '120', expireWarn: '0' } },
      template: null, isDeleted: false, lockedBy: null, createdAt: time(), changedAt: time(), sentAt: null, seenAt: null, doneAt: null, declinedAt: null, voidedAt: null, voidReason: null, ...more,
    }
    envelopes.push(made)
    return made
  }
  /** What happened some days ago, without a mail and without an event. */
  function seed(by: Person, subject: string, people: Recipient[], state: State, daysAgo: number, reason: string | null = null): Envelope {
    const at = time() - daysAgo * DAY
    const isOver = state === 'completed' || state === 'declined' || state === 'voided'
    const ends = isOver ? at + 3_600_000 : null
    for (const one of people) Object.assign(one, { status: state === 'created' ? 'created' : state === 'completed' || one.kind === 'carbonCopies' ? 'completed' : state === 'declined' ? 'declined' : state === 'delivered' ? 'delivered' : 'sent', sentAt: state === 'created' ? null : at, seenAt: state === 'sent' || state === 'created' ? null : at + 60_000, doneAt: state === 'completed' ? ends : null, ...(state === 'declined' && { declinedAt: ends, reason }) })
    return newEnvelope(by, {
      state, subject, text: 'Please sign.', people, papers: [paper('1', `${subject}.pdf`, [subject, 'Signature:'])], createdAt: at, changedAt: ends ?? at, sentAt: state === 'created' ? null : at, seenAt: state === 'sent' || state === 'created' ? null : at + 60_000,
      doneAt: state === 'completed' ? ends : null, declinedAt: state === 'declined' ? ends : null, voidedAt: state === 'voided' ? ends : null, voidReason: state === 'voided' ? reason : null,
    })
  }
  function reset(): void {
    signIn.reset()
    ;[envelopes, templates, mails, keys, count] = [[], [], [], [], 0]
    const [olivia, adam, eddie, mia, victor] = ['olivia', 'adam', 'eddie', 'mia', 'victor'].map(personOf) as [Person, Person, Person, Person, Person]
    users = [olivia, adam, eddie, mia, victor]
    readers = [victor]
    administrators = [adam]
    agreed = new Set([mia.key, adam.key, olivia.key, victor.key])
    settings = { free_place: true, credits: 1_000, drafts: 1_000, transactions: 'envelopes' }
    hook = { url: '', key: DEV_DOCUSIGN.hmacKey }
    const kim = (order = 1) => recipient('signers', '1', 'Kim Kunde', 'kim@kunde.test', { order })
    seed(mia, 'Framework contract 2026', [kim(), recipient('signers', '2', olivia.name, olivia.email, { order: 2 }), recipient('carbonCopies', '3', eddie.name, eddie.email, { order: 3 })], 'completed', 40)
    seed(mia, 'Service contract 4711', [kim(), recipient('carbonCopies', '2', eddie.name, eddie.email, { order: 2 })], 'delivered', 3)
    seed(mia, 'NDA Northwind', [recipient('signers', '1', 'Otto Outside', 'otto@northwind.test')], 'declined', 6, 'Paragraph 4 has to go.')
    seed(mia, 'Offer 4700', [recipient('signers', '1', "Una O'Neill", "una.o'neill@oneill.test")], 'voided', 12, 'Wrong price')
    seed(mia, 'Lease of the warehouse', [kim()], 'created', 1)
    // Mia is not in this one, so she never sees it
    seed(olivia, 'Contract of the management', [recipient('signers', '1', grace().name, grace().email)], 'sent', 2)
    const role = (kind: Kind, id: string, name: string, order: number, tabs: Tabs = {}, person: Partial<Recipient> = {}) => recipient(kind, id, '', '', { role: name, order, tabs, ...person })
    const label = (tabLabel: string, more: Record<string, unknown> = {}) => ({ tabLabel, value: '', documentId: '1', pageNumber: '1', xPosition: '100', yPosition: '200', locked: 'false', required: 'true', tabId: uuidOf(`docusign/tab/${tabLabel}`), ...more })
    const sign = (id: string) => ({ signHereTabs: [{ name: 'SignHere', tabLabel: 'Sign Here', documentId: '1', recipientId: id, pageNumber: '1', xPosition: '100', yPosition: '600' }] })
    templates = [
      {
        id: uuidOf('docusign/template/service'), name: 'Service contract', description: 'With a customer', by: olivia, isShared: true, subject: 'Your service contract', text: 'Please sign the contract.', papers: [paper('1', 'Service contract.pdf', ['Service contract', 'Signature:'])], changedAt: time() - 30 * DAY,
        people: [
          role('signers', '1', 'Customer', 1, { ...sign('1'), textTabs: [label('Company'), label('Address', { required: 'false' })], numberTabs: [label('Monthly price')], listTabs: [label('Term', { listItems: [{ text: '12 months', value: '12' }, { text: '24 months', value: '24' }] })], checkboxTabs: [{ ...label('Weekend service'), selected: 'false' }], dateSignedTabs: [label('Date signed')] }),
          role('signers', '2', 'Sales', 2, sign('2'), { name: olivia.name, email: olivia.email }),
          role('carbonCopies', '3', 'Accounting', 3),
        ],
      },
      { id: uuidOf('docusign/template/nda'), name: 'NDA', description: '', by: mia, isShared: false, subject: '', text: '', papers: [paper('1', 'NDA.pdf', ['Non-disclosure agreement'])], changedAt: time() - 3 * DAY, people: [role('signers', '1', 'Partner', 1, sign('1'))] },
      { id: uuidOf('docusign/template/board'), name: 'Board resolution', description: '', by: olivia, isShared: false, subject: 'Resolution', text: '', papers: [paper('1', 'Resolution.pdf', ['Resolution'])], changedAt: time() - 9 * DAY, people: [role('signers', '1', 'Member', 1, sign('1'))] },
    ]
  }
  const grace = (): Person => personOf('grace')

  // ── What happens ──────────────────────────────────────────────────────────────────────────

  /** Without a summary of the envelope, as "By default" has it. "retries … Five minutes later, 10, 20, 40 minutes later". */
  function tell(event: string, envelope: Envelope): void {
    if (hook.url === '') return
    const { url, key } = hook
    const body = JSON.stringify({ event, apiVersion: 'v2.1', uri: `/restapi/v2.1/accounts/${DEV_DOCUSIGN.account}/envelopes/${envelope.id}`, retryCount: 0, configurationId: 10242474, generatedDateTime: iso(time()), data: { accountId: DEV_DOCUSIGN.account, userId: docusignUser(envelope.by.key), envelopeId: envelope.id } })
    void around.send({
      service: 'docusign', kind: event, url, body, timeoutMs: 5_000, again: [5, 10, 20, 40].map((minutes) => minutes * 60_000),
      headers: (signed) => ({ 'content-type': 'application/json; charset=utf-8', 'x-authorization-digest': 'HMACSHA256', 'x-docusign-accountid': DEV_DOCUSIGN.account, 'x-docusign-signature-1': docusignSignature(signed === 'wrong' ? 'another key' : key, body) }),
    }).catch(() => {})
  }
  function becomes(envelope: Envelope, state: State, more: Partial<Envelope> = {}): void {
    Object.assign(envelope, { state, changedAt: time(), ...more })
    tell(`envelope-${state}`, envelope)
  }
  /** Those whose turn it is get their mail. Who only gets a copy is done with it. */
  function goesOn(envelope: Envelope): void {
    for (;;) {
      const open = envelope.people.filter(({ status }) => status !== 'completed')
      if (open.length === 0) return becomes(envelope, 'completed', { doneAt: time() })
      const turn = Math.min(...open.map(({ order }) => order))
      const next = open.filter(({ order, status }) => order === turn && status === 'created')
      for (const one of next) {
        mails.push({ to: one.email, about: envelope.subject, envelope: envelope.id, at: iso(time()) })
        Object.assign(one, { sentAt: time(), status: one.kind === 'carbonCopies' ? 'completed' : 'sent', ...(one.kind === 'carbonCopies' && { doneAt: time() }) })
        // the mail comes back, and the envelope goes on waiting for this person
        const reason = refusedAt(one.email)
        if (reason !== null && one.kind !== 'carbonCopies') Object.assign(one, { status: 'autoresponded', reason })
      }
      if (open.some(({ order, kind }) => order === turn && kind !== 'carbonCopies')) return
    }
  }
  function send(envelope: Envelope): void {
    const { people, papers, subject } = envelope
    if (papers.length === 0 || people.length === 0 || subject.trim() === '') throw new No(400, 'ENVELOPE_IS_INCOMPLETE', 'The Envelope is not Complete. A Complete Envelope Requires Documents, Recipients, Tabs, and a Subject Line.')
    for (const one of people) peopleHold(one)
    if (!settings.free_place && people.some(({ kind, tabs }) => kind === 'signers' && (tabs.signHereTabs ?? []).length === 0)) throw new No(400, 'ONESIGNALLSIGN_NOT_SATISFIED', 'Freeform signing is not allowed for your account because it conflicts with other settings, please place signing tabs for each signer.')
    if (settings.credits < 1) throw new No(400, 'ENVELOPE_ALLOWANCE_EXCEEDED', 'This account is out of credits. Ask your administrator to add more.')
    settings.credits--
    becomes(envelope, 'sent', { sentAt: time() })
    goesOn(envelope)
  }
  const isOnItsWay = ({ state }: Envelope): boolean => state === 'sent' || state === 'delivered' || state === 'correct'

  // ── What a request may say ────────────────────────────────────────────────────────────────

  /** The API leaves out what it does not know. A made-up one says it, so a spelling mistake does not hide. */
  function known(row: Record<string, unknown>, what: string, ...names: string[]): void {
    const wrong = Object.keys(row).find((name) => !names.includes(name))
    if (wrong !== undefined) throw parameter(`Unknown property '${wrong}' in ${what}.`)
  }
  const wordsIn = (row: Record<string, unknown>, name: string, most: number): string => {
    const value = row[name]
    if (value === undefined || value === null) return ''
    if (typeof value !== 'string' || value.length > most) throw parameter(`Invalid value specified for ${name}.`)
    return value
  }
  const wholeIn = (row: Record<string, unknown>, name: string, usual: number): number => {
    const value = row[name] ?? String(usual)
    if (!/^\d{1,4}$/.test(String(value))) throw parameter(`Invalid value specified for ${name}.`)
    return Number(value)
  }
  const listIn = (row: Record<string, unknown>, name: string): Array<Record<string, any>> => {
    const value = row[name] ?? []
    if (!Array.isArray(value) || !value.every(isRecord)) throw parameter(`Invalid value specified for ${name}.`)
    return value
  }
  function peopleHold({ id, name, email }: Pick<Recipient, 'id' | 'name' | 'email'>): void {
    if (name.trim() === '') throw new No(400, 'INVALID_USERNAME_FOR_RECIPIENT', `The user name for the recipient is invalid. Envelope definition is missing a UserName for recipientId: ${id}`)
    if (!isMail(email)) throw new No(400, 'INVALID_EMAIL_ADDRESS_FOR_RECIPIENT', `The email address for the recipient is invalid. The recipient Id follows. ${id}`)
  }
  const ANCHOR = ['anchorString', 'anchorUnits', 'anchorXOffset', 'anchorYOffset', 'anchorIgnoreIfNotPresent', 'anchorCaseSensitive', 'anchorMatchWholeWord', 'anchorHorizontalAlignment', 'anchorAllowWhiteSpaceInCharacters']
  function tabsIn(row: Record<string, unknown>): Tabs {
    if (row.tabs === undefined) return {}
    if (!isRecord(row.tabs)) throw parameter('Invalid value specified for tabs.')
    const tabs: Tabs = {}
    for (const kind of Object.keys(row.tabs)) {
      if (!/^(signHere|dateSigned|text|number|numerical|date|email|zip|ssn|list|checkbox)Tabs$/.test(kind)) throw parameter(`Unknown property '${kind}' in tabs.`)
      tabs[kind] = listIn(row.tabs, kind)
      for (const tab of tabs[kind]!) known(tab, kind, 'tabLabel', 'value', 'selected', 'documentId', 'pageNumber', 'xPosition', 'yPosition', 'locked', ...ANCHOR)
    }
    return tabs
  }
  function papersIn(body: Record<string, unknown>): Paper[] {
    const rows = listIn(body, 'documents')
    if (rows.length > MOST_DOCUMENTS) throw new No(400, 'DOCUMENT_LIMIT_EXCEEDED', 'You have reached the maximum number of documents. You can send up to 130 documents in a single transaction.')
    const papers = rows.map((row, i): Paper => {
      known(row, 'documents', 'documentBase64', 'documentId', 'fileExtension', 'name', 'order')
      const [id, name, type, text] = [String(row.documentId ?? ''), wordsIn(row, 'name', 260), wordsIn(row, 'fileExtension', 10).toLowerCase(), row.documentBase64]
      if (!/^[1-9]\d{0,8}$/.test(id)) throw new No(400, 'INVALID_DOCUMENT_ID', 'The document ID is missing or invalid.')
      if (name === '') throw parameter('A document needs a name.')
      if (typeof text !== 'string' || text === '' || text.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(text)) throw new No(400, 'NO_DOCUMENT_RECEIVED', 'The document element did not contain the encoded document, or there is a problem with the encoding.')
      const bytes = new Uint8Array(Buffer.from(text, 'base64'))
      // "If the document is not a PDF, fileExtension is required"
      const isPdf = type === 'pdf' || type === ''
      if (isPdf && type === '' && !saidIn(bytes.subarray(0, 8)).startsWith('%pdf-')) throw new No(400, 'UNABLE_TO_LOAD_DOCUMENT', 'Unable to load the document.')
      if (isPdf && !saidIn(bytes.subarray(0, 8)).startsWith('%pdf-')) throw new No(400, 'PDF_VALIDATION_FAILED', `The validation of the PDF file failed. (Document ID: ${id})`)
      return { id, name, type: isPdf ? 'pdf' : type, bytes, order: wholeIn(row, 'order', i + 1) }
    })
    if (new Set(papers.map(({ id }) => id)).size !== papers.length) throw new No(400, 'INVALID_DOCUMENT_ID', 'Two documents have the same document ID.')
    if (papers.reduce((sum, { bytes }) => sum + bytes.byteLength, 0) > MOST_ALL) throw new No(400, 'DOCUMENT_SIZE_LIMIT_EXCEEDED', 'You have reached the maximum upload limit allowed for a single transaction. The total size of all uploaded documents cannot exceed 200MB.')
    return papers.sort((a, b) => a.order - b.order)
  }
  function peopleIn(body: Record<string, unknown>): Recipient[] {
    if (body.recipients === undefined) return []
    if (!isRecord(body.recipients)) throw parameter('Invalid value specified for recipients.')
    known(body.recipients, 'recipients', ...KINDS)
    const people = KINDS.flatMap((kind) => listIn(body.recipients as Record<string, unknown>, kind).map((row): Recipient => {
      known(row, kind, 'recipientId', 'name', 'email', 'routingOrder', 'note', 'roleName', 'tabs')
      const id = String(row.recipientId ?? '')
      if (!/^[1-9]\d{0,8}$/.test(id) && !isGuid(id)) throw new No(400, 'INVALID_RECIPIENT_ID', 'A recipient ID is missing or invalid.')
      const one = recipient(kind, id, wordsIn(row, 'name', 100), wordsIn(row, 'email', 100), { order: wholeIn(row, 'routingOrder', 1), note: wordsIn(row, 'note', 1_000) || null, role: wordsIn(row, 'roleName', 100) || null, tabs: tabsIn(row) })
      peopleHold(one)
      return one
    }))
    if (people.length > MOST_PEOPLE) throw new No(400, 'RECIPIENT_LIMIT_EXCEEDED', 'You have reached the maximum number of recipients allowed for a single transaction. Please remove some recipients, or split them across multiple transactions.')
    if (new Set(people.map(({ id }) => id)).size !== people.length) throw new No(400, 'ENVELOPE_HAS_DUPLICATE_RECIPIENTS', 'The specified envelope has duplicate recipients.')
    return people
  }
  /** "an error will be returned if the text is not found anywhere in the document" */
  function anchorsHold(people: readonly Recipient[], papers: readonly Paper[]): void {
    const all = papers.map(({ bytes }) => saidIn(bytes)).join('\n')
    const missing = people.flatMap(({ tabs }) => Object.values(tabs).flat()).filter(({ anchorString, anchorIgnoreIfNotPresent }) => typeof anchorString === 'string' && !isYes(anchorIgnoreIfNotPresent ?? 'false') && !all.includes(anchorString.toLowerCase()))
    if (missing.length > 0) throw new No(400, 'ANCHOR_TAB_STRING_NOT_FOUND', `The specified Anchor Tab string was not found in the document. ${missing.map(({ anchorString }) => `Anchor Tab String "${anchorString}" not found.`).join(' ')}`)
  }
  function notificationIn(body: Record<string, unknown>): Record<string, any> | null {
    const { notification } = body
    if (notification === undefined) return null
    if (!isRecord(notification)) throw parameter('Invalid value specified for notification.')
    known(notification, 'notification', 'useAccountDefaults', 'reminders', 'expirations')
    const { reminders = {}, expirations = {} } = notification
    if (!isRecord(reminders) || !isRecord(expirations)) throw parameter('Invalid value specified for notification.')
    known(reminders, 'reminders', 'reminderEnabled', 'reminderDelay', 'reminderFrequency')
    known(expirations, 'expirations', 'expireEnabled', 'expireAfter', 'expireWarn')
    for (const [row, name] of [[reminders, 'reminderDelay'], [reminders, 'reminderFrequency'], [expirations, 'expireAfter'], [expirations, 'expireWarn']] as const) wholeIn(row, name, 0)
    // an expiration that is not switched on is the one of the account
    if (expirations.expireAfter !== undefined && !isYes(expirations.expireEnabled)) throw parameter('expireAfter needs expireEnabled.')
    return notification
  }

  // ── What the API answers ──────────────────────────────────────────────────────────────────

  const maySee = (person: Person, envelope: Envelope): boolean => envelope.by === person || administrators.includes(person) || (envelope.state !== 'created' && envelope.people.some(({ email }) => email === person.email))
  function envelopeOf(person: Person, id: string, method: string): Envelope {
    if (!isGuid(id)) throw parameter('Invalid value specified for envelopeId.')
    const found = envelopes.find((one) => one.id === id.toLowerCase())
    if (!found || !maySee(person, found)) throw new No(method === 'GET' ? 404 : 400, 'ENVELOPE_DOES_NOT_EXIST', 'The envelope specified either does not exist or you have no rights to it.')
    return found
  }
  const personShown = ({ id, name, email, order, role, note, status, sentAt, seenAt, doneAt, declinedAt, reason, tabs, kind }: Recipient, withTabs = false) => ({
    ...(kind === 'signers' && { creationReason: 'sender' }), isBulkRecipient: 'false', requireUploadSignature: 'false', name, email, recipientId: id, recipientIdGuid: uuidOf(`docusign/recipient/${id}/${email}`), requireIdLookup: 'false', routingOrder: String(order), ...(role !== null && { roleName: role }), ...(note !== null && { note }), status,
    completedCount: '0', ...(kind === 'signers' && doneAt !== null && { signedDateTime: iso(doneAt) }), ...(seenAt !== null && { deliveredDateTime: iso(seenAt) }), ...(sentAt !== null && { sentDateTime: iso(sentAt) }), ...(declinedAt !== null && { declinedDateTime: iso(declinedAt), declinedReason: reason ?? '' }),
    ...(status === 'autoresponded' && { autoRespondedReason: reason ?? '' }), deliveryMethod: 'email', recipientType: { signers: 'signer', carbonCopies: 'carboncopy', certifiedDeliveries: 'certifieddelivery', inPersonSigners: 'inpersonsigner', agents: 'agent', editors: 'editor', intermediaries: 'intermediary', witnesses: 'witness' }[kind], ...(withTabs && { tabs }),
  })
  const allShown = (people: readonly Recipient[], withTabs = false) => {
    const turn = people.filter(({ status }) => status !== 'completed').map(({ order }) => order)
    return { ...Object.fromEntries(KINDS.map((kind) => [kind, people.filter((one) => one.kind === kind).map((one) => personShown(one, withTabs))])), recipientCount: String(people.length), currentRoutingOrder: String(turn.length > 0 ? Math.min(...turn) : Math.max(0, ...people.map(({ order }) => order))) }
  }
  const papersShown = (envelope: Pick<Envelope, 'id' | 'papers'>) => [
    ...envelope.papers.map(({ id, name, order, bytes }) => ({ documentId: id, documentIdGuid: uuidOf(`docusign/document/${envelope.id}/${id}`), name, type: 'content', uri: `/envelopes/${envelope.id}/documents/${id}`, order: String(order), pages: [], display: 'inline', includeInDownload: 'true', signerMustAcknowledge: 'no_interaction', templateRequired: 'false', authoritativeCopy: 'false', sizeBytes: String(bytes.byteLength) })),
    { documentId: 'certificate', documentIdGuid: uuidOf(`docusign/document/${envelope.id}/certificate`), name: 'Summary', type: 'summary', uri: `/envelopes/${envelope.id}/documents/certificate`, order: '999', pages: [], display: 'inline', includeInDownload: 'true', signerMustAcknowledge: 'no_interaction', templateRequired: 'false', authoritativeCopy: 'false' },
  ]
  function shown(one: Envelope, include: ReadonlySet<string>, more: Record<string, unknown> = {}): Record<string, unknown> {
    const uri = `/envelopes/${one.id}`
    return {
      status: one.state, documentsUri: `${uri}/documents`, recipientsUri: `${uri}/recipients`, attachmentsUri: `${uri}/attachments`, envelopeUri: uri, emailSubject: one.subject, ...(one.text !== '' && { emailBlurb: one.text }), envelopeId: one.id, signingLocation: 'online', customFieldsUri: `${uri}/custom_fields`, notificationUri: `${uri}/notification`,
      enableWetSign: 'true', allowMarkup: 'false', allowReassign: 'true', createdDateTime: iso(one.createdAt), lastModifiedDateTime: iso(one.changedAt), ...(one.seenAt !== null && { deliveredDateTime: iso(one.seenAt) }), initialSentDateTime: one.sentAt === null ? undefined : iso(one.sentAt), ...(one.sentAt !== null && { sentDateTime: iso(one.sentAt) }),
      ...(one.doneAt !== null && { completedDateTime: iso(one.doneAt) }), ...(one.declinedAt !== null && { declinedDateTime: iso(one.declinedAt) }), ...(one.voidedAt !== null && { voidedDateTime: iso(one.voidedAt), voidedReason: one.voidReason ?? '' }), statusChangedDateTime: iso(one.changedAt), documentsCombinedUri: `${uri}/documents/combined`,
      certificateUri: `${uri}/documents/certificate`, templatesUri: `${uri}/templates`, ...(one.sentAt !== null && { expireEnabled: 'true', expireDateTime: iso(one.sentAt + Number(one.notification.expirations?.expireAfter ?? 120) * DAY), expireAfter: String(one.notification.expirations?.expireAfter ?? 120) }),
      sender: { userName: one.by.name, userId: docusignUser(one.by.key), accountId: DEV_DOCUSIGN.account, email: one.by.email }, purgeState: 'unpurged', envelopeIdStamping: 'true', is21CFRPart11: 'false', signerCanSignOnMobile: 'true', autoNavigation: 'true', isSignatureProviderEnvelope: 'false', hasFormDataChanged: 'false', allowComments: 'true',
      hasComments: 'false', anySigner: null, envelopeLocation: 'current_site', isDynamicEnvelope: 'false', burnDefaultTabData: 'false', ...(include.has('recipients') && { recipients: allShown(one.people, include.has('tabs')) }), ...(include.has('documents') && { envelopeDocuments: papersShown(one) }),
      ...(include.has('folders') && { folders: [{ name: one.isDeleted ? 'Deleted Items' : one.state === 'created' ? 'Draft' : 'Sent Items', type: one.isDeleted ? 'recyclebin' : one.state === 'created' ? 'draft' : 'sentitems' }] }), ...more,
    }
  }
  const includeIn = (query: URLSearchParams, ...names: string[]): Set<string> => {
    const asked = (query.get('include') ?? '').split(',').map((one) => one.trim()).filter((one) => one !== '')
    const wrong = asked.find((one) => !names.includes(one))
    if (wrong !== undefined) throw parameter(`Invalid value specified for include: ${wrong}.`)
    return new Set(asked)
  }
  function queryHolds(query: URLSearchParams, ...names: string[]): void {
    const wrong = [...query.keys()].find((name) => !names.includes(name))
    if (wrong !== undefined) throw parameter(`Unknown query parameter '${wrong}'.`)
  }
  function timeIn(query: URLSearchParams, name: string): number | null {
    const text = query.get(name)
    if (text === null) return null
    // "Docusign recommends using ISO 8601 format dates with an explicit time zone offset"
    if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d{1,7})?)?(Z|[+-]\d\d:\d\d)$/.test(text) || Number.isNaN(Date.parse(text.replace(/(\.\d{3})\d+/, '$1')))) throw parameter(`Query parameter '${name}' must be set to a valid DateTime.`)
    return Date.parse(text.replace(/(\.\d{3})\d+/, '$1'))
  }
  /** One page of a list, in the words of the API. Not documented: whether the list is there when nothing is in it. The SDK calls it optional. */
  function pageOf<T>(call: AppCall, name: string, rows: readonly T[], most: number, path: string): Record<string, unknown> {
    const { query } = call
    const asked = sizeOf(query.get('count'), most, most)
    const start = /^\d{1,7}$/.test(query.get('start_position') ?? '0') ? Number(query.get('start_position') ?? '0') : null
    if (asked === null || start === null) throw parameter("Invalid value specified for count or start_position.")
    const part = rows.slice(start, start + Math.min(asked, call.pageSize ?? asked))
    const next = start + part.length
    const uri = (from: number) => {
      const more = new URLSearchParams(query)
      more.set('start_position', String(from))
      return `${path}?${more}`
    }
    return { resultSetSize: String(part.length), startPosition: String(start), endPosition: String(Math.max(start, next - 1)), totalSetSize: String(rows.length), ...(next < rows.length && { nextUri: uri(next) }), ...(start > 0 && { previousUri: uri(0) }), ...(part.length > 0 && { [name]: part }) }
  }

  function list(call: AppCall, person: Person): Record<string, unknown> {
    const { query } = call
    queryHolds(query, 'from_date', 'to_date', 'from_to_status', 'status', 'search_text', 'count', 'start_position', 'order', 'order_by', 'include', 'envelope_ids', 'transaction_ids', 'user_filter')
    const include = includeIn(query, 'recipients', 'documents', 'folders', 'custom_fields')
    const [from, to] = [timeIn(query, 'from_date'), timeIn(query, 'to_date')]
    const idsIn = (name: string) => query.get(name)?.split(',') ?? null
    const [ids, transactions] = [idsIn('envelope_ids'), idsIn('transaction_ids')]
    if (from === null && ids === null && transactions === null) throw parameter("Query parameter 'from_date' must be set to a valid DateTime, or 'envelope_ids' or 'transaction_ids' must be specified.")
    const words = (name: string): string[] | null => query.get(name)?.toLowerCase().split(',').map((one) => one.trim()) ?? null
    const states = words('status')
    const wrong = states?.find((one) => one !== 'any' && !(STATES as readonly string[]).includes(one))
    if (wrong !== undefined) throw parameter(`Invalid value specified for status: ${wrong}.`)
    const when = query.get('from_to_status')?.toLowerCase() ?? 'changed'
    const timeOf = { changed: 'changedAt', created: 'createdAt', sent: 'sentAt', completed: 'doneAt', voided: 'voidedAt', declined: 'declinedAt', delivered: 'seenAt' }[when] as keyof Envelope | undefined
    if (timeOf === undefined) throw parameter('Invalid value specified for from_to_status.')
    const orders = { last_modified: 'changedAt', status_changed: 'changedAt', created: 'createdAt', sent: 'sentAt', completed: 'doneAt' } as const
    const by = query.get('order_by') ?? 'last_modified'
    if (!Object.hasOwn(orders, by) || !['asc', 'desc', null].includes(query.get('order'))) throw parameter('Invalid value specified for order_by or order.')
    const text = query.get('search_text')?.toLowerCase() ?? ''
    const rows = envelopes.filter((one) => {
      if (!maySee(person, one) || one.isDeleted) return false
      if (ids !== null && !ids.includes(one.id)) return false
      if (transactions !== null && !(one.transaction !== null && transactions.includes(one.transaction) && one.createdAt > time() - TRANSACTIONS_KEPT)) return false
      if (query.get('user_filter') === 'sender' && one.by !== person) return false
      if (states !== null && !states.includes('any') && !states.includes(one.state)) return false
      const at = one[timeOf] as number | null
      if (from !== null && (at === null || at < from)) return false
      if (to !== null && (at === null || at > to)) return false
      return text === '' || [one.subject, one.text, one.by.name, one.by.email, ...one.people.flatMap(({ name, email }) => [name, email])].some((field) => field.toLowerCase().includes(text))
    })
    const [sign, field] = [query.get('order') === 'asc' ? 1 : -1, orders[by as keyof typeof orders]]
    rows.sort((a, b) => sign * (Number(a[field] ?? 0) - Number(b[field] ?? 0)))
    // Not documented: in which of the two lists the envelopes of a transaction stand
    if (transactions !== null && settings.transactions === 'statuses') return pageOf(call, 'envelopeTransactionStatuses', rows.map(({ id, state, transaction }) => ({ envelopeId: id, status: state, transactionId: transaction })), 1_000, '/envelopes')
    return pageOf(call, 'envelopes', rows.map((one) => shown(one, include)), 1_000, '/envelopes')
  }

  function create(body: Record<string, unknown>, person: Person): Envelope {
    known(body, 'envelopeDefinition', 'status', 'emailSubject', 'emailBlurb', 'documents', 'recipients', 'templateId', 'templateRoles', 'notification', 'transactionId', 'allowReassign')
    const status = body.status ?? 'created'
    if (status !== 'created' && status !== 'sent') throw parameter('Invalid value specified for status.')
    if (readers.includes(person)) throw new No(403, 'USER_LACKS_PERMISSIONS', 'This User lacks sufficient permissions.')
    const [subject, text, transaction] = [wordsIn(body, 'emailSubject', 100), wordsIn(body, 'emailBlurb', 10_000), wordsIn(body, 'transactionId', 100)]
    let [papers, people] = [papersIn(body), peopleIn(body)]
    const notification = notificationIn(body)
    const more: Partial<Envelope> = {}
    if (body.templateId !== undefined) {
      const template = templateOf(person, String(body.templateId))
      const roles = listIn(body, 'templateRoles')
      for (const role of roles) known(role, 'templateRoles', 'roleName', 'name', 'email', 'tabs', 'routingOrder')
      const nobody = roles.find(({ roleName }) => !template.people.some(({ role }) => role === roleName))
      if (nobody) throw parameter(`The template has no role '${String(nobody.roleName)}'.`)
      papers = [...template.papers, ...papers]
      people = [...template.people.map((one): Recipient => {
        const role = roles.find(({ roleName }) => roleName === one.role)
        if (!role) return structuredClone(one)
        const said = tabsIn(role)
        // "Create tab objects that match the corresponding tab label to link a newly created tab to an existing template tab"
        const tabs = Object.fromEntries(Object.entries(structuredClone(one.tabs)).map(([kind, rows]) => [kind, rows.map((tab) => ({ ...tab, ...(said[kind] ?? []).find(({ tabLabel }) => tabLabel === tab.tabLabel) }))]))
        return { ...structuredClone(one), name: wordsIn(role, 'name', 100), email: wordsIn(role, 'email', 100), tabs }
      }), ...people]
      Object.assign(more, { template: template.id, subject: subject === '' ? template.subject : subject, text: text === '' ? template.text : text })
    } else if (body.templateRoles !== undefined) throw parameter('templateRoles needs a templateId.')
    anchorsHold(people, papers)
    if (status === 'created' && envelopes.filter(({ state, by, isDeleted }) => state === 'created' && by === person && !isDeleted).length >= settings.drafts) throw new No(400, 'ENVELOPE_DRAFT_LIMIT_EXCEEDED', 'Your Drafts folder is full. Please Send or Delete draft transactions to re-enable the ability to save more drafts.')
    const made = newEnvelope(person, { transaction: transaction === '' ? null : transaction, subject, text, papers, people, ...more, ...(notification && { notification }) })
    if (status === 'sent') {
      try {
        send(made)
      } catch (error) {
        envelopes = envelopes.filter((one) => one !== made)
        throw error
      }
    }
    return made
  }

  function update(body: Record<string, unknown>, envelope: Envelope, person: Person): void {
    known(body, 'envelope', 'status', 'voidedReason', 'emailSubject', 'emailBlurb')
    if (envelope.by !== person && !administrators.includes(person)) throw new No(403, 'USER_NOT_ENVELOPE_SENDER_OR_RECIPIENT', 'This user is not the sender or a recipient of the envelope. Only the sender or a recipient of the envelope may perform the requested operation.')
    if (envelope.lockedBy !== null && envelope.lockedBy !== person) throw new No(400, 'EDIT_LOCK_NOT_LOCK_OWNER', 'The user is not the owner of the lock. The envelope is locked by another user or in another application.')
    if (body.status === 'voided') {
      const reason = wordsIn(body, 'voidedReason', 100_000)
      if (reason.trim() === '') throw parameter('A reason for voiding the envelope is required.')
      if (!isOnItsWay(envelope)) throw new No(400, 'ENVELOPE_CANNOT_VOID_INVALID_STATE', "Only envelopes in the 'Sent' or 'Delivered' states may be voided.")
      return voids(envelope, reason.slice(0, 200))
    }
    // Not documented: what a second "sent" does. The stricter way: it is refused, and nobody gets a second mail
    if (envelope.state !== 'created' || envelope.isDeleted) throw new No(400, 'ENVELOPE_INVALID_STATUS', 'Invalid envelope status. The envelope is not in draft state.')
    if (body.emailSubject !== undefined) envelope.subject = wordsIn(body, 'emailSubject', 100)
    if (body.emailBlurb !== undefined) envelope.text = wordsIn(body, 'emailBlurb', 10_000)
    if (body.status === 'sent') return send(envelope)
    if (body.status !== undefined) throw parameter('Invalid value specified for status.')
  }
  /** Everybody who had a mail before gets another one, with the reason. */
  function voids(envelope: Envelope, reason: string): void {
    for (const { email, sentAt } of envelope.people) if (sentAt !== null) mails.push({ to: email, about: `Voided: ${envelope.subject}`, envelope: envelope.id, at: iso(time()) })
    becomes(envelope, 'voided', { voidedAt: time(), voidReason: reason })
  }

  /** Only the documents of an envelope that is over have the signatures, and the certificate says who signed when. */
  function fileOf(envelope: Envelope, id: string, query: URLSearchParams): Answer {
    queryHolds(query, 'certificate', 'language', 'watermark', 'show_changes')
    if (query.has('certificate') && id !== 'combined') throw parameter("'certificate' is used only when the document is 'combined'.")
    const signed = envelope.people.filter(({ kind, doneAt }) => kind === 'signers' && doneAt !== null).map(({ name, doneAt }) => `Signed by ${name} at ${iso(doneAt!)}`)
    const certificate = ['Certificate Of Completion', `Envelope Id: ${envelope.id}`, `Status: ${envelope.state}`, `Subject: ${envelope.subject}`, ...signed]
    const linesOf = ({ name }: Paper) => [`Docusign Envelope ID: ${envelope.id}`, name, ...signed]
    const as = (name: string, documentId: string, lines: readonly string[]): Answer => ({ status: 200, headers: { 'content-type': 'application/pdf', 'content-disposition': `file; filename="${name.replace(/["\r\n]|[^\x20-\x7e]/g, '_')}"; documentid="${documentId}"` }, body: pdfWith(lines) })
    if (id === 'certificate') return as('Summary.pdf', id, certificate)
    if (id === 'combined') return as(`${envelope.subject}.pdf`, id, [...envelope.papers.flatMap(linesOf), ...(isYes(query.get('certificate') ?? 'false') ? certificate : [])])
    const found = envelope.papers.find((one) => one.id === id)
    if (!found) throw new No(404, 'DOCUMENT_DOES_NOT_EXIST', 'The document specified was not found.')
    return as(found.name.replace(/\.[^.]+$/, '.pdf'), id, linesOf(found))
  }

  const maySeeTemplate = (person: Person, one: Template): boolean => one.by === person || one.isShared || administrators.includes(person)
  function templateOf(person: Person, id: string): Template {
    const found = templates.find((one) => one.id === id.toLowerCase())
    if (!isGuid(id)) throw parameter('Invalid value specified for templateId.')
    // Not documented: the words for a template that is not there
    if (!found || !maySeeTemplate(person, found)) throw new No(404, 'TEMPLATE_ID_INVALID', 'Invalid template ID.')
    return found
  }
  const templateShown = (one: Template, include: ReadonlySet<string>, isWhole = false) => ({
    templateId: one.id, uri: `/templates/${one.id}`, name: one.name, shared: String(one.isShared), passwordProtected: 'false', description: one.description, created: iso(one.changedAt), lastModified: iso(one.changedAt), emailSubject: one.subject, emailBlurb: one.text, folderName: 'Templates', owner: { userName: one.by.name, userId: docusignUser(one.by.key), email: one.by.email },
    ...((isWhole || include.has('recipients')) && { recipients: allShown(one.people, include.has('tabs')) }), ...((isWhole || include.has('documents')) && { documents: papersShown({ id: one.id, papers: one.papers }).filter(({ documentId }) => documentId !== 'certificate') }),
  })

  // ── Who asks, and what ────────────────────────────────────────────────────────────────────

  function whoIs(call: AppCall): { person: Person; scopes: readonly string[] } {
    const who = signIn.who(call)
    // Not documented: whether an expired token has a code of its own
    if (typeof who === 'string') throw new No(401, 'AUTHORIZATION_INVALID_TOKEN', 'The access token provided is expired, revoked or malformed.')
    return who
  }
  function answer(call: AppCall): Answer {
    const { method, path, query } = call
    const { account, more } = (partsOf(path, '/restapi/v2.1/accounts/{account}') ?? partsOf(path, '/restapi/v2.1/accounts/{account}/{+more}') ?? {}) as { account?: string; more?: string }
    const rest = more === undefined ? '' : `/${more}`
    if (account === undefined) throw new No(404, 'RESOURCE_NOT_FOUND', 'The URL provided does not resolve to a resource.')
    const { person, scopes } = whoIs(call)
    if (!scopes.includes('signature')) throw new No(403, 'USER_LACKS_PERMISSIONS', 'This User lacks sufficient permissions.')
    if (account !== DEV_DOCUSIGN.account || !users.includes(person)) throw new No(401, 'USER_DOES_NOT_BELONG_TO_SPECIFIED_ACCOUNT', 'The specified User is not a member of the specified Account.')
    const ok = (body: unknown, status = 200): Answer => ({ status, body })
    const bodyIn = (): Record<string, unknown> => {
      if (!(call.headers['content-type'] ?? '').startsWith('application/json')) throw new No(415, 'UNSUPPORTED_MEDIA_TYPE', 'The data type of some data in the request is not supported.')
      if (call.body.byteLength > MOST_BODY) throw new No(400, 'INVALID_REQUEST_BODY', 'The request body is too large.')
      const body = jsonOf(call.body)
      if (!isRecord(body)) throw new No(400, 'INVALID_REQUEST_BODY', 'The request body is missing or improperly formatted.')
      return body
    }
    const part = (pattern: string) => partsOf(rest, pattern)
    let at: Record<string, string> | null
    if (method === 'GET' && rest === '') return ok({ accountIdGuid: account, accountName: 'Acme Inc.', externalAccountId: '', createdDate: iso(Date.UTC(2024, 0, 8)), planName: 'API - Advanced', isDowngrade: 'false', currentPlanId: uuidOf('docusign/plan'), billingProfile: 'web', suspensionStatus: '', canUpgrade: 'false' })
    if (method === 'GET' && rest === '/envelopes') return ok(list(call, person))
    if (method === 'POST' && rest === '/envelopes') {
      const made = create(bodyIn(), person)
      return ok({ envelopeId: made.id, uri: `/envelopes/${made.id}`, statusDateTime: iso(made.changedAt), status: made.state }, 201)
    }
    if ((at = part('/envelopes/{id}'))) {
      const envelope = envelopeOf(person, at.id!, method)
      if (method === 'GET') {
        queryHolds(query, 'include')
        return ok(shown(envelope, includeIn(query, 'recipients', 'documents', 'folders', 'tabs', 'custom_fields')))
      }
      if (method === 'PUT') return update(bodyIn(), envelope, person), ok({ envelopeId: envelope.id })
    }
    if (method === 'GET' && (at = part('/envelopes/{id}/documents/{document}'))) return fileOf(envelopeOf(person, at.id!, method), at.document!, query)
    if (method === 'PUT' && (at = part('/folders/{folder}'))) {
      if (at.folder !== 'recyclebin') throw new No(400, 'FOLDER_NOT_FOUND', 'There is no such folder.')
      const body = bodyIn()
      known(body, 'foldersRequest', 'envelopeIds', 'fromFolderId')
      const ids = body.envelopeIds
      if (!Array.isArray(ids) || ids.length === 0) throw parameter('Invalid value specified for envelopeIds.')
      for (const id of ids) {
        const envelope = envelopeOf(person, String(id), method)
        // "Moving an in-process envelope … to the recyclebin voids the envelope"
        if (isOnItsWay(envelope)) voids(envelope, 'Moved to the recycle bin')
        envelope.isDeleted = true
      }
      return ok({ folders: [] })
    }
    if (method === 'GET' && rest === '/templates') {
      queryHolds(query, 'search_text', 'count', 'start_position', 'order', 'order_by', 'include')
      const include = includeIn(query, 'recipients', 'documents', 'folders', 'notifications')
      const text = query.get('search_text')?.toLowerCase() ?? ''
      if (text.length > 48) throw parameter("'search_text' has at most 48 characters.")
      if (!['name', 'modified', 'used', null].includes(query.get('order_by'))) throw parameter('Invalid value specified for order_by.')
      const rows = templates.filter((one) => maySeeTemplate(person, one) && one.name.toLowerCase().includes(text)).sort((a, b) => a.name.localeCompare(b.name, 'en'))
      return ok(pageOf(call, 'envelopeTemplates', rows.map((one) => templateShown(one, include)), 2_000, '/templates'))
    }
    if (method === 'GET' && (at = part('/templates/{id}'))) {
      queryHolds(query, 'include')
      return ok(templateShown(templateOf(person, at.id!), includeIn(query, 'tabs', 'documents', 'powerforms', 'favorite_template_status'), true))
    }
    throw new No(404, 'RESOURCE_NOT_FOUND', 'The URL provided does not resolve to a resource.')
  }

  /** The program works in the name of somebody who has agreed to it once. */
  function withStatement(assertion: string): Answer {
    const no = (error: string, why?: string): Answer => ({ status: 400, headers: { 'cache-control': 'no-store' }, body: { error, ...(why !== undefined && { error_description: why }) } })
    const jwt = readJwt(assertion)
    if (!jwt || jwt.header.alg !== 'RS256' || !keys.some((key) => signedBy(jwt, key))) return no('invalid_grant', 'no_valid_keys_or_signatures')
    const { iss, sub, aud, iat, exp, scope } = jwt.claims
    if (iss !== DEV_DOCUSIGN.clientId) return no('invalid_grant', 'issuer_not_found')
    // "Do not include https:// in the aud value!"
    if (aud !== SIGN_IN) return no('invalid_grant', 'audience_not_valid')
    const at = time() / 1_000
    if (!(Number(iat) <= at + 60) || !(Number(exp) > at)) return no('invalid_grant', 'expired_or_not_valid_yet')
    const scopes = typeof scope === 'string' ? scope.split(' ') : []
    const person = PEOPLE.find(({ key }) => docusignUser(key) === String(sub).toLowerCase())
    if (!person || !users.includes(person)) return no('invalid_grant', 'user_not_found')
    if (!scopes.includes('impersonation') || !scopes.includes('signature') || !agreed.has(person.key)) return no('consent_required')
    const grant = signIn.grants.grant({ clientId: DEV_DOCUSIGN.clientId, person, scopes, audience: 'docusign', proof: 'certificate' })
    return { status: 200, headers: { 'cache-control': 'no-store' }, body: { access_token: signIn.grants.issue(null, grant, Math.min(3_600, signIn.lasts ?? 3_600)), token_type: 'Bearer', expires_in: Math.min(3_600, signIn.lasts ?? 3_600) } }
  }
  /** The answer with a token names no rights, and "the content of Authorization" is the only place for the secret. */
  async function token(call: AppCall): Promise<Answer> {
    const form = await formOf(call)
    if (form?.get('grant_type') === JWT_GRANT) return withStatement(String(form.get('assertion') ?? ''))
    if (!(call.headers.authorization ?? '').startsWith('Basic ')) return { status: 401, body: { error: 'invalid_client' } }
    const given = await signIn.token(call)
    if (!isRecord(given.body) || given.body.access_token === undefined) return given
    const { scope: _, ...rest } = given.body
    return { ...given, body: { ...rest, token_type: 'Bearer' } }
  }

  /** `isOver`: also for a call that was refused, the headers say how many are left. */
  function counted(call: AppCall, make: () => Answer): Answer {
    const wait = limits.take('docusign/calls', BURST.times, BURST.seconds)
    if (wait !== null) return failed(new No(429, 'BURST_APIINVOCATION_LIMIT_EXCEEDED', `You've exceeded your burst API invocations. Your limit is ${BURST.times}. Please try again later.`))
    const { status, headers, body } = make()
    return { status, body, headers: { 'x-ratelimit-limit': '3000', 'x-ratelimit-remaining': '2990', 'x-ratelimit-reset': String(Math.ceil(time() / 3_600_000) * 3_600), 'x-burstlimit-limit': String(BURST.times), 'x-docusign-tracetoken': uuidOf(`docusign/trace/${call.path}`), ...headers } }
  }
  const failed = ({ status, code, message }: No, headers: Record<string, string> = {}): Answer => ({ status, headers, body: { errorCode: code, message } })

  const envelopeIn = (input: Input): Envelope => {
    const asked = textIn(input, 'envelope')
    const found = envelopes.find(({ id, subject }) => id === asked || subject === asked)
    if (!found) throw new BadCommand(`there is no envelope ${JSON.stringify(asked.slice(0, 60))}`)
    return found
  }
  const recipientIn = (input: Input, envelope: Envelope): Recipient => {
    const asked = textIn(input, 'who')
    const found = envelope.people.find(({ email, id }) => email === asked || id === asked)
    if (!found) throw new BadCommand(`${JSON.stringify(asked.slice(0, 60))} is not in this envelope`)
    if (found.status !== 'sent' && found.status !== 'delivered') throw new BadCommand(`it is not the turn of ${asked}: ${found.status}`)
    return found
  }
  function looks(envelope: Envelope, one: Recipient): void {
    if (one.status === 'sent') Object.assign(one, { status: 'delivered', seenAt: time() })
    // "All recipients have viewed the document(s)"
    if (envelope.state === 'sent' && envelope.people.every(({ kind, seenAt }) => kind === 'carbonCopies' || seenAt !== null)) becomes(envelope, 'delivered', { seenAt: time() })
  }

  reset()
  return {
    name: 'docusign', label: 'Docusign', hosts: [API, SIGN_IN],
    async handle(call) {
      const { host, method, path } = call
      if (host === SIGN_IN) {
        if (method === 'GET' && path === '/oauth/auth') {
          const given = signIn.authorize(call)
          const as = call.query.get('as')
          if (given.status === 302 && as && (call.query.get('scope') ?? '').split(' ').includes('impersonation')) agreed.add(personOf(as).key)
          return given
        }
        if (method === 'POST' && path === '/oauth/token') return token(call)
        if (method === 'GET' && path === '/oauth/userinfo') {
          const who = signIn.who(call)
          if (typeof who === 'string') return { status: 401, body: { error: 'invalid_token', error_description: 'The access token is not valid.' } }
          const { person } = who
          const [given_name, ...others] = person.name.split(' ')
          return { status: 200, body: { sub: docusignUser(person.key), name: person.name, given_name, family_name: others.join(' '), created: '2024-01-08T09:12:44.313', email: person.email, accounts: [users.includes(person) ? { account_id: DEV_DOCUSIGN.account, is_default: true, account_name: 'Acme Inc.', base_uri: `https://${API}` } : { account_id: uuidOf('docusign/account/globex'), is_default: true, account_name: 'Globex', base_uri: 'https://eu.docusign.net' }] } }
        }
        return { status: 404, body: { error: 'not_found' } }
      }
      return counted(call, () => {
        try {
          return answer(call)
        } catch (error) {
          if (error instanceof No) return failed(error)
          throw error
        }
      })
    },
    failure(kind, call, retryAfter) {
      if (kind === 'error_500') return { status: 500, headers: { 'content-type': 'text/html' }, body: '<html><body><h1>500 Internal Server Error</h1></body></html>' }
      if (kind === 'limit_429') return failed(new No(429, 'HOURLY_APIINVOCATION_LIMIT_EXCEEDED', "You've exceeded your hourly API invocations. Your limit is 3000. Please try again later."), { 'x-ratelimit-limit': '3000', 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(Math.ceil(time() / 1_000) + retryAfter) })
      signIn.end(call)
      return failed(new No(401, 'AUTHORIZATION_INVALID_TOKEN', 'The access token provided is expired, revoked or malformed.'))
    },
    state: () => ({
      envelopes: envelopes.map(({ id, transaction, state, subject, text, by, papers, people, template, notification, isDeleted, voidReason }) => ({
        id, transaction, state, subject, text, by: by.email, template, notification, is_deleted: isDeleted, void_reason: voidReason, documents: papers.map(({ id: number, name, type, bytes }) => ({ id: number, name, type, size: bytes.byteLength })),
        people: people.map(({ id: number, kind, name, email, order, role, note, status, tabs }) => ({ id: number, kind, name, email, order, role, note, status, tabs: Object.fromEntries(Object.entries(tabs).map(([of, rows]) => [of, rows.map(({ tabLabel, value, selected, anchorString }) => ({ ...(tabLabel !== undefined && { label: tabLabel }), ...(value !== undefined && { value }), ...(selected !== undefined && { selected }), ...(anchorString !== undefined && { at: anchorString }) }))])) })),
      })),
      templates: templates.map(({ id, name, by, isShared }) => ({ id, name, by: by.email, is_shared: isShared })), mails, settings, agreed: [...agreed], webhook: hook.url, sign_ins: signIn.state(),
    }),
    signIns: () => ({
      ...signIn.signIns(), sign_in_host: SIGN_IN, api_host: API, account: DEV_DOCUSIGN.account, api: `${here(API)}/restapi/v2.1/accounts/${DEV_DOCUSIGN.account}`, authorize: `${here(SIGN_IN)}/oauth/auth`, users: Object.fromEntries(users.map(({ key }) => [key, docusignUser(key)])),
      'with a key': `POST /_dev/docusign/rsa_key gives a private key; user: one of "users" who has agreed`, connect_key: DEV_DOCUSIGN.hmacKey,
    }),
    guide: {
      follows: [`${REFERENCE}/envelopes/envelopes/create`, `${REFERENCE}/envelopes/envelopes/update`, `${REFERENCE}/envelopes/envelopes/liststatuschanges`, `${REFERENCE}/envelopes/envelopedocuments/get`, `${REFERENCE}/templates/templates/list`, `${REFERENCE}/folders/folders/moveenvelopes`, `${E101}/rules-and-limits`, `${E101}/error-codes`, TROUBLE, LIMITS, `${DOCS}/platform/auth/jwt-get-token`, `${DOCS}/platform/auth/confidential-authcode-get-token`, `${DOCS}/platform/webhooks/connect/json-sim-event-model`, `${DOCS}/platform/webhooks/connect/hmac`],
      read: '2026-12-29',
      notPlayed: ['the page on which somebody signs: a command signs, declines or looks', 'signing inside of another app, signing groups, SMS, identity checks and payments', 'texts in a Word file, which is packed: a place for a signature is found in a PDF that is not packed, and in a text', 'files in parts (binary transfer, chunked uploads)', 'correcting an envelope, sending its mail again, purging, folders beside the bin', 'more than one account, and an account of a whole organisation'],
      refusals: [
        { what: 'A token that is over, or none', answer: '401 AUTHORIZATION_INVALID_TOKEN', document: TROUBLE },
        { what: 'The number of an account in which the user does not work', answer: '401 USER_DOES_NOT_BELONG_TO_SPECIFIED_ACCOUNT', document: TROUBLE },
        { what: 'An envelope by a user who may not send', answer: '403 USER_LACKS_PERMISSIONS', document: `${E101}/rules-and-limits/responses` },
        { what: 'A statement for a user who has not agreed, or without the scope "impersonation"', answer: '400 consent_required', document: `${DOCS}/platform/auth/jwt-get-token` },
        { what: 'A statement with "https://" in its "aud", with another key, or that is over', answer: '400 invalid_grant', document: `${DOCS}/platform/auth/jwt-get-token` },
        { what: 'A list without a time, an envelope or a transaction', answer: '400 INVALID_REQUEST_PARAMETER', document: `${REFERENCE}/envelopes/envelopes/liststatuschanges` },
        { what: 'An envelope that is not there, or in which the user has no part', answer: '404 ENVELOPE_DOES_NOT_EXIST, and 400 for a change', document: TROUBLE },
        { what: 'A document that is no PDF and has no ending', answer: '400 UNABLE_TO_LOAD_DOCUMENT', document: `${REFERENCE}/envelopes/envelopes/create` },
        { what: 'A PDF that cannot be read', answer: '400 PDF_VALIDATION_FAILED', document: TROUBLE },
        { what: 'A place for the signature that stands nowhere in the documents', answer: '400 ANCHOR_TAB_STRING_NOT_FOUND', document: `${E101}/concepts/tabs/auto-place` },
        { what: 'A person without a name, or with a wrong address', answer: '400 INVALID_USERNAME_FOR_RECIPIENT, 400 INVALID_EMAIL_ADDRESS_FOR_RECIPIENT', document: TROUBLE },
        { what: 'The same number for two people', answer: '400 ENVELOPE_HAS_DUPLICATE_RECIPIENTS', document: TROUBLE },
        { what: 'A subject with more than 100 characters', answer: '400 INVALID_REQUEST_PARAMETER', document: `${REFERENCE}/envelopes/envelopes/create` },
        { what: 'Signers without a place, when the account does not allow them to choose one', answer: '400 ONESIGNALLSIGN_NOT_SATISFIED', document: TROUBLE },
        { what: 'An envelope when the account has none left', answer: '400 ENVELOPE_ALLOWANCE_EXCEEDED', document: TROUBLE },
        { what: 'A draft when there are too many', answer: '400 ENVELOPE_DRAFT_LIMIT_EXCEEDED', document: LIMITS },
        { what: 'Voiding an envelope that is over, or a draft', answer: '400 ENVELOPE_CANNOT_VOID_INVALID_STATE', document: TROUBLE },
        { what: 'A change of an envelope that somebody else has locked', answer: '400 EDIT_LOCK_NOT_LOCK_OWNER', document: TROUBLE },
        { what: 'A document that the envelope does not have', answer: '404 DOCUMENT_DOES_NOT_EXIST', document: TROUBLE },
        { what: 'A mail to `nobody@…` or `full@…`', answer: 'it is sent, and the person in the envelope is "autoresponded"', document: `${REFERENCE}/envelopes/envelopes/liststatuschanges` },
        { what: 'More than 200 calls in 30 seconds', answer: '429 BURST_APIINVOCATION_LIMIT_EXCEEDED', document: LIMITS },
      ],
    },
    commands: {
      look: {
        takes: '{ envelope, who } a person opens the envelope: { "envelope": "Service contract 4711", "who": "kim@kunde.test" }. An envelope goes by its number or its subject',
        run(input: Input) {
          onlyFields(input, 'envelope', 'who')
          const envelope = envelopeIn(input)
          looks(envelope, recipientIn(input, envelope))
        },
      },
      sign: {
        takes: '{ envelope, who } a person signs. When it was the last one, the envelope is over',
        run(input: Input) {
          onlyFields(input, 'envelope', 'who')
          const envelope = envelopeIn(input)
          const one = recipientIn(input, envelope)
          looks(envelope, one)
          Object.assign(one, { status: 'completed', doneAt: time() })
          goesOn(envelope)
        },
      },
      decline: {
        takes: '{ envelope, who, reason } a person does not want to sign, and the envelope is over',
        run(input: Input) {
          onlyFields(input, 'envelope', 'who', 'reason')
          const envelope = envelopeIn(input)
          const one = recipientIn(input, envelope)
          looks(envelope, one)
          Object.assign(one, { status: 'declined', declinedAt: time(), reason: textIn(input, 'reason', '') })
          becomes(envelope, 'declined', { declinedAt: time() })
        },
      },
      bounce: {
        takes: '{ envelope, who, reason } the mail to a person comes back',
        run(input: Input) {
          onlyFields(input, 'envelope', 'who', 'reason')
          Object.assign(recipientIn(input, envelopeIn(input)), { status: 'autoresponded', reason: textIn(input, 'reason') })
        },
      },
      void: {
        takes: '{ envelope, reason } its sender voids it by hand, or its time is over',
        run(input: Input) {
          onlyFields(input, 'envelope', 'reason')
          const envelope = envelopeIn(input)
          if (!isOnItsWay(envelope)) throw new BadCommand(`it is ${envelope.state}`)
          voids(envelope, textIn(input, 'reason'))
        },
      },
      correct: {
        takes: '{ envelope, on } its sender opens it to correct something, and with false closes it again',
        run(input: Input) {
          onlyFields(input, 'envelope', 'on')
          const envelope = envelopeIn(input)
          if (!isOnItsWay(envelope)) throw new BadCommand(`it is ${envelope.state}`)
          Object.assign(envelope, { state: input.on === false ? 'sent' : 'correct', changedAt: time() })
        },
      },
      lock: {
        takes: '{ envelope, person? } a person has it open, so nobody else changes it. Without a person, nobody has',
        run(input: Input) {
          onlyFields(input, 'envelope', 'person')
          envelopeIn(input).lockedBy = maybeText(input, 'person') === undefined ? null : personOf(input.person)
        },
      },
      send: {
        takes: '{ envelope } its sender sends a draft by hand',
        run(input: Input) {
          onlyFields(input, 'envelope')
          const envelope = envelopeIn(input)
          if (envelope.state !== 'created') throw new BadCommand(`it is ${envelope.state}`)
          send(envelope)
        },
      },
      many: {
        takes: '{ count } so many envelopes of Mia that are on their way, for a list with many pages',
        run(input: Input) {
          onlyFields(input, 'count')
          const wanted = Number(input.count)
          if (!Number.isInteger(wanted) || wanted < 1 || wanted > 5_000) throw new BadCommand('count is a whole number from 1 to 5000')
          for (let i = 1; i <= wanted; i++) seed(personOf('mia'), `Batch ${i}`, [recipient('signers', '1', 'Kim Kunde', 'kim@kunde.test')], 'sent', 1 + i / 10_000)
        },
      },
      account: {
        takes: '{ free_place?, credits?, drafts?, transactions? } whether signers choose the place themselves, how many envelopes and drafts are left, and in which list the envelopes of a transaction stand: "envelopes" or "statuses"',
        run(input: Input) {
          onlyFields(input, 'free_place', 'credits', 'drafts', 'transactions')
          if (typeof input.free_place === 'boolean') settings.free_place = input.free_place
          if (typeof input.credits === 'number') settings.credits = input.credits
          if (typeof input.drafts === 'number') settings.drafts = input.drafts
          if (input.transactions === 'envelopes' || input.transactions === 'statuses') settings.transactions = input.transactions
        },
      },
      consent: {
        takes: '{ person, on } a person agrees that the program works in their name, or takes it back',
        run(input: Input) {
          onlyFields(input, 'person', 'on')
          const { key } = personOf(input.person)
          if (input.on === false) agreed.delete(key)
          else agreed.add(key)
        },
      },
      rsa_key: {
        takes: 'nothing: an administrator makes an RSA key pair for the program, and the answer has its private key',
        run: () => {
          if (keys.length === 5) throw new BadCommand('"You can define a maximum of 5 RSA key pairs"')
          const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
          keys.push(createPublicKey(publicKey.export({ type: 'spki', format: 'pem' })))
          return { private_key: privateKey.export({ type: 'pkcs1', format: 'pem' }) }
        },
      },
      connect: {
        takes: '{ request_url, key? } where the events of the account go (Connect), and the key that signs them. An empty text: nowhere',
        run(input: Input) {
          onlyFields(input, 'request_url', 'key')
          hook = { url: input.request_url === '' ? '' : appAddress(input.request_url, 'request_url'), key: maybeText(input, 'key') ?? hook.key }
        },
      },
      ...signIn.commands,
    },
    account: (person) => signIn.account(person),
    reset,
  }
}
/** Whose token stands in a call, for a test that looks at what was sent. */
export const docusignPerson = (authorization: string | undefined): string | null => PEOPLE.find(({ key }) => docusignToken(key) === bearerOf(authorization))?.key ?? null

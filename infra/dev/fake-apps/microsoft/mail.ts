/**
 * The mailboxes of the made-up Microsoft 365 (BAS-3, #1982): what the mail part of Microsoft Graph does.
 *
 * - https://learn.microsoft.com/en-us/graph/api/resources/message and the pages of its methods
 * - https://learn.microsoft.com/en-us/graph/search-query-parameter (`$search` with the names of KQL)
 * - https://learn.microsoft.com/en-us/graph/outlook-large-attachments
 * - https://learn.microsoft.com/en-us/graph/outlook-immutable-id
 * - https://learn.microsoft.com/en-us/graph/outlook-send-mail-from-other-user
 * - https://learn.microsoft.com/en-us/graph/throttling-limits (Outlook)
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { BadCommand, filesIn, isRecord, mediaType, onlyFields, PEOPLE, textIn, typeOf, type Answer, type Input, type Refusal } from '../core.ts'
import { undelivered, undeliveredAt, type Undelivered } from '../undelivered.ts'
import { DEV_ENTRA, GRAPH } from './entra.ts'
import { DOCS, GraphError, OWNERS, ownerIn, ownerOf, type Area, type GraphBase, type GraphCall, type Owner, type Route } from './graph.ts'
import { fieldsIn, ordersOf, sorted } from './odata.ts'
import { preferences, wantsImmutable, type Moment, type Subscriptions } from './subscriptions.ts'

export interface Address { name: string; address: string }
interface Attachment {
  id: string
  /** The class behind `@odata.type`. */
  kind: 'fileAttachment' | 'itemAttachment' | 'referenceAttachment'
  name: string
  contentType: string | null
  bytes: Uint8Array
  isInline: boolean
  contentId: string | null
  modified: string
  /** A mail inside. */
  item: Mail | null
}
type Body = { contentType: 'text' | 'html'; content: string }
export interface Mail {
  /** Changes when the mail is moved. */
  id: string
  /** Stays as long as the mail is in the mailbox. */
  immutable: string
  version: number
  /** `message`, or an invitation: `eventMessageRequest`, `eventMessageResponse`, `eventMessage`. */
  type: string
  folder: string
  subject: string
  body: Body
  from: Address | null
  sender: Address | null
  to: Address[]
  cc: Address[]
  bcc: Address[]
  replyTo: Address[]
  messageId: string
  conversation: string
  /** The message ids before it, for the MIME. */
  references: string[]
  created: string
  modified: string
  received: string
  sent: string
  isRead: boolean
  isDraft: boolean
  importance: string
  categories: string[]
  flag: Record<string, unknown>
  headers: { name: string; value: string }[]
  /** Whether its sender can be proven. `bad`: somebody else has written the address, and the domain wants that refused. */
  proof: 'good' | 'none' | 'bad'
  marks: { id: string; value: string }[]
  attachments: Attachment[]
  /** What a report that a mail did not arrive is made of, as it goes over the net. */
  report?: { type: string; bytes: Buffer }
  /** Fields that only an invitation has. */
  more: Record<string, unknown>
  /** Of an invitation or an answer to one: the event in the calendar of whoever got it. Null: it is not there any more. */
  event?(): Record<string, unknown> | null
}
interface Folder { id: string; displayName: string; known: string | null; parent: string }
interface Box {
  folders: Folder[]
  mails: Mail[]
  full: boolean
  /** What has happened in which folder, the newest last, for whoever asks with a token of `delta`. */
  changes: { folder: string; mail: Mail; id: string }[]
}
/** What a token of `delta` stands for. `left`: what the next page gives. */
interface Look { owner: Owner; folder: string; at: number; left: { mail: Mail; id: string; gone: boolean }[]; since: string | null; select: string | null }

export interface MailArea extends Area {
  /** A mail arrives, as from the calendar. */
  arrive(owner: Owner, mail: Partial<Mail> & Pick<Mail, 'subject' | 'from'>): Mail
  addressOf(owner: Owner): Address
}

const MB = 1024 * 1024
/** "This operation limits the size of the attachment you can add to under 3 MB" */
const DIRECT = 3 * MB
/** "By default, this message size limit is 35 MB" */
const LARGEST_MAIL = 35 * MB
const LARGEST_CALL = 4 * MB
/** Folders of Outlook that a mailbox has only sometimes. Here none has them. */
const NOT_THERE = ['clutter', 'conflicts', 'conversationhistory', 'localfailures', 'scheduled', 'searchfolders', 'serverfailures', 'syncissues']
const KNOWN: readonly (readonly [string, string])[] = [['inbox', 'Inbox'], ['drafts', 'Drafts'], ['sentitems', 'Sent Items'], ['deleteditems', 'Deleted Items'], ['archive', 'Archive'], ['junkemail', 'Junk Email'], ['outbox', 'Outbox']]
/** The addresses that belong to the company. Another one is outside. */
const DOMAINS = [DEV_ENTRA.domain, 'acme.test', 'globex.test']

const outlook = (status: number, code: string, message: string) => new GraphError(status, code, message)
const notFound = () => outlook(404, 'ErrorItemNotFound', 'The specified object was not found in the store.')
const unescape = (text: string) => text.replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
export const escaped = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const plain = (html: string) => unescape(html.replace(/<(style|script|head)\b[\s\S]*?<\/\1>/gi, '').replace(/<br\s*\/?>|<\/(p|div|tr|li|h\d)>/gi, '\r\n').replace(/<[^>]*>/g, '')).trim()
/** "any potentially unsafe HTML (for example, JavaScript) embedded in the body property is removed" */
const harmless = (html: string) => html.replace(/<(script|iframe|object)\b[\s\S]*?<\/\1>/gi, '').replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
const textOf = (body: Body) => (body.contentType === 'html' ? plain(body.content) : body.content)
const sameAddress = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()
const recipient = (a: Address) => ({ emailAddress: { name: a.name, address: a.address } })
const newId = () => `AAMkAD${randomBytes(48).toString('base64url')}AAA=`
const hashed = (of: string) => createHash('sha256').update(of).digest('base64url')

export function createMail(base: GraphBase, subscriptions: Subscriptions): MailArea {
  const { around } = base
  const boxes = new Map<Owner, Box>()
  /** What went to somebody outside of the company. */
  const looks = new Map<string, Look>()
  let outside: { at: string; from: string; to: string[]; subject: string; text: string; message_id: string; files: string[] }[] = []
  const nowText = () => around.now().toISOString().replace(/\.\d+Z$/, 'Z')

  function boxOf(owner: Owner): Box {
    let box = boxes.get(owner)
    if (!box) {
      const root = `AAMkFO${hashed(`${owner.id}/root`)}=`
      box = { folders: KNOWN.map(([known, displayName]) => ({ id: `AAMkFO${hashed(`${owner.id}/${known}`)}=`, displayName, known, parent: root })), mails: [], full: false, changes: [] }
      boxes.set(owner, box)
    }
    return box
  }
  const folderOf = (owner: Owner, name: string): Folder | undefined => {
    const { folders } = boxOf(owner)
    const root = `AAMkFO${hashed(`${owner.id}/root`)}=`
    // the one in which all others lie, which people do not see
    if (name === root || name.toLowerCase() === 'msgfolderroot') return { id: root, displayName: 'Top of Information Store', known: 'msgfolderroot', parent: `AAMkFO${hashed(`${owner.id}/store`)}=` }
    return folders.find(f => f.id === name || f.known === name.toLowerCase())
  }
  const known = (owner: Owner, name: string) => folderOf(owner, name)!
  const addressOf = (owner: Owner): Address => ({ name: owner.name, address: owner.mail })

  // ── How a mail looks ──────────────────────────────────────────────────────────────────────────────────────────────

  const etag = (mail: Mail) => `W/"CQAAABYAAAD${hashed(`${mail.immutable}/${mail.version}`).slice(0, 28)}"`
  const sizeOf = (mail: Mail): number => Buffer.byteLength(mail.body.content) + mail.attachments.reduce((sum, a) => sum + (a.item ? sizeOf(a.item) : a.bytes.byteLength), 0)
  /** Everything Graph gives without being asked; `internetMessageHeaders` and the own marks come only with `$select` and `$expand`. */
  function shown(mail: Mail, how: { immutable?: boolean; text?: boolean; basic?: boolean } = {}): Record<string, unknown> {
    const id = how.immutable ? mail.immutable : mail.id
    const html = mail.body.contentType === 'html'
    return {
      ...(mail.type === 'message' ? {} : { '@odata.type': `#microsoft.graph.${mail.type}` }),
      '@odata.etag': etag(mail),
      id,
      createdDateTime: mail.created,
      lastModifiedDateTime: mail.modified,
      changeKey: hashed(`${mail.immutable}/${mail.version}`).slice(0, 28),
      categories: mail.categories,
      receivedDateTime: mail.received,
      sentDateTime: mail.sent,
      hasAttachments: mail.attachments.some(a => !a.isInline),
      internetMessageId: mail.messageId,
      subject: mail.subject,
      ...(how.basic ? {} : { bodyPreview: textOf(mail.body).replace(/\s+/g, ' ').slice(0, 255) }),
      importance: mail.importance,
      parentFolderId: mail.folder,
      conversationId: mail.conversation,
      conversationIndex: `AQHY${hashed(mail.messageId).slice(0, 26)}=`,
      isDeliveryReceiptRequested: mail.isDraft ? null : false,
      isReadReceiptRequested: false,
      isRead: mail.isRead,
      isDraft: mail.isDraft,
      webLink: `https://outlook.office365.com/owa/?ItemID=${encodeURIComponent(id)}&exvsurl=1&viewmodel=ReadMessageItem`,
      inferenceClassification: 'focused',
      ...(how.basic ? {} : { body: how.text ? { contentType: 'text', content: textOf(mail.body) } : { contentType: mail.body.contentType, content: html ? harmless(mail.body.content) : mail.body.content } }),
      ...(mail.sender ? { sender: recipient(mail.sender) } : {}),
      ...(mail.from ? { from: recipient(mail.from) } : {}),
      toRecipients: mail.to.map(recipient),
      ccRecipients: mail.cc.map(recipient),
      bccRecipients: mail.bcc.map(recipient),
      replyTo: mail.replyTo.map(recipient),
      flag: mail.flag,
      ...mail.more,
    }
  }
  const how = (c: GraphCall) => ({ immutable: wantsImmutable(c), text: preferences(c.call.headers.prefer)['outlook.body-content-type'] === 'text', basic: !c.permissions.some(p => /^Mail\.Read(Write)?(\.Shared)?$/.test(p)) })
  const applied = (c: GraphCall): Record<string, string> => {
    const asked = preferences(c.call.headers.prefer)
    const kept = [...(['text', 'html'].includes(asked['outlook.body-content-type'] ?? '') ? [`outlook.body-content-type="${asked['outlook.body-content-type']}"`] : []), ...(asked.idtype === 'immutableid' ? ['IdType="ImmutableId"'] : [])]
    return kept.length > 0 ? { 'preference-applied': kept.join(', ') } : {}
  }
  function shownAttachment(a: Attachment, withItem = false): Record<string, unknown> {
    return {
      '@odata.type': `#microsoft.graph.${a.kind}`,
      ...(a.kind === 'fileAttachment' ? { '@odata.mediaContentType': a.contentType } : {}),
      id: a.id,
      lastModifiedDateTime: a.modified,
      name: a.name,
      contentType: a.contentType,
      size: a.item ? sizeOf(a.item) : a.bytes.byteLength,
      isInline: a.isInline,
      ...(a.kind === 'fileAttachment' ? { contentId: a.contentId, contentLocation: null, contentBytes: Buffer.from(a.bytes).toString('base64') } : {}),
      ...(a.item && withItem ? { item: { '@odata.type': '#microsoft.graph.message', ...shown(a.item), attachments: a.item.attachments.map(inner => shownAttachment(inner)) } } : {}),
    }
  }
  /** The part of `$expand` for one name: `attachments($select=id,name)` is `$select=id,name`; undefined when it is not asked for. */
  function expanded(c: GraphCall, name: string): URLSearchParams | undefined {
    const found = new RegExp(`(?:^|,)\\s*${name}\\s*(?:\\((.*?)\\)\\s*(?:,|$)|(?=,|$))`, 'is').exec(c.query.get('$expand') ?? '')
    return found ? new URLSearchParams((found[1] ?? '').replaceAll(';', '&')) : undefined
  }
  const picked = (item: Record<string, unknown>, select: string | null) => (select === null ? item : Object.fromEntries(Object.entries(item).filter(([key]) => key.startsWith('@') || key === 'id' || select.split(',').map(s => s.trim().replace(/^microsoft\.graph\.fileAttachment\//, '')).includes(key))))
  function withMore(c: GraphCall, mail: Mail): Record<string, unknown> {
    const item = shown(mail, how(c))
    const files = expanded(c, 'attachments')
    if (files && !how(c).basic) item.attachments = mail.attachments.map(a => picked(shownAttachment(a), files.get('$select')))
    // https://learn.microsoft.com/en-us/graph/api/eventmessage-get
    const event = expanded(c, 'microsoft.graph.eventMessage/event')
    if (event && mail.event) item.event = mail.event() && picked(mail.event()!, event.get('$select'))
    const marks = /singleValueExtendedProperties\s*\(\s*\$filter\s*=\s*(.*)\)/i.exec(c.query.get('$expand') ?? '')
    if (marks) {
      const ids = [...marks[1]!.matchAll(/id eq '([^']*)'/gi)].map(found => found[1])
      const held = mail.marks.filter(mark => ids.includes(mark.id))
      if (held.length > 0) item.singleValueExtendedProperties = held
    }
    if (/(^|,)\s*internetMessageHeaders\s*(,|$)/i.test(c.query.get('$select') ?? '')) {
      // one that the mailbox has sent itself has none: https://learn.microsoft.com/en-us/answers/questions/1036993/internetmessageheaders-not-queryable-on-sent-items
      if (mail.folder !== known(c.owner, 'sentitems').id) item.internetMessageHeaders = headersOf(mail)
    }
    // What was asked for with `$expand` comes although `$select` does not name it
    const select = c.query.get('$select')
    return select === null ? item : Object.fromEntries(Object.entries(item).filter(([key]) => key === 'id' || key.startsWith('@') || key === 'attachments' || key === 'event' || key === 'singleValueExtendedProperties' || select.split(',').some(name => name.trim().toLowerCase() === key.toLowerCase())))
  }

  // ── The text of a mail as it goes over the net ────────────────────────────────────────────────────────────────────

  const word = (text: string) => (/^[\x20-\x7e]*$/.test(text) ? text : `=?utf-8?B?${Buffer.from(text).toString('base64')}?=`)
  const written = (a: Address) => (a.name === '' || a.name === a.address ? a.address : `${/^[\w .-]*$/.test(a.name) ? a.name : /^[\x20-\x7e]*$/.test(a.name) ? JSON.stringify(a.name) : word(a.name)} <${a.address}>`)
  /** What Exchange Online writes about the sender (https://learn.microsoft.com/en-us/defender-office-365/message-headers-eop-mdo#authentication-results-message-header). */
  function checked({ from, proof }: Mail): { name: string; value: string }[] {
    const domain = (from?.address.split('@')[1] ?? '').toLowerCase()
    const isInside = DOMAINS.includes(domain)
    const said = isInside && proof === 'good' ? `dkim=none (message not signed) header.d=none;dmarc=none action=none header.from=${domain};`
      : proof === 'good' ? `spf=pass (sender IP is 192.0.2.10) smtp.mailfrom=${domain}; dkim=pass (signature was verified) header.d=${domain};dmarc=pass action=none header.from=${domain};compauth=pass reason=100`
      : proof === 'none' ? `spf=none (sender IP is 203.0.113.9) smtp.mailfrom=${domain}; dkim=none (message not signed) header.d=none;dmarc=none action=none header.from=${domain};compauth=fail reason=001`
      : `spf=fail (sender IP is 203.0.113.9) smtp.mailfrom=${domain}; dkim=none (message not signed) header.d=none;dmarc=fail action=oreject header.from=${domain};compauth=fail reason=${isInside ? '601' : '000'}`
    return [{ name: 'Authentication-Results', value: said }, { name: 'X-MS-Exchange-Organization-AuthAs', value: isInside && proof === 'good' ? 'Internal' : 'Anonymous' }]
  }
  const headersOf = (mail: Mail): { name: string; value: string }[] => [
    ...(mail.isDraft ? [] : checked(mail)),
    ...(mail.isDraft ? [] : [{ name: 'Received', value: `from mail.fabrikam.test (127.0.0.1) by mail.fabrikam.test; ${new Date(mail.received).toUTCString()}` }]),
    ...(mail.from ? [{ name: 'From', value: written(mail.from) }] : []),
    ...(mail.to.length > 0 ? [{ name: 'To', value: mail.to.map(written).join(', ') }] : []),
    ...(mail.cc.length > 0 ? [{ name: 'CC', value: mail.cc.map(written).join(', ') }] : []),
    ...(mail.replyTo.length > 0 ? [{ name: 'Reply-To', value: mail.replyTo.map(written).join(', ') }] : []),
    { name: 'Subject', value: word(mail.subject) },
    { name: 'Date', value: new Date(mail.sent).toUTCString().replace('GMT', '+0000') },
    { name: 'Message-ID', value: mail.messageId },
    ...(mail.references.length > 0 ? [{ name: 'In-Reply-To', value: mail.references.at(-1)! }, { name: 'References', value: mail.references.join(' ') }] : []),
    ...mail.headers,
    { name: 'MIME-Version', value: '1.0' },
  ]
  function mimeOf(mail: Mail): string {
    const folded = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64').replace(/.{76}(?=.)/g, '$&\r\n')
    const head = headersOf(mail).map(h => `${h.name}: ${h.value}`).join('\r\n')
    const text = `Content-Type: text/${mail.body.contentType === 'html' ? 'html' : 'plain'}; charset="utf-8"\r\nContent-Transfer-Encoding: base64\r\n\r\n${folded(Buffer.from(mail.body.content))}`
    const sealed = mail.attachments.find(a => /pkcs7-mime|^multipart\/signed/.test(a.contentType ?? ''))
    if (sealed) return `${head}\r\n${sealed.contentType === 'multipart/signed' ? Buffer.from(sealed.bytes).toString('utf8') : `Content-Type: application/pkcs7-mime; smime-type=enveloped-data; name="smime.p7m"\r\nContent-Transfer-Encoding: base64\r\n\r\n${folded(sealed.bytes)}`}`
    if (mail.report) return `${head}\r\nContent-Type: ${mail.report.type}\r\n\r\n${mail.report.bytes.toString('latin1')}`
    if (mail.attachments.length === 0) return `${head}\r\n${text}`
    const line = `_000_${hashed(mail.messageId).slice(0, 24)}_`
    const parts = mail.attachments.filter(a => a.kind !== 'referenceAttachment').map(a => a.item
      ? `Content-Type: message/rfc822\r\nContent-Disposition: attachment\r\n\r\n${mimeOf(a.item)}`
      : `Content-Type: ${a.contentType ?? 'application/octet-stream'}; name="${word(a.name)}"\r\nContent-Disposition: ${a.isInline ? 'inline' : 'attachment'}; filename*=utf-8''${encodeURIComponent(a.name)}\r\n${a.contentId ? `Content-ID: <${a.contentId}>\r\n` : ''}Content-Transfer-Encoding: base64\r\n\r\n${folded(a.bytes)}`)
    return `${head}\r\nContent-Type: multipart/mixed; boundary="${line}"\r\n\r\n--${line}\r\n${[text, ...parts].join(`\r\n--${line}\r\n`)}\r\n--${line}--\r\n`
  }

  // ── What an app writes ────────────────────────────────────────────────────────────────────────────────────────────

  function addressesIn(value: unknown, field: string): Address[] {
    if (value === undefined || value === null) return []
    if (!Array.isArray(value)) throw outlook(400, 'RequestBodyRead', `The property '${field}' is a list of recipients.`)
    return value.map((entry: unknown) => {
      const given = isRecord(entry) && isRecord(entry.emailAddress) ? entry.emailAddress : null
      if (!given) throw outlook(400, 'RequestBodyRead', `An entry of '${field}' is { "emailAddress": { "address": "…" } }.`)
      const address = typeof given.address === 'string' ? given.address.trim() : ''
      const owner = OWNERS.find(o => sameAddress(o.mail, address))
      return { name: typeof given.name === 'string' && given.name !== '' ? given.name : (owner?.name ?? address), address }
    })
  }
  const WRITABLE = ['subject', 'body', 'toRecipients', 'ccRecipients', 'bccRecipients', 'replyTo', 'from', 'sender', 'importance', 'categories', 'flag', 'isRead', 'isDeliveryReceiptRequested', 'isReadReceiptRequested', 'inferenceClassification', 'internetMessageHeaders', 'singleValueExtendedProperties', 'multiValueExtendedProperties', 'attachments', 'internetMessageId', 'hasAttachments', 'parentFolderId', 'bodyPreview']
  function write(mail: Mail, body: Record<string, unknown>): void {
    const unknown = Object.keys(body).find(key => !key.startsWith('@') && !WRITABLE.includes(key))
    if (unknown) throw outlook(400, 'RequestBodyRead', `The property '${unknown.slice(0, 60)}' does not exist on type 'microsoft.graph.message'. Make sure to only use property names that are defined by the type.`)
    if (body.subject !== undefined) mail.subject = typeof body.subject === 'string' ? body.subject.slice(0, 255) : ''
    if (body.body !== undefined) {
      const given = body.body
      if (!isRecord(given) || typeof given.content !== 'string' || (given.contentType !== undefined && !/^(text|html)$/i.test(String(given.contentType)))) throw outlook(400, 'RequestBodyRead', "The property 'body' is { \"contentType\": \"text\" or \"html\", \"content\": \"…\" }.")
      mail.body = { contentType: String(given.contentType ?? 'text').toLowerCase() as Body['contentType'], content: given.content }
    }
    if (body.toRecipients !== undefined) mail.to = addressesIn(body.toRecipients, 'toRecipients')
    if (body.ccRecipients !== undefined) mail.cc = addressesIn(body.ccRecipients, 'ccRecipients')
    if (body.bccRecipients !== undefined) mail.bcc = addressesIn(body.bccRecipients, 'bccRecipients')
    if (body.replyTo !== undefined) mail.replyTo = addressesIn(body.replyTo, 'replyTo')
    if (body.from !== undefined) mail.from = addressesIn([body.from], 'from')[0]!
    if (body.importance !== undefined) {
      if (!['low', 'normal', 'high'].includes(String(body.importance).toLowerCase())) throw outlook(400, 'RequestBodyRead', "Requested value was not found: 'importance' is low, normal or high.")
      mail.importance = String(body.importance).toLowerCase()
    }
    if (Array.isArray(body.categories)) mail.categories = body.categories.map(String)
    if (isRecord(body.flag)) mail.flag = { ...mail.flag, ...body.flag }
    if (typeof body.isRead === 'boolean') mail.isRead = body.isRead
    if (body.internetMessageHeaders !== undefined) {
      const given = body.internetMessageHeaders
      if (!Array.isArray(given) || given.some((h: unknown) => !isRecord(h) || typeof h.name !== 'string' || typeof h.value !== 'string')) throw outlook(400, 'RequestBodyRead', "'internetMessageHeaders' is a list of { name, value }.")
      // "Add custom headers only when creating a message, and name them starting with x-"
      const wrong = given.find((h: { name: string }) => !/^x-/i.test(h.name)) as { name: string } | undefined
      if (wrong) throw outlook(400, 'InvalidInternetMessageHeader', `The internet message header name '${wrong.name.slice(0, 60)}' should start with 'x-' or 'X-'.`)
      if (given.length > 5) throw outlook(400, 'InvalidInternetMessageHeaderCollection', 'Maximum number of headers in one message should be less than or equal to 5.')
      mail.headers = given.map((h: { name: string; value: string }) => ({ name: h.name, value: h.value }))
    }
    if (body.singleValueExtendedProperties !== undefined) {
      const given = body.singleValueExtendedProperties
      if (!Array.isArray(given) || given.some((p: unknown) => !isRecord(p) || typeof p.value !== 'string' || !/^(String|Integer|Boolean|SystemTime|Double|Long) (0x[0-9a-f]+|\{[0-9a-f-]{36}\} (Name \S.*|Id 0x[0-9a-f]+))$/i.test(String(p.id)))) throw outlook(400, 'ErrorInvalidProperty', "The property id is invalid: it is such as 'String {66f5a359-4659-4830-9070-00047ec6ac6e} Name Color'.")
      for (const p of given as { id: string; value: string }[]) {
        mail.marks = [...mail.marks.filter(mark => mark.id !== p.id), { id: p.id, value: p.value }]
        // PS_INTERNET_HEADERS: Exchange writes such a property as a line of the head
        const [, name] = /^String \{00020386-0000-0000-c000-000000000046\} Name (\S+)$/i.exec(p.id) ?? []
        if (name !== undefined) mail.headers = [...mail.headers.filter(header => header.name.toLowerCase() !== name.toLowerCase()), { name, value: p.value }]
      }
    }
    if (body.attachments !== undefined) {
      if (!Array.isArray(body.attachments)) throw outlook(400, 'RequestBodyRead', "'attachments' is a list.")
      for (const one of body.attachments) mail.attachments.push(attachmentIn(one))
    }
  }
  function attachmentIn(given: unknown): Attachment {
    const type = isRecord(given) ? String(given['@odata.type'] ?? '').replace(/^#?microsoft\.graph\./, '') : ''
    if (!isRecord(given) || typeof given.name !== 'string' || given.name === '' || !['fileAttachment', 'itemAttachment', 'referenceAttachment'].includes(type)) throw outlook(400, 'ErrorInvalidRequest', "An attachment has '@odata.type': '#microsoft.graph.fileAttachment' and a name.")
    if (type !== 'fileAttachment') throw outlook(400, 'ErrorInvalidRequest', 'The made-up service takes a file only: an item or a link is not played here.')
    if (typeof given.contentBytes !== 'string' || !/^[A-Za-z0-9+/\s]*={0,2}\s*$/.test(given.contentBytes)) throw outlook(400, 'ErrorInvalidRequest', "'contentBytes' is the file in base64.")
    const bytes = Buffer.from(given.contentBytes, 'base64')
    return file(given.name, bytes, typeof given.contentType === 'string' ? given.contentType : typeOf(given.name), given.isInline === true, typeof given.contentId === 'string' ? given.contentId : null)
  }
  const file = (name: string, bytes: Uint8Array, contentType: string, isInline = false, contentId: string | null = null): Attachment => ({ id: `${newId().slice(0, 40)}BEgAQA=`, kind: 'fileAttachment', name, contentType, bytes, isInline, contentId, modified: nowText(), item: null })

  function fresh(owner: Owner, folder: string): Mail {
    const at = nowText()
    return {
      id: newId(), immutable: `AAkALg${randomBytes(48).toString('base64url')}=`, version: 1, type: 'message', folder: known(owner, folder).id, subject: '', body: { contentType: 'text', content: '' }, from: null, sender: null, to: [], cc: [], bcc: [], replyTo: [],
      messageId: `<${randomUUID().toUpperCase()}@mail.fabrikam.test>`, conversation: `AAQkAD${randomBytes(24).toString('base64url')}=`, references: [], created: at, modified: at, received: at, sent: at, isRead: false, isDraft: false, importance: 'normal', categories: [], flag: { flagStatus: 'notFlagged' },
      headers: [], proof: 'good', marks: [], attachments: [], more: {},
    }
  }

  // ── What happens to a mail ────────────────────────────────────────────────────────────────────────────────────────

  const moment = (mail: Mail): Moment => ({ part: mail.folder, item: { ...shown(mail), singleValueExtendedProperties: mail.marks } })
  const tell = (owner: Owner, mail: Mail, before: Moment | null, after: Moment | null) => {
    const id = String((after ?? before)!.item.id)
    for (const folder of new Set([before?.part, after?.part])) if (typeof folder === 'string') boxOf(owner).changes.push({ folder, mail, id })
    subscriptions.changed({ what: 'message', owner, before, after, id, immutable: mail.immutable, resource: `Users/${owner.id}/Messages/{id}` })
  }
  function put(owner: Owner, mail: Mail): Mail {
    boxOf(owner).mails.push(mail)
    tell(owner, mail, null, moment(mail))
    return mail
  }
  function change(owner: Owner, mail: Mail, run: () => void): void {
    const before = moment(mail)
    run()
    mail.version++
    mail.modified = nowText()
    tell(owner, mail, before, moment(mail))
  }
  /** "This creates a new copy of the message in the destination folder and removes the original message": it has another id then. */
  function move(owner: Owner, mail: Mail, folder: Folder): void {
    const before = moment(mail)
    mail.folder = folder.id
    mail.id = newId()
    mail.version++
    mail.modified = nowText()
    tell(owner, mail, before, null)
    tell(owner, mail, null, moment(mail))
  }
  function room(owner: Owner): void {
    if (boxOf(owner).full) throw outlook(507, 'ErrorQuotaExceeded', 'The mailbox has exceeded its size limit: the maximum storage quota has been reached.')
  }

  function arrive(owner: Owner, given: Partial<Mail> & Pick<Mail, 'subject' | 'from'>): Mail {
    return put(owner, { ...fresh(owner, 'inbox'), sender: given.from, to: [addressOf(owner)], ...given })
  }
  /** Exchange makes a mail of this class of each report: https://learn.microsoft.com/en-us/openspecs/exchange_server_protocols/ms-oxcmail/d0b2d172-ec08-4c01-b43f-377b860cba1b */
  function comesBack(owner: Owner, mail: Mail, address: string, why: Undelivered): void {
    const report = undelivered(why, address, headersOf(mail).map(h => `${h.name}: ${h.value}`).join('\r\n'), around.now())
    const text = /\r\n\r\n([\s\S]*?)\r\n--/.exec(report.bytes.toString('latin1'))![1]!
    arrive(owner, {
      subject: `${why === 'slow' ? 'Delivery delayed' : 'Undeliverable'}: ${mail.subject}`, from: { name: 'Microsoft Outlook', address: `postmaster@${DEV_ENTRA.domain}` }, body: { contentType: 'text', content: text }, report,
      conversation: mail.conversation, references: [mail.messageId], headers: [{ name: 'X-Failed-Recipients', value: address }, { name: 'Auto-Submitted', value: 'auto-replied' }],
      marks: [{ id: 'String 0x001A', value: `REPORT.IPM.Note.${why === 'slow' ? 'DR' : 'NDR'}` }],
    })
  }
  /** `box`: whose Sent Items it lies in then. */
  function send(c: GraphCall, box: Owner, mail: Mail, saves = true): void {
    const all = [...mail.to, ...mail.cc, ...mail.bcc]
    if (all.length === 0 || all.some(a => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(a.address))) throw outlook(400, 'ErrorInvalidRecipients', `At least one recipient is not valid.${all.length === 0 ? '' : `, Recipient '${all.find(a => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(a.address))!.address.slice(0, 100)}' is not resolved. All recipients must be resolved before a message can be submitted.`}`)
    // "The maximum total number of recipients … is 500"
    if (all.length > 500) throw outlook(400, 'ErrorExceededMessageLimit', 'The message has more than 500 recipients.')
    if (sizeOf(mail) > LARGEST_MAIL) throw outlook(413, 'ErrorMessageSizeExceeded', 'The message exceeds the maximum supported size.')
    const signedIn = c.person ? ownerOf(c.person.key)! : box
    const from = mail.from ? OWNERS.find(o => sameAddress(o.mail, mail.from!.address)) : box
    if (from !== signedIn && c.person) {
      if (!from?.open.includes(c.person.key) || !c.permissions.includes('Mail.Send.Shared')) throw outlook(403, 'ErrorSendAsDenied', 'The user account which was used to submit this request does not have the right to send mail on behalf of the specified sending account.')
    } else if (from !== box && !c.person) throw outlook(403, 'ErrorSendAsDenied', 'The user account which was used to submit this request does not have the right to send mail on behalf of the specified sending account.')
    if (saves) room(box)
    const at = nowText()
    const start = boxOf(box).mails.includes(mail) ? moment(mail) : null
    Object.assign(mail, { from: addressOf(from ?? box), sender: addressOf(signedIn), sent: at, received: at, created: start ? mail.created : at, modified: at, isDraft: false, isRead: true })
    const copy = (owner: Owner): Mail => ({ ...mail, ...fresh(owner, 'inbox'), subject: mail.subject, body: mail.body, from: mail.from, sender: mail.sender, to: mail.to, cc: mail.cc, bcc: [], replyTo: mail.replyTo, messageId: mail.messageId, conversation: mail.conversation, references: mail.references, importance: mail.importance, headers: mail.headers, attachments: mail.attachments.map(a => ({ ...a, id: `${newId().slice(0, 40)}BEgAQA=` })), marks: [] })
    if (start) {
      const { mails } = boxOf(box)
      if (saves) {
        mail.folder = known(box, 'sentitems').id
        mail.id = newId()
        mail.version++
        tell(box, mail, start, null)
        tell(box, mail, null, moment(mail))
      } else {
        mails.splice(mails.indexOf(mail), 1)
        tell(box, mail, start, null)
      }
    } else if (saves) put(box, Object.assign(mail, { folder: known(box, 'sentitems').id }))

    const away: string[] = []
    const reached = new Set<Owner>()
    for (const { address } of all) {
      const owner = OWNERS.find(o => sameAddress(o.mail, address) && !o.person?.outside)
      if (owner) {
        if (reached.has(owner)) continue
        reached.add(owner)
        if (boxOf(owner).full) comesBack(box, mail, address, 'full')
        else put(owner, copy(owner))
      } else if (DOMAINS.some(domain => address.toLowerCase().endsWith(`@${domain}`))) comesBack(box, mail, address, 'nobody')
      else {
        away.push(address)
        const why = undeliveredAt(address)
        if (why) comesBack(box, mail, address, why)
      }
    }
    if (away.length > 0) outside.push({ at, from: mail.from!.address, to: away, subject: mail.subject, text: textOf(mail.body), message_id: mail.messageId, files: mail.attachments.map(a => a.name) })
  }

  /** The answer to a mail, as a draft. */
  function answered(owner: Owner, mail: Mail, all: boolean, body: Record<string, unknown>, forward = false): Mail {
    const { comment } = body
    const message = isRecord(body.message) ? body.message : {}
    // "Specify either a comment or the body property of the message parameter. Specifying both will return an HTTP 400 Bad Request error"
    if (comment !== undefined && comment !== null && comment !== '' && message.body !== undefined) throw outlook(400, 'ErrorInvalidRequest', 'Specify either a comment or the body property of the message parameter, not both.')
    const answer = fresh(owner, 'drafts')
    const me = (a: Address) => sameAddress(a.address, owner.mail)
    answer.isDraft = true
    answer.isRead = true
    answer.from = addressOf(owner)
    answer.sender = addressOf(owner)
    answer.subject = new RegExp(`^${forward ? 'FW' : 'RE'}:`, 'i').test(mail.subject) ? mail.subject : `${forward ? 'FW' : 'RE'}: ${mail.subject}`
    if (!forward) {
      // "send the reply to the recipients in replyTo and not the recipient in the from property"
      answer.to = mail.replyTo.length > 0 ? mail.replyTo : mail.from ? (me(mail.from) ? mail.to : [mail.from]) : []
      if (all) {
        answer.to = [...answer.to, ...mail.to.filter(a => !me(a) && !answer.to.some(b => sameAddress(a.address, b.address)))]
        answer.cc = mail.cc.filter(a => !me(a) && !answer.to.some(b => sameAddress(a.address, b.address)))
      }
    } else {
      answer.to = addressesIn(body.toRecipients, 'toRecipients')
      answer.attachments = mail.attachments.map(a => ({ ...a, id: `${newId().slice(0, 40)}BEgAQA=` }))
    }
    answer.conversation = mail.conversation
    answer.references = [...mail.references, mail.messageId]
    const before = `<hr><div><b>From:</b> ${escaped(mail.from ? written(mail.from) : '')}<br><b>Sent:</b> ${mail.sent}<br><b>To:</b> ${escaped(mail.to.map(written).join('; '))}<br><b>Subject:</b> ${escaped(mail.subject)}</div><br>${mail.body.contentType === 'html' ? harmless(mail.body.content) : escaped(mail.body.content).replace(/\r?\n/g, '<br>')}`
    answer.body = { contentType: 'html', content: `<html><body>${typeof comment === 'string' && comment !== '' ? `<div>${escaped(comment).replace(/\r?\n/g, '<br>')}</div>` : ''}${before}</body></html>` }
    write(answer, message)
    return answer
  }

  // ── Search ────────────────────────────────────────────────────────────────────────────────────────────────────────

  /** `$search="from:otto subject:\"invoice 4711\" hasAttachments:true"`: all parts have to be met. */
  function searchOf(asked: string): (mail: Mail) => boolean {
    const text = /^"([\s\S]*)"$/.exec(asked.trim())?.[1]?.replaceAll('\\"', '"')
    if (text === undefined || text.trim() === '') throw outlook(400, 'BadRequest', `Syntax error: character ':' is not valid at position 4 in '${asked.slice(0, 100)}'. A search stands in quotation marks: $search="…".`)
    const names = (list: Address[]) => list.map(a => `${a.name} ${a.address}`).join(' ')
    const FIELDS: Record<string, (mail: Mail) => string> = {
      from: m => names(m.from ? [m.from] : []), to: m => names(m.to), cc: m => names(m.cc), bcc: m => names(m.bcc), recipients: m => names([...m.to, ...m.cc, ...m.bcc]), participants: m => names([...(m.from ? [m.from] : []), ...m.to, ...m.cc, ...m.bcc]),
      subject: m => m.subject, body: m => textOf(m.body), attachment: m => m.attachments.map(a => a.name).join(' '), importance: m => m.importance, kind: m => (m.type === 'message' ? 'email' : 'meetings'),
    }
    const holds = (whole: string, part: string) => {
      const [a, b] = [whole.toLowerCase(), part.toLowerCase().replace(/\*$/, '')]
      // As the search of a mailbox: the beginning of a word
      let at = a.indexOf(b)
      while (at !== -1) {
        if (at === 0 || !/[\p{L}\p{N}]/u.test(a[at - 1]!) || !/[\p{L}\p{N}]/u.test(b[0]!)) return true
        at = a.indexOf(b, at + 1)
      }
      return false
    }
    const parts = [...text.matchAll(/(?:(\w+)\s*(:|>=|<=|=|>|<)\s*)?(?:"([^"]*)"|(\S+))/g)].filter(found => !(found[1] === undefined && found[4] === 'AND'))
    const tests = parts.map(([, name, sign, quoted, bare]) => {
      const value = quoted ?? bare ?? ''
      if (name === undefined) return (m: Mail) => ['from', 'subject', 'body'].some(field => holds(FIELDS[field]!(m), value))
      const field = name.toLowerCase()
      if (field === 'hasattachments' || field === 'hasattachment') return (m: Mail) => String(m.attachments.some(a => !a.isInline)) === value.toLowerCase()
      const compare = (n: number) => (sign === '>=' ? n >= 0 : sign === '<=' ? n <= 0 : sign === '>' ? n > 0 : sign === '<' ? n < 0 : n === 0)
      if (field === 'size') return (m: Mail) => compare(sizeOf(m) - Number(value))
      if (field === 'received' || field === 'sent') {
        const day = Date.parse(value)
        return (m: Mail) => !Number.isNaN(day) && compare(Date.parse(`${(field === 'sent' ? m.sent : m.received).slice(0, 10)}T00:00:00Z`) - Date.parse(new Date(day).toISOString().slice(0, 10)))
      }
      const read = FIELDS[field]
      // A name that KQL does not know is a word like any other
      return read ? (m: Mail) => holds(read(m), value) : (m: Mail) => holds(`${m.subject} ${textOf(m.body)}`, `${name}${sign}${value}`)
    })
    return mail => tests.every(test => test(mail))
  }

  function list(c: GraphCall, folder: Folder | null): Answer {
    const { query } = c
    let mails = boxOf(c.owner).mails.filter(m => folder === null || m.folder === folder.id)
    const [filter, order, search] = [query.get('$filter'), query.get('$orderby'), query.get('$search')]
    if (search !== null) {
      if (order) throw outlook(400, 'SearchWithOrderBy', "The query parameter '$orderBy' is not supported with '$search'.")
      if (filter) throw outlook(400, 'SearchWithFilter', "The query parameter '$filter' is not supported with '$search'.")
      if (query.get('$skip') !== null && query.get('$skiptoken') === null) throw outlook(400, 'SearchWithSkip', "The query parameter '$skip' is not supported with '$search'.")
      if (how(c).basic) throw outlook(403, 'ErrorAccessDenied', 'Access is denied. Check credentials and try again.')
      const meets = searchOf(search)
      // "A $search request returns up to 1,000 results", "sorted by the date and time the message was sent"
      mails = mails.filter(meets).sort((a, b) => Date.parse(b.sent) - Date.parse(a.sent)).slice(0, 1000)
    } else {
      if (filter && order) {
        // "Properties that appear in $orderby must also appear in $filter, in the same order, before the ones that don't"
        const inFilter = fieldsIn(filter)
        if (ordersOf(order).some(({ field }, i) => inFilter[i] !== field)) throw outlook(400, 'InefficientFilter', 'The restriction or sort order is too complex for this operation.')
      }
      if (!order) mails = [...mails].reverse().sort((a, b) => Date.parse(b.received) - Date.parse(a.received))
    }
    if (how(c).basic && /body/i.test(`${filter} ${query.get('$select')}`)) throw outlook(403, 'ErrorAccessDenied', 'Access is denied. Check credentials and try again.')
    const items = mails.map((mail): { mail: Mail; item: Record<string, unknown> } => ({ mail, item: { ...withMore({ ...c, query: new URLSearchParams([...query].filter(([key]) => key !== '$select')) }, mail), singleValueExtendedProperties: mail.marks } }))
    const answer = base.list(c, order ? sorted(items.map(i => i.item), ordersOf(order)) : items.map(i => i.item), { usual: 10, most: 1000, context: `users('${c.owner.id}')/messages`, done: ['$orderby', '$search'] })
    const body = answer.body as { value: Record<string, unknown>[] }
    // The page is chosen; now each entry as it was asked for
    body.value = body.value.map(({ id }) => withMore(c, items.find(i => i.item.id === id)!.mail))
    return { ...answer, headers: applied(c) }
  }

  // ── The addresses ─────────────────────────────────────────────────────────────────────────────────────────────────

  const mailIn = (c: GraphCall): Mail => {
    const { message, folder } = c.at
    if (!/^AA[A-Za-z0-9_-]+=*$/.test(message!)) throw outlook(400, 'ErrorInvalidIdMalformed', 'Id is malformed.')
    const mail = boxOf(c.owner).mails.find(m => m.id === message || m.immutable === message)
    if (!mail || (folder !== undefined && mail.folder !== folderIn(c).id)) throw notFound()
    return mail
  }
  const folderIn = (c: GraphCall, name = c.at.folder!): Folder => {
    const folder = folderOf(c.owner, name)
    if (!folder && NOT_THERE.includes(name.toLowerCase())) throw outlook(404, 'ErrorFolderNotFound', 'The specified folder could not be found in the store.')
    if (!folder) throw /^AA/.test(name) ? notFound() : outlook(400, 'ErrorInvalidIdMalformed', 'Id is malformed.')
    return folder
  }
  const shownFolder = (owner: Owner, folder: Folder) => {
    const inside = boxOf(owner).mails.filter(m => m.folder === folder.id)
    return { id: folder.id, displayName: folder.displayName, parentFolderId: folder.parent, childFolderCount: boxOf(owner).folders.filter(f => f.parent === folder.id).length, unreadItemCount: inside.filter(m => !m.isRead).length, totalItemCount: inside.length, sizeInBytes: inside.reduce((sum, m) => sum + sizeOf(m), 0), isHidden: false }
  }
  const rootOf = (owner: Owner) => boxOf(owner).folders[0]!.parent
  const foldersBelow = (c: GraphCall, parent: string) => base.list(c, boxOf(c.owner).folders.filter(f => f.parent === parent).map(f => shownFolder(c.owner, f)), { usual: 10, context: `users('${c.owner.id}')/mailFolders` })
  function newFolder(c: GraphCall, parent: string): Answer {
    const { displayName } = c.body
    if (typeof displayName !== 'string' || displayName === '') throw outlook(400, 'ErrorInvalidRequest', "'displayName' is required.")
    const { folders } = boxOf(c.owner)
    if (folders.some(f => f.parent === parent && f.displayName.toLowerCase() === displayName.toLowerCase())) throw outlook(409, 'ErrorFolderExists', 'A folder with the specified name already exists.')
    const folder = { id: `AAMkFO${randomBytes(32).toString('base64url')}=`, displayName, known: null, parent }
    folders.push(folder)
    return { status: 201, body: shownFolder(c.owner, folder) }
  }
  const isTaken = (owner: Owner, parent: string, name: string, but: Folder) => boxOf(owner).folders.some(f => f !== but && f.parent === parent && f.displayName.toLowerCase() === name.toLowerCase())
  const taken = () => outlook(409, 'ErrorFolderExists', 'A folder with the specified name already exists.')
  /** https://learn.microsoft.com/en-us/graph/api/mailfolder-update */
  function renamed(c: GraphCall): Answer {
    const folder = folderIn(c)
    const { displayName } = c.body
    if (typeof displayName !== 'string' || displayName === '') throw outlook(400, 'ErrorInvalidRequest', "'displayName' is required.")
    if (folder.known !== null) throw outlook(400, 'ErrorInvalidRequest', 'The name of a folder of Outlook itself cannot be changed.')
    if (isTaken(c.owner, folder.parent, displayName, folder)) throw taken()
    folder.displayName = displayName
    return { status: 200, body: shownFolder(c.owner, folder) }
  }
  /** https://learn.microsoft.com/en-us/graph/api/mailfolder-move: everything in it comes along, and it keeps its id. */
  function movedFolder(c: GraphCall): Answer {
    const folder = folderIn(c)
    const to = typeof c.body.destinationId === 'string' ? folderOf(c.owner, c.body.destinationId) : undefined
    if (!to) throw outlook(404, 'ErrorItemNotFound', 'The specified folder could not be found in the store.')
    if (folder.known !== null) throw outlook(403, 'ErrorMoveDistinguishedFolder', 'Distinguished folders cannot be moved.')
    for (let at: Folder | undefined = to; at; at = boxOf(c.owner).folders.find(f => f.id === at!.parent)) if (at === folder) throw outlook(400, 'ErrorMoveCopyFailed', 'A folder cannot be moved into itself.')
    if (isTaken(c.owner, to.id, folder.displayName, folder)) throw taken()
    folder.parent = to.id
    return { status: 201, body: shownFolder(c.owner, folder) }
  }

  /** https://learn.microsoft.com/en-us/graph/api/message-delta and https://learn.microsoft.com/en-us/graph/delta-query-messages */
  function changesIn(c: GraphCall): Answer {
    const folder = folderIn(c)
    const box = boxOf(c.owner)
    const token = c.query.get('$skiptoken') ?? c.query.get('$deltatoken')
    let look: Look
    if (token === null) {
      const filter = c.query.get('$filter')
      const since = filter === null ? null : /^\s*receivedDateTime ge (\S+)\s*$/.exec(filter)?.[1]
      // "The only supported $filter expressions are $filter=receivedDateTime+ge+{value} or $filter=receivedDateTime+gt+{value}"
      if (since === undefined || c.query.get('$search') !== null) throw outlook(400, 'ErrorInvalidUrlQueryFilter', 'The query filter contains one or more invalid nodes.')
      const mails = box.mails.filter(m => m.folder === folder.id && (since === null || Date.parse(m.received) >= Date.parse(since))).sort((a, b) => Date.parse(b.received) - Date.parse(a.received))
      look = { owner: c.owner, folder: folder.id, at: box.changes.length, left: mails.map(mail => ({ mail, id: mail.id, gone: false })), since, select: c.query.get('$select') }
    } else {
      const found = looks.get(token)
      if (!found || found.owner !== c.owner || found.folder !== folder.id) throw outlook(410, 'SyncStateNotFound', 'The sync state generation is not found; the sync token is too old or invalid.')
      look = found
      if (c.query.get('$deltatoken') !== null) {
        const since = look.since === null ? 0 : Date.parse(look.since)
        const left = new Map(box.changes.slice(look.at).filter(one => one.folder === folder.id && Date.parse(one.mail.received) >= since).map(({ mail, id }) => [mail, { mail, id, gone: mail.folder !== folder.id || !box.mails.includes(mail) }]))
        look = { ...look, at: box.changes.length, left: [...left.values()] }
      }
    }
    const asked = Number(preferences(c.call.headers.prefer)['odata.maxpagesize'] ?? 10)
    const size = Math.min(asked, c.call.pageSize ?? Infinity)
    const isEnd = look.left.length <= size
    const next = randomBytes(24).toString('base64url')
    looks.set(next, { ...look, left: look.left.slice(size) })
    const { immutable } = how(c)
    return {
      status: 200, headers: applied(c),
      body: {
        '@odata.context': `${GRAPH}/v1.0/$metadata#Collection(message)`,
        value: look.left.slice(0, size).map(({ mail, id, gone }) => (gone ? { '@removed': { reason: 'deleted' }, id: immutable ? mail.immutable : id } : withMore({ ...c, query: new URLSearchParams(look.select === null ? {} : { $select: look.select }) }, mail))),
        [isEnd ? '@odata.deltaLink' : '@odata.nextLink']: `${base.address(c.path)}?${new URLSearchParams({ [isEnd ? '$deltatoken' : '$skiptoken']: next })}`,
      },
    }
  }
  const attachmentsIn = (c: GraphCall): Attachment => {
    const found = mailIn(c).attachments.find(a => a.id === c.at.attachment)
    if (!found) throw notFound()
    return found
  }
  const draftIn = (c: GraphCall): Mail => {
    const mail = mailIn(c)
    if (!mail.isDraft) throw outlook(400, 'ErrorInvalidOperation', 'The operation can only be performed on a draft message.')
    return mail
  }
  const mimeRefused = (c: GraphCall) => {
    if (c.call.body.byteLength > 0 && mediaType(c.call.headers) === 'text/plain') throw outlook(501, 'NotImplemented', 'The made-up service does not play a mail in MIME format: send JSON.')
  }
  const small = (c: GraphCall) => {
    if (c.call.body.byteLength > LARGEST_CALL) throw outlook(413, 'RequestEntityTooLarge', 'The request has more than 4 MB. Attach a large file with an upload session.')
  }
  const reads = ['Mail.ReadBasic', 'Mail.Read', 'Mail.ReadWrite']
  const readsApp = ['Mail.ReadBasic.All', 'Mail.Read', 'Mail.ReadWrite']
  const READ = { person: reads, app: readsApp, shared: ['Mail.Read.Shared', 'Mail.ReadWrite.Shared'] }
  const CONTENT = { person: ['Mail.Read', 'Mail.ReadWrite'], app: ['Mail.Read', 'Mail.ReadWrite'], shared: ['Mail.Read.Shared', 'Mail.ReadWrite.Shared'] }
  const WRITE = { person: ['Mail.ReadWrite'], app: ['Mail.ReadWrite'], shared: ['Mail.ReadWrite.Shared'] }
  const SEND = { person: ['Mail.Send'], app: ['Mail.Send'], shared: ['Mail.Send.Shared'] }

  /** Each address of a mail also stands below its folder. */
  const both = (route: Route): Route[] => [route, { ...route, on: route.on.replace('~/messages', '~/mailFolders/{folder}/messages') }]
  const one = (c: GraphCall, mail: Mail, status = 200): Answer => ({ status, headers: applied(c), body: { '@odata.context': `${GRAPH}/v1.0/$metadata#users('${c.owner.id}')/messages/$entity`, ...withMore(c, mail) } })
  const answerRoute = (name: string, all: boolean, forward: boolean): Route[] => [
    ...both({
      on: `POST ~/messages/{message}/create${name[0]!.toUpperCase()}${name.slice(1)}`,
      ...WRITE,
      run(c) {
        mimeRefused(c)
        room(c.owner)
        return one(c, put(c.owner, answered(c.owner, mailIn(c), all, c.body, forward)), 201)
      },
    }),
    ...both({
      on: `POST ~/messages/{message}/${name}`,
      ...SEND,
      run(c) {
        mimeRefused(c)
        send(c, c.owner, answered(c.owner, mailIn(c), all, c.body, forward))
        return { status: 202 }
      },
    }),
  ]

  subscriptions.watch('message', {
    type: '#Microsoft.Graph.Message',
    resources: ['~/messages', '~/mailFolders/{folder}/messages'],
    person: reads,
    app: readsApp,
    longest: 10_080,
    changes: ['created', 'updated', 'deleted'],
    part: (owner, name) => folderOf(owner, name)?.id ?? null,
  })

  return {
    speaks: 'outlook',
    addressOf,
    arrive,
    // "10,000 API requests in a 10 minute period", for one app and one mailbox
    limit: c => around.limits.take(`outlook/${c.owner?.id ?? ''}`, 10_000, 10_000 / 600),
    routes: [
      { on: 'GET ~/mailFolders', ...READ, run: c => foldersBelow(c, rootOf(c.owner)) },
      { on: 'POST ~/mailFolders', ...WRITE, run: c => newFolder(c, rootOf(c.owner)) },
      // https://learn.microsoft.com/en-us/graph/api/mailfolder-list-childfolders
      { on: 'GET ~/mailFolders/{folder}/childFolders', ...READ, run: c => foldersBelow(c, folderIn(c).id) },
      { on: 'POST ~/mailFolders/{folder}/childFolders', ...WRITE, run: c => newFolder(c, folderIn(c).id) },
      { on: 'GET ~/mailFolders/{folder}', ...READ, run: c => base.one(c, shownFolder(c.owner, folderIn(c))) },
      { on: 'PATCH ~/mailFolders/{folder}', ...WRITE, run: renamed },
      { on: 'POST ~/mailFolders/{folder}/move', ...WRITE, run: movedFolder },
      { on: 'GET ~/mailFolders/{folder}/messages/delta', ...READ, run: changesIn },
      { on: 'GET ~/messages', ...READ, run: c => list(c, null) },
      { on: 'GET ~/mailFolders/{folder}/messages', ...READ, run: c => list(c, folderIn(c)) },
      ...both({ on: 'GET ~/messages/{message}', ...READ, run: c => one(c, mailIn(c)) }),
      ...both({ on: 'GET ~/messages/{message}/$value', ...CONTENT, run: c => ({ status: 200, headers: { 'content-type': 'text/plain' }, body: mimeOf(mailIn(c)) }) }),
      ...both({
        on: 'POST ~/messages',
        ...WRITE,
        run(c) {
          mimeRefused(c)
          small(c)
          room(c.owner)
          const mail = Object.assign(fresh(c.owner, 'drafts'), { isDraft: true, isRead: true })
          write(mail, c.body)
          return one(c, put(c.owner, mail), 201)
        },
      }),
      ...both({
        on: 'PATCH ~/messages/{message}',
        ...WRITE,
        run(c) {
          const mail = mailIn(c)
          const match = c.call.headers['if-match']
          if (match !== undefined && match !== '*' && match !== etag(mail)) throw outlook(412, 'ErrorIrresolvableConflict', "The send or update operation could not be performed because the change key passed in the request does not match the current change key for the item.")
          // Subject, body and recipients: "Updatable only if isDraft = true"
          const held = ['subject', 'body', 'toRecipients', 'ccRecipients', 'bccRecipients', 'replyTo', 'from', 'sender', 'internetMessageId'].find(field => c.body[field] !== undefined)
          if (!mail.isDraft && held) throw outlook(400, 'ErrorInvalidPropertySet', `The property '${held}' can only be changed on a draft message.`)
          if (c.body.internetMessageHeaders !== undefined) throw outlook(400, 'ErrorInvalidPropertySet', 'internetMessageHeaders can only be set when a message is created.')
          if (c.body.attachments !== undefined) throw outlook(400, 'ErrorInvalidPropertySet', 'Attachments have an address of their own.')
          const next = structuredClone(mail)
          write(next, c.body)
          change(c.owner, mail, () => Object.assign(mail, next))
          return one(c, mail)
        },
      }),
      ...both({
        on: 'DELETE ~/messages/{message}',
        ...WRITE,
        run(c) {
          const mail = mailIn(c)
          const bin = known(c.owner, 'deleteditems')
          const { mails } = boxOf(c.owner)
          if (mail.folder === bin.id) {
            mails.splice(mails.indexOf(mail), 1)
            tell(c.owner, mail, moment(mail), null)
          } else move(c.owner, mail, bin)
          return { status: 204 }
        },
      }),
      ...both({
        on: 'POST ~/messages/{message}/move',
        ...WRITE,
        run(c) {
          const mail = mailIn(c)
          if (typeof c.body.destinationId !== 'string') throw outlook(400, 'ErrorInvalidRequest', "'destinationId' is required: the id of a folder, or a name such as archive.")
          const folder = folderOf(c.owner, c.body.destinationId)
          if (!folder) throw outlook(404, 'ErrorItemNotFound', 'The specified folder could not be found in the store.')
          move(c.owner, mail, folder)
          return one(c, mail, 201)
        },
      }),
      // https://learn.microsoft.com/en-us/graph/api/message-copy: the number that it had on its way stays
      ...both({
        on: 'POST ~/messages/{message}/copy',
        ...WRITE,
        run(c) {
          const mail = mailIn(c)
          const folder = typeof c.body.destinationId === 'string' ? folderOf(c.owner, c.body.destinationId) : undefined
          if (!folder) throw outlook(404, 'ErrorItemNotFound', 'The specified folder could not be found in the store.')
          room(c.owner)
          return one(c, put(c.owner, { ...structuredClone(mail), id: newId(), immutable: `AAkALg${randomBytes(48).toString('base64url')}=`, version: 1, folder: folder.id, modified: nowText() }), 201)
        },
      }),
      ...both({
        on: 'POST ~/messages/{message}/send',
        ...SEND,
        run(c) {
          send(c, c.owner, draftIn(c))
          return { status: 202 }
        },
      }),
      {
        on: 'POST ~/sendMail',
        ...SEND,
        run(c) {
          mimeRefused(c)
          small(c)
          const message = c.body.message ?? c.body.Message
          if (!isRecord(message)) throw outlook(400, 'ErrorInvalidRequest', "'message' is required.")
          const mail = Object.assign(fresh(c.owner, 'sentitems'), { from: addressOf(c.owner) })
          write(mail, message)
          send(c, c.owner, mail, (c.body.saveToSentItems ?? c.body.SaveToSentItems) !== false)
          return { status: 202 }
        },
      },
      ...answerRoute('reply', false, false),
      ...answerRoute('replyAll', true, false),
      ...answerRoute('forward', false, true),
      ...both({
        on: 'GET ~/messages/{message}/attachments',
        ...CONTENT,
        run(c) {
          // only a file has one, and Graph looks for it on what all kinds have
          if (/(^|,)\s*content(Id|Location|Bytes)\s*(,|$)/i.test(c.query.get('$select') ?? '')) throw outlook(400, 'RequestBroker--ParseUri', "Could not find a property named 'contentId' on type 'Microsoft.OutlookServices.Attachment'.")
          const items = mailIn(c).attachments.map(a => shownAttachment(a, /itemattachment\/item/i.test(c.query.get('$expand') ?? '')))
          return base.list(c, items, { usual: 1000, context: `users('${c.owner.id}')/messages/attachments` })
        },
      }),
      ...both({
        on: 'POST ~/messages/{message}/attachments',
        ...WRITE,
        run(c) {
          const mail = draftIn(c)
          small(c)
          room(c.owner)
          const added = attachmentIn(c.body)
          change(c.owner, mail, () => void mail.attachments.push(added))
          return { status: 201, body: shownAttachment(added) }
        },
      }),
      ...both({
        on: 'POST ~/messages/{message}/attachments/createUploadSession',
        ...WRITE,
        run(c) {
          const mail = draftIn(c)
          const item = c.body.AttachmentItem ?? c.body.attachmentItem
          if (!isRecord(item) || typeof item.name !== 'string' || typeof item.size !== 'number' || String(item.attachmentType).toLowerCase() !== 'file') throw outlook(400, 'ErrorInvalidRequest', "'AttachmentItem' is { \"attachmentType\": \"file\", \"name\": \"…\", \"size\": 3483322 }.")
          if (item.size < DIRECT) throw outlook(400, 'ErrorAttachmentSizeShouldNotBeLessThanMinimumSize', 'The attachment size should be 3 MB or more. Add a smaller file with one POST.')
          if (item.size > 150 * MB) throw outlook(413, 'ErrorAttachmentSizeLimitExceeded', 'The attachment is larger than 150 MB.')
          const { name, size } = item
          const session = base.files.uploadToMail(`/Users('${c.owner.id}@${DEV_ENTRA.tenantId}')/Messages('${mail.id}')`, (bytes) => {
            if (bytes.byteLength !== size) return { status: 400, body: { error: { code: 'ErrorInvalidRequest', message: 'The size is another one than was said.' } } }
            const added = file(name, bytes, typeof item.contentType === 'string' ? item.contentType : typeOf(name), item.isInline === true, typeof item.contentId === 'string' ? item.contentId : null)
            change(c.owner, mail, () => void mail.attachments.push(added))
            return { status: 201, headers: { location: `https://outlook.office.com/api/v2.0/Users('${c.owner.id}@${DEV_ENTRA.tenantId}')/Messages('${mail.id}')/Attachments('${added.id}')` } }
          })
          return { status: 201, body: session }
        },
      }),
      ...both({ on: 'GET ~/messages/{message}/attachments/{attachment}', ...CONTENT, run: c => base.one(c, shownAttachment(attachmentsIn(c), /itemattachment\/item/i.test(c.query.get('$expand') ?? ''))) }),
      ...both({
        on: 'GET ~/messages/{message}/attachments/{attachment}/$value',
        ...CONTENT,
        run(c) {
          const found = attachmentsIn(c)
          return { status: 200, headers: { 'content-type': found.item ? 'text/plain' : (found.contentType ?? 'application/octet-stream') }, body: found.item ? mimeOf(found.item) : found.bytes }
        },
      }),
      ...both({
        on: 'DELETE ~/messages/{message}/attachments/{attachment}',
        ...WRITE,
        run(c) {
          const [mail, found] = [draftIn(c), attachmentsIn(c)]
          change(c.owner, mail, () => {
            mail.attachments = mail.attachments.filter(a => a !== found)
          })
          return { status: 204 }
        },
      }),
    ],
    commands: {
      mail: {
        takes: '`{ to, from, subject, text? or html?, name?, written_to?, cc?, reply_to?, files?: [{ name, text or base64, type?, cid? }], mail_inside?: { from, subject, text, files? }, answers?: "<message id>", headers?: { "x-…": "…" }, proof?: "good" \\| "none" \\| "bad", sealed?: "signed" \\| "encrypted", importance?, received? }` a mail arrives in the mailbox of a person (`mia`), or of `invoices@fabrikam.test` or `service-desk@fabrikam.test`. `from` is a person, or any address',
        run(input) {
          const owner = ownerIn(input.to)
          const mail = incoming(owner, input)
          if (boxOf(owner).full) return { delivered: false, why: 'the mailbox is full: the sender gets the mail back' }
          put(owner, mail)
          return { delivered: true, id: mail.id, immutable_id: mail.immutable, message_id: mail.messageId, conversation: mail.conversation }
        },
      },
      mailbox: {
        takes: '`{ mailbox, full?: true, empty?: true, forget_changes?: true }` a mailbox is full (507 ErrorQuotaExceeded) or has room again, or everything in it is gone; the tokens of `delta` of all mailboxes are too old (410)',
        run(input) {
          onlyFields(input, 'mailbox', 'full', 'empty', 'forget_changes')
          if (input.forget_changes !== undefined) looks.clear()
          const box = boxOf(ownerIn(input.mailbox))
          if (input.full !== undefined) box.full = input.full === true
          if (input.empty === true) box.mails = []
          return { full: box.full, mails: box.mails.length }
        },
      },
      mark: {
        takes: '`{ mailbox, id, read?, folder? }` the owner of the mailbox reads a mail in Outlook, or moves it, while the app works on it',
        run(input) {
          onlyFields(input, 'mailbox', 'id', 'read', 'folder')
          const owner = ownerIn(input.mailbox)
          const mail = boxOf(owner).mails.find(m => m.id === input.id || m.immutable === input.id || m.messageId === input.id)
          if (!mail) throw new BadCommand('there is no such mail in this mailbox')
          if (typeof input.read === 'boolean') change(owner, mail, () => void (mail.isRead = input.read === true))
          if (input.folder !== undefined) {
            const folder = folderOf(owner, textIn(input, 'folder'))
            if (!folder) throw new BadCommand(`folder is one of ${boxOf(owner).folders.map(f => f.known ?? f.id).join(', ')}`)
            move(owner, mail, folder)
          }
          return { id: mail.id, immutable_id: mail.immutable }
        },
      },
    },
    state: () => ({
      mailboxes: Object.fromEntries([...boxes].filter(([, box]) => box.mails.length > 0 || box.full).map(([owner, box]) => [owner.person?.key ?? owner.mail, {
        full: box.full,
        ...Object.fromEntries(box.folders.map(folder => [folder.known ?? folder.displayName, box.mails.filter(m => m.folder === folder.id).map(m => ({ id: m.id, message_id: m.messageId, from: m.from?.address ?? null, sender: m.sender?.address ?? null, to: m.to.map(a => a.address), cc: m.cc.map(a => a.address), bcc: m.bcc.map(a => a.address), subject: m.subject, text: textOf(m.body), read: m.isRead, draft: m.isDraft, files: m.attachments.map(a => ({ name: a.name, size: a.item ? sizeOf(a.item) : a.bytes.byteLength })), conversation: m.conversation, headers: m.headers, marks: m.marks, type: m.type })) as unknown[]] as const).filter(([, mails]) => mails.length > 0)),
      }])),
      mail_to_outside: outside,
    }),
    reset() {
      boxes.clear()
      looks.clear()
      outside = []
    },
  }

  function incoming(owner: Owner, input: Input): Mail {
    onlyFields(input, 'to', 'from', 'name', 'subject', 'text', 'html', 'written_to', 'cc', 'reply_to', 'files', 'mail_inside', 'answers', 'headers', 'proof', 'sealed', 'importance', 'received')
    if (input.proof !== undefined && !['good', 'none', 'bad'].includes(String(input.proof))) throw new BadCommand('proof is good, none or bad')
    const who = (value: unknown, name?: unknown): Address => {
      const person = PEOPLE.find(p => p.key === value) ?? OWNERS.find(o => o.mail === value)
      const address = person ? ('email' in person ? person.email : person.mail) : String(value ?? '')
      if (!/^\S+@\S+$/.test(address)) throw new BadCommand(`an address is a person (${PEOPLE.map(p => p.key).join(', ')}) or something such as billing@northwind.test`)
      return { name: typeof name === 'string' ? name : (person?.name ?? address), address }
    }
    const from = who(input.from, input.name)
    const html = typeof input.html === 'string'
    const answers = typeof input.answers === 'string' ? [...boxes.values()].flatMap(b => b.mails).find(m => m.messageId === input.answers || m.id === input.answers) : undefined
    if (input.answers !== undefined && !answers) throw new BadCommand('answers is the message_id of a mail that is there')
    const mail: Mail = {
      ...fresh(owner, 'inbox'),
      subject: textIn(input, 'subject', answers ? `RE: ${answers.subject}` : ''),
      body: html ? { contentType: 'html', content: input.html as string } : { contentType: 'text', content: textIn(input, 'text', '') },
      from,
      sender: from,
      to: input.written_to === undefined ? [addressOf(owner)] : (Array.isArray(input.written_to) ? input.written_to : [input.written_to]).map(a => who(a)),
      cc: (Array.isArray(input.cc) ? input.cc : []).map(a => who(a)),
      replyTo: input.reply_to === undefined ? [] : [who(input.reply_to)],
      attachments: filesIn(input).map(f => file(f.name, f.bytes, f.type, f.cid !== undefined, f.cid ?? null)),
      headers: isRecord(input.headers) ? Object.entries(input.headers).map(([name, value]) => ({ name, value: String(value) })) : [],
      proof: (input.proof ?? 'good') as Mail['proof'],
      importance: textIn(input, 'importance', 'normal'),
      messageId: `<${randomUUID()}@${from.address.split('@')[1]}>`,
      ...(answers ? { conversation: answers.conversation, references: [...answers.references, answers.messageId] } : {}),
    }
    if (typeof input.received === 'string') {
      if (Number.isNaN(Date.parse(input.received))) throw new BadCommand('received is a time such as 2026-12-28T09:00:00Z')
      mail.received = mail.sent = mail.created = mail.modified = new Date(input.received).toISOString().replace(/\.\d+Z$/, 'Z')
    }
    if (input.mail_inside !== undefined) {
      if (!isRecord(input.mail_inside)) throw new BadCommand('mail_inside is a mail: { from, subject, text, files? }')
      const inner = incoming(owner, input.mail_inside)
      mail.attachments.push({ ...file(inner.subject, new Uint8Array(), ''), kind: 'itemAttachment', contentType: null, item: inner })
    }
    if (input.sealed !== undefined) {
      // As Graph shows a mail with S/MIME: one file `smime.p7m`, and no text
      if (input.sealed !== 'signed' && input.sealed !== 'encrypted') throw new BadCommand('sealed is signed or encrypted')
      const inner = mimeOf(mail)
      const signed = input.sealed === 'signed'
      const bytes = signed ? Buffer.from(`Content-Type: multipart/signed; protocol="application/pkcs7-signature"; micalg=sha-256; boundary="signed"\r\n\r\n--signed\r\n${inner}\r\n--signed\r\nContent-Type: application/pkcs7-signature; name="smime.p7s"\r\n\r\nbWFkZSB1cA==\r\n--signed--\r\n`) : randomBytes(Math.max(256, inner.length))
      mail.attachments = [file('smime.p7m', bytes, signed ? 'multipart/signed' : 'application/x-pkcs7-mime')]
      mail.body = { contentType: 'text', content: '' }
      mail.type = 'message'
    }
    return mail
  }
}

export const MAIL_FOLLOWS = [`${DOCS}/api/resources/message`, `${DOCS}/api/message-copy`, `${DOCS}/api/message-delta`, `${DOCS}/delta-query-messages`, `${DOCS}/api/mailfolder-update`, `${DOCS}/api/mailfolder-move`, `${DOCS}/search-query-parameter`, `${DOCS}/outlook-large-attachments`, `${DOCS}/outlook-immutable-id`, `${DOCS}/outlook-send-mail-from-other-user`, `${DOCS}/api/subscription-post-subscriptions`, `${DOCS}/change-notifications-delivery-webhooks`, `${DOCS}/outlook-change-notifications-overview`]
export const MAIL_REFUSALS: readonly Refusal[] = [
  { what: 'A shared mailbox that is not open to the person, or without a permission with `.Shared`', answer: '403 ErrorAccessDenied', document: `${DOCS}/outlook-share-messages-folders` },
  { what: 'The body of a mail for an app with Mail.ReadBasic', answer: 'the body is left out; 403 ErrorAccessDenied for a search or a file', document: `${DOCS}/permissions-reference` },
  { what: '`$orderby` with a `$filter` that does not begin with the same fields', answer: '400 InefficientFilter', document: `${DOCS}/api/user-list-messages#using-filter-and-orderby-in-the-same-query` },
  { what: '`$search` without quotation marks, or together with `$filter` or `$orderby`', answer: '400', document: `${DOCS}/search-query-parameter` },
  { what: 'A change of the text or the recipients of a mail that is no draft', answer: '400 ErrorInvalidPropertySet', document: `${DOCS}/api/message-update` },
  { what: 'An answer with a comment and a body', answer: '400 ErrorInvalidRequest', document: `${DOCS}/api/message-reply` },
  { what: 'A file of 3 MB or more without an upload session, and a smaller one with a session', answer: '413, and 400 ErrorAttachmentSizeShouldNotBeLessThanMinimumSize', document: `${DOCS}/outlook-large-attachments#errors` },
  { what: 'More than 35 MB in one mail, or more than 500 recipients', answer: '413 ErrorMessageSizeExceeded, 400 ErrorExceededMessageLimit', document: `${DOCS}/api/attachment-createuploadsession` },
  { what: '`contentId` of a file in `$select` without `microsoft.graph.fileAttachment/` before it', answer: '400 RequestBroker--ParseUri', document: `${DOCS}/api/resources/fileattachment` },
  { what: 'A mail to somebody of the company who is not there or whose mailbox is full, or outside to `nobody@…`, `full@…` or `slow@…`', answer: 'it is sent, and the report that it did not arrive, or that it is late, comes into the mailbox', document: 'https://learn.microsoft.com/en-us/exchange/mail-flow/non-delivery-reports-and-bounce-messages/non-delivery-reports-and-bounce-messages' },
  { what: 'Sending for somebody else without the right', answer: '403 ErrorSendAsDenied', document: `${DOCS}/outlook-send-mail-from-other-user` },
  { what: 'A mail that was moved, by its old id', answer: '404 ErrorItemNotFound', document: `${DOCS}/outlook-immutable-id` },
  { what: 'An own header that does not begin with `x-`, or one that is added later', answer: '400 InvalidInternetMessageHeader', document: `${DOCS}/api/resources/message` },
  { what: 'A folder with a name that is there already, or a folder of Outlook itself that somebody moves', answer: '409 ErrorFolderExists, 403 ErrorMoveDistinguishedFolder', document: `${DOCS}/errors` },
  { what: 'A token of `delta` that is too old, or a filter with it that is no time', answer: '410 SyncStateNotFound, 400', document: `${DOCS}/api/message-delta` },
  { what: 'A mailbox that is full', answer: '507 ErrorQuotaExceeded', document: `${DOCS}/errors` },
  { what: 'More than 10,000 calls in ten minutes for one mailbox', answer: '429 TooManyRequests with Retry-After', document: `${DOCS}/throttling-limits#limits-per-mailbox` },
  { what: 'A subscription whose address does not give the token back, lasts too long, or is there already', answer: '400 ValidationError, 409', document: `${DOCS}/change-notifications-delivery-webhooks` },
  { what: "A subscription to somebody else's mailbox with the rights of a person", answer: '403', document: `${DOCS}/outlook-change-notifications-overview#request-permissions` },
]

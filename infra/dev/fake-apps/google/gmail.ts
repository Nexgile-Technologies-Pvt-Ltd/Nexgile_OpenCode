/**
 * The mailboxes of the made-up Google Workspace (BAS-3, #1982): what the Gmail API does.
 *
 * - https://developers.google.com/workspace/gmail/api/reference/rest and the guides beside it
 * - https://developers.google.com/workspace/gmail/api/guides/push (messages about changes by Pub/Sub)
 * - https://developers.google.com/workspace/gmail/api/guides/sync (the history of a mailbox)
 * - https://developers.google.com/workspace/gmail/api/reference/quota
 */
import { randomBytes } from 'node:crypto'
import { BadCommand, filesIn, listIn, onlyFields, textIn, type Input, type Refusal } from '../core.ts'
import { undelivered, undeliveredAt } from '../undelivered.ts'
import { accountIn, accountOf, ofCompany, type Account } from './accounts.ts'
import { GOOGLE_DOCS, GoogleError, invalid, notFound, rateLimit, type Api, type Base, type GoogleCall, type Route } from './base.ts'
import { addressesOf, everyPart, headerOf, readMail, textOfPart, wordsOf, writeMail, type Header, type Part } from './mime.ts'
import type { PubSub } from './pubsub.ts'
import { scopesOf } from './scopes.ts'
import { searchOf, type Searchable } from './search.ts'

export const GMAIL_HOST = 'gmail.googleapis.com'
const DOCS = `${GOOGLE_DOCS}/gmail/api`
const MB = 1024 * 1024
/** The largest mail that Gmail takes: https://gmail.googleapis.com/$discovery/rest?version=v1 (`maxSize`) */
const LARGEST = 35 * MB
const WEEK = 7 * 86_400_000

interface Mail {
  id: string
  thread: string
  labels: Set<string>
  raw: Buffer
  read: Part
  at: number
  history: string
}
interface Label { id: string; name: string; messageListVisibility: string; labelListVisibility: string; color?: unknown }
type Kind = 'messageAdded' | 'messageDeleted' | 'labelAdded' | 'labelRemoved'
interface Change { id: string; kind: Kind; mail: { id: string; threadId: string; labelIds: string[] }; labels: string[] }
interface Watch { topic: string; labels: string[]; without: boolean; until: number }
interface Box {
  account: Account
  mails: Map<string, Mail>
  /** Draft id → the id of its message, which is another one after each change. */
  drafts: Map<string, string>
  labels: Label[]
  counter: number
  changes: Change[]
  /** Changes up to this one are forgotten. */
  forgotten: number
  watch: Watch | null
  told: number
  dropped: number
  /** How many recipients the account may still write to today; null: the usual 2,000. */
  left: number
}

const SYSTEM = ['CHAT', 'SENT', 'INBOX', 'IMPORTANT', 'TRASH', 'DRAFT', 'SPAM', 'CATEGORY_FORUMS', 'CATEGORY_UPDATES', 'CATEGORY_PERSONAL', 'CATEGORY_PROMOTIONS', 'CATEGORY_SOCIAL', 'STARRED', 'UNREAD']
/** "Can be manually applied: no" */
const NOT_BY_HAND = ['SENT', 'DRAFT', 'CHAT']
/** "2,000 per day": https://support.google.com/a/answer/166852 */
const A_DAY = 2000

/** https://developers.google.com/workspace/gmail/api/reference/quota */
const UNITS: Record<string, number> = {
  'POST drafts': 10, 'GET drafts/{id}': 20, 'DELETE drafts/{id}': 10, 'GET drafts': 5, 'POST drafts/send': 100, 'PUT drafts/{id}': 15, 'GET profile': 1, 'GET history': 2, 'POST labels': 5, 'DELETE labels/{id}': 5, 'GET labels/{id}': 1, 'GET labels': 1, 'PUT labels/{id}': 5, 'PATCH labels/{id}': 5,
  'GET messages/{id}/attachments/{attachment}': 20, 'POST messages/batchDelete': 50, 'POST messages/batchModify': 50, 'DELETE messages/{id}': 10, 'GET messages/{id}': 20, 'GET messages': 5, 'POST messages/{id}/modify': 5, 'POST messages/send': 100, 'POST messages/{id}/trash': 20, 'POST messages/{id}/untrash': 5,
  'GET settings/sendAs': 1, 'GET settings/sendAs/{mail}': 1, 'POST stop': 50, 'GET threads/{id}': 40, 'GET threads': 10, 'POST threads/{id}/modify': 10, 'POST threads/{id}/trash': 20, 'POST threads/{id}/untrash': 10, 'DELETE threads/{id}': 20, 'POST watch': 100,
}
/** "The per-minute quota limit" of a project and of a person. */
const MOST = { project: 1_200_000, person: 6000 }

const ALL = 'https://mail.google.com/'
const READ = scopesOf(ALL, 'gmail.modify', 'gmail.readonly', 'gmail.messages', 'gmail.messages.readonly')
const READ_ABOUT = [...READ, ...scopesOf('gmail.metadata')]
const CHANGE = scopesOf(ALL, 'gmail.modify', 'gmail.messages', 'gmail.messages.modify', 'gmail.messages.delete')
const TRASH = scopesOf(ALL, 'gmail.modify', 'gmail.messages', 'gmail.messages.delete')
const DELETE = scopesOf(ALL, 'gmail.messages', 'gmail.messages.delete')
const SEND = scopesOf(ALL, 'gmail.modify', 'gmail.compose', 'gmail.send', 'gmail.send.self')
const DRAFTS = scopesOf(ALL, 'gmail.modify', 'gmail.compose', 'gmail.drafts')
const READ_DRAFTS = [...DRAFTS, ...scopesOf('gmail.readonly', 'gmail.drafts.readonly')]
const WATCHES = scopesOf(ALL, 'gmail.modify', 'gmail.readonly', 'gmail.metadata')
const READ_LABELS = [...WATCHES, ...scopesOf('gmail.labels', 'gmail.labels.readonly')]
const LABELS = scopesOf(ALL, 'gmail.modify', 'gmail.labels')

const id16 = () => `19${randomBytes(7).toString('hex')}`
const base64url = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64').replaceAll('+', '-').replaceAll('/', '_')
/** Google takes both alphabets, with and without the signs at the end. */
function unbase64(value: unknown): Buffer | null {
  if (typeof value !== 'string' || !/^[A-Za-z0-9+/_-]*={0,2}$/.test(value.replace(/\s/g, ''))) return null
  return Buffer.from(value.replaceAll('-', '+').replaceAll('_', '/'), 'base64')
}
const escaped = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
const plain = (html: string) => html.replace(/<(style|script|head)\b[\s\S]*?<\/\1>/gi, '').replace(/<br\s*\/?>|<\/(p|div|tr|li|h\d)>/gi, '\n').replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&').trim()
/** Whether the sender of a mail can be proven. `bad`: somebody else has written the address, and the domain wants that refused. */
type Proof = 'good' | 'none' | 'bad'
/** What Google writes about it above everything that came with the mail (https://support.google.com/a/answer/13198639). */
function checked(from: string, proof: Proof): Header {
  const domain = (from.split('@')[1] ?? '').toLowerCase()
  const said = proof === 'good' ? `dkim=pass header.i=@${domain} header.s=s1 header.b=Zm9v; spf=pass (google.com: domain of ${from} designates 192.0.2.10 as permitted sender) smtp.mailfrom=${from}; dmarc=pass (p=REJECT sp=REJECT dis=NONE) header.from=${domain}`
    : proof === 'none' ? `spf=none (google.com: ${from} does not designate permitted sender hosts) smtp.mailfrom=${from}`
    : `spf=fail (google.com: domain of ${from} does not designate 203.0.113.9 as permitted sender) smtp.mailfrom=${from}; dmarc=fail (p=REJECT sp=REJECT dis=NONE) header.from=${domain}`
  return { name: 'Authentication-Results', value: `mx.google.com; ${said}` }
}
/** What Google writes above that when it puts the mail into a mailbox: into which one, and for which address it came (https://www.rfc-editor.org/rfc/rfc9228). */
const takenIn = (mailbox: string, address: string, raw: Buffer): Buffer =>
  Buffer.concat([Buffer.from(`Delivered-To: ${mailbox}\r\nReceived: from mail.example.test (mail.example.test. [192.0.2.10]) by mx.google.com with ESMTPS id ${randomBytes(8).toString('hex')} for <${address}> (version=TLS1_3)\r\n`, 'latin1'), raw])
/** Without `Re:` and `Fwd:`: "The Subject headers must match." */
const subjectOf = (mail: Part) => (headerOf(mail, 'Subject') ?? '').replace(/^\s*((re|aw|fwd?|wg)\s*:\s*)+/i, '').trim().toLowerCase()
const idsIn = (text: string | undefined): string[] => text?.match(/<[^<>\s]+>/g) ?? []
function bodyText(mail: Part): string {
  const parts = everyPart(mail).filter(p => p.filename === '' && p.parts.length === 0)
  const text = parts.find(p => p.type === 'text/plain')
  if (text) return textOfPart(text)
  const html = parts.find(p => p.type === 'text/html')
  return html ? plain(textOfPart(html)) : ''
}

export interface Gmail extends Api {
  /** A mail arrives, as from the calendar or from a shared file. */
  arrive(to: string, mail: { from: { name: string; mail: string }; subject: string; text?: string; html?: string; files?: readonly { name: string; type: string; bytes: Uint8Array; cid?: string }[]; body?: { type: string; bytes: Uint8Array }; headers?: readonly Header[] }): void
}

export function createGmail(base: Base, pubsub: PubSub): Gmail {
  const { around, identity } = base
  let boxes = new Map<string, Box>()
  let outside: { at: string; from: string; to: string[]; subject: string; text: string; message_id: string; files: string[] }[] = []
  const now = () => around.now().getTime()

  function boxOf(account: Account): Box {
    let box = boxes.get(account.mail)
    if (!box) {
      box = { account, mails: new Map(), drafts: new Map(), labels: [], counter: 1000, changes: [], forgotten: 0, watch: null, told: 0, dropped: 0, left: A_DAY }
      boxes.set(account.mail, box)
    }
    return box
  }
  /** `me`, or the address of whom the token is for. Nobody opens the mailbox of somebody else over the API. */
  function boxIn(c: GoogleCall): Box {
    const asked = c.at.user!.toLowerCase()
    if (asked !== 'me' && asked !== c.account.mail) throw new GoogleError(403, 'forbidden', `Delegation denied for ${c.account.mail}`)
    if (!['person', 'mailbox'].includes(c.account.kind)) throw new GoogleError(400, 'failedPrecondition', 'Precondition check failed.', { state: 'FAILED_PRECONDITION' })
    return boxOf(c.account)
  }
  const mailIn = (box: Box, id: string): Mail => {
    if (!/^[0-9a-f]{1,16}$/i.test(id)) throw invalid('Invalid id value')
    const found = box.mails.get(id)
    if (!found) throw notFound()
    return found
  }

  // ── Changes, and who hears of them ────────────────────────────────────────────────────────────────────────────────

  const brief = (mail: Mail) => ({ id: mail.id, threadId: mail.thread, labelIds: [...mail.labels] })
  function changed(box: Box, mail: Mail, kind: Kind, labels: readonly string[] = [...mail.labels]): void {
    // "History IDs increase chronologically but are not contiguous"
    box.counter += 1 + (around.next() % 7)
    mail.history = String(box.counter)
    box.changes.push({ id: mail.history, kind, mail: brief(mail), labels: [...labels] })
    const { watch } = box
    if (!watch || watch.until <= now()) return
    const touched = [...mail.labels, ...labels]
    if (watch.labels.length > 0 && watch.labels.some(l => touched.includes(l)) === watch.without) return
    // "a maximum notification rate of one event per second. The service drops any user notifications exceeding that rate"
    if (now() - box.told < 1000) box.dropped++
    else tell(box, watch)
  }
  function tell(box: Box, watch: Watch): void {
    box.told = now()
    pubsub.publish(watch.topic, { emailAddress: box.account.mail, historyId: box.counter })
  }
  function relabel(box: Box, mail: Mail, add: readonly string[], remove: readonly string[]): void {
    const added = add.filter(l => !mail.labels.has(l))
    const removed = remove.filter(l => mail.labels.has(l))
    for (const l of added) mail.labels.add(l)
    for (const l of removed) mail.labels.delete(l)
    if (added.length > 0) changed(box, mail, 'labelAdded', added)
    if (removed.length > 0) changed(box, mail, 'labelRemoved', removed)
  }
  function remove(box: Box, mail: Mail): void {
    box.mails.delete(mail.id)
    for (const [draft, id] of box.drafts) if (id === mail.id) box.drafts.delete(draft)
    changed(box, mail, 'messageDeleted')
  }

  // ── How a mail looks ──────────────────────────────────────────────────────────────────────────────────────────────

  const isFile = (part: Part) => part.filename !== '' || (part.parts.length === 0 && part.type !== 'text/plain' && part.type !== 'text/html')
  const attachmentId = (mail: Mail, part: Part) => `ANGjdJ${Buffer.from(`${mail.id}/${part.id || 'all'}`).toString('base64url')}`
  function shownPart(mail: Mail, part: Part, headers: Header[] = part.headers): Record<string, unknown> {
    return {
      partId: part.id,
      mimeType: part.type,
      filename: part.filename,
      headers,
      body: part.parts.length > 0 || part.type.startsWith('multipart/') ? { size: 0 } : isFile(part) ? { attachmentId: attachmentId(mail, part), size: part.bytes.byteLength } : { size: part.bytes.byteLength, ...(part.bytes.byteLength > 0 ? { data: base64url(part.bytes) } : {}) },
      ...(part.parts.length > 0 ? { parts: part.parts.map(p => shownPart(mail, p)) } : {}),
    }
  }
  function shown(mail: Mail, format: string, names: readonly string[] = []): Record<string, unknown> {
    const about = { ...brief(mail), snippet: escaped(bodyText(mail.read).replace(/\s+/g, ' ').trim().slice(0, 200)), historyId: mail.history, internalDate: String(mail.at), sizeEstimate: mail.raw.byteLength }
    if (format === 'minimal') return about
    if (format === 'raw') return { ...about, raw: base64url(mail.raw) }
    if (format === 'full') return { ...about, payload: shownPart(mail, mail.read) }
    const wanted = names.map(n => n.toLowerCase())
    return { ...about, payload: { partId: '', mimeType: mail.read.type, filename: '', headers: mail.read.headers.filter(h => wanted.length === 0 || wanted.includes(h.name.toLowerCase())), body: { size: 0 } } }
  }
  /** Only headers and labels for an app that has no scope but `gmail.metadata`. */
  const onlyAbout = (c: GoogleCall) => !READ.some(s => c.scopes.includes(s))
  function formatIn(c: GoogleCall): string {
    const format = (c.query.get('format') ?? 'full').toLowerCase()
    if (!['minimal', 'full', 'raw', 'metadata'].includes(format)) throw invalid(`Invalid value at 'format' (type.googleapis.com/google.apps.gmail.v1.GetMessageRequest.Format), "${format.slice(0, 40)}"`)
    if (onlyAbout(c) && (format === 'full' || format === 'raw') && !READ_DRAFTS.some(s => c.scopes.includes(s))) throw new GoogleError(403, 'forbidden', `Metadata scope doesn't allow format ${format.toUpperCase()}`)
    return format
  }

  const searchable = (box: Box, mail: Mail): Searchable => {
    const header = (name: string) => headerOf(mail.read, name) ?? ''
    return {
      from: header('From'), to: header('To'), cc: header('Cc'), bcc: header('Bcc'), subject: header('Subject'), text: bodyText(mail.read), files: everyPart(mail.read).filter(p => p.filename !== '').map(p => p.filename),
      labels: [...mail.labels].flatMap(id => [id, ...box.labels.filter(l => l.id === id).map(l => l.name)]), list: header('List-ID'), messageId: header('Message-ID'), date: mail.at, size: mail.raw.byteLength,
    }
  }
  /** The newest first. Trash and spam only when somebody asks for them. */
  function found(c: GoogleCall, box: Box): Mail[] {
    const q = c.query.get('q')
    if (q && onlyAbout(c)) throw new GoogleError(403, 'forbidden', "Metadata scope does not support 'q' parameter")
    const labels = c.query.getAll('labelIds')
    for (const label of labels) knownLabel(box, label)
    const search = q ? searchOf(q, now()) : null
    const everything = c.query.get('includeSpamTrash') === 'true' || search?.anywhere || labels.some(l => l === 'TRASH' || l === 'SPAM')
    return [...box.mails.values()]
      .filter(m => labels.every(l => m.labels.has(l)) && (everything || !(m.labels.has('TRASH') || m.labels.has('SPAM'))) && (search === null || search.test(searchable(box, m), box.account.mail)))
      .sort((a, b) => b.at - a.at || Number(b.history) - Number(a.history))
  }

  // ── Labels ────────────────────────────────────────────────────────────────────────────────────────────────────────

  const labelOf = (box: Box, id: string): Label | undefined => box.labels.find(l => l.id === id) ?? (SYSTEM.includes(id) ? { id, name: id, messageListVisibility: 'hide', labelListVisibility: 'labelHide' } : undefined)
  function knownLabel(box: Box, id: string): Label {
    const label = labelOf(box, id)
    if (!label) throw invalid(`Invalid label: ${id.slice(0, 100)}`)
    return label
  }
  const shownLabel = (l: Label) => ({ id: l.id, name: l.name, ...(SYSTEM.includes(l.id) && !['CHAT', 'CATEGORY_PERSONAL'].includes(l.id) ? {} : { messageListVisibility: l.messageListVisibility, labelListVisibility: l.labelListVisibility }), type: SYSTEM.includes(l.id) ? 'system' : 'user', ...(l.color ? { color: l.color } : {}) })
  function countedLabel(box: Box, l: Label): Record<string, unknown> {
    const mails = [...box.mails.values()].filter(m => m.labels.has(l.id))
    const unread = mails.filter(m => m.labels.has('UNREAD'))
    const threads = (list: readonly Mail[]) => new Set(list.map(m => m.thread)).size
    return { ...shownLabel(l), messagesTotal: mails.length, messagesUnread: unread.length, threadsTotal: threads(mails), threadsUnread: threads(unread) }
  }
  function nameIn(c: GoogleCall, box: Box, except?: Label): string {
    const { name } = c.body
    if (typeof name !== 'string' || name.trim() === '' || name.length > 225) throw invalid('Invalid label name')
    if (SYSTEM.includes(name.toUpperCase())) throw invalid('Invalid label name')
    const wanted = name.trim().toLowerCase()
    if (box.labels.some(l => l !== except && l.name.toLowerCase() === wanted)) throw new GoogleError(409, 'aborted', 'Label name exists or conflicts', { state: 'ABORTED' })
    return name.trim()
  }
  function visibility(c: GoogleCall, before: Pick<Label, 'messageListVisibility' | 'labelListVisibility'>): Pick<Label, 'messageListVisibility' | 'labelListVisibility'> {
    const { messageListVisibility = before.messageListVisibility, labelListVisibility = before.labelListVisibility } = c.body
    if (!['show', 'hide'].includes(messageListVisibility as string)) throw invalid('messageListVisibility is show or hide')
    if (!['labelShow', 'labelShowIfUnread', 'labelHide'].includes(labelListVisibility as string)) throw invalid('labelListVisibility is labelShow, labelShowIfUnread or labelHide')
    return { messageListVisibility: messageListVisibility as string, labelListVisibility: labelListVisibility as string }
  }
  function labelsIn(c: GoogleCall, box: Box): { add: string[]; remove: string[] } {
    const list = (field: string): string[] => {
      const value = c.body[field] ?? []
      if (!Array.isArray(value) || value.some(v => typeof v !== 'string')) throw invalid(`Invalid value at '${field}': a list of ids of labels.`)
      if (value.length > 100) throw invalid(`Too many labels in ${field}: at most 100.`)
      for (const id of value as string[]) {
        knownLabel(box, id)
        if (NOT_BY_HAND.includes(id)) throw invalid(`Invalid label: ${id}`)
      }
      return value as string[]
    }
    const [add, remove] = [list('addLabelIds'), list('removeLabelIds')]
    if (add.length + remove.length === 0) throw invalid('No label add or removes specified')
    if (add.some(l => remove.includes(l))) throw invalid('Cannot both add and remove the same label')
    return { add, remove }
  }

  // ── Writing ───────────────────────────────────────────────────────────────────────────────────────────────────────

  const put = (box: Box, raw: Buffer, read: Part, thread: string, labels: readonly string[], id = id16()): Mail => {
    const mail: Mail = { id, thread, labels: new Set(labels), raw, read, at: now(), history: '0' }
    box.mails.set(mail.id, mail)
    changed(box, mail, 'messageAdded')
    return mail
  }
  /** The conversation of an answer: the one of the mail that it names, when the subject is the same. */
  function threadFor(box: Box, read: Part): string | null {
    const before = [...idsIn(headerOf(read, 'In-Reply-To')), ...idsIn(headerOf(read, 'References'))]
    const known = [...box.mails.values()].find(m => before.includes(headerOf(m.read, 'Message-ID') ?? '') && subjectOf(m.read) === subjectOf(read))
    return known?.thread ?? null
  }
  /**
   * "To be part of a thread, … the requested threadId must be specified, the References and In-Reply-To headers must be set, and the
   * Subject headers must match." Otherwise the mail begins a conversation of its own.
   */
  function threadIn(box: Box, asked: unknown, read: Part): string {
    if (asked === undefined || asked === '') return id16()
    if (typeof asked !== 'string' || !/^[0-9a-f]{1,16}$/i.test(asked)) throw invalid('Invalid thread_id value')
    const inThread = [...box.mails.values()].filter(m => m.thread === asked)
    if (inThread.length === 0) throw notFound()
    return threadFor(box, read) === asked || inThread.some(m => m.labels.has('DRAFT') && idsIn(headerOf(read, 'In-Reply-To')).length === 0 && inThread.length === 1) ? asked : id16()
  }

  /** What the app wrote, as it goes out: with the address of the account, a date and an id of Gmail. */
  function written(c: GoogleCall, given: Record<string, unknown>, box: Box): { raw: Buffer; read: Part } {
    const raw = c.media ? Buffer.from(c.media.bytes) : unbase64(given.raw)
    if (c.media && c.media.type !== 'message/rfc822') throw invalid('Media type is not supported: a mail is message/rfc822.')
    if (given.raw !== undefined && raw === null) throw invalid('Invalid value at \'message.raw\' (TYPE_BYTES), Base64 decoding failed for the text that was given.')
    if (!raw || raw.byteLength === 0) throw invalid("'raw' RFC822 payload message string or uploading message via /upload/* URL required")
    if (raw.byteLength > LARGEST) throw new GoogleError(413, 'uploadTooLarge', `Request is too large: a mail has at most ${LARGEST} bytes.`)
    const text = raw.toString('latin1')
    const cut = /\r?\n\r?\n/.exec(text)
    const head = (cut ? text.slice(0, cut.index) : text).split(/\r?\n(?![ \t])/).filter(line => line.includes(':'))
    const name = (line: string) => line.slice(0, line.indexOf(':')).trim().toLowerCase()
    const own = addressesOf(wordsOf(head.find(l => name(l) === 'from')?.replace(/^[^:]*:/, '') ?? ''))?.[0]
    // Another sender than the account and its confirmed addresses is replaced
    const kept = head.filter(l => !['date', 'message-id', 'received', 'return-path'].includes(name(l)) && !(name(l) === 'from' && own?.mail.toLowerCase() !== box.account.mail))
    const lines = [
      ...(own?.mail.toLowerCase() === box.account.mail ? [] : [`From: ${box.account.name} <${box.account.mail}>`]),
      ...kept,
      `Date: ${around.now().toUTCString().replace('GMT', '+0000')}`,
      `Message-ID: <CA+${randomBytes(24).toString('base64url')}@mail.gmail.com>`,
      ...(kept.some(l => name(l) === 'mime-version') ? [] : ['MIME-Version: 1.0']),
    ]
    const whole = Buffer.from(`${lines.join('\r\n')}\r\n\r\n${cut ? text.slice(cut.index + cut[0].length) : ''}`, 'latin1')
    return { raw: whole, read: readMail(whole) }
  }
  function recipientsOf(read: Part, needed: boolean): { name: string; mail: string }[] {
    const all = ['To', 'Cc', 'Bcc'].flatMap(field => {
      const list = addressesOf(headerOf(read, field))
      if (list === null) throw invalid(`Invalid ${field} header`)
      return list
    })
    if (needed && all.length === 0) throw invalid('Recipient address required')
    return all
  }

  function deliver(from: Account, raw: Buffer, read: Part, to: readonly { mail: string }[]): void {
    // Nobody sees who else got a hidden copy
    const text = raw.toString('latin1')
    const cut = text.search(/\r?\n\r?\n/)
    const by = checked(from.mail, 'good')
    const open = Buffer.from(`${by.name}: ${by.value}\r\n` + text.slice(0, cut).replace(/(^|\r\n)bcc:.*(\r\n[ \t].*)*/gi, '') + text.slice(cut), 'latin1')
    const about = { at: around.now().toISOString(), from: from.mail, subject: headerOf(read, 'Subject') ?? '', text: bodyText(read), message_id: headerOf(read, 'Message-ID') ?? '', files: everyPart(read).filter(isFile).map(p => p.filename) }
    const ways = to.flatMap(t => {
      const account = accountOf(t.mail)
      return (account?.kind === 'group' ? account.members : [t.mail.toLowerCase()]).map(mail => [mail, t.mail] as const)
    })
    const mails = [...new Set(ways.map(([mail]) => mail))]
    const away = mails.filter(m => !ofCompany(m))
    if (away.length > 0) outside.push({ ...about, to: away })
    for (const mail of mails) {
      const account = accountOf(mail)
      if (ofCompany(mail) && account && ['person', 'mailbox'].includes(account.kind) && identity.isThere(account)) {
        const box = boxOf(account)
        const came = takenIn(account.mail, ways.find(([one]) => one === mail)![1], open)
        const spread = readMail(came)
        put(box, came, spread, threadFor(box, spread) ?? id16(), ['UNREAD', 'IMPORTANT', 'CATEGORY_PERSONAL', 'INBOX'])
        continue
      }
      const why = ofCompany(mail) ? 'nobody' : undeliveredAt(mail)
      if (why === null) continue
      const id = headerOf(read, 'Message-ID') ?? ''
      const head = open.toString('latin1').slice(0, open.toString('latin1').search(/\r?\n\r?\n/))
      arrive(from.mail, {
        from: { name: 'Mail Delivery Subsystem', mail: 'mailer-daemon@googlemail.com' }, subject: `Delivery Status Notification (${why === 'slow' ? 'Delay' : 'Failure'})`, body: undelivered(why, mail, head, around.now()),
        headers: [{ name: 'In-Reply-To', value: id }, { name: 'References', value: id }, { name: 'X-Failed-Recipients', value: mail }, { name: 'Auto-Submitted', value: 'auto-replied' }],
      })
    }
  }
  const arrive: Gmail['arrive'] = (to, mail) => {
    const raw = writeMail({
      headers: [{ name: 'From', value: mail.from.name ? `"${mail.from.name.replaceAll('"', "'")}" <${mail.from.mail}>` : mail.from.mail }, { name: 'To', value: to }, { name: 'Subject', value: mail.subject }, { name: 'Date', value: around.now().toUTCString().replace('GMT', '+0000') }, { name: 'Message-ID', value: `<${randomBytes(12).toString('hex')}@${mail.from.mail.split('@')[1]}>` }, ...(mail.headers ?? [])],
      ...(mail.text === undefined ? {} : { text: mail.text }), ...(mail.html === undefined ? {} : { html: mail.html }), ...(mail.files ? { files: mail.files } : {}), ...(mail.body ? { body: mail.body } : {}),
    })
    const account = accountOf(to)
    for (const box of account?.kind === 'group' ? account.members.map(m => boxOf(accountOf(m)!)) : account && ['person', 'mailbox'].includes(account.kind) ? [boxOf(account)] : []) {
      const came = takenIn(box.account.mail, to, raw)
      const read = readMail(came)
      put(box, came, read, threadFor(box, read) ?? id16(), ['UNREAD', 'CATEGORY_PERSONAL', 'INBOX'])
    }
  }

  function send(c: GoogleCall, box: Box, mail: { raw: Buffer; read: Part }, thread: string): Mail {
    const to = recipientsOf(mail.read, true)
    if (to.length > 500) throw invalid('Too many recipients: at most 500.')
    if (!SEND.some(s => c.scopes.includes(s) && !s.endsWith('.self')) && to.some(t => t.mail.toLowerCase() !== box.account.mail)) throw new GoogleError(403, 'forbidden', 'This scope only lets the app send a mail to the person themselves.')
    if (box.left < to.length) throw new GoogleError(429, 'userRateLimitExceeded', `User-rate limit exceeded.  Retry after ${new Date(now() + 86_400_000).toISOString()}  (Mail sending)`, { domain: 'usageLimits' })
    box.left -= to.length
    const sent = put(box, mail.raw, mail.read, thread, ['SENT'])
    deliver(box.account, mail.raw, mail.read, to)
    // Somebody who writes to themselves has one mail with both labels
    const own = [...box.mails.values()].find(m => m !== sent && !m.labels.has('DRAFT') && headerOf(m.read, 'Message-ID') === headerOf(mail.read, 'Message-ID'))
    if (own) {
      box.mails.delete(own.id)
      box.changes = box.changes.filter(change => change.mail.id !== own.id)
      relabel(box, sent, ['INBOX', 'UNREAD'], [])
    }
    return sent
  }
  const messageIn = (c: GoogleCall): Record<string, unknown> => {
    const { message } = c.body
    if (message === undefined && c.media) return {}
    if (typeof message !== 'object' || message === null || Array.isArray(message)) throw invalid('Missing draft message')
    const odd = Object.keys(message).find(key => !MESSAGE.includes(key))
    if (odd) throw invalid(`Invalid JSON payload received. Unknown name "${odd.slice(0, 80)}" at 'draft.message': Cannot find field.`)
    return message as Record<string, unknown>
  }
  const draftIn = (box: Box, id: unknown): Mail => {
    const found = typeof id === 'string' ? box.drafts.get(id) : undefined
    if (!found) throw notFound()
    return box.mails.get(found)!
  }
  const MESSAGE = ['id', 'threadId', 'labelIds', 'snippet', 'historyId', 'internalDate', 'payload', 'sizeEstimate', 'raw']

  // ── The history ───────────────────────────────────────────────────────────────────────────────────────────────────

  function history(c: GoogleCall): Record<string, unknown> {
    const box = boxIn(c)
    const start = c.query.get('startHistoryId')
    if (start === null || !/^\d+$/.test(start)) throw invalid(start === null ? 'Missing/invalid parameter: startHistoryId' : `Invalid value at 'start_history_id' (TYPE_UINT64), "${start.slice(0, 40)}"`)
    // "If the startHistoryId supplied is out of range, the API returns an HTTP 404 error response": read everything once
    if (Number(start) < box.forgotten || Number(start) > box.counter) throw notFound()
    const kinds = c.query.getAll('historyTypes')
    for (const kind of kinds) if (!['messageAdded', 'messageDeleted', 'labelAdded', 'labelRemoved'].includes(kind)) throw invalid(`Invalid value at 'history_types' (type.googleapis.com/google.apps.gmail.v1.ListHistoryRequest.HistoryType), "${kind.slice(0, 40)}"`)
    const label = c.query.get('labelId')
    const changes = box.changes.filter(change => Number(change.id) > Number(start) && (kinds.length === 0 || kinds.includes(change.kind)) && (label === null || change.mail.labelIds.includes(label) || change.labels.includes(label)))
    const { items, next } = base.page(c, changes, { usual: 100, most: 500 })
    const FIELD = { messageAdded: 'messagesAdded', messageDeleted: 'messagesDeleted', labelAdded: 'labelsAdded', labelRemoved: 'labelsRemoved' } as const
    return {
      ...(items.length > 0 ? { history: items.map(change => ({ id: change.id, messages: [{ id: change.mail.id, threadId: change.mail.threadId }], [FIELD[change.kind]]: [{ message: change.mail, ...(change.kind.startsWith('label') ? { labelIds: change.labels } : {}) }] })) } : {}),
      ...next,
      historyId: String(box.counter),
    }
  }

  // ── Conversations ─────────────────────────────────────────────────────────────────────────────────────────────────

  const threadOf = (box: Box, id: string): Mail[] => {
    if (!/^[0-9a-f]{1,16}$/i.test(id)) throw invalid('Invalid id value')
    const mails = [...box.mails.values()].filter(m => m.thread === id).sort((a, b) => a.at - b.at)
    if (mails.length === 0) throw notFound()
    return mails
  }
  const lastOf = (mails: readonly Mail[]) => String(Math.max(...mails.map(m => Number(m.history))))
  const shownThread = (id: string, mails: readonly Mail[], format: string, names?: readonly string[]) => ({ id, historyId: lastOf(mails), messages: mails.map(m => shown(m, format, names)) })

  const BASE = '/gmail/v1/users/{user}'
  const LIST = ['q', 'labelIds', 'maxResults', 'pageToken', 'includeSpamTrash']
  const ok = (body: unknown) => ({ status: 200, body })
  const nothing = { status: 204 }
  const routes: Route[] = [
    { on: `GET ${BASE}/profile`, scopes: [...WATCHES, ...scopesOf('gmail.compose')], run: c => ok({ emailAddress: boxIn(c).account.mail, messagesTotal: boxIn(c).mails.size, threadsTotal: new Set([...boxIn(c).mails.values()].map(m => m.thread)).size, historyId: String(boxIn(c).counter) }) },
    {
      on: `GET ${BASE}/messages`, scopes: READ_ABOUT, query: LIST,
      run(c) {
        const all = found(c, boxIn(c))
        const { items, next } = base.page(c, all, { usual: 100, most: 500 })
        return ok({ ...(items.length > 0 ? { messages: items.map(m => ({ id: m.id, threadId: m.thread })) } : {}), ...next, resultSizeEstimate: all.length })
      },
    },
    {
      on: `POST ${BASE}/messages/send`, scopes: SEND, body: MESSAGE, upload: LARGEST,
      run(c) {
        const box = boxIn(c)
        const mail = written(c, c.body, box)
        return ok(brief(send(c, box, mail, threadIn(box, c.body.threadId, mail.read))))
      },
    },
    {
      on: `POST ${BASE}/messages/batchModify`, scopes: CHANGE, body: ['ids', 'addLabelIds', 'removeLabelIds'],
      run(c) {
        const box = boxIn(c)
        const ids = c.body.ids
        if (!Array.isArray(ids) || ids.length === 0) throw invalid('No message ids specified')
        if (ids.length > 1000) throw invalid('Too many message ids: at most 1000.')
        const { add, remove: away } = labelsIn(c, box)
        // "Provides no guarantees that messages were deleted or even existed at all": one that is not there is passed over
        for (const id of ids) {
          const mail = box.mails.get(String(id))
          if (mail && !mail.labels.has('DRAFT')) relabel(box, mail, add, away)
        }
        return nothing
      },
    },
    {
      on: `POST ${BASE}/messages/batchDelete`, scopes: DELETE, body: ['ids'],
      run(c) {
        const box = boxIn(c)
        const ids = c.body.ids
        if (!Array.isArray(ids) || ids.length === 0 || ids.length > 1000) throw invalid('ids has 1 to 1000 ids of messages.')
        for (const id of ids) if (box.mails.has(String(id))) remove(box, box.mails.get(String(id))!)
        return nothing
      },
    },
    { on: `GET ${BASE}/messages/{id}`, scopes: READ_ABOUT, query: ['format', 'metadataHeaders'], run: c => ok(shown(mailIn(boxIn(c), c.at.id!), formatIn(c), c.query.getAll('metadataHeaders'))) },
    { on: `DELETE ${BASE}/messages/{id}`, scopes: DELETE, run: c => (remove(boxIn(c), mailIn(boxIn(c), c.at.id!)), nothing) },
    {
      on: `POST ${BASE}/messages/{id}/modify`, scopes: CHANGE, body: ['addLabelIds', 'removeLabelIds'],
      run(c) {
        const box = boxIn(c)
        const mail = mailIn(box, c.at.id!)
        const { add, remove: away } = labelsIn(c, box)
        // "You can't apply labels to draft messages"
        if (mail.labels.has('DRAFT') && add.length > 0) throw invalid('Invalid label: a draft takes no label')
        relabel(box, mail, add, away)
        return ok(brief(mail))
      },
    },
    { on: `POST ${BASE}/messages/{id}/trash`, scopes: TRASH, run: c => (relabel(boxIn(c), mailIn(boxIn(c), c.at.id!), ['TRASH'], ['INBOX']), ok(brief(mailIn(boxIn(c), c.at.id!)))) },
    { on: `POST ${BASE}/messages/{id}/untrash`, scopes: TRASH, run: c => (relabel(boxIn(c), mailIn(boxIn(c), c.at.id!), [], ['TRASH']), ok(brief(mailIn(boxIn(c), c.at.id!)))) },
    {
      on: `GET ${BASE}/messages/{id}/attachments/{attachment}`, scopes: READ,
      run(c) {
        const mail = mailIn(boxIn(c), c.at.id!)
        const part = everyPart(mail.read).find(p => attachmentId(mail, p) === c.at.attachment)
        if (!part) throw invalid('Invalid attachment token')
        return ok({ attachmentId: c.at.attachment, size: part.bytes.byteLength, data: base64url(part.bytes) })
      },
    },
    {
      on: `GET ${BASE}/drafts`, scopes: READ_DRAFTS, query: LIST,
      run(c) {
        const box = boxIn(c)
        const mails = found(c, box)
        const all = [...box.drafts].filter(([, id]) => mails.some(m => m.id === id)).reverse()
        const { items, next } = base.page(c, all, { usual: 100, most: 500 })
        return ok({ ...(items.length > 0 ? { drafts: items.map(([id, message]) => ({ id, message: { id: message, threadId: box.mails.get(message)!.thread } })) } : {}), ...next, resultSizeEstimate: all.length })
      },
    },
    {
      on: `POST ${BASE}/drafts`, scopes: [...DRAFTS, ...scopesOf('gmail.drafts.create')], body: ['id', 'message'], upload: LARGEST,
      run(c) {
        const box = boxIn(c)
        const message = messageIn(c)
        const mail = written(c, message, box)
        recipientsOf(mail.read, false)
        const made = put(box, mail.raw, mail.read, threadIn(box, message.threadId, mail.read), ['DRAFT'])
        const id = `r-${BigInt(`0x${randomBytes(7).toString('hex')}`)}`
        box.drafts.set(id, made.id)
        return ok({ id, message: brief(made) })
      },
    },
    {
      on: `POST ${BASE}/drafts/send`, scopes: scopesOf(ALL, 'gmail.modify', 'gmail.compose'), body: ['id', 'message'], upload: LARGEST,
      run(c) {
        const box = boxIn(c)
        const draft = draftIn(box, c.body.id)
        // "If you want to send a draft with an updated message", the body holds it too
        const mail = c.body.message === undefined && !c.media ? { raw: draft.raw, read: draft.read } : written(c, messageIn(c), box)
        const sent = send(c, box, mail, draft.thread)
        remove(box, draft)
        return ok(brief(sent))
      },
    },
    { on: `GET ${BASE}/drafts/{id}`, scopes: READ_DRAFTS, query: ['format'], run: c => ok({ id: c.at.id, message: shown(draftIn(boxIn(c), c.at.id), formatIn(c)) }) },
    {
      on: `PUT ${BASE}/drafts/{id}`, scopes: DRAFTS, body: ['id', 'message'], upload: LARGEST,
      run(c) {
        const box = boxIn(c)
        const old = draftIn(box, c.at.id)
        const mail = written(c, messageIn(c), box)
        recipientsOf(mail.read, false)
        // "the draft's message is replaced": it gets another id, and the draft keeps its own
        const made = put(box, mail.raw, mail.read, old.thread, ['DRAFT'])
        remove(box, old)
        box.drafts.set(c.at.id!, made.id)
        return ok({ id: c.at.id, message: brief(made) })
      },
    },
    { on: `DELETE ${BASE}/drafts/{id}`, scopes: DRAFTS, run: c => (remove(boxIn(c), draftIn(boxIn(c), c.at.id)), nothing) },
    {
      on: `GET ${BASE}/threads`, scopes: READ_ABOUT, query: LIST,
      run(c) {
        const box = boxIn(c)
        const ids = [...new Set(found(c, box).map(m => m.thread))]
        const { items, next } = base.page(c, ids, { usual: 100, most: 500 })
        return ok({ ...(items.length > 0 ? { threads: items.map(id => ({ id, snippet: shown(threadOf(box, id).at(-1)!, 'minimal').snippet, historyId: lastOf(threadOf(box, id)) })) } : {}), ...next, resultSizeEstimate: ids.length })
      },
    },
    { on: `GET ${BASE}/threads/{id}`, scopes: READ_ABOUT, query: ['format', 'metadataHeaders'], run: c => ok(shownThread(c.at.id!, threadOf(boxIn(c), c.at.id!), formatIn(c), c.query.getAll('metadataHeaders'))) },
    {
      on: `POST ${BASE}/threads/{id}/modify`, scopes: CHANGE, body: ['addLabelIds', 'removeLabelIds'],
      run(c) {
        const box = boxIn(c)
        const mails = threadOf(box, c.at.id!)
        const { add, remove: away } = labelsIn(c, box)
        for (const mail of mails) relabel(box, mail, mail.labels.has('DRAFT') ? [] : add, away)
        return ok({ id: c.at.id, historyId: lastOf(mails), messages: mails.map(brief) })
      },
    },
    ...(['trash', 'untrash'] as const).map((what): Route => ({
      on: `POST ${BASE}/threads/{id}/${what}`, scopes: TRASH,
      run(c) {
        const mails = threadOf(boxIn(c), c.at.id!)
        for (const mail of mails) relabel(boxIn(c), mail, what === 'trash' ? ['TRASH'] : [], what === 'trash' ? ['INBOX'] : ['TRASH'])
        return ok({ id: c.at.id, historyId: lastOf(mails), messages: mails.map(brief) })
      },
    })),
    { on: `DELETE ${BASE}/threads/{id}`, scopes: scopesOf(ALL), run: c => (threadOf(boxIn(c), c.at.id!).forEach(m => remove(boxIn(c), m)), nothing) },
    { on: `GET ${BASE}/labels`, scopes: READ_LABELS, run: c => ok({ labels: [...SYSTEM.map(id => labelOf(boxIn(c), id)!), ...boxIn(c).labels].map(shownLabel) }) },
    {
      on: `POST ${BASE}/labels`, scopes: [...LABELS, ...scopesOf('gmail.labels.create')], body: ['id', 'name', 'messageListVisibility', 'labelListVisibility', 'type', 'color'],
      run(c) {
        const box = boxIn(c)
        if (box.labels.length >= 10_000) throw invalid('Too many labels: a mailbox has at most 10,000.')
        const made: Label = { id: `Label_${around.next()}`, name: nameIn(c, box), ...visibility(c, { messageListVisibility: 'show', labelListVisibility: 'labelShow' }), ...(c.body.color ? { color: c.body.color } : {}) }
        box.labels.push(made)
        return ok(shownLabel(made))
      },
    },
    {
      on: `GET ${BASE}/labels/{id}`, scopes: READ_LABELS,
      run(c) {
        const label = labelOf(boxIn(c), c.at.id!)
        if (!label) throw notFound()
        return ok(countedLabel(boxIn(c), label))
      },
    },
    ...(['PUT', 'PATCH'] as const).map((method): Route => ({
      on: `${method} ${BASE}/labels/{id}`, scopes: LABELS, body: ['id', 'name', 'messageListVisibility', 'labelListVisibility', 'type', 'color'],
      run(c) {
        const box = boxIn(c)
        const label = box.labels.find(l => l.id === c.at.id)
        if (!label) throw SYSTEM.includes(c.at.id!) ? invalid('Invalid update request') : notFound()
        const name = method === 'PATCH' && c.body.name === undefined ? label.name : nameIn(c, box, label)
        Object.assign(label, { name, ...visibility(c, method === 'PUT' ? { messageListVisibility: 'show', labelListVisibility: 'labelShow' } : label), ...(c.body.color ? { color: c.body.color } : {}) })
        return ok(shownLabel(label))
      },
    })),
    {
      on: `DELETE ${BASE}/labels/{id}`, scopes: LABELS,
      run(c) {
        const box = boxIn(c)
        const label = box.labels.find(l => l.id === c.at.id)
        if (!label) throw SYSTEM.includes(c.at.id!) ? invalid('Invalid delete request') : notFound()
        for (const mail of box.mails.values()) relabel(box, mail, [], [label.id])
        box.labels = box.labels.filter(l => l !== label)
        return nothing
      },
    },
    { on: `GET ${BASE}/history`, scopes: READ_ABOUT, query: ['startHistoryId', 'historyTypes', 'labelId', 'maxResults', 'pageToken'], run: c => ok(history(c)) },
    {
      on: `POST ${BASE}/watch`, scopes: WATCHES, body: ['topicName', 'labelIds', 'labelFilterBehavior', 'labelFilterAction'],
      run(c) {
        const box = boxIn(c)
        const { topicName, labelIds = [], labelFilterBehavior, labelFilterAction } = c.body
        if (typeof topicName !== 'string' || !/^projects\/[^/]+\/topics\/[^/]+$/.test(topicName)) throw invalid('Invalid topicName does not match projects/fabrikam-agents/topics/*')
        const how = labelFilterBehavior ?? labelFilterAction ?? 'include'
        if (!['include', 'exclude'].includes(String(how).toLowerCase())) throw invalid('labelFilterBehavior is include or exclude')
        if (!Array.isArray(labelIds)) throw invalid('labelIds is a list of ids of labels')
        for (const label of labelIds) knownLabel(box, String(label))
        const test = `Error sending test message to Cloud PubSub ${topicName} : `
        const state = pubsub.look(topicName)
        if (state === 'no_topic') throw new GoogleError(404, 'notFound', `${test}Resource not found (resource=${topicName.split('/').at(-1)}).`)
        if (state === 'no_right') throw new GoogleError(403, 'forbidden', `${test}User not authorized to perform this action.`)
        if (box.watch && box.watch.until > now() && box.watch.topic !== topicName) throw invalid('Only one user push notification client allowed per developer (call /stop then try again)')
        // "If the watch request is successful, … an immediate notification", and "watch at least once every 7 days"
        box.watch = { topic: topicName, labels: labelIds.map(String), without: String(how).toLowerCase() === 'exclude', until: now() + WEEK }
        tell(box, box.watch)
        return ok({ historyId: String(box.counter), expiration: String(box.watch.until) })
      },
    },
    { on: `POST ${BASE}/stop`, scopes: WATCHES, run: c => ((boxIn(c).watch = null), nothing) },
    { on: `GET ${BASE}/settings/sendAs`, scopes: scopesOf(ALL, 'gmail.modify', 'gmail.readonly', 'gmail.settings.basic'), run: c => ok({ sendAs: [sendAs(boxIn(c))] }) },
    {
      on: `GET ${BASE}/settings/sendAs/{mail}`, scopes: scopesOf(ALL, 'gmail.modify', 'gmail.readonly', 'gmail.settings.basic'),
      run(c) {
        if (c.at.mail!.toLowerCase() !== boxIn(c).account.mail) throw notFound()
        return ok(sendAs(boxIn(c)))
      },
    },
  ]
  const sendAs = (box: Box) => ({ sendAsEmail: box.account.mail, displayName: box.account.name, replyToAddress: '', signature: `<div>${escaped(box.account.name)}<br>Fabrikam</div>`, isPrimary: true, isDefault: true })

  const boxFor = (input: Input, field: string): Box => {
    const account = accountIn(input[field])
    if (!['person', 'mailbox'].includes(account.kind)) throw new BadCommand(`${field} is a person or a mailbox`)
    return boxOf(account)
  }
  return {
    name: 'gmail',
    hosts: [GMAIL_HOST, 'www.googleapis.com'],
    errors: 'both',
    routes,
    arrive,
    limit(c, route) {
      const [method, pattern] = route.on.split(' ') as [string, string]
      const what = `${method} ${pattern.slice(BASE.length + 1)}`
      // "20, or 60 when format is full, raw, or html"
      const whole = /^GET (messages|drafts|threads)\/\{id\}$/.test(what) && ['full', 'raw'].includes((c.query.get('format') ?? 'full').toLowerCase())
      const who = base.pay('gmail', c, (UNITS[what] ?? 5) * (whole ? 3 : 1), MOST)
      return who === null ? null : rateLimit(who)
    },
    commands: {
      mail: {
        takes: '{ "to": "mia", "from"?: "otto", "subject"?, "text"?, "html"?, "written_to"?, "cc"?, "files"?: [{ "name", "text" | "base64", "type"?, "cid"? }], "answers"?: "<id of a message in this mailbox>", "spam"?: true, "headers"?: { "Auto-Submitted": "auto-replied" }, "proof"?: "good" | "none" | "bad", "sealed"?: "signed" | "encrypted" }: a mail arrives',
        run(input) {
          onlyFields(input, 'to', 'from', 'subject', 'text', 'html', 'written_to', 'cc', 'files', 'answers', 'spam', 'headers', 'proof', 'sealed')
          if (input.proof !== undefined && !['good', 'none', 'bad'].includes(String(input.proof))) throw new BadCommand('proof is good, none or bad')
          const target = accountIn(input.to)
          const sender = typeof input.from === 'string' && input.from.includes('@') && !accountOf(input.from) ? { name: '', mail: input.from } : accountIn(input.from ?? 'otto')
          const boxes = target.kind === 'group' ? target.members.map(m => boxOf(accountOf(m)!)) : [boxFor(input, 'to')]
          const before = input.answers === undefined ? null : boxes[0]!.mails.get(textIn(input, 'answers'))
          if (before === undefined) throw new BadCommand('answers is the id of a message in this mailbox')
          const files = filesIn(input)
          const text = input.html === undefined ? textIn(input, 'text', 'Hello') : input.text === undefined ? undefined : textIn(input, 'text')
          const id = before ? (headerOf(before.read, 'Message-ID') ?? '') : ''
          const headers: Header[] = [
            checked(sender.mail, (input.proof ?? 'good') as Proof),
            { name: 'From', value: sender.name ? `"${sender.name}" <${sender.mail}>` : sender.mail }, { name: 'To', value: input.written_to !== undefined ? textIn(input, 'written_to') : target.name ? `"${target.name}" <${target.mail}>` : target.mail }, ...(input.cc === undefined ? [] : [{ name: 'Cc', value: textIn(input, 'cc') }]),
            { name: 'Subject', value: textIn(input, 'subject', before ? `Re: ${(headerOf(before.read, 'Subject') ?? '').replace(/^re:\s*/i, '')}` : 'Invoice 4711') }, { name: 'Date', value: around.now().toUTCString().replace('GMT', '+0000') }, { name: 'Message-ID', value: `<${randomBytes(12).toString('hex')}@${sender.mail.split('@')[1]}>` },
            ...(before ? [{ name: 'In-Reply-To', value: id }, { name: 'References', value: [headerOf(before.read, 'References'), id].filter(Boolean).join(' ') }] : []),
            ...(input.headers === undefined ? [] : Object.entries(input.headers as object).map(([name, value]) => ({ name, value: String(value) }))),
          ]
          let raw = writeMail({ headers, ...(text === undefined ? {} : { text }), ...(input.html === undefined ? {} : { html: textIn(input, 'html') }), files })
          if (input.sealed !== undefined) {
            if (input.sealed !== 'signed' && input.sealed !== 'encrypted') throw new BadCommand('sealed is signed or encrypted')
            const inner = writeMail({ headers: [], text: text ?? '', files })
            const signature = `Content-Type: application/pkcs7-signature; name="smime.p7s"\r\nContent-Disposition: attachment; filename="smime.p7s"\r\nContent-Transfer-Encoding: base64\r\n\r\n${randomBytes(48).toString('base64')}`
            raw = writeMail({
              headers,
              body: input.sealed === 'signed'
                ? { type: 'multipart/signed; protocol="application/pkcs7-signature"; micalg=sha-256; boundary="signed"', bytes: Buffer.from(`--signed\r\n${inner}\r\n--signed\r\n${signature}\r\n--signed--\r\n`) }
                : { type: 'application/pkcs7-mime; smime-type=enveloped-data; name="smime.p7m"\r\nContent-Disposition: attachment; filename="smime.p7m"\r\nContent-Transfer-Encoding: base64', bytes: Buffer.from(randomBytes(256).toString('base64')) },
            })
          }
          const made = boxes.map(box => {
            const came = takenIn(box.account.mail, target.mail, raw)
            const read = readMail(came)
            const mail = put(box, came, read, before?.thread ?? threadFor(box, read) ?? id16(), input.spam === true ? ['UNREAD', 'SPAM'] : ['UNREAD', 'IMPORTANT', 'CATEGORY_PERSONAL', 'INBOX'])
            return { mailbox: box.account.mail, id: mail.id, threadId: mail.thread, message_id: headerOf(read, 'Message-ID') }
          })
          return target.kind === 'group' ? { mails: made } : made[0]
        },
      },
      raw_mail: {
        takes: '{ "to": "mia", "base64": "…" }: a mail arrives exactly as these bytes, for one that a mail program wrote badly',
        run(input) {
          onlyFields(input, 'to', 'base64')
          const box = boxFor(input, 'to')
          const raw = Buffer.from(textIn(input, 'base64'), 'base64')
          const read = readMail(raw)
          const mail = put(box, raw, read, threadFor(box, read) ?? id16(), ['UNREAD', 'CATEGORY_PERSONAL', 'INBOX'])
          return { id: mail.id, threadId: mail.thread }
        },
      },
      touch: {
        takes: '{ "person": "mia", "message": "<id>", "add"?: ["STARRED"], "remove"?: ["UNREAD"], "delete"?: true }: the person changes a mail in Gmail',
        run(input) {
          onlyFields(input, 'person', 'message', 'add', 'remove', 'delete')
          const box = boxFor(input, 'person')
          const mail = box.mails.get(textIn(input, 'message'))
          if (!mail) throw new BadCommand('message is the id of a message in this mailbox')
          const [add, away] = [input.add === undefined ? [] : listIn(input, 'add'), input.remove === undefined ? [] : listIn(input, 'remove')]
          for (const label of [...add, ...away]) if (!labelOf(box, label)) throw new BadCommand(`there is no label ${label}`)
          if (input.delete === true) remove(box, mail)
          else relabel(box, mail, add, away)
          return { labels: [...mail.labels], deleted: input.delete === true }
        },
      },
      forget_history: {
        takes: '{ "person": "mia" }: what changed until now is forgotten. A `startHistoryId` of before answers 404, and the app reads everything once',
        run(input) {
          onlyFields(input, 'person')
          const box = boxFor(input, 'person')
          box.counter += 1
          box.forgotten = box.counter
          box.changes = []
          return { history_id: String(box.counter) }
        },
      },
      sends_left: {
        takes: '{ "person": "mia", "left": 0 }: to how many recipients the person can still write today (2,000 at the start)',
        run(input) {
          onlyFields(input, 'person', 'left')
          if (typeof input.left !== 'number' || !Number.isInteger(input.left) || input.left < 0) throw new BadCommand('left is a whole number')
          boxFor(input, 'person').left = input.left
          return { left: input.left }
        },
      },
    },
    state: () => ({
      mailboxes: Object.fromEntries([...boxes.values()].filter(b => b.mails.size > 0 || b.watch || b.labels.length > 0).map(b => [b.account.person?.key ?? b.account.mail, {
        history_id: String(b.counter),
        messages: [...b.mails.values()].map(m => ({ id: m.id, thread: m.thread, from: headerOf(m.read, 'From') ?? '', to: headerOf(m.read, 'To') ?? '', cc: headerOf(m.read, 'Cc') ?? '', bcc: headerOf(m.read, 'Bcc') ?? '', subject: headerOf(m.read, 'Subject') ?? '', text: bodyText(m.read).slice(0, 2000), files: everyPart(m.read).filter(isFile).map(p => p.filename), labels: [...m.labels] })),
        drafts: Object.fromEntries(b.drafts),
        labels: b.labels.map(l => ({ id: l.id, name: l.name })),
        watch: b.watch ? { topic: b.watch.topic, labels: b.watch.labels, until: new Date(b.watch.until).toISOString(), dropped: b.dropped } : null,
      }])),
      mail_to_outside: outside,
    }),
    gone: account => void boxes.delete(account.mail),
    reset() {
      boxes = new Map()
      outside = []
    },
  }
}

export const GMAIL_FOLLOWS = [`${DOCS}/reference/rest`, `${DOCS}/guides/sending`, `${DOCS}/guides/threads`, `${DOCS}/guides/labels`, `${DOCS}/guides/filtering`, `${DOCS}/guides/sync`, `${DOCS}/guides/push`, `${DOCS}/guides/handle-errors`, `${DOCS}/reference/quota`, 'https://support.google.com/mail/answer/7190']
export const GMAIL_REFUSALS: readonly Refusal[] = [
  { what: 'The mailbox of somebody else', answer: '403 forbidden, "Delegation denied"', document: `${DOCS}/reference/rest/v1/users/getProfile` },
  { what: 'The service account without a person to act for', answer: '400 failedPrecondition', document: `${DOCS}/auth/web-server` },
  { what: 'The text of a mail, or a search, with nothing but gmail.metadata', answer: '403 forbidden', document: `${DOCS}/auth/scopes` },
  { what: 'A mail without a recipient, with a broken address, without `raw`, larger than 35 MB', answer: '400 invalidArgument, or 413', document: `${DOCS}/guides/sending` },
  { what: 'A label that is not there, that only Gmail sets (SENT, DRAFT), or a name twice', answer: '400 invalidArgument, or 409 aborted', document: `${DOCS}/guides/labels` },
  { what: 'An answer whose subject or whose In-Reply-To does not fit the conversation', answer: 'it is sent, and begins a conversation of its own', document: `${DOCS}/guides/threads` },
  { what: 'A `startHistoryId` that is too old', answer: '404 notFound: read everything once', document: `${DOCS}/guides/sync#limitations` },
  { what: 'A watch on a topic that is not there, or to which Gmail may not write', answer: '404 notFound and 403 forbidden', document: `${DOCS}/guides/push#grant-publish` },
  { what: 'A mail to somebody of the company who is not there, or outside to `nobody@…`, `full@…` or `slow@…`', answer: 'it is sent, and the report that it did not arrive, or that it is late, comes into the mailbox', document: 'https://support.google.com/mail/answer/6596' },
  { what: 'More than one message about changes within a second', answer: 'the others are dropped, and nobody is told', document: `${DOCS}/guides/push#max-rate` },
  { what: 'More than 6,000 units a minute for one person', answer: '403 userRateLimitExceeded', document: `${DOCS}/reference/quota` },
  { what: 'More mails than one may send in a day', answer: '429 userRateLimitExceeded', document: `${DOCS}/guides/handle-errors` },
]

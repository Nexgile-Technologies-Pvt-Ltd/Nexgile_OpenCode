/**
 * A mail that came, as a start (https://learn.microsoft.com/en-us/graph/outlook-change-notifications-overview).
 *
 * Every minute the folder is asked for the mails of this time. Microsoft can also tell it at once: then it wants to be asked for that again before three
 * days are over, and brings a secret with each event, which nobody has signed. So an event says only that there is something new.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { BadInput, NotAllowed } from '../../calls/fill.ts'
import type { JsonObject } from '../../json.ts'
import { each, instant, isAddress, jsonIn, refusalIn, sent, timeIn } from '../asking.ts'
import { isByProgram } from '../automatic.ts'
import { inAnswer, isNotThere, isText, squeezed } from '../common.ts'
import type { AppFunction, FunctionParts } from '../index.ts'
import { filesAt } from '../mail-files.ts'
import { apartBy, wholeText } from '../texts/mail.ts'
import { isPressed } from '../texts/pressed.ts'
import { boxOf, listed, quoted } from './common.ts'
import { attachedTo, contentOf, copiesIn, folderNamed, type Mail, MOST_PAGE, partsIn, PROOF, proofOf, SHOWN, shown, withBelow } from './mail.ts'

const MOST_TEXT = 20_000

/** Whom a mail has to be from: this address, or everybody of this domain. */
function isFrom(wanted: string): (mail: Mail) => boolean {
  const name = wanted.trim().toLowerCase().replace(/^@/, '')
  if (name.includes('@') ? !isAddress(name) : !/^[^\s@.]+(\.[^\s@.]+)+$/.test(name)) throw new BadInput(`"${startOf(wanted, 100)}" is no mail address and no domain, such as "acme.test".`)
  return ({ from }) => {
    const address = (from?.emailAddress?.address ?? '').toLowerCase()
    return name.includes('@') ? address === name : address.endsWith(`@${name}`)
  }
}

/** Only the numbers when there are more than fit: then a shorter time is asked about. */
const mailsSince = ({ inParts, saysCopy, isApart }: { inParts: boolean; saysCopy?: boolean; isApart?: boolean }): AppFunction => async (parts) => {
  const { folder, from, subject, hasFile } = parts.input
  const [since, until] = [timeIn(parts.run.since, 'since'), timeIn(parts.run.until, 'until')]
  const box = boxOf(parts.input)
  const isByThem = isText(from) ? isFrom(from) : () => true
  const words = isText(subject) ? squeezed(subject).toLowerCase() : ''
  const values = { ...box.values, folder: isText(folder) ? await folderNamed(parts, box, folder) : 'inbox' }
  const query = { $select: SHOWN, $filter: `receivedDateTime ge ${instant(since)} and receivedDateTime lt ${instant(until)}`, $orderby: 'receivedDateTime' }
  const { all } = await listed<Mail>(parts, `${box.path}/mailFolders/{folder}/messages`, parts.limit + 1, { values, query, isSome: true }, (mails) =>
    mails.filter((mail) => mail.isDraft !== true && isByThem(mail) && squeezed(mail.subject ?? '').toLowerCase().includes(words) && (hasFile !== true || mail.hasAttachments === true)))
  if (all.length > parts.limit) return { mails: all.map(({ id }) => ({ mail: id })) }
  const quiet = { ...parts, note: () => undefined }
  const copyOf = copiesIn(parts)
  const read = await each(all, async (one): Promise<JsonObject | null> => {
    try {
      const mail = jsonIn(await parts.ask({ method: 'GET', path: `${box.path}/messages/{mail}`, query: { $select: `${SHOWN},body,${PROOF}` } }, { ...box.values, mail: inAnswer(one.id, 'the number of a mail') }, { asFile: MOST_PAGE })) as unknown as Mail
      const proof = proofOf(mail, parts.settings.mail_checked_by)
      if (parts.input.onlyProven === true && proof.sender !== 'proven') return null
      const copy = (saysCopy || parts.input.onlyToUs === true) && (await copyOf(mail))
      if (copy && copy.inCopy === true && parts.input.onlyToUs === true) return null
      const attached = await attachedTo(parts, box, mail)
      const { written, all: beside } = await contentOf(quiet, box, mail, attached)
      const headOf = (name: string) => mail.internetMessageHeaders?.find((one) => one.name.toLowerCase() === name.toLowerCase())?.value
      // the sign of Gmail beside the text is no file
      const hasNoFile = attached.length > 0 && attached.every(({ contentType }) => isPressed({ type: contentType }))
      return { ...shown(mail), ...(hasNoFile && { hasFiles: false }), ...proof, ...(saysCopy && copy), isAutomatic: isByProgram(headOf), ...(inParts ? await withBelow(quiet, box, mail, partsIn(quiet, mail, written, MOST_TEXT, isApart ? apartBy(parts) : null)) : { text: wholeText(written).text.slice(0, MOST_TEXT).toWellFormed() }), files: filesAt(beside).map(({ name }) => name) }
    } catch (error) {
      // somebody has just deleted it
      if (isNotThere(error)) return null
      throw error
    }
  }, 4)
  return { mails: read.filter((one) => one !== null) }
}

// ── Microsoft tells it by itself ──────────────────────────────────────────────────────

interface Subscription { id: string; resource?: string; notificationUrl?: string }

/** One lasts for seven days at most (https://learn.microsoft.com/en-us/graph/api/resources/subscription#subscription-lifetime). What nobody needs any more ends sooner. */
const LASTS_MS = 3 * 24 * 60 * 60_000
/** https://learn.microsoft.com/en-us/graph/api/resources/subscription#properties */
const MOST_SECRET = 128
const NUMBER = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/i

const placeOf = (address: string | undefined): string => (address ?? '').split('?')[0]!
const sameResource = (a: string | undefined, b: string): boolean => (a ?? '').replace(/^\//, '').toLowerCase() === b.toLowerCase()

/**
 * Sees to it that Microsoft goes on telling: the one that is there lasts longer, and else there is a new one. Microsoft never says the secret of one
 * again. Our address says which secret goes with it, so one with a secret from before is seen, and a new one takes its place.
 */
const tellOfMails: AppFunction = async (parts) => {
  const { input, isProgram, now } = parts
  const { address, secret } = parts.told!
  if (secret.length > MOST_SECRET) throw new BadInput(`Microsoft takes at most ${MOST_SECRET} signs as the secret of events. Give the connection a shorter one.`)
  const folder = isText(input.folder) ? await folderNamed(parts, boxOf(input), input.folder) : 'inbox'
  const resource = `${isText(input.mailbox) ? `users/${input.mailbox}` : 'me'}/mailFolders(${quoted(folder)})/messages`
  const until = instant(now().getTime() + LASTS_MS)
  const { all } = await listed<Subscription>(parts, '/subscriptions', 1_000, { page: null })
  const ours = all.filter((one) => placeOf(one.notificationUrl) === placeOf(address) && sameResource(one.resource, resource))
  const good = ours.find((one) => one.notificationUrl === address)
  for (const { id } of ours) if (id !== good?.id) await ended(parts, id)
  if (good && (await goesOn(parts, good.id, until))) return {}
  const body = { changeType: 'created', notificationUrl: address, lifecycleNotificationUrl: address, resource, expirationDateTime: until, clientState: secret }
  const make = async () => {
    try {
      return await sent(parts, 'POST', '/subscriptions', { body, how: { takes: [409] } })
    } catch (error) {
      if (refusalIn(error) === 'not_allowed' && isText(input.mailbox) && !isProgram) {
        throw new NotAllowed('Microsoft tells an account only what comes into its own mailbox. For another one, the connection has to sign in as a program.')
      }
      throw error
    }
  }
  const made = await make()
  if (made.status !== 409) return {}
  // there is one for this folder already: https://learn.microsoft.com/en-us/graph/api/subscription-post-subscriptions#duplicate-subscription-behavior
  const id = NUMBER.exec(JSON.stringify(made.value ?? ''))?.[0]
  const other = id === undefined ? null : ((await parts.ask({ method: 'GET', path: '/subscriptions/{id}' }, { id }, { takes: [403, 404] })).value as unknown as Subscription | undefined)
  // another copy of this program was faster
  if (other?.notificationUrl === address) return {}
  if (id !== undefined && placeOf(other?.notificationUrl) === placeOf(address)) {
    await ended(parts, id)
    if ((await make()).status !== 409) return {}
  }
  throw new NotAllowed('With the same app of Microsoft Entra ID, something else hears already of this folder, and Microsoft tells it only once. It can be another area, or another Runtime. Give each of them an app of its own.')
}
const ended = (parts: Pick<FunctionParts, 'ask'>, id: string) => sent(parts, 'DELETE', '/subscriptions/{id}', { values: { id }, how: { takes: [404], mayRepeat: true } })
/** False: it has ended in the meantime. */
const goesOn = async (parts: Pick<FunctionParts, 'ask'>, id: string, until: string): Promise<boolean> =>
  (await sent(parts, 'PATCH', '/subscriptions/{id}', { values: { id }, body: { expirationDateTime: until }, how: { takes: [404], mayRepeat: true } })).status !== 404

export const RUN: Readonly<Record<string, AppFunction>> = { 'mail-came': mailsSince({ inParts: false }), 'mail-came-in-parts': mailsSince({ inParts: true }), 'mail-came-to-whom': mailsSince({ inParts: true, saysCopy: true }), 'mail-came-apart': mailsSince({ inParts: true, saysCopy: true, isApart: true }), 'tell-of-mails': tellOfMails }

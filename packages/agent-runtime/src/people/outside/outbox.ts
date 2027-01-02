/**
 * Sends the emails to people outside the company (FLW-9). Each is one email to one person about one thing: nothing is collected, and none is sent
 * about what somebody else has answered already. What went out stands in the record word for word, without the link: whoever reads the record
 * cannot open the page of somebody else.
 */
import { isForTests } from '../../for-tests/index.ts'
import type { DesignInUse } from '../../mail-designs/index.ts'
import { openSecret } from '../../secrets/stored.ts'
import { beginOutsideMail, delayOutsideMail, endOutsideMail, getArea, getOutside, listOutsideMails, noteMailGoes, takeOutsideMail, type AreaTx } from '../../store/index.ts'
import { stopIn } from '../../stops/stored-stops.ts'
import { type PeopleDeps, scopeOf } from '../deps.ts'
import { MailRefused } from '../mail/mailer.ts'
import { codeOf, failureOf, FIRST_WAIT_MS, LEASE_MS, MOST_TRIES, type OutboxOptions, type SendResult, TELL_AT, tellOperators } from '../mail/outbox.ts'
import { replyToOf } from '../mail/reply.ts'
import { addressesOf, allowsInMail, outsideOf, personAt, type Waiting } from './invite.ts'
import { endUnlessAllowed, failOutside, hold, waitingFor } from './steps.ts'
import { outsideMail, type OutsideMail } from './words.ts'

/** While a stop holds, nothing leaves. The email is looked at again after this time. */
const HELD_BACK_MS = 60_000

/** The page behind a link. The secret stands behind the `#`, so no browser sends it to a server and no log has it. */
export const outsideLink = (address: string, areaId: string, { id, number, secret }: { id: string; number: number; secret: string }): string =>
  `${address.replace(/\/+$/, '')}/answer/${encodeURIComponent(areaId)}#${id}.${number}.${secret}`

export async function sendNextOutside(deps: PeopleDeps, areaId: string, { mailer, address }: OutboxOptions): Promise<SendResult> {
  const { store, outside, clock, log } = deps
  if (!outside) return 'nothing'
  const now = clock.now()
  const taken = await store.inArea(areaId, async (tx) => {
    const mail = await takeOutsideMail(tx, now, new Date(now.getTime() + LEASE_MS))
    if (mail === null) return null
    const one = (await getOutside(tx, mail.outsideId))!
    return { mail, one, row: (await waitingFor(tx, one))! }
  }, 'outside.take')
  if (taken === null) return 'nothing'
  const { mail } = taken
  const asked = await outsideOf(deps, areaId, taken.row)
  const person = personAt(asked, taken.one)
  const known = (await addressesOf(deps, { areaId, caseId: taken.row.caseId }, [person]))[0]!
  const below = (await outside.belowEmails?.of({ areaId, caseId: taken.row.caseId, releaseDigest: taken.row.releaseDigest }, { text: person.text, to: [known.to?.address ?? person.email], language: person.language })) ?? null

  /** Ends it, once, and writes down word for word what went out, and in which version of which design. */
  const note = async (tx: AreaTx, row: Waiting, result: 'sent' | 'unsure', written: OutsideMail, used: DesignInUse | null): Promise<void> => {
    if (!(await endOutsideMail(tx, mail.id, result, clock.now()))) return
    const { subject, text } = outsideMail(written, null)
    const said = { type: 'outside.sent', outsideId: mail.outsideId, link: mail.linkNumber, address: person.email, subject, text, ...(result === 'unsure' && { unsure: true as const }) } as const
    await deps.record.appendIn(tx, {
      scope: scopeOf(tx, row), eventKey: `outside.sent:${mail.id}`, actor: { kind: 'system' },
      event: mail.kind === 'settled' || used !== null ? { ...said, v: 2, kind: mail.kind, design: used && { name: used.name, number: used.number } } : { ...said, v: 1, kind: mail.kind },
    })
  }
  const ready = await store.inArea(areaId, async (tx): Promise<{ written: OutsideMail; secret: string; used: DesignInUse | null } | null> => {
    const held = await hold(tx, mail.outsideId)
    if (held === null) return null
    const { row, one } = held
    const area = (await getArea(tx))!
    const [{ name, timeZone }, replyTo] = [area, replyToOf(area)]
    const words = (await allowsInMail(deps, tx, row.caseId, asked.kinds)) ? { subject: person.subject, text: person.text, ...(person.facts && { facts: person.facts }), ...(person.button !== undefined && { button: person.button }), ...(person.no !== undefined && { no: person.no }), ...(person.foreign && { foreign: person.foreign }) } : null
    const written: OutsideMail = { kind: mail.kind, language: person.language, name: known.name, words, until: one.endsAt, area: { name, timeZone, ...(isForTests(area) && { isForTests: true }), ...(replyTo !== null && { replyTo }), below }, from: asked.from }
    const used = outside.isOn(areaId) ? ((await outside.designs?.in(tx, asked.design ?? null)) ?? null) : null
    // when a program has ended while it sent this one, nobody knows whether it went out
    const drop = async () => (mail.begun ? await note(tx, row, 'unsure', written, used) : void (await endOutsideMail(tx, mail.id, 'not_needed', now)))
    // it waited in the copy from which the database came back, and has gone out since. If it has not, the reminder brings the same words
    if (mail.isOfCopy) {
      await note(tx, row, 'unsure', written, used)
      return null
    }
    const isOfLink = one.linkNumber === mail.linkNumber && (mail.kind === 'asked' || mail.kind === 'again')
    // but who has asked for a code has read it, and gets it no second time
    if (mail.begun && isOfLink && one.codesSince !== null) {
      await note(tx, row, 'sent', written, used)
      return null
    }
    const others = await listOutsideMails(tx, [one.id])
    // a reminder of an email that has not gone out yet would be the same email twice
    const isFirst = mail.kind === 'remind' && others.some(({ id, linkNumber, endedAt }) => id !== mail.id && linkNumber === mail.linkNumber && endedAt === null)
    // nobody is asked for what they cannot answer any more, such as after a night in which nothing ran: the clockwork ends it in a moment
    const isOver = mail.kind !== 'taken_back' && mail.kind !== 'settled' && one.endsAt <= now
    if (isFirst || isOver || one.linkNumber !== mail.linkNumber || one.state !== (mail.kind === 'taken_back' ? 'taken_back' : mail.kind === 'settled' ? 'not_needed' : 'asked') || known.to === null) {
      await drop()
      return null
    }
    if (!outside.isOn(areaId) || (await stopIn(tx, { areaId, runId: row.runId })) !== null) {
      await delayOutsideMail(tx, mail.id, new Date(now.getTime() + HELD_BACK_MS), { counts: false })
      return null
    }
    if (mail.kind !== 'taken_back' && mail.kind !== 'settled' && (await endUnlessAllowed(deps, tx, held, known, now)) !== null) {
      await drop()
      return null
    }
    await beginOutsideMail(tx, mail.id)
    return { written, used, secret: openSecret(outside.keys, ['outside_link', areaId, one.id], one.link!) }
  }, 'outside.ready')
  if (ready === null) return 'dropped'

  const { used } = ready
  const goes = outsideMail(ready.written, outsideLink(address, areaId, { id: mail.outsideId, number: mail.linkNumber, secret: ready.secret }), used && { used, id: mail.id })
  try {
    await mailer.send({ id: mail.id, to: known.to!.address, ...goes })
  } catch (error) {
    const isRefused = error instanceof MailRefused
    const ends = isRefused ? 'refused' : mail.tries >= MOST_TRIES ? 'given_up' : null
    log.warn('people.outside_mail_failed', { outside: mail.outsideId, tries: mail.tries, ends, ...failureOf(error) })
    const at = clock.now()
    await store.inArea(areaId, async (tx) => {
      const held = await hold(tx, mail.outsideId)
      if (!isRefused && (mail.tries === TELL_AT || ends !== null)) await tellOperators(tx, codeOf(error), mail.tries, at)
      if (ends === null) return await delayOutsideMail(tx, mail.id, new Date(at.getTime() + FIRST_WAIT_MS * 2 ** (mail.tries - 1)), { counts: true })
      await endOutsideMail(tx, mail.id, ends, at)
      // the link of the email before works, also when its reminder does not arrive
      const isLost = mail.kind === 'asked' || mail.kind === 'again'
      if (isLost && held?.one.state === 'asked' && held.one.linkNumber === mail.linkNumber) await failOutside(deps, tx, held, 'not_delivered', codeOf(error), at)
    }, 'outside.failed')
    return 'failed'
  }
  await store.inArea(areaId, async (tx) => {
    // when the lease was over, somebody else has sent it too, with the same id
    await note(tx, (await hold(tx, mail.outsideId))!.row, 'sent', ready.written, used)
    if (mail.tries > 1) await noteMailGoes(tx)
  }, 'outside.sent')
  return 'sent'
}

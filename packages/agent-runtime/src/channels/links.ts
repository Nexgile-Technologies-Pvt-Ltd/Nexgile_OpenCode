/**
 * Who is who (CHN-1). A person of a chat program is linked with their account here once: the bot sends a link to them alone, they sign in with
 * the company account, and the page shows a number that they write to the bot. Nobody is linked by a name or an address, which people choose.
 *
 * The number is there against a link that is passed on. Whoever sends their own link to somebody else could otherwise speak with the rights of
 * that person as soon as they have signed in. So the link alone does nothing: the one who has signed in has to write in the same chat.
 */
import { GUESSED_MS, hashOfCode, isCode, MOST_CODE_TRIES, newCode, newLinkToken, OFFER_MS } from '../chat/index.ts'
import type { Clock } from '../contracts/index.ts'
import { addAreaEvent } from '../record/index.ts'
import {
  addChannelOffer, claimChannelOffer, countOfferTry, endChannelOffer, findPersonOfDirectory, getChannelOffer, getChannelPerson, getPersonInArea, hasGuessed, holdArea, linkChannelPerson, listLinksOfGone, sha256, unlinkChannelPerson, type AreaTx, type ChannelPersonRow, type PersonInArea,
  type Store,
} from '../store/index.ts'

export { codeIn, MOST_CODE_TRIES, OFFER_MS } from '../chat/index.ts'

/** What the page shows before anything is linked. */
export interface OfferToSee {
  kind: string
  /** The tenant or workspace. Null: the chat program has not said it yet. */
  place: string | null
  /** As the chat program names the person. */
  name: string
  madeAt: Date
  endsAt: Date
}

export type Claimed = { kind: 'claimed'; code: string; offer: OfferToSee } | { kind: 'ended' } | { kind: 'no_role' }
export type WithCode = 'linked' | 'wrong_code' | 'old_code' | 'too_many_codes' | 'no_role' | 'no_offer'

export interface LinksDeps {
  store: Store
  clock: Pick<Clock, 'now'>
}

export class ChannelLinks {
  constructor(private readonly deps: LinksDeps) {}

  /** A new link for this person of a chat program. The ones before do nothing any more. Its secret is kept nowhere. */
  async offer(tx: AreaTx, channelPersonId: string): Promise<{ token: string; endsAt: Date }> {
    const at = this.deps.clock.now()
    const token = newLinkToken()
    const endsAt = new Date(at.getTime() + OFFER_MS)
    await addChannelOffer(tx, { id: Bun.randomUUIDv7(), channelPersonId, tokenHash: sha256(token), at, endsAt })
    return { token, endsAt }
  }

  /** Whether this person has a link that still holds, and whether its page shows a number now, which another link would make worthless. */
  async offered(tx: AreaTx, channelPersonId: string): Promise<'nothing' | 'link' | 'number'> {
    const offer = await getChannelOffer(tx, { channelPersonId }, this.deps.clock.now())
    return offer === null ? 'nothing' : offer.codeHash === null ? 'link' : 'number'
  }

  /** Whether this person wrote wrong numbers so often that they have to wait. */
  hasGuessed(tx: AreaTx, channelPersonId: string): Promise<boolean> {
    return hasGuessed(tx, channelPersonId, { tries: MOST_CODE_TRIES, since: new Date(this.deps.clock.now().getTime() - GUESSED_MS) })
  }

  /** Whom a link is about. Null: it was used, is over, or there never was one. */
  async look(areaId: string, token: string): Promise<OfferToSee | null> {
    return this.deps.store.inArea(areaId, (tx) => getChannelOffer(tx, { tokenHash: sha256(token) }, this.deps.clock.now()), 'channels.offer')
  }

  /** Somebody who is signed in says that it is them. They get the number that they write to the bot, a new one each time. */
  async claim(areaId: string, token: string, personId: string): Promise<Claimed> {
    return this.deps.store.inArea(areaId, async (tx) => {
      const offer = await getChannelOffer(tx, { tokenHash: sha256(token) }, this.deps.clock.now())
      if (!offer) return { kind: 'ended' }
      if (!hasRole(await getPersonInArea(tx, personId))) return { kind: 'no_role' }
      const code = newCode()
      await claimChannelOffer(tx, offer.id, { personId, codeHash: hashOfCode(offer.id, code) })
      return { kind: 'claimed', code, offer }
    }, 'channels.claim')
  }

  /** The number came from the person of the chat program for whom the link was made, in the chat with them alone. */
  async finish(tx: AreaTx, person: ChannelPersonRow, code: string): Promise<{ kind: WithCode; name?: string }> {
    const at = this.deps.clock.now()
    const offer = await getChannelOffer(tx, { channelPersonId: person.id }, at)
    if (offer === null) return { kind: 'no_offer' }
    if (offer.codeHash === null || offer.personId === null) {
      // its page has shown no number yet, so this one is of a link before it. It is said a few times only, and is no guess
      if (offer.tries + 1 >= MOST_CODE_TRIES) return { kind: 'no_offer' }
      await countOfferTry(tx, offer.id)
      return { kind: 'old_code' }
    }
    if (!isCode(offer.codeHash, offer.id, code)) {
      await countOfferTry(tx, offer.id)
      if (offer.tries + 1 < MOST_CODE_TRIES) return { kind: 'wrong_code' }
      await endChannelOffer(tx, offer.id, at)
      return { kind: 'too_many_codes' }
    }
    await endChannelOffer(tx, offer.id, at)
    const found = await getPersonInArea(tx, offer.personId)
    if (!hasRole(found)) return { kind: 'no_role' }
    return (await this.link(tx, person, offer.personId, at)) ? { kind: 'linked', name: found.name } : { kind: 'no_offer' }
  }

  /**
   * The company's own sign-in service says who this is, so nobody needs a link and a number. The one person of the area with this number in its
   * directory, or null: nobody or several have it, or they have no role here.
   */
  async byDirectory(tx: AreaTx, person: ChannelPersonRow, directoryId: string): Promise<PersonInArea | null> {
    const at = this.deps.clock.now()
    const found = await findPersonOfDirectory(tx, directoryId)
    if (!hasRole(found) || !(await this.link(tx, person, found.id, at))) return null
    const offer = await getChannelOffer(tx, { channelPersonId: person.id }, at)
    if (offer) await endChannelOffer(tx, offer.id, at)
    return found
  }

  private async link(tx: AreaTx, { id, kind }: ChannelPersonRow, personId: string, at: Date): Promise<boolean> {
    if (!(await linkChannelPerson(tx, id, personId, at))) return false
    await addAreaEvent(tx, this.deps.clock, { type: 'channel.linked', v: 1, actor: { kind: 'person', id: personId }, details: { channel: kind, link: id, person: personId } })
    return true
  }

  /** Ends a link at once. False: there is none. `mine`: only when it is the one of this person. */
  async undo(areaId: string, channelPersonId: string, by: string, { mine = false }: { mine?: boolean } = {}): Promise<boolean> {
    return this.deps.store.inArea(areaId, async (tx) => {
      // the record of the area says it, and whoever signs in there holds the area first too
      await holdArea(tx)
      const found = await getChannelPerson(tx, channelPersonId, { hold: true })
      if (!found?.personId || (mine && found.personId !== by)) return false
      await this.end(tx, found, { kind: 'person', id: by }, found.personId === by ? 'by_themselves' : 'by_administrator')
      return true
    }, 'channels.undo')
  }

  /** After a restore: the link to this person was ended since the copy. False: there is none. */
  async undoAgain(areaId: string, channelPersonId: string, person: string): Promise<boolean> {
    return this.deps.store.inArea(areaId, async (tx) => {
      await holdArea(tx)
      const found = await getChannelPerson(tx, channelPersonId, { hold: true })
      if (!found || found.personId !== person) return false
      await this.end(tx, found, { kind: 'system' }, 'after_restore')
      return true
    }, 'channels.undo_again')
  }

  /** Ends the links of everybody who has no role in the area any more. Until then they get no answers either, because the desk looks at each message. */
  async round(areaId: string): Promise<number> {
    const gone = await this.deps.store.inArea(areaId, (tx) => listLinksOfGone(tx), 'channels.gone')
    // one after the other: a transaction that holds several people and the record of the area could wait for another one that does the same
    for (const link of gone) await this.deps.store.inArea(areaId, async (tx) => {
      await holdArea(tx)
      await this.end(tx, link, { kind: 'system' }, 'left')
    }, 'channels.left')
    return gone.length
  }

  private async end(tx: AreaTx, { id, kind }: Pick<ChannelPersonRow, 'id' | 'kind'>, actor: { kind: 'person'; id: string } | { kind: 'system' }, why: string): Promise<void> {
    const person = await unlinkChannelPerson(tx, id, this.deps.clock.now())
    if (person !== null) await addAreaEvent(tx, this.deps.clock, { type: 'channel.unlinked', v: 1, actor, details: { channel: kind, link: id, person, why } })
  }
}

/** Whoever has no role in the area, or a closed account, is told nothing there. */
export const hasRole = <P extends { active: boolean; roles: readonly string[] }>(person: P | null): person is P => person !== null && person.active && person.roles.length > 0

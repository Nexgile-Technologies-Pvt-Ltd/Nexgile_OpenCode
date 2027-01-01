/**
 * Whose an account of a chat program is (DOR-4). The bot sends a link to that account alone; whoever opens it signs in here and sees a number, and
 * writes the number to the bot in the same chat. Both together show that the same person has both: a link that is passed on is of no use, because the
 * number has to come from the account to which the link was sent, and the person who signed in decides whether to give it away.
 */
import { createHash } from 'node:crypto'
import type { OrgTx } from '@nexgile/db'
import { GUESSED_MS, hashOfCode, isCode, MOST_CODE_TRIES, newCode, newLinkToken, OFFER_MS } from '@nexgile/agent-runtime/chat'
import type { ChatLink, ChatLinkCode } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import type { Desk } from './desk.ts'
import { endIn, nowOf, say } from './desk.ts'
import type { ChatEnv } from './env.ts'
import { enqueueHear } from './queue.ts'
import { privatePlaceOf } from './say.ts'
import { type AccountRow, linkAccount, NO_OFFER, readAccount, readProgram, reopenEvents, saveAccount } from './store.ts'
import { WORDS } from './words.ts'

const hashOf = (token: string): string => createHash('sha256').update(token).digest('hex')
/** Within this time nobody gets a second link for a second message. */
const ASKED_AGAIN_MS = OFFER_MS / 2

/** The page that shows the number. The secret stands behind the `#`, so no server and no log has it. */
export const linkPage = (publicUrl: string, orgSlug: string, token: string): string => `${publicUrl.replace(/\/+$/, '')}/o/${encodeURIComponent(orgSlug)}/connect-chat#${token}`

export async function nameOfOrg(tx: OrgTx, userId: string): Promise<[person: string, org: string]> {
  const [row] = await tx.named('cowork_chat.person_and_org')<{ person: string | null; org: string }>`
    select (select nullif(u.display_name, '') from users u where u.id = ${userId}) as person, o.name as org from organizations o where o.id = ${tx.orgId}`
  return [row!.person ?? 'a colleague', row!.org]
}

/** Asks somebody to connect their account: with a link in the chat with them alone, and a word in the channel where they wrote. */
export async function offerLink(tx: OrgTx, d: Desk, account: AccountRow, o: { waits: boolean }): Promise<void> {
  const { event, program, env } = d
  const now = nowOf(d)
  if (account.guessedUntil && account.guessedUntil > now) return say(tx, d, WORDS.connect_later, { slot: `guessed:${account.id}:${account.guessedUntil.getTime()}` })
  const own = event.place.isPrivate && !event.place.within ? event.place.id : privatePlaceOf(account.id)
  const isOpen = account.askedAt !== null && now.getTime() - account.askedAt.getTime() < ASKED_AGAIN_MS && account.offerEndsAt !== null && account.offerEndsAt > now
  // whoever asks for a link gets one; ten messages in a row do not bring ten
  if (isOpen && o.waits) return
  const token = newLinkToken()
  const offerId = Bun.randomUUIDv7()
  await saveAccount(tx, account.id, { ...NO_OFFER, offerId, offerHash: hashOf(token), offerEndsAt: new Date(now.getTime() + OFFER_MS), askedAt: now }, now)
  await say(tx, d, o.waits ? WORDS.connect : WORDS.connect_only, {
    slot: `link:${offerId}`,
    place: own,
    accountId: account.id,
    buttons: [{ label: WORDS.connect_label, link: linkPage(env.publicUrl, program.orgSlug, token), isMain: true }],
  })
  if (own !== event.place.id) await say(tx, d, WORDS.connect_first)
}

/** Somebody wrote six digits to the bot. False: they are no answer to a link, and may be a part of a task. */
export async function takeCode(tx: OrgTx, d: Desk, account: AccountRow, code: string): Promise<boolean> {
  const now = nowOf(d)
  const { offerId, offerEndsAt, codeHash, claimedBy, tries } = account
  if (!offerId || !offerEndsAt) return false
  const audit = (action: 'cowork_chat.account_linked' | 'cowork_chat.account_refused', userId: string) =>
    d.env.audit.record({ action, orgId: d.orgId, actor: { type: 'user', id: userId }, target: { type: 'cowork_chat_account', id: account.id }, outcome: action === 'cowork_chat.account_linked' ? 'success' : 'denied', details: { programId: d.program.id, kind: d.program.kind, userId } }, tx)
  if (offerEndsAt <= now) await say(tx, d, WORDS.code_old)
  else if (!codeHash || !claimedBy) await say(tx, d, WORDS.code_elsewhere)
  else if (!isCode(codeHash, offerId, code)) {
    const isLast = tries + 1 >= MOST_CODE_TRIES
    await saveAccount(tx, account.id, isLast ? { ...NO_OFFER, guessedUntil: new Date(now.getTime() + GUESSED_MS), refused: true } : { tries: tries + 1, refused: true }, now)
    await audit('cowork_chat.account_refused', claimedBy)
    await say(tx, d, isLast ? WORDS.connect_later : WORDS.code_wrong)
  } else {
    await linkAccount(tx, account, claimedBy, now)
    await audit('cowork_chat.account_linked', claimedBy)
    await say(tx, d, WORDS.connected(...(await nameOfOrg(tx, claimedBy))))
    for (const place of await reopenEvents(tx, { programId: d.program.id, result: 'waits_link', personId: account.outsideId })) await enqueueHear(tx, { programId: d.program.id, place })
  }
  await endIn(tx, d, 'code')
  return true
}

// ── the page ──────────────────────────────────────────────────────────

const over = () => new ApiError('not_found', 'This link is over, or was used before. Write "link" to the bot for a new one.')

async function offered(tx: OrgTx, env: Pick<ChatEnv, 'now' | 'kinds'>, token: string, lock = false) {
  const account = await readAccount(tx, { offerHash: hashOf(token) }, { lock })
  const program = account && (await readProgram(tx, account.programId))
  if (!account || !program || !account.offerEndsAt || account.offerEndsAt.getTime() <= env.now()) throw over()
  return { account, program, endsAt: account.offerEndsAt }
}

export async function lookAtLink(tx: OrgTx, env: Pick<ChatEnv, 'now' | 'kinds'>, userId: string, token: string): Promise<ChatLink> {
  const { account, program, endsAt } = await offered(tx, env, token)
  const [other] = await tx.named('cowork_chat.other_account')<{ name: string }>`select name from cowork_chat_accounts where org_id = ${tx.orgId} and program_id = ${program.id} and user_id = ${userId} and id <> ${account.id}`
  return { accountId: account.id, title: env.kinds.get(program.kind)?.title ?? program.kind, program: program.name, account: account.name, endsAt: endsAt.toISOString(), replaces: other?.name ?? null }
}

/** The number for whoever is signed in. Another one each time: the page that was opened last has the right one. */
export async function claimLink(tx: OrgTx, env: Pick<ChatEnv, 'now' | 'kinds'>, userId: string, token: string): Promise<ChatLinkCode> {
  const { account, endsAt } = await offered(tx, env, token, true)
  const code = newCode()
  await saveAccount(tx, account.id, { codeHash: hashOfCode(account.offerId!, code), claimedBy: userId }, new Date(env.now()))
  return { code, endsAt: endsAt.toISOString() }
}

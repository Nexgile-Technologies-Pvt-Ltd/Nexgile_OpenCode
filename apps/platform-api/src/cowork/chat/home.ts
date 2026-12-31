/**
 * The page that a bot has for each person in some chat programs (DOR-5): the threads that work for them, and what waits for their answer. It is made when the
 * person opens it, from their own rights at that moment.
 */
import type { OrgTx } from '@nexgile/db'
import type { Button, HomePage } from '@nexgile/agent-runtime/chat'
import { HOME_CHOICES } from '@nexgile/agent-runtime/chat/slack'
import type { CoworkThreadState } from '@nexgile/platform-client'
import { standingIn } from '../../authz/own-roles.ts'
import { listThreadRows, type ThreadRow } from '../threads/store.ts'
import { nameOfOrg } from './accounts.ts'
import { type Desk, endIn, inOrg, nowOf, STATE } from './desk.ts'
import { readAccount } from './store.ts'
import { threadLink } from './threads.ts'
import { plainLine, SHOWS_ALL, shownOf, WORDS } from './words.ts'

const SHOWN = 10
const COUNTED = 100
/** What ended longer ago is looked up in the app. */
const FINISHED_MS = 7 * 86_400_000

const LISTS: ReadonlyArray<{ title: string; nothing: string; states: readonly CoworkThreadState[]; since?: number }> = [
  { title: 'Waits for you', nothing: 'Nothing waits for an answer.', states: ['needs_you'] },
  { title: 'Works', nothing: 'Nothing is under way.', states: ['queued', 'starting', 'working'] },
  { title: 'Finished in the last seven days', nothing: 'Nothing yet.', states: ['finished', 'failed', 'stopped'], since: FINISHED_MS },
]

function entryOf(row: ThreadRow, d: Desk): NonNullable<HomePage['lists']>[number]['entries'][number] {
  const now = nowOf(d)
  const link = threadLink(row, d.env.publicUrl)
  const shown = shownOf(row, { since: row.createdAt, isDefault: false, link }, now)
  const asks = row.state === 'needs_you' && row.question ? `“${row.question.text.replace(/\s+/g, ' ').trim()}” ` : ''
  const pr = row.pullRequest ? ` Pull request #${row.pullRequest.number}.` : ''
  return { title: row.title, text: `${asks}${row.state === 'needs_you' ? '' : `${STATE[row.state]} `}${plainLine(shown, SHOWS_ALL, now)}${pr}`, link }
}

async function pageFor(tx: OrgTx, d: Desk, userId: string | null): Promise<HomePage> {
  const page = { language: 'en' as const, agents: [], waiting: null }
  const again: Button = { label: 'Refresh', choice: HOME_CHOICES.again }
  if (userId === null || !(await standingIn(tx, userId))) {
    return { ...page, text: userId === null ? WORDS.home_who : WORDS.no_member, buttons: userId === null ? [{ label: WORDS.connect_label, choice: HOME_CHOICES.connect, isMain: true }, again] : [again] }
  }
  const now = nowOf(d)
  const lists: NonNullable<HomePage['lists']> = []
  for (const { title, nothing, states, since } of LISTS) {
    const rows = await listThreadRows(tx, userId, { states, actsFor: userId, limit: COUNTED, ...(since === undefined ? {} : { changedSince: new Date(now.getTime() - since) }) }, null)
    lists.push({ title, nothing, entries: rows.slice(0, SHOWN).map((row) => entryOf(row, d)), more: Math.max(0, rows.length - SHOWN) })
  }
  const [name, org] = await nameOfOrg(tx, userId)
  return { ...page, text: WORDS.home(name, org), lists, buttons: [{ label: 'Open Cowork', link: `${d.env.publicUrl.replace(/\/+$/, '')}/o/${encodeURIComponent(d.program.orgSlug)}`, isMain: true }, again] }
}

export async function showHome(d: Desk): Promise<void> {
  const { event, channel } = d
  const person = event.person
  if (!person?.id || !channel.showHome) return inOrg(d, 'nobody', (tx) => endIn(tx, d, 'nobody'))
  const whole = event.rest === undefined || !channel.complete ? event : await channel.complete(event)
  if ('nobody' in whole || !whole.person) return inOrg(d, 'nobody', (tx) => endIn(tx, d, 'nobody'))
  const { stranger, person: known } = whole
  const page = await inOrg(d, 'home', async (tx): Promise<HomePage> => {
    // whoever only looks at the page has not written to the bot, and is not written down
    if (stranger) return { language: 'en', text: WORDS.stranger, agents: [], waiting: null, buttons: [] }
    return pageFor(tx, d, (await readAccount(tx, { programId: d.program.id, outsideId: known.id }))?.userId ?? null)
  })
  await channel.showHome(known.id, page)
  await inOrg(d, 'home_shown', (tx) => endIn(tx, d, 'home'))
}

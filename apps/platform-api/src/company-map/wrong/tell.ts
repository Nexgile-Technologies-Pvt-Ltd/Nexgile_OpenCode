/**
 * DRF-5 (#2450): who hears what became of an answer that somebody called wrong. Whoever looks after the map hears once that there is something to decide; whoever said it hears once what became of it.
 * Nothing of what people wrote is in a message, and not the question either: both are on the page, for those who may see them.
 */
import type { OrgTx } from '@nexgile/db'
import { peopleWho, standingIn } from '../../authz/own-roles.ts'
import { isOpen, openSources } from '../access.ts'
import type { WrongEnv } from './env.ts'
import * as store from './store.ts'

/** A change waits for somebody, or the agent found nothing and somebody has to look. */
export async function tellKeepers(env: Pick<WrongEnv, 'deps'>, tx: OrgTx, { id, needs, state }: Pick<store.WrongRow, 'id' | 'needs' | 'state'>): Promise<void> {
  if (state !== 'found' && state !== 'unsure') return
  const said = new Set((await store.saidOf(tx, [id], store.ALL_VOICES)).map(({ person }) => person.id))
  const keepers: string[] = []
  for (const userId of await peopleWho(tx, 'company_map.approve')) {
    const standing = await standingIn(tx, userId)
    if (standing && isOpen(await openSources(tx, { userId, standing }), needs)) keepers.push(userId)
  }
  const others = keepers.filter((userId) => !said.has(userId))
  // whoever is alone with the map hears it too
  for (const userId of others.length > 0 ? others : keepers) {
    await env.deps.notifier.notify(tx, { type: 'company_map.wrong_found', orgId: tx.orgId, recipients: [userId], dedupeKey: `company_map.wrong_found:${id}:${state}`, payload: { wrongId: id, what: state } })
  }
}

/** Those who said it hear the end, each of them once. */
export async function tellPeople(env: Pick<WrongEnv, 'deps'>, tx: OrgTx, id: string): Promise<void> {
  const row = await store.wrongById(tx, id)
  if (!row || (row.state !== 'better' && row.state !== 'refused' && row.state !== 'right')) return
  const { state } = row
  const waiting = (await store.saidOf(tx, [id], store.ALL_VOICES)).filter((one) => one.toldState !== state)
  for (const { person } of waiting) {
    // whoever may not ask any more hears nothing of its sources
    const standing = await standingIn(tx, person.id)
    if (!standing || !isOpen(await openSources(tx, { userId: person.id, standing }), row.needs)) continue
    await env.deps.notifier.notify(tx, { type: 'company_map.wrong_answered', orgId: tx.orgId, recipients: [person.id], dedupeKey: `company_map.wrong_answered:${id}:${state}:${person.id}`, payload: { wrongId: id, what: state } })
  }
  await store.toldState(tx, waiting.map(({ id: one }) => one), state)
}

/**
 * Asks a connected Runtime which fields the records of the company have in one of its systems (CNX-8, docs/agents/connect-studio.md). It is an order
 * like the look into a test database (`../tables/service.ts`): Studio has no way to a system of a customer, and the key stays in the customer's
 * network. What comes back changes nothing here: the person chooses among it on the page, and their choice goes into the package.
 */
import { CompanyFields, CompanyKinds, type StudioLinkAnswer } from '@nexgile/agent-spec/studio-link'
import { forNobody, type OrgTx } from '@nexgile/db'
import type { StudioSystemsAsk, StudioSystemsPlaces, StudioSystemsWork } from '@nexgile/platform-client'
import type { z } from 'zod'
import { ApiError } from '../../http/errors.ts'
import type { DecryptForOrg, EncryptForOrg } from '../../notifications/email-data.ts'
import { openProject, type StudioActor, type StudioEnv } from '../projects/service.ts'
import { makeOrder, stopOrder, type OrderKeeper } from '../runtimes/orders.ts'
import { workOfOrder } from '../runtimes/work.ts'
import { othersOf, systemsOf } from './places.ts'

export interface SystemsEnv extends StudioEnv {
  encryptForOrg: EncryptForOrg
  decryptForOrg: DecryptForOrg
}

export async function systemsPlaces(env: SystemsEnv, tx: OrgTx, projectId: string): Promise<StudioSystemsPlaces> {
  await openProject(tx, projectId)
  const systems = await systemsOf(env, tx)
  return { systems, others: await othersOf(tx, systems) }
}

async function workOf(env: Pick<SystemsEnv, 'decryptForOrg'>, tx: OrgTx, projectId: string, id: string): Promise<StudioSystemsWork | null> {
  const found = await workOfOrder(env, tx, projectId, id, 'fields')
  if (!found) return null
  const { asked: { work }, head, message, result } = found
  return { ...head, do: work.do, kind: work.do === 'fields' ? work.kind : null, message, result }
}

export async function systemsWork(env: SystemsEnv, tx: OrgTx, projectId: string, id: string): Promise<StudioSystemsWork> {
  await openProject(tx, projectId)
  const work = await workOf(env, tx, projectId, id)
  if (!work) throw new ApiError('not_found', 'There is no such work in this project.')
  return work
}

export async function askSystem(env: SystemsEnv, tx: OrgTx, actor: StudioActor, projectId: string, asked: z.output<typeof StudioSystemsAsk>): Promise<StudioSystemsWork> {
  const project = await openProject(tx, projectId)
  const { runtimeId, area, connection } = asked
  const isPlace = (await systemsOf(env, tx)).some((one) => one.runtimeId === runtimeId && one.area === area && one.connection === connection)
  // `makeOrder` says better what is wrong with the Runtime or its area
  const { orderId } = await makeOrder(env, tx, actor, { do: 'fields', runtimeId, projectId, version: project.version, area, connection, work: asked.do === 'kinds' ? { do: 'kinds' } : { do: 'fields', kind: asked.kind } })
  if (!isPlace) throw new ApiError('conflict', `The area "${area}" of this Runtime has no ready connection "${connection}" that can say which fields there are.`, { details: { reason: 'no_system' } })
  return (await workOf(env, tx, projectId, orderId))!
}

export async function stopSystem(env: SystemsEnv, tx: OrgTx, actor: StudioActor, projectId: string, id: string): Promise<StudioSystemsWork> {
  await systemsWork(env, tx, projectId, id)
  await stopOrder(env, tx, actor, id)
  return (await workOf(env, tx, projectId, id))!
}

/** Keeps what the message has a place for, and nothing else that a Runtime might send. */
export const systemsKeeper = (env: Pick<SystemsEnv, 'decryptForOrg'>): OrderKeeper => async (tx, order, answer): Promise<StudioLinkAnswer> => {
  if ('failed' in answer) return answer
  const { do: asked } = (await forNobody(tx, () => workOf(env, tx, order.projectId, order.id)))!
  const read = (asked === 'kinds' ? CompanyKinds : CompanyFields).safeParse(answer.result)
  return read.success ? { result: read.data } : { failed: 'could_not_run', message: 'The Runtime asked the system and sent no result that Studio can read. Install a newer version of it.' }
}

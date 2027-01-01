/** USE-10 (#2474): whether Home and the chat without a workspace may hand a question over to Ask, so that nobody is offered what they cannot have. */
import type { OrgTx } from '@nexgile/db'
import { memberAllows, type Standing } from '../../authz/policy.ts'
import { dataEnv } from '../../data-connections/env.ts'
import * as store from '../../data-connections/store.ts'
import type { AppDeps } from '../../http/deps.ts'
import { chatConnection } from '../../modules/ai-settings/cowork.ts'
import { isReady } from './sources.ts'

export const MAP_FLAG = 'cloud.company_map'

interface Person { userId: string; standing: Standing }
const isOpen = (deps: AppDeps, orgId: string, standing: Standing): boolean => memberAllows(standing, 'data.ask') && deps.flags.isEnabled(MAP_FLAG, { orgId }) && dataEnv(deps).isOn(orgId)
const hasSource = async (tx: OrgTx, { userId, standing }: Person): Promise<boolean> => (await store.connectionsFor(tx, { userId, manages: memberAllows(standing, 'data.manage') })).some(isReady)

/** In a chat, whose model is there. */
export const mayAskMap = async (deps: AppDeps, orgId: string, person: Person): Promise<boolean> =>
  isOpen(deps, orgId, person.standing) && deps.db.withOrg(orgId, (tx) => hasSource(tx, person), { userId: person.userId, name: 'map_ask.offered' })

/** On the first page: a model answers too. */
export const isAskReady = async (tx: OrgTx, deps: AppDeps, orgId: string, person: Person): Promise<boolean> =>
  isOpen(deps, orgId, person.standing) && await hasSource(tx, person) && (await chatConnection(tx, undefined, { userId: person.userId })) !== null

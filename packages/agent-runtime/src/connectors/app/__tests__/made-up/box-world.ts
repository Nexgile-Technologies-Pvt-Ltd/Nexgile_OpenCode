/** The ready connection for Box at its made-up copy. The program signs in for itself, as an area without a person does it, or a person agreed. */
import { APPS } from '@nexgile/agent-connectors/all'
import type { AppDescription } from '@nexgile/agent-connectors/schema'
import { boxToken, DEV_BOX } from '../../../../../../../infra/dev/fake-apps.ts'
import { personOf } from '../../../../../../../infra/dev/fake-apps/core.ts'
import type { JsonObject } from '../../../../contracts/index.ts'
import type { AppConnectorOptions } from '../../index.ts'
import { officeWorld } from './office-world.ts'

export const [OLIVIA, MIA, EDDIE, VICTOR, OTTO] = ['owner@acme.test', 'member@acme.test', 'editor@acme.test', 'viewer@acme.test', 'otto@northwind.test'] as const
export interface BoxItem { type: string; id: string; name: string; path: string; owner: string; etag: string; versions: number; sha1: string | null; by: string; trashed: boolean; link: { access: string } | null }
interface State { items: BoxItem[]; shares: Array<{ id: string; item: string; who: string; role: string; by: string; pending: boolean }>; mails: Array<{ to: string; about: string }> }

export function boxWorld(app: AppDescription = APPS.box!, code: Pick<AppConnectorOptions, 'functions'> = {}) {
  const asProgram = (enterprise: string = DEV_BOX.enterprise) => {
    world.settings.fields = { enterprise }
    return world.connect({ program: { client_id: DEV_BOX.clientId } }, () => DEV_BOX.clientSecret)
  }
  const world = officeWorld(app, async () => asProgram(), code)
  const state = (): State => world.apps.state('box') as unknown as State
  const at = (path: string): BoxItem | undefined => state().items.find((one) => one.path === path && !one.trashed)
  return Object.assign(world, {
    state, at, asProgram,
    /** The number of what lies there now. */
    idOf(path: string): string {
      const found = at(path)
      if (!found) throw new Error(`Nothing lies at "${path}".`)
      return found.id
    },
    /** This person agreed, and everything runs with their account. */
    as(person: string, scope: string | null = null) {
      delete world.settings.fields
      world.use(world.connect({ area: { client_id: DEV_BOX.clientId } }, () => boxToken(personOf(person).key), scope))
    },
    tell: (command: string, fields: JsonObject = {}) => world.apps.do('box', command, fields) as Promise<any>,
  })
}

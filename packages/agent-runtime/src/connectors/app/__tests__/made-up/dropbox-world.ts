/** The ready connection for Dropbox at its made-up copy. Always a person agreed: Dropbox knows no program that sees files for itself. */
import { APPS } from '@nexgile/agent-connectors/all'
import type { AppDescription } from '@nexgile/agent-connectors/schema'
import { DEV_DROPBOX, dropboxToken } from '../../../../../../../infra/dev/fake-apps.ts'
import { personOf } from '../../../../../../../infra/dev/fake-apps/core.ts'
import type { JsonObject } from '../../../../contracts/index.ts'
import type { AppConnectorOptions } from '../../index.ts'
import { officeWorld } from './office-world.ts'

export const [OLIVIA, MIA, EDDIE, VICTOR, OTTO, GRACE] = ['owner@acme.test', 'member@acme.test', 'editor@acme.test', 'viewer@acme.test', 'otto@northwind.test', 'owner@globex.test'] as const
export interface DropboxItem { type: string; id: string; name: string; path: string; rev: string | null; versions: number; size: number | null; hash: string | null; by: string | null; shared: string | null; members: Array<{ who: string; may: string }> }
interface State { items: DropboxItem[]; links: Array<{ url: string; item: string; by: string; audience: string }>; deleted: Array<{ path: string; rev: string; id: string }>; mails: Array<{ to: string; about: string; may: string }> }

/** Every question to Dropbox is a POST. These are no questions. */
const CHANGES = /\/(upload|create_folder_v2|delete_v2|restore|add_file_member|add_folder_member|remove_file_member_2|remove_folder_member|create_shared_link_with_settings|modify_shared_link_settings|revoke_shared_link)$/

/** `person`: with whose account everything runs. */
export function dropboxWorld(person: string = MIA, app: AppDescription = APPS.dropbox!, code: Pick<AppConnectorOptions, 'functions'> = {}) {
  const asPerson = (mail: string, scope: string | null = null) => world.connect({ area: { client_id: DEV_DROPBOX.clientId } }, () => dropboxToken(personOf(mail).key), scope)
  const world = officeWorld(app, async () => asPerson(person), code, ([, url]) => CHANGES.test(url.pathname))
  const state = (): State => world.apps.state('dropbox') as unknown as State
  const at = (path: string): DropboxItem | undefined => state().items.find((one) => one.path === path)
  return Object.assign(world, {
    state, at,
    /** The number of what lies there now. Paths begin at the root of the team. */
    idOf(path: string): string {
      const found = at(path)
      if (!found) throw new Error(`Nothing lies at "${path}".`)
      return found.id
    },
    /** This person agreed, and everything runs with their account. */
    as(mail: string, scope: string | null = null) { world.use(asPerson(mail, scope)) },
    tell: (command: string, fields: JsonObject = {}) => world.apps.do('dropbox', command, fields) as Promise<any>,
  })
}

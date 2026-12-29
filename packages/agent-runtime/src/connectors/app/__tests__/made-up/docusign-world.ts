/** The ready connection for Docusign at its made-up copy. */
import { APPS } from '@nexgile/agent-connectors/all'
import type { AppDescription } from '@nexgile/agent-connectors/schema'
import { DEV_DOCUSIGN, docusignToken, docusignUser } from '../../../../../../../infra/dev/fake-apps.ts'
import { personOf } from '../../../../../../../infra/dev/fake-apps/core.ts'
import type { JsonObject } from '../../../../contracts/index.ts'
import type { AppConnectorOptions } from '../../index.ts'
import { officeWorld } from './office-world.ts'

export const [OLIVIA, ADAM, MIA, EDDIE, VICTOR, GRACE] = ['owner@acme.test', 'admin@acme.test', 'member@acme.test', 'editor@acme.test', 'viewer@acme.test', 'owner@globex.test'] as const
export const KIM = { name: 'Kim Kunde', mail: 'kim@kunde.test' } as const
export interface MadeUpEnvelope {
  id: string; transaction: string | null; state: string; subject: string; text: string; by: string; is_deleted: boolean; void_reason: string | null; template: string | null; notification: any; documents: Array<{ id: string; name: string; type: string; size: number }>
  people: Array<{ kind: string; name: string; email: string; order: number; role: string | null; status: string; tabs: Record<string, any[]> }>
}
interface State { envelopes: MadeUpEnvelope[]; mails: Array<{ to: string; about: string; envelope: string }>; templates: Array<{ id: string; name: string }>; settings: { credits: number } }
export const FIELDS = { host: DEV_DOCUSIGN.host, sign_in: DEV_DOCUSIGN.signIn, account: DEV_DOCUSIGN.account }

/** `person`: with whose account everything runs. */
export function docusignWorld(person: string = MIA, app: AppDescription = APPS.docusign!, code: Pick<AppConnectorOptions, 'functions'> = {}) {
  const asPerson = (mail: string) => world.connect({ area: { client_id: DEV_DOCUSIGN.clientId } }, () => docusignToken(personOf(mail).key), null)
  const world = officeWorld(app, async () => {
    world.settings.fields = { ...FIELDS }
    return asPerson(person)
  }, code)
  const state = (): State => world.apps.state('docusign') as unknown as State
  const all = (subject: string): MadeUpEnvelope[] => state().envelopes.filter((one) => one.subject === subject)
  return Object.assign(world, {
    state, all,
    /** The one with this subject, or with this number. */
    at(key: string): MadeUpEnvelope {
      const found = state().envelopes.filter((one) => one.subject === key || one.id === key)
      if (found.length !== 1) throw new Error(`${found.length} envelopes are "${key}".`)
      return found[0]!
    },
    /** Who got a mail about this subject, one after the other. */
    mails: (subject: string): string[] => state().mails.filter(({ about }) => about === subject).map(({ to }) => to),
    as(mail: string) { world.use(asPerson(mail)) },
    /** The program signs in with its own key, and works as this person. */
    asProgram(mail: string, key: string) { world.use(world.connect({ certificate: { client_id: DEV_DOCUSIGN.clientId, user: docusignUser(personOf(mail).key) } }, () => key)) },
    tell: (command: string, fields: JsonObject = {}) => world.apps.do('docusign', command, fields) as Promise<any>,
  })
}

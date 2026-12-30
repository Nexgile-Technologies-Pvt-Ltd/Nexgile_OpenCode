/** The ready connection for Microsoft 365 at its made-up copy: signed in as a person, or as a program that works in listed mailboxes. */
import { APPS } from '@nexgile/agent-connectors/all'
import type { AppDescription } from '@nexgile/agent-connectors/schema'
import { graphOf } from '../../../../../../../infra/dev/__tests__/fake-apps/graph-help.ts'
import { DEV_ENTRA } from '../../../../../../../infra/dev/fake-apps.ts'
import type { JsonObject } from '../../../../contracts/index.ts'
import type { AppConnectorOptions } from '../../index.ts'
import { officeWorld } from './office-world.ts'

export { START } from './office-world.ts'
export const [MIA, EDDIE, ADAM, OTTO] = ['member@acme.test', 'editor@acme.test', 'admin@acme.test', 'otto@northwind.test'] as const
/** Mailboxes that belong to nobody alone. The first is open to Mia. */
export const [INVOICES, DESK] = ['invoices@fabrikam.test', 'service-desk@fabrikam.test'] as const
export const APP = 'microsoft-365'

export function microsoftWorld(app: AppDescription = APPS[APP]!, code: Pick<AppConnectorOptions, 'functions'> = {}) {
  /** All rights that a person can agree to. */
  const everything = Object.keys(app.rights)
  const world = officeWorld(app, async () => {
    // some of them are closed until an area names them
    Object.assign(world.settings, { fields: { tenant: DEV_ENTRA.tenantId, sharepoint: 'fabrikam' }, actions: Object.keys(app.actions), starts: Object.keys(app.starts ?? {}) })
    return asPerson('mia', [INVOICES], ...everything)
  }, code, ([method, { pathname }]) => method !== 'GET' && !/\/(create|close)Session$/.test(pathname))
  const graph = graphOf(() => world.apps)
  const asPerson = async (key: string, mailboxes: readonly string[], ...rights: string[]) => {
    // to some of them a person can only agree after an administrator has done it for the whole company
    await world.apps.do('microsoft', 'app', { agreed_for_everybody: Object.keys(app.rights).filter((right) => app.rights[right]!.by_administrator) })
    const { token, tokenFor } = await graph.accountOf(key, 'User.Read', ...rights)
    return world.connect({ area: { client_id: DEV_ENTRA.connections.clientId, ...(mailboxes.length > 0 && { acts_for: [...mailboxes] }) } }, () => token, ['User.Read', ...rights].join(' '), tokenFor)
  }
  return Object.assign(world, {
    graph, everything,
    /** Somebody else signs in, or the same with fewer rights. */
    async signIn(key: string, mailboxes: readonly string[] = [], ...rights: string[]) { world.use(await asPerson(key, mailboxes, ...(rights.length > 0 ? rights : everything))) },
    /** With all rights but those that open each site of the company, so that a site has to say yes to the connection. */
    async signInForSites(key: string) { await this.signIn(key, [], ...everything.filter((right) => !/^(Sites\.Read|Files\.ReadWrite)\.All$/.test(right))) },
    /** Nobody signs in: a program works in these mailboxes, with the rights that an administrator gave it. */
    async asProgram(mailboxes: readonly string[], ...rights: string[]) {
      await world.apps.do('microsoft', 'app', { application_permissions: rights })
      world.use(world.connect({ program: { client_id: DEV_ENTRA.connections.clientId, ...(mailboxes.length > 0 && { acts_for: [...mailboxes] }) } }, () => DEV_ENTRA.connections.clientSecret))
    },
    state: () => world.apps.state('microsoft') as any,
    tell: (command: string, fields: JsonObject) => world.apps.do('microsoft', command, fields) as Promise<any>,
  })
}

/** The ready connection for Google Workspace at its made-up copy. */
import { APPS } from '@nexgile/agent-connectors/all'
import type { AppDescription } from '@nexgile/agent-connectors/schema'
import { googleOf, scopeOf } from '../../../../../../../infra/dev/__tests__/fake-apps/google-help.ts'
import type { JsonObject } from '../../../../contracts/index.ts'
import type { AppConnectorOptions } from '../../index.ts'
import { officeWorld } from './office-world.ts'

export { START } from './office-world.ts'
export const [MIA, EDDIE, ADAM, GROUP] = ['member@acme.test', 'editor@acme.test', 'admin@acme.test', 'accounting@fabrikam.test'] as const
export const APP = 'google-workspace'

export function googleWorld(app: AppDescription = APPS[APP]!, code: Pick<AppConnectorOptions, 'functions'> = {}) {
  const world = officeWorld(app, async () => {
    await world.apps.do('google', 'service_account', { delegated_scopes: Object.keys(app.rights) })
    // what is more private than the rest is open only when somebody has named it
    Object.assign(world.settings, { actions: Object.keys(app.actions), starts: Object.keys(app.starts ?? {}) })
    const secret = JSON.stringify(await google.newKey())
    return world.connect({ service_account: { acts_for: [MIA, EDDIE, ADAM] } }, () => secret)
  }, code)
  const google = googleOf(() => world.apps, () => world.now().getTime())
  return Object.assign(world, {
    google,
    /** Somebody else signs in, or the same with fewer rights: `drive.readonly`. */
    async signIn(who: string, ...scopes: string[]) {
      const token = await google.asPerson(who, 'openid', 'userinfo.email', ...scopes)
      world.use(world.connect({ area: { client_id: 'nexgile' } }, () => token, scopes.map(scopeOf).join(' ')))
    },
    state: () => world.apps.state('google') as any,
    tell: (command: string, fields: JsonObject) => world.apps.do('google', command, fields) as Promise<any>,
  })
}

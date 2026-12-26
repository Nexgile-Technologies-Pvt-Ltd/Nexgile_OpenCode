/** For the tests of a tool that takes long (`LONG_TOOLS`): what the answer that called it runs, so that its turn gets the time for it. */
import type { OrgsWorld } from '../../../../test/helpers/two-orgs.ts'
import { longRunRead, type LongRun } from '../workflow-caps.ts'

export const longRunOfAnswer = (db: OrgsWorld['t']['db'], who: { orgId: string; userId: string; projectId: string; messageId: string }): Promise<LongRun | null> =>
  db.withOrg(who.orgId, (tx) => longRunRead(tx, who), { name: 'test.long_run' })

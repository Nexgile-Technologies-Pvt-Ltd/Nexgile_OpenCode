/** OLD-1: has the systems of a project looked at, whose steps go on by themselves (go-on.ts). By itself, so that who queues it needs nothing else of this module. */
import { createJobQueue, type Db, type OrgTx } from '@nexgile/db'
import { hasTextToAccept, systemsOnTheirOwn } from './store.ts'

export const OLD_SYSTEM_GO_ON_JOB = 'specs.old_system.go_on'

const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error('an old system is looked at after the change of a transaction only')
    },
  }),
)

/** What a document that somebody creates says is written into it after it was created: the next step waits this long for it. */
export const AFTER_DOCUMENT_MS = 60_000

/** Suggestions of a project were decided: once no created document waits for its text to be accepted, its rules are there to go on with. */
export async function suggestionsDecided(tx: OrgTx, projectId: string): Promise<void> {
  if ((await systemsOnTheirOwn(tx, projectId)).length > 0 && !(await hasTextToAccept(tx, projectId))) await queueGoOn(tx, projectId, new Date(Date.now() + AFTER_DOCUMENT_MS))
}

/** Nothing when no system of the project goes on by itself. */
export async function queueGoOn(tx: OrgTx, projectId: string, runAt?: Date): Promise<void> {
  if ((await systemsOnTheirOwn(tx, projectId)).length > 0) await IN_TX.enqueue({ kind: OLD_SYSTEM_GO_ON_JOB, payload: { projectId }, maxAttempts: 5, ...(runAt ? { runAt } : {}) }, tx)
}

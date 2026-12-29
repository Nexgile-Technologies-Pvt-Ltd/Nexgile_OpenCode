/** QAL-1: has the new words looked at that wait in documents, after a push changed the code of rules (take-back.ts). By itself, so that who queues it needs nothing else of this module. */
import { createJobQueue, type Db, type OrgTx } from '@nexgile/db'

export const RULE_CODE_CHANGED_JOB = 'specs.rule_verdicts.code_changed'

const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error('the words of an agent are looked at after the change of a transaction only')
    },
  }),
)

/** Nothing where no words of the second agent wait in a document of the project. */
export async function codeOfRulesChanged(tx: OrgTx, projectId: string): Promise<void> {
  const waiting = await tx.named('specs.rule_verdicts.words_wait')`
    select 1 from rule_verdicts v join spec_suggestions s on s.org_id = v.org_id and s.id = v.suggestion_id and s.status = 'pending'
    where v.org_id = ${tx.orgId} and v.project_id = ${projectId} and v.state in ('agrees', 'skipped') limit 1`
  if (waiting.length > 0) await IN_TX.enqueue({ kind: RULE_CODE_CHANGED_JOB, payload: { projectId }, maxAttempts: 5 }, tx)
}

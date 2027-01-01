/**
 * Tells of what the rules of an area found in a text (GRD-4): a row for the lists, the alerts and the report, and an entry on the page Problems when the area
 * wants that somebody hears of it. In the same transaction that writes the find down, so it is told once, however often the program is stopped in between.
 */
import { isQuestionId, isTold, questionOf } from '@nexgile/agent-spec/content-rules'
import { findsOf, type FindKind, type RuleFind } from '../content-checks/finds.ts'
import type { ContentNote } from '../content-checks/note.ts'
import type { RunRecordOptions } from '../record/run-record.ts'
import { addRuleFinds, addTrouble, type AreaTx, type FoundAt, isTryCase } from '../store/index.ts'

export const RULE_TROUBLE = 'content.rule'

/** As people call it. */
export const nameOfFind = ({ what, rule }: { what: FindKind; rule: string }): string => (what === 'rule' && isQuestionId(rule) ? questionOf(rule).name : rule)

/** Those of rules whose severity somebody has written: a question, words, a topic. What the usual checks hold back stands with its run and with whoever decides. */
const isForProblems = ({ what, follows }: RuleFind): boolean => isTold(follows) && (what === 'rule' || what === 'own' || what === 'topic')

const BECOMES = { note: 'was noted', warn: 'went on', ask: 'waits for a person', refuse: 'did not go on' } as const

async function tell(tx: AreaTx, at: FoundAt, finds: readonly RuleFind[], when: Date): Promise<void> {
  await addRuleFinds(tx, at, finds, when)
  const where = 'run' in at ? 'in a run' : 'start' in at ? `sent to the start "${at.start}"` : `sent to the agent "${at.agent}"`
  // one entry for each rule: it says how often, and its page shows the runs
  for (const find of finds.filter(isForProblems)) {
    await addTrouble(tx, {
      code: RULE_TROUBLE, about: { what: find.what, rule: find.rule }, severity: find.severity, at: when,
      message: `A text ${where} is against the rule "${nameOfFind(find)}". It ${BECOMES[find.follows]}. Look at the text there, and at the rule when it is wrong.`,
    })
  }
}

/** For the record: whoever writes down that a text was looked at tells of what the rules found, or neither of the two happens. */
export const tellsOfRules: NonNullable<RunRecordOptions['tell']> = async (tx, { scope: { runId, caseId }, event }, at) => {
  if (event.type !== 'content.checked') return
  const finds = findsOf(event)
  if (finds.length === 0 || (await isTryCase(tx, caseId))) return
  await tell(tx, { run: runId }, finds, at)
}

/** What did not get in at all, so there is no run. Where it stands in a run that goes on, such as an answer of a person, `at` names the run. */
export async function tellOfNotLetIn(tx: AreaTx, at: FoundAt, note: Pick<ContentNote, 'verdict' | 'found' | 'harms' | 'checks' | 'marks' | 'raisesApproval'>, when: Date): Promise<void> {
  await tell(tx, at, findsOf(note), when)
}

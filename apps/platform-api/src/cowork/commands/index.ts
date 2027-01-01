/**
 * A command in a comment of a pull request (DOR-9, docs/cloud/pull-request-commands.md): `/nexgile <task>`, `review`, `drift`, `stop` and `help`, on GitHub,
 * GitLab, Azure DevOps and Bitbucket. What a comment says: read.ts. Who may ask, and what may be pushed: rights.ts. What is done: job.ts. The answer: texts.ts.
 */
import { onThreadChange } from '../threads/service.ts'
import { commandsOfThread, enqueueShow } from './store.ts'

export { commandsEnv, COMMANDS_FLAG, commandsOn } from './env.ts'
export { registerCommandJobs } from './job.ts'
export { subscribeCommandDeliveries } from './webhooks.ts'

/** The answer below a comment follows its thread. */
export function watchCommandThreads(): () => void {
  return onThreadChange('cowork.comment_commands', async (tx, { before, after }) => {
    if (!before || after.door !== 'comment') return
    if (
      before.state === after.state && before.waitsFor === after.waitsFor && before.runnerThreadId === after.runnerThreadId && before.pullRequest?.url === after.pullRequest?.url &&
      before.landedCommit === after.landedCommit && before.question?.text === after.question?.text && before.report === after.report && before.isSettled === after.isSettled
    ) return
    for (const id of await commandsOfThread(tx, after.id)) await enqueueShow(tx, id, `${after.id}:${after.version}`)
  })
}

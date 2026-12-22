/**
 * The API contracts worker of the browser (DSI-1): the tasks of `contract-tasks.ts` off the page's thread, so a file
 * of 2 MB never holds up typing.
 */
/// <reference lib="webworker" />
import { runContractTask } from './contract-tasks'
import type { ContractReply, ContractRequest } from './worker-client'

self.onmessage = (event: MessageEvent<ContractRequest>) => {
  const { id, task } = event.data
  const reply = (message: ContractReply) => self.postMessage(message)
  try {
    reply({ id, ok: true, result: runContractTask(task) })
  } catch (error) {
    // the name only: a message could quote the file
    reply({ id, ok: false, error: error instanceof Error ? error.name : 'Error' })
  }
}

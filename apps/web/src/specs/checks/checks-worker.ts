/**
 * The checks worker of the browser (SPC-08 step 5): runs `runSpecChecks` off the page's thread, so the checks of a
 * 200 KB document never hold up typing. One run per message; `worker-client.ts` sends them and stops a run that takes
 * longer than 5 s by ending the worker.
 *
 * A development or test build honours `fault: 'throw'` (the page's `window.__specChecksFault`, AC15's hook that stands
 * in for a `runSpecChecks` that throws); a production build ignores it.
 */
/// <reference lib="webworker" />
import { otherMeaning } from '@nexgile/agent-ontology/sayings'
import { runSpecChecks } from '@nexgile/spec-model/checks'
import type { ChecksReply, ChecksRequest } from './worker-client'

const faults = Boolean(import.meta.env?.DEV) || import.meta.env?.MODE === 'test'

self.onmessage = (event: MessageEvent<ChecksRequest>) => {
  const request = event.data
  const reply = (message: ChecksReply) => self.postMessage(message)
  try {
    if (faults && request.fault === 'throw') throw new TypeError('checks fault')
    reply({ id: request.id, ok: true, result: runSpecChecks(request.files, { ...request.options, compareMeanings: otherMeaning }) })
  } catch (error) {
    // the name only: a message could quote the document
    reply({ id: request.id, ok: false, error: error instanceof Error ? error.name : 'Error' })
  }
}

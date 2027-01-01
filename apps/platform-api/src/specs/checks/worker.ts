/**
 * The checks worker of platform-api (SPC-08 step 8): runs `runSpecChecks` on a thread of its own, so a document that
 * makes the checks slow can be stopped (`runner.ts` ends the thread after 2 s) instead of holding the request and the
 * event loop for PLT-01's 30 s. Adds ART-23's credential check, which the browser cannot run (it lives in
 * `@nexgile/shared`), as `SPEC_SECRET` findings that name the rule, never the value.
 *
 * Messages in: `{ id, files, options }`; out: `{ id, ok: true, result }` or `{ id, ok: false, error }` (the error's
 * name only: a message could quote document text).
 */
import { otherMeaning } from '@nexgile/agent-ontology/sayings'
import { runSpecChecks, type SpecCheckFile, type SpecChecksOptions } from '@nexgile/spec-model/checks'
import { secretsOfDocument } from '../design-docs/document-secrets.ts'

declare const self: { onmessage: ((event: MessageEvent) => void) | null; postMessage(message: unknown): void }

export interface ChecksWorkerRequest {
  id: number
  files: SpecCheckFile[]
  options: Omit<SpecChecksOptions, 'secrets' | 'compareMeanings'>
  /** Tests only (`NODE_ENV=test`): make this run throw or never end. */
  fault?: 'throw' | 'hang'
}

function secretsOf(markdown: string) {
  return secretsOfDocument(markdown)
    .filter((finding) => finding.line !== undefined)
    .map((finding) => ({ line: finding.line!, rule: finding.rule, label: finding.label }))
}

self.onmessage = (event: MessageEvent) => {
  const request = event.data as ChecksWorkerRequest
  try {
    if (request.fault && process.env.NODE_ENV === 'test') {
      if (request.fault === 'throw') throw new TypeError('checks fault')
      for (;;) {
        // a run that never ends: the runner stops it after its time
      }
    }
    const result = runSpecChecks(request.files, { ...request.options, secrets: secretsOf, compareMeanings: otherMeaning })
    self.postMessage({ id: request.id, ok: true, result })
  } catch (error) {
    self.postMessage({ id: request.id, ok: false, error: error instanceof Error ? error.name : 'Error' })
  }
}

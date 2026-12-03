/** SPC-06 web tests: versions, compares and a client that answers from a table. */
import type { DocumentVersionSummary, VersionCompare } from '@nexgile/platform-client'
import type { VersionsClient } from '../store'

export const ORG = '00000000-0000-4000-8000-0000000000a1'
export const PROJECT = '00000000-0000-4000-8000-000000000501'
export const SPEC = '00000000-0000-4000-8000-000000000601'
export const DOC = '00000000-0000-4000-8000-000000000701'
export const ANA = '00000000-0000-4000-8000-000000000a01'
export const BEN = '00000000-0000-4000-8000-000000000b01'

let n = 0

export function version(overrides: Partial<DocumentVersionSummary> = {}): DocumentVersionSummary {
  n += 1
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    projectId: PROJECT,
    specId: SPEC,
    documentId: DOC,
    documentKind: 'requirements',
    kind: 'auto',
    name: null,
    revision: n,
    sizeBytes: 100,
    createdAt: '2026-12-02T14:05:00.000Z',
    createdBy: null,
    createdByName: null,
    namedBy: null,
    namedAt: null,
    authors: [],
    sources: [],
    restoredFromVersionId: null,
    ...overrides,
  }
}

export function compare(overrides: Partial<VersionCompare> = {}): VersionCompare {
  return {
    documentId: DOC,
    from: { versionId: '00000000-0000-4000-8000-00000000f001', kind: 'named', name: 'Shared with the client', revision: 3, createdAt: '2026-12-01T09:00:00.000Z', lineCount: 5 },
    to: { versionId: null, kind: null, name: null, revision: 7, createdAt: null, lineCount: 6 },
    hunks: [
      {
        from: { startLine: 3, lineCount: 2, blocks: ['The shopper pays by card.\n\n'] },
        to: { startLine: 3, lineCount: 4, blocks: ['The shopper pays by card or by bank transfer.\n\n', 'A receipt is sent by email.\n\n'] },
        lines: [
          { kind: 'removed', text: 'The shopper pays by card.', oldNo: 3 },
          { kind: 'added', text: 'The shopper pays by card or by bank transfer.', newNo: 3 },
          { kind: 'same', text: '', oldNo: 4, newNo: 4 },
          { kind: 'added', text: 'A receipt is sent by email.', newNo: 5 },
        ],
      },
    ],
    stats: { addedLines: 1, removedLines: 0, changedLines: 1, changedBlocks: 1 },
    ...overrides,
  }
}

type Answer = (req: unknown) => unknown

/** A client whose answers are functions by route id; every call is recorded. */
export function fakeClient(answers: Record<string, Answer>): VersionsClient & { calls: Array<{ id: string; req: unknown }> } {
  const calls: Array<{ id: string; req: unknown }> = []
  const call = async (id: string, req: unknown) => {
    calls.push({ id, req })
    const answer = answers[id]
    if (!answer) throw new Error(`no answer for ${id}`)
    return answer(req)
  }
  return { call: call as unknown as VersionsClient['call'], calls }
}

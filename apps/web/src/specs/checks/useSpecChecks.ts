/**
 * `useSpecChecks`: the checks of the open document (SPC-08 step 5, `runner.ts`) for as long as its editor is there.
 * One checks worker serves the page. Development and test builds read `window.__specChecksFault`: while it is
 * `'throw'`, every run throws in the worker (AC15's hook in place of a failing `runSpecChecks`).
 */
import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import type { Editor } from '@tiptap/core'
import { useSetFlag } from '../../shell/flags'
import { platform } from '../../shell/platform'
import { reportEditorProblem } from '../editor/report'
import type { SpecsClient } from '../hooks/useSpecsProject'
import type { SpecCheckDocumentKind } from '@nexgile/spec-model/checks'
import { CHECKED_KINDS, startSpecChecks, type ChecksTarget } from './runner'
import { createChecksClient, type ChecksClient } from './worker-client'

export const SPEC_CHECKS_FAULT_GLOBAL = '__specChecksFault'

const faultsAllowed = Boolean(import.meta.env?.DEV) || import.meta.env?.MODE === 'test'

let pageClient: ChecksClient | null = null

function checksClient(): ChecksClient {
  pageClient ??= createChecksClient({
    fault: () => faultsAllowed && typeof window !== 'undefined' && (window as unknown as Record<string, unknown>)[SPEC_CHECKS_FAULT_GLOBAL] === 'throw',
  })
  return pageClient
}

const checked = (kind: string): kind is SpecCheckDocumentKind => (CHECKED_KINDS as readonly string[]).includes(kind)

/** A document the checks do not read (a knowledge note) is left alone. `guest`: a guest of the organisation, who has none of its switches. */
export function useSpecChecks(editor: Editor | null, target: Omit<ChecksTarget, 'kind'> & { kind: string; guest?: boolean }, api: SpecsClient = platform): void {
  const { t } = useTranslation()
  const translate = useRef(t)
  translate.current = t
  const { orgId, projectId, specId, documentId, kind, part, guest = false } = target
  const mapOn = useSetFlag('cloud.company_map', guest ? null : orgId)
  useEffect(() => {
    if (!editor || editor.isDestroyed || !checked(kind)) return
    return startSpecChecks(
      editor,
      { orgId, projectId, specId, documentId, kind, ...(part ? { part } : {}) },
      {
        client: checksClient(),
        api,
        mapOn,
        t: (key, values) => translate.current(key, values),
        report: (error) => reportEditorProblem(error, 'checks', documentId),
      },
    )
  }, [api, documentId, editor, kind, mapOn, orgId, part, projectId, specId])
}

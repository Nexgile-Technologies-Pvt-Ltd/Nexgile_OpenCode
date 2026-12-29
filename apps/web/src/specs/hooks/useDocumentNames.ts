/**
 * What a sentence or a button calls a document of a spec: by the name on its tab ("Approve Requirements"), not by its
 * file. Many people who read and approve a page know no files.
 */
import { useCallback, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import type { NameWords } from '../approvals/model'
import { nameWords } from '../approvals/name-words'
import { DOCUMENT_NAME_KEYS, type DocumentName } from '../phase'

export function useDocumentNames(): DocumentName {
  const { t } = useTranslation()
  return useCallback((kind) => (t(DOCUMENT_NAME_KEYS[kind])), [t])
}

/** The words that `approvals/model.ts` puts together with the names of people and documents. */
export function useNameWords(): NameWords & { document: DocumentName } {
  const { t } = useTranslation()
  const document = useDocumentNames()
  return useMemo(() => ({ ...nameWords(t), document }), [t, document])
}

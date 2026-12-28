/**
 * What a sentence or a button calls a document of a spec: by the name on its tab on the new screens ("Approve Requirements"), by its file
 * on the screens of before ("Approve requirements.md"). Many people who read and approve a page know no files.
 */
import { useCallback, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import type { NameWords } from '../approvals/model'
import { nameWords } from '../approvals/name-words'
import { DOCUMENT_NAME_KEYS, documentFileName, type DocumentName } from '../phase'
import { useNewScreens } from './useNewScreens'

export function useDocumentNames(): DocumentName {
  const { t } = useTranslation()
  const isNew = useNewScreens()
  return useCallback((kind) => (isNew ? t(DOCUMENT_NAME_KEYS[kind]) : documentFileName(kind)), [t, isNew])
}

/** The words that `approvals/model.ts` puts together with the names of people and documents. */
export function useNameWords(): NameWords & { document: DocumentName } {
  const { t } = useTranslation()
  const document = useDocumentNames()
  return useMemo(() => ({ ...nameWords(t), document }), [t, document])
}

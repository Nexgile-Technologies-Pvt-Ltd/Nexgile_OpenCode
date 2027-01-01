/** What a release calls its documents and their phases: on its page, in the comparison and in the lists. */
import { useTranslation } from 'react-i18next'
import type { ReleaseDocument } from '@nexgile/platform-client'
import { DOCUMENT_KIND_KEYS } from './model'

const PHASE_KEYS: Readonly<Record<string, string>> = { requirements: DOCUMENT_KIND_KEYS.requirements, bugfix: DOCUMENT_KIND_KEYS.bugfix, design: DOCUMENT_KIND_KEYS.design, tasks: DOCUMENT_KIND_KEYS.tasks }

/** A phase's words (`requirements`, …); a phase this version does not know keeps its own name. */
export function usePhaseWords(): (phase: string) => string {
  const { t } = useTranslation()
  return (phase) => (Object.hasOwn(PHASE_KEYS, phase) ? t(PHASE_KEYS[phase]!) : phase)
}

type Named = { kind: ReleaseDocument['kind']; title: string; spec: { title: string } | null }

/** What a document of a spec is called beside its spec: its kind, or an API contract's file name (a spec can have several); null for another document. */
export function useNameInSpec(): (d: Named) => string | null {
  const { t } = useTranslation()
  return (d) => (d.spec === null ? null : d.kind === 'contract' ? d.title : t(DOCUMENT_KIND_KEYS[d.kind]))
}

/** A document's name as the comparison and the lists say it: its spec with its kind, or its own title. */
export function useDocumentName(): (d: Named) => string {
  const nameInSpec = useNameInSpec()
  return (d) => (d.spec ? `${d.spec.title}: ${nameInSpec(d)}` : d.title)
}

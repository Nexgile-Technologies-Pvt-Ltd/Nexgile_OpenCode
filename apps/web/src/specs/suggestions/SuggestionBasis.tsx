/**
 * SRC-16: how much the files count that a pending suggestion rests on, so that whoever decides sees when a page that
 * anyone may edit stands behind it. The files are those the suggestion was made with (its sources, TRC-1.3); each name
 * opens the passage. While levels are switched off, or for a source that the reader may not open, nothing is said.
 */
import { useTranslation } from 'react-i18next'
import { KNOWLEDGE_TRUST_LEVELS, type KnowledgeTrustLevel, type RequirementSource } from '@nexgile/platform-client'
import { ShellLink } from '../components/parts'
import { LEVELS } from '../knowledge/trust-model'
import { passageHref } from '../sources/SourceList'

const SAID: Record<KnowledgeTrustLevel, string> = {
  approved: 'specs.suggestions.basis.approved',
  working: 'specs.suggestions.basis.working',
  conversation: 'specs.suggestions.basis.conversation',
}
/** Files named for one level; how many more there are is said after them. */
export const BASIS_FILES = 3

export interface Basis {
  level: KnowledgeTrustLevel
  /** One source of each file, the first that names it. */
  files: RequirementSource[]
}

/** The files behind a suggestion by how much they count, the least first: that is what a reader has to know. */
export function basisOf(suggestionId: string, proposed: readonly RequirementSource[]): Basis[] {
  const files = new Map<string, RequirementSource>()
  for (const source of proposed) if (source.suggestionId === suggestionId && source.trust && source.fileId && !files.has(source.fileId)) files.set(source.fileId, source)
  return KNOWLEDGE_TRUST_LEVELS.toReversed()
    .map((level) => ({ level, files: [...files.values()].filter((s) => s.trust === level) }))
    .filter((b) => b.files.length > 0)
}

export function SuggestionBasis({ basis, pathname }: { basis: readonly Basis[]; pathname: string }) {
  const { t } = useTranslation()
  if (basis.length === 0) return null
  return (
    <ul className="flex min-w-0 flex-col gap-1" aria-label={t('specs.suggestions.basis.label')} data-suggestion-basis="">
      {basis.map(({ level, files }) => {
        const more = files.length - BASIS_FILES
        return (
          <li key={level} className={`w-fit max-w-full break-words rounded-md border px-1.5 py-0.5 text-label-sm ${LEVELS[level].look}`} data-suggestion-basis-level={level}>
            {t(SAID[level])}{' '}
            {files.slice(0, BASIS_FILES).map((source, i) => {
              const href = passageHref(source, pathname)
              const name = source.name ?? ''
              return (
                <span key={source.id} className="[overflow-wrap:anywhere]">
                  {i > 0 && ', '}
                  {href ? (
                    <ShellLink href={href} className="font-medium underline underline-offset-2" aria-label={t('specs.suggestions.basis.open', { name })} data-suggestion-basis-file={source.fileId}>
                      {name}
                    </ShellLink>
                  ) : (
                    <span className="font-medium">{name}</span>
                  )}
                </span>
              )
            })}
            {more > 0 && ` ${t('specs.suggestions.basis.more', { count: more })}`}
          </li>
        )
      })}
    </ul>
  )
}

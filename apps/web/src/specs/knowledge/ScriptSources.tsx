/**
 * SRC-16: the sources that a program fills through the API. Nothing syncs them, so there is nothing to start or to set of
 * them but how much their files count; while levels are switched off they are not listed. A row says when the program last
 * went through everything and how many files are gone there: who runs it every night sees here that it still does.
 */
import { useTranslation } from 'react-i18next'
import type { KnowledgeSource, KnowledgeTrustLevel } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { SpecsProblemNotice } from '../components/parts'
import type { SpecsProblem } from '../specs-errors'
import { SourceTrust } from './FileTrust'
import { whenWords } from './sources-model'

export interface ScriptSourcesProps {
  sources: readonly KnowledgeSource[]
  now: number
  locale: string
  stateOf(source: KnowledgeSource): { busy?: boolean; problem?: SpecsProblem | null }
  /** Absent for everybody but the Owners and Admins of the organisation. */
  onTrust?(source: KnowledgeSource, level: KnowledgeTrustLevel): Promise<boolean>
}

export function ScriptSources({ sources, now, locale, stateOf, onTrust }: ScriptSourcesProps) {
  const { t } = useTranslation()
  if (sources.length === 0) return null
  const number = (n: number) => formatNumber(n, { locale })
  return (
    <div className="flex min-w-0 flex-col gap-2" data-knowledge-script-sources="">
      <h3 className="text-label font-medium">{t('specs.knowledge.trust.scripts.title')}</h3>
      <p className="text-label-sm text-foreground/70">{t('specs.knowledge.trust.scripts.intro')}</p>
      <ul className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border">
        {sources.map((source) => {
          const { busy = false, problem = null } = stateOf(source)
          return (
            <li key={source.id} className="flex min-w-0 flex-col gap-1.5 p-3" data-knowledge-script-source={source.id}>
              <p className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
                <span className="min-w-0 break-words text-label font-medium">{source.name}</span>
                <span className="text-label-sm text-foreground/70" data-knowledge-script-times="">
                  {[
                    t('specs.knowledge.sources.files', { count: source.fileCount, number: number(source.fileCount) }),
                    ...(source.withdrawnCount > 0 ? [t('specs.knowledge.sources.gone', { count: source.withdrawnCount, number: number(source.withdrawnCount) })] : []),
                    source.lastFullRunAt ? t('specs.knowledge.sources.fullRunAt', { when: whenWords(source.lastFullRunAt, now, locale) }) : t('specs.knowledge.sources.noFullRun'),
                  ].join(' · ')}
                </span>
              </p>
              <SourceTrust source={source} busy={busy} {...(onTrust ? { onSet: (level: KnowledgeTrustLevel) => onTrust(source, level) } : {})} />
              <SpecsProblemNotice problem={problem} />
            </li>
          )
        })}
      </ul>
    </div>
  )
}

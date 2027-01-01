/**
 * EAS-5: what the code of one project has for the words. The platform has an index of its own of most code (WIS-1); for the rest only the
 * machine of the project's agent can search, so this tab says when it sleeps, and whoever may start it starts it from here.
 */
import { useTranslation } from 'react-i18next'
import type { SearchCodePage } from '@nexgile/platform-client'
import { ExternalLink, LoaderCircle } from 'lucide-react'
import { formatList } from '../../../format'
import { SecondaryButton } from '../../../pages/page-parts'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../../components/parts'
import { SPECS_LINK, SPECS_PANEL } from '../../components/specs-styles'
import { askPath, projectSettingsPath } from '../../paths'
import { andMore } from '../../some-of'
import { Snippet } from '../Snippet'
import { codePlace } from './model'
import type { CodeState } from './useEverywhere'

export interface CodeResultsProps {
  orgSlug: string
  /** null: none was chosen, or more than one. */
  project: { key: string; name: string } | null
  words: string
  state: CodeState & { retry(): void; wake(): void }
  /** They may start the machine themselves. */
  mayWake: boolean
}

const NOTE = `${SPECS_PANEL} flex flex-col items-start gap-3 p-5 text-label-sm`

export function CodeResults({ orgSlug, project, words, state, mayWake }: CodeResultsProps) {
  const { t, i18n } = useTranslation()
  const { status, page, problem, waking } = state
  if (!project) return <p className={NOTE} data-search-code="no_project">{t('specs.search.code.chooseProject')}</p>
  if (!words) return <p className={NOTE} data-search-code="no_words">{t('specs.search.code.noWords')}</p>
  if (problem) return <SpecsProblemNotice problem={problem} {...(problem.retryable ? { onRetry: state.retry } : {})} />
  const wake = mayWake ? <SecondaryButton onClick={state.wake} data-search-code-wake="">{t('specs.search.code.wake')}</SecondaryButton>
    : <ShellLink href={askPath(orgSlug, project.key)} className={SPECS_LINK}>{t('specs.search.code.askInstead')}</ShellLink>
  if (waking && !page?.machine) {
    return (
      <p role="status" className={`${NOTE} flex-row items-center`} data-search-code="waking">
        <LoaderCircle aria-hidden="true" className="size-4 shrink-0 animate-spin text-accent motion-reduce:animate-none" />
        {t('specs.search.code.waking', { project: project.name })}
      </p>
    )
  }
  if (!page) return status === 'loading' ? <SkeletonRows rows={3} label={t('specs.search.box.searching')} /> : null
  if (page.state === 'asleep' || page.state === 'no_answer') {
    return (
      <div role="status" className={NOTE} data-search-code={page.state}>
        <p>{t(page.state === 'asleep' ? 'specs.search.code.asleep' : 'specs.search.code.noAnswer', { project: project.name })}</p>
        {page.state === 'no_answer' ? <SecondaryButton onClick={state.retry} data-search-code-retry="">{t('specs.project.retry')}</SecondaryButton> : wake}
      </div>
    )
  }
  if (page.state === 'no_repository') {
    return (
      <div role="status" className={NOTE} data-search-code="no_repository">
        <p>{t('specs.search.code.noRepository', { project: project.name })}</p>
        {mayWake && <ShellLink href={projectSettingsPath(orgSlug, project.key, 'repositories')} className={SPECS_LINK}>{t('specs.search.code.connect')}</ShellLink>}
      </div>
    )
  }
  if (page.state === 'no_words') return <p role="status" className={NOTE} data-search-code="no_words">{t('specs.search.code.noWords')}</p>
  const { machine } = page
  const namesWithRest = (names: readonly string[], count: number) => `${formatList(names, { locale: i18n.language })}${andMore(count, names.length, t)}`
  const left = (why: SearchCodePage['notSearched'][number]['why']) => page.notSearched.filter((one) => one.why === why).map((one) => one.repository)
  return (
    <div className="flex min-w-0 flex-col gap-4" data-search-code="searched">
      <p role="status" className="text-label-sm text-muted-foreground" data-search-code-count={page.items.length}>{page.items.length === 0 ? t('specs.search.code.none', { query: words }) : t('specs.search.code.found', { count: page.items.length })}</p>
      {(['reading', 'not_readable', 'failed'] as const).map((why) => {
        const repositories = left(why)
        return repositories.length > 0 && <p key={why} className="text-label-sm wrap-anywhere" data-search-code-left={why}>{t(LEFT[why], { count: repositories.length, repositories: formatList(repositories, { locale: i18n.language }) })}</p>
      })}
      {machine && (
        <div role="status" className={NOTE} data-search-code-machine={waking ? 'waking' : machine.state}>
          <p className="wrap-anywhere">{t(machine.state === 'asleep' ? 'specs.search.code.machineAsleep' : 'specs.search.code.machineSilent', { count: machine.count, repositories: namesWithRest(machine.repositories, machine.count) })}</p>
          {waking ? <p className="flex items-center gap-2"><LoaderCircle aria-hidden="true" className="size-4 shrink-0 animate-spin text-accent motion-reduce:animate-none" />{t('specs.search.code.waking', { project: project.name })}</p>
            : machine.state === 'no_answer' ? <SecondaryButton onClick={state.retry} data-search-code-retry="">{t('specs.project.retry')}</SecondaryButton> : wake}
        </div>
      )}
      {page.items.length > 0 && (
        <ul className={`${SPECS_PANEL} divide-y divide-border overflow-hidden`}>
          {page.items.map((hit) => (
            <li key={`${hit.repository}:${hit.path}:${hit.startLine}`} className="flex min-w-0 flex-col gap-1.5 px-4 py-3 sm:px-5" data-search-code-hit={codePlace(hit)}>
              <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1 text-label-sm">
                {hit.url ? (
                  <a href={hit.url} target="_blank" rel="noopener noreferrer" className={`${SPECS_LINK} min-w-0 font-mono font-medium wrap-anywhere`}>{codePlace(hit)}<ExternalLink aria-hidden="true" className="ms-1 inline size-3.5" /><span className="sr-only"> {t('specs.search.code.newTab')}</span></a>
                ) : <span className="min-w-0 font-mono font-medium wrap-anywhere">{codePlace(hit)}</span>}
                <span className="ms-auto min-w-0 text-muted-foreground wrap-anywhere">{hit.repository}</span>
              </div>
              {hit.text !== null && (
                <div tabIndex={0} role="group" aria-label={codePlace(hit)} className="max-h-60 overflow-auto rounded-lg bg-sunken p-3 font-mono focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
                  <Snippet snippet={{ text: hit.text, marks: hit.marks }} asWritten className="whitespace-pre-wrap!" />
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

const LEFT = { reading: 'specs.search.code.leftReading', not_readable: 'specs.search.code.leftNotReadable', failed: 'specs.search.code.leftFailed' } as const

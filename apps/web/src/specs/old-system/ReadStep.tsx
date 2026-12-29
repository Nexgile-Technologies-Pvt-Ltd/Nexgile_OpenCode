/** OLD-1: what was read: the languages with their files and lines, and each repository with the commit whose code it is. */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import type { OldSystem, OldSystemNumbers } from '@nexgile/platform-client'
import { formatList, formatNumber } from '../../format'
import { Notice } from '../../pages/page-parts'
import { SpecsProblemNotice } from '../components/parts'
import { SPECS_LIST } from '../components/specs-styles'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { useVersionTimes } from '../versions/parts'
import { Fact, Facts } from './Facts'
import { repositoryErrorKey, stepOf } from './model'
import type { ProjectParams } from './useOldSystem'
import { useSorts } from './useSorts'

const REPOSITORY_KEYS = { waiting: 'specs.oldSystem.read.state.waiting', reading: 'specs.oldSystem.read.state.reading', read: 'specs.oldSystem.read.state.read', failed: 'specs.oldSystem.read.state.failed' } as const

/** What was not read, because nothing knows its kind: without it, the page would say that what it names is all there is. */
export function UnknownKinds({ kinds }: { kinds: OldSystemNumbers<'read'>['unknown'] }) {
  const { t } = useTranslation()
  const files = kinds.reduce((n, k) => n + k.files, 0)
  const said = kinds.map((k) => {
    const number = formatNumber(k.files)
    return k.ending === null ? t('specs.oldSystem.read.unknown.others', { number }) : k.ending === '' ? t('specs.oldSystem.read.unknown.noEnding', { number }) : t('specs.oldSystem.read.unknown.kind', { number, ending: k.ending })
  })
  return (
    <Notice tone="info">
      <span className="wrap-anywhere" data-old-read-unknown={files}>{t('specs.oldSystem.read.unknown.files', { count: files, number: formatNumber(files), kinds: formatList(said) })}</span>
    </Notice>
  )
}

export function ReadStep({ client, params, system, seq }: { client: SpecsClient; params: ProjectParams; system: Pick<OldSystem, 'steps' | 'repositories'>; seq: number }) {
  const { t } = useTranslation()
  const id = useId()
  const { dateTime } = useVersionTimes()
  const n = (count: number) => ({ count, number: formatNumber(count) })
  const { sorts, problem, readAgain } = useSorts(client, params, stepOf(system, 'sort').numbers?.sortIds ?? [], seq)
  const numbers = stepOf(system, 'read').numbers
  const known = new Map(sorts?.flatMap((s) => s.repositories.map((r) => [r.id, r] as const)))
  return (
    <div className="flex min-w-0 flex-col gap-5">
      {numbers && numbers.files > 0 && (
        <Facts>
          <Fact name="files" label={t('specs.oldSystem.read.files')}>{formatNumber(numbers.files)}</Fact>
          {numbers.programs > 0 && <Fact name="programs" label={t('specs.oldSystem.read.programs')}>{formatNumber(numbers.programs)}</Fact>}
          {numbers.jobs > 0 && <Fact name="jobs" label={t('specs.oldSystem.read.jobs')}>{formatNumber(numbers.jobs)}</Fact>}
          <Fact name="lines" label={t('specs.oldSystem.read.lines')}>{formatNumber(numbers.lines)}</Fact>
          {numbers.unreadable > 0 && <Fact name="unreadable" label={t('specs.oldSystem.read.unreadable')}>{formatNumber(numbers.unreadable)}</Fact>}
        </Facts>
      )}
      {/* other pages count other files of the same repository, so this one says which are its own */}
      {numbers && numbers.files > 0 && <p className="text-label-sm text-foreground/70" data-old-read-counted="">{t('specs.oldSystem.read.counted')}</p>}
      {numbers && numbers.unknown.length > 0 && <UnknownKinds kinds={numbers.unknown} />}
      {numbers?.truncated && <p className="text-label-sm" data-old-read-truncated="">{t('specs.oldSystem.read.truncated')}</p>}
      {numbers && numbers.languages.length > 0 && (
        <table className="w-full min-w-0 max-w-xl text-label-sm" data-old-languages={numbers.languages.length}>
          <caption className="pb-1 text-start text-label font-semibold">{t('specs.oldSystem.read.languages')}</caption>
          <thead className="text-foreground/70">
            <tr>
              <th scope="col" className="py-1 pe-3 text-start font-normal">{t('specs.oldSystem.read.language')}</th>
              <th scope="col" className="py-1 pe-3 text-end font-normal">{t('specs.oldSystem.read.files')}</th>
              <th scope="col" className="py-1 text-end font-normal">{t('specs.oldSystem.read.lines')}</th>
            </tr>
          </thead>
          <tbody>
            {numbers.languages.map((l) => (
              <tr key={l.language ?? ''} className="border-t border-border">
                <th scope="row" className="py-1.5 pe-3 text-start font-medium wrap-anywhere">{l.language ?? t('specs.oldSystem.read.otherLanguage')}</th>
                <td className="py-1.5 pe-3 text-end tabular-nums">{formatNumber(l.files)}</td>
                <td className="py-1.5 text-end tabular-nums">{formatNumber(l.lines)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <section aria-labelledby={id} className="flex min-w-0 flex-col gap-2">
        <h3 id={id} className="text-label font-semibold">{t('specs.oldSystem.repositories.label')}</h3>
        {problem && <SpecsProblemNotice problem={problem} onRetry={readAgain} />}
        <ul role="list" className={SPECS_LIST}>
          {system.repositories.map((r) => {
            const now = known.get(r.id)
            return (
              <li key={r.id} className="flex min-w-0 flex-col gap-0.5 px-3 py-2 text-label-sm wrap-anywhere" data-old-repository={r.fullName} data-state={now?.state}>
                <span className="font-medium"><bdi>{r.fullName}</bdi></span>
                {now && (
                  <span className="text-foreground/70">
                    {now.state === 'failed' ? t(repositoryErrorKey(now.error)) : [t(REPOSITORY_KEYS[now.state]), ...(now.readAt ? [t('specs.oldSystem.read.at', { time: dateTime(now.readAt) })] : []), ...(now.commitSha ? [t('specs.sources.code.commit', { commit: now.commitSha.slice(0, 7) })] : []), ...(now.state === 'read' ? [t('specs.oldSystem.files', n(now.files))] : [])].join(' · ')}
                  </span>
                )}
              </li>
            )
          })}
        </ul>
      </section>
    </div>
  )
}

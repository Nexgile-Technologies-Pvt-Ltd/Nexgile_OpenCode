/** The project and its folder are not in step: why, and where a person decides, the choice between what Studio has and what Git has (STU-11). */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { TriangleAlert } from 'lucide-react'
import { STUDIO_GIT_DECISIONS, type StudioConflict, type StudioGitConnection, type StudioGitDecide, type StudioGitProblem, type StudioGitTake } from '@nexgile/platform-client'
import { formatDateTime } from '../../format'
import { RequestError } from '../../notifications/RequestError'
import { PrimaryButton } from '../../pages/page-parts'
import { ShellLink } from '../../shell/ShellLink'
import { comparisonPath } from '../changes/comparison'
import { FOCUS, LINK } from '../changes/parts'
import { usePress, type ProblemOf } from '../meanwhile'
import type { StudioProblem } from '../studio-errors'
import { decideProblem, decisionOf, filesInConflict, PROBLEM_WORDS, takeWords } from './model'

const TAKES = ['studio', 'git'] as const
const SIDES = [['base', 'studio.git.conflict.before'], ['theirs', 'studio.git.conflict.studio'], ['mine', 'studio.git.conflict.git']] as const

/** One place that both changed: what stood there before, and what each of the two says. */
function Place({ conflict }: { conflict: StudioConflict }) {
  const { t } = useTranslation()
  const text = (value: unknown): string => (value === undefined ? t('studio.git.conflict.nothing') : typeof value === 'string' ? value : JSON.stringify(value))
  return (
    <li className="flex min-w-0 flex-col gap-1" data-conflict={conflict.what}>
      <p dir="ltr" className="font-mono text-label-sm wrap-anywhere">{conflict.path.length > 0 ? conflict.path.join(' › ') : t('studio.git.conflict.wholeFile')}</p>
      {conflict.long
        ? <p className="text-label-sm text-secondary">{t('studio.git.conflict.long')}</p>
        : (
            <dl className="grid min-w-0 gap-2 sm:grid-cols-3">
              {SIDES.map(([side, label]) => (
                <div key={side} className="flex min-w-0 flex-col gap-0.5" data-side={side}>
                  <dt className="text-label-sm text-secondary">{t(label)}</dt>
                  <dd dir="auto" tabIndex={0} className={`max-h-40 min-w-0 overflow-auto rounded-md border border-border bg-sunken px-2 py-1 text-label-sm whitespace-pre-wrap wrap-anywhere ${conflict[side] === undefined ? 'text-secondary italic' : ''} ${FOCUS}`}>{text(conflict[side])}</dd>
                </div>
              ))}
            </dl>
          )}
    </li>
  )
}

function FileChoice({ file, take, onTake }: { file: string; take: StudioGitTake | null; onTake(take: StudioGitTake): void }) {
  const { t } = useTranslation()
  const name = useId()
  return (
    <fieldset className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 text-label-sm">
      <legend className="sr-only">{t('studio.git.decide.ofFile', { file })}</legend>
      {TAKES.map((one) => (
        <label key={one} className="flex items-center gap-1.5">
          <input type="radio" name={name} checked={take === one} onChange={() => onTake(one)} data-file-take={one} />
          {one === 'studio' ? t('studio.git.decide.studioShort') : t('studio.git.decide.gitShort')}
        </label>
      ))}
    </fieldset>
  )
}

const decideWords: ProblemOf = (_, error) => decideProblem(error)

function Decide({ problem, takes, onDecide }: { problem: StudioGitProblem; takes: readonly StudioGitTake[]; onDecide(body: StudioGitDecide): Promise<void> }) {
  const { t } = useTranslation()
  const name = useId()
  const [take, setTake] = useState<StudioGitTake | null>(takes.length === 1 ? takes[0]! : null)
  const [ofFile, setOfFile] = useState<ReadonlyMap<string, StudioGitTake>>(new Map())
  const [busy, setBusy] = useState(false)
  const [isMissing, setMissing] = useState(false)
  const [refused, setRefused] = useState<StudioProblem | null>(null)
  const press = usePress(decideWords)
  const files = filesInConflict(problem)
  const places = files.reduce((sum, [, conflicts]) => sum + conflicts.length, 0)
  const more = files.length > 0 ? (problem.total ?? places) - places : 0

  return (
    <form
      className="flex min-w-0 flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault()
        if (busy) return
        setMissing(take === null)
        if (take === null) return
        setBusy(true)
        setRefused(null)
        press().watch(onDecide(decisionOf(problem, take, ofFile))).catch((error: unknown) => {
          setRefused(decideProblem(error))
          setBusy(false)
        })
      }}
      data-decide={problem.code}
    >
      {takes.length > 1 && (
        <fieldset className="flex min-w-0 flex-col gap-2" disabled={busy} aria-describedby={isMissing ? `${name}-missing` : undefined}>
          <legend className="mb-1.5 text-label-sm font-medium">{t('studio.git.decide.title')}</legend>
          {takes.map((one) => {
            const { label, hint } = takeWords(problem.code, one)
            return (
              <label key={one} className="flex min-w-0 items-start gap-2 text-label-sm">
                <input type="radio" name={name} className="mt-0.5 shrink-0" checked={take === one} onChange={() => setTake(one)} data-take={one} />
                <span className="min-w-0">{t(label)}<span className="block text-secondary">{t(hint, { version: problem.version })}</span></span>
              </label>
            )
          })}
        </fieldset>
      )}
      {files.length > 0 && (
        <ul role="list" className="flex min-w-0 flex-col gap-3" aria-label={t('studio.git.conflict.list')}>
          {files.map(([file, conflicts]) => (
            <li key={file} className="flex min-w-0 flex-col gap-2 rounded-md border border-border bg-background p-3" data-conflict-file={file}>
              <h4 dir="ltr" className="font-mono text-label-sm font-semibold wrap-anywhere">{file}</h4>
              <ul role="list" className="flex min-w-0 flex-col gap-3">{conflicts.map((conflict, index) => <Place key={index} conflict={conflict} />)}</ul>
              {files.length > 1 && <FileChoice file={file} take={ofFile.get(file) ?? take} onTake={(one) => setOfFile(new Map([...ofFile, [file, one]]))} />}
            </li>
          ))}
        </ul>
      )}
      {more > 0 && <p className="text-label-sm" data-more-conflicts={more}>{t('studio.git.conflict.more', { count: more })}</p>}
      {isMissing && take === null && <p id={`${name}-missing`} role="alert" className="text-label-sm text-destructive">{t('studio.git.decide.missing')}</p>}
      {refused && !refused.silent && <div data-git-refused={refused.key}><RequestError problem={refused} /></div>}
      <div>
        <PrimaryButton type="submit" disabled={busy} data-git-decide="">{busy ? t('studio.git.decide.busy') : takes.length === 1 ? t('studio.git.decide.putBack', { version: problem.version }) : t('studio.git.decide.go')}</PrimaryButton>
      </div>
    </form>
  )
}

export interface OutOfStepProps {
  problem: StudioGitProblem
  connection: Pick<StudioGitConnection, 'version'>
  orgSlug: string
  projectId: string
  mayEdit: boolean
  onDecide(body: StudioGitDecide): Promise<void>
}

export function OutOfStep({ problem, connection, orgSlug, projectId, mayEdit, onDecide }: OutOfStepProps) {
  const { t } = useTranslation()
  const { code, files = [], said, since, retryAt, commit, url, version, total } = problem
  const words = PROBLEM_WORDS[code]
  const title = t(words.title, { version })
  const takes = STUDIO_GIT_DECISIONS[code]
  // Of a closed pull request the commit is only where the branch stood
  const theirs = code === 'request_closed' ? null : url
  const isAboutChanges = code === 'both_changed' && connection.version !== null && connection.version < version
  return (
    <section className="flex min-w-0 flex-col gap-3 rounded-lg border border-destructive bg-raised p-4" aria-label={title} data-git-problem={code}>
      <div className="flex min-w-0 flex-col gap-1">
        <h3 className="flex min-w-0 items-start gap-2 text-label font-semibold"><TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-destructive" /><span className="min-w-0 wrap-anywhere">{title}</span></h3>
        <p className="text-label wrap-anywhere">{t(words.text, { version })}</p>
        {said && <p className="text-label-sm wrap-anywhere" data-said="">{t('studio.git.problem.said')} <q dir="auto">{said}</q></p>}
        <p className="text-label-sm text-secondary">{t('studio.git.problem.since', { time: formatDateTime(since) })}{retryAt && ` ${t('studio.git.problem.retryAt', { time: formatDateTime(retryAt) })}`}</p>
      </div>
      {files.length > 0 && (
        <ul role="list" className="flex min-w-0 flex-col gap-1.5 text-label-sm" data-problem-files={files.length}>
          {files.map(({ path, line, message }, index) => (
            <li key={index} className="min-w-0 wrap-anywhere">
              <span dir="ltr" className="font-mono">{line === undefined ? path : t('studio.canvas.place', { file: path, line })}</span>{message && <span dir="auto" className="block">{message}</span>}
            </li>
          ))}
          {total !== undefined && total > files.length && <li>{t('studio.git.problem.moreFiles', { count: total - files.length })}</li>}
        </ul>
      )}
      {(theirs || isAboutChanges) && (
        <p className="flex flex-wrap gap-x-4 gap-y-1">
          {isAboutChanges && <ShellLink href={comparisonPath(orgSlug, projectId, { from: connection.version, to: version })} className={LINK} data-changed-here="">{t('studio.git.problem.inStudio')}</ShellLink>}
          {theirs && commit && <a href={theirs} target="_blank" rel="noreferrer" className={LINK} data-changed-there="">{t('studio.git.problem.inGit', { commit: commit.slice(0, 8) })}</a>}
        </p>
      )}
      {takes && (mayEdit ? <Decide key={`${code} ${commit} ${version}`} problem={problem} takes={takes} onDecide={onDecide} /> : <p className="text-label-sm">{t('studio.git.decide.others')}</p>)}
    </section>
  )
}

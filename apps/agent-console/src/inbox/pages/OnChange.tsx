/** What an agent wants to bring into a Git repository (TOL-5): the lines that change, what its tests have said, where it goes, and that it goes nowhere else. */
import { useEffect } from 'react'
import type { Answer } from '../../api/client.ts'
import type { Times } from '../../runs/times.ts'
import { useAnswer, useTexts } from '../../state/console.tsx'
import { areaPath } from '../../state/address.ts'
import { ErrorNotice } from '../../ui/ErrorNotice.tsx'
import { TryAgain } from '../../ui/Page.tsx'
import { Link } from '../../ui/Link.tsx'
import { visible } from '../../ui/outside.ts'
import type { Approval } from '../words.ts'
import { type ChangeOfFiles, Difference } from './Difference.tsx'
import { Section } from './parts.tsx'
import { OutsideBox, Values } from './Values.tsx'

export interface OnChangeProps {
  area: string
  /** The changed lines stand there, or a sentence that says that nobody has them any more. */
  onRead?(): void
  view: Approval & { push: NonNullable<Approval['push']> }
  times: Times
}

export function OnChange({ area, view, times, onRead }: OnChangeProps) {
  const { t } = useTexts()
  return (
    <Section title={t('inbox.change')}>
      <div className="space-y-3">
        <ChangeOf area={area} view={view} times={times} onRead={onRead} />
        {view.run.mayOpen && <p className="text-label"><Link to={areaPath(area, 'runs', view.run.id, 'workbench')} className="font-medium underline underline-offset-2">{t('inbox.change.bench')}</Link></p>}
        {/* without the words of the server above, its title and its text stand only here */}
        <details open={view.shows === null}>
          <summary className="cursor-pointer py-1 text-label font-medium">{t('inbox.change.all')}</summary>
          <OutsideBox source={t('inbox.input.source', { action: visible(view.title) })} note={t('inbox.fromOutside')}><Values value={view.input} fields={view.inputFields} times={times} /></OutsideBox>
        </details>
      </div>
    </Section>
  )
}

/** On the page of the approval and in the card of the workbench. What was read of the commits never changes, so nobody asks for it again. After a mistake it does, by itself and with a press. */
export function ChangeOf({ area, view: { id, push }, times, onRead }: Pick<OnChangeProps, 'area' | 'times' | 'onRead'> & { view: Pick<OnChangeProps['view'], 'id' | 'push'> }) {
  const { t } = useTexts()
  const known = useAnswer('approvals.change', { params: { area, approval: id } }, { every: (last) => (last ? 60 * 60_000 : 10_000) })
  const { repository, branch, into } = push
  const where = { repository: visible(repository), branch: visible(branch), into: visible(into ?? '') }
  const isGone = known.error?.code === 'not_found'
  const isRead = known.data !== undefined || isGone
  useEffect(() => {
    if (isRead) onRead?.()
  }, [isRead])
  return (
    <div className="space-y-2">
      {known.data ? <Difference area={area} approval={id} files={known.data.files} /> : isGone ? <p className="text-label">{t('inbox.change.gone')}</p> : known.error ? <><ErrorNotice error={known.error} /><TryAgain error={known.error} refresh={known.refresh} /></> : <p className="text-label text-secondary">{t('inbox.change.loads')}</p>}
      <div className="space-y-1 text-label">
        {known.data && <Sum change={known.data} times={times} />}
        <p className="break-words">{t(into === null ? 'inbox.change.to' : 'inbox.change.into', where)}</p>
      </div>
    </div>
  )
}

function Sum({ change: { files, added, removed, commits, tests }, times }: { change: ChangeOfFiles; times: Times }) {
  const { t } = useTexts()
  const sum = t('inbox.change.sum', { commits: t('inbox.change.commits', { count: commits.length }), files: t('inbox.change.files', { count: files.length }), added, removed })
  return (
    <>
      <p>{sum} <span className={tests !== null && tests.failed > 0 ? 'font-semibold text-destructive' : ''} data-tests>{testsWords(t, tests)}</span></p>
      {tests !== null && (
        <details>
          <summary className="cursor-pointer text-secondary">{t('inbox.change.tests.command')} · <time dateTime={tests.at}>{times.moment(tests.at)}</time></summary>
          <pre className="mt-1 max-h-40 overflow-auto rounded-md bg-sunken px-3 py-2 font-mono text-mono-ui whitespace-pre-wrap wrap-anywhere">{visible(tests.command)}</pre>
        </details>
      )}
    </>
  )
}

function testsWords(t: ReturnType<typeof useTexts>['t'], tests: Answer<'approvals.change'>['tests']): string {
  if (tests === null) return t('inbox.change.tests.none')
  const { passed, failed, isBeforeChanges } = tests
  const said = failed > 0 ? t('inbox.change.tests.red', { failed, passed }) : t('inbox.change.tests.green', { count: passed })
  return isBeforeChanges ? `${said} ${t('inbox.change.tests.before')}` : said
}

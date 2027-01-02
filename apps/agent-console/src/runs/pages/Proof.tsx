/** Whether the record of a run is as it was written, and the ways to take it along: as a file for programs, and on paper for people. */
import { useEffect, useId, useState } from 'react'
import { ApiError, type Answer } from '../../api/client.ts'
import { addressOf } from '../../api/client.ts'
import { areaPath } from '../../state/address.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { Button, ButtonLink } from '../../ui/Button.tsx'
import { ErrorNotice } from '../../ui/ErrorNotice.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { momentIn } from '../../ui/time.ts'
import { Said } from '../../ui/Voice.tsx'

type Check = Answer<'runs.check'>
type Checked = { kind: 'none' } | { kind: 'asking' } | { kind: 'done'; check: Check } | { kind: 'refused'; error: ApiError } | { kind: 'away' }

export interface ProofProps {
  area: string
  run: string
  isPrint: boolean
  /** It is one of several on a page for paper, which has the button for all of them, and waits until each was checked. `title`: the id of the heading with the name of the run. */
  among?: { title: string; onChecked(): void }
}

export function Proof({ area, run, isPrint, among }: ProofProps) {
  const { t, language } = useTexts()
  const title = useId()
  const { client, address } = useConsole()
  const [checked, setChecked] = useState<Checked>({ kind: 'none' })
  const check = async (): Promise<void> => {
    setChecked({ kind: 'asking' })
    try {
      setChecked({ kind: 'done', check: await client('runs.check', { params: { area, run } }) })
    } catch (error) {
      setChecked(error instanceof ApiError ? { kind: 'refused', error } : { kind: 'away' })
    }
    among?.onChecked()
  }
  useEffect(() => {
    if (isPrint) void check()
    // a page for paper is checked once, when it opens
  }, [isPrint])
  return (
    // On paper a heading with nothing below it says nothing
    <section aria-labelledby={among ? `${title} ${among.title}` : title} className={`mt-8 max-w-3xl ${checked.kind === 'none' ? 'print:hidden' : ''}`}>
      <h2 id={title} className="mb-2 text-label-lg font-semibold">
        {t('runs.proof.title')}
      </h2>
      <Said when={checked}>
        {checked.kind === 'done' && <Result check={checked.check} at={momentIn(language, Date.parse(checked.check.checkedAt))} />}
        {checked.kind === 'refused' && <ErrorNotice error={checked.error} />}
        {checked.kind === 'away' && <Notice kind="bad">{t('runs.proof.away')}</Notice>}
        {checked.kind === 'asking' && <p className="text-label text-secondary">{t('runs.proof.asking')}</p>}
      </Said>
      <div className="mt-3 flex flex-wrap gap-3 print:hidden">
        {among ? null : isPrint ? (
          <Button look="main" onClick={() => window.print()}>
            {t('runs.proof.print')}
          </Button>
        ) : (
          <>
            <Button disabled={checked.kind === 'asking'} onClick={() => void check()}>
              {t('runs.proof.check')}
            </Button>
            <ButtonLink href={address.base + addressOf('runs.export', { area, run })} download>
              {t('runs.proof.file')}
            </ButtonLink>
            <Link to={areaPath(area, 'runs', run, 'print')} className="inline-flex min-h-8 pointer-coarse:min-h-11 items-center text-label underline underline-offset-2">
              {t('runs.proof.paper')}
            </Link>
          </>
        )}
      </div>
    </section>
  )
}

function Result({ check, at }: { check: Check; at: string }) {
  const { t } = useTexts()
  const { problem, events, notListed, isDeleted } = check
  // nobody changed anything: this version cannot tell
  if (problem?.code === 'newer') return <Notice title={t('runs.proof.newerAt', { number: problem.number ?? 0, at })}>{t('runs.proof.newerWhy')}</Notice>
  if (problem) {
    const title =
      problem.code === 'not_decided' ? 'runs.proof.notDecided' : problem.number !== null ? 'runs.proof.badAt' : problem.code === 'run_missing' ? 'runs.proof.bad' : 'runs.proof.badList'
    return <Notice kind="bad" title={t(title, { number: problem.number ?? 0, at })}>{problem.message}</Notice>
  }
  if (isDeleted) return <Notice title={t('runs.proof.deleted', { at })} />
  return (
    <Notice kind="good" title={t('runs.proof.good', { count: events, at })}>
      {notListed > 0 && <p>{t('runs.proof.notListed', { count: notListed })}</p>}
    </Notice>
  )
}

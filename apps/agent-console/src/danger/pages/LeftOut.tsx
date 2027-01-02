/** The packages whose letters are not read for it, because their work is about such things: who has said so, and why. An administrator leaves one out, and takes it back. */
import { useState } from 'react'
import type { Answer } from '../../api/client.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { type Shown, useConsole, useTexts } from '../../state/console.tsx'
import { ErrorWords } from '../../ui/ErrorNotice.tsx'
import { FIELD } from '../../ui/field.ts'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { type Failure, ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { momentIn } from '../../ui/time.ts'
import { mayLeaveOut, personIn } from '../danger.ts'

type List = Answer<'danger_reports.list'>
interface LeftOutProps extends Pick<List, 'notRead' | 'packages'> {
  area: AreaOfMe
  known: Pick<Shown<List>, 'at' | 'refresh'>
}
const nameOf = (one: { package: string; title: string | null }): string => visible(one.title ?? one.package)

export function NotDone({ error, isHeard }: Failure) {
  const { t } = useTexts()
  return error ? <ErrorWords error={error} /> : <Notice kind="bad" title={t(isHeard ? 'shell.notDone' : 'danger.unsure')} />
}

export function LeftOut({ area, notRead, packages, known }: LeftOutProps) {
  const { t, language } = useTexts()
  const { client } = useConsole()
  const may = mayLeaveOut(area)
  if (notRead.length === 0 && !may) return null
  const read = packages.filter((one) => notRead.every((other) => other.package !== one.package))
  return (
    <section aria-labelledby="left-out" className="mt-10 max-w-5xl border-t pt-6" data-left-out={String(notRead.length)}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <h2 id="left-out" tabIndex={-1} className="min-w-0 text-label-lg font-semibold">{t('danger.leftOut')}</h2>
        {may && read.length > 0 && <LeaveOut area={area.id} packages={read} notRead={notRead} known={known} />}
      </div>
      <p className="mt-1 max-w-4xl text-label text-secondary">{t('danger.leftOut.more')}</p>
      {notRead.length === 0 ? <p className="mt-3 text-label">{t('danger.leftOut.none')}</p> : (
        <ul className="mt-3 divide-y">
          {notRead.map((one) => (
            <li key={one.package} className="flex min-w-0 flex-wrap items-start justify-between gap-3 py-3" data-package={one.package}>
              <div className="min-w-0 flex-1 basis-64">
                <h3 id={`left-out-${one.package}`} className="font-medium wrap-anywhere">{nameOf(one)}</h3>
                <p className="break-words">{visible(one.reason)}</p>
                <p className="text-label text-secondary">{t('danger.byAt', { who: personIn(t, one.by), at: momentIn(language, Date.parse(one.at)) })}</p>
              </div>
              {may && (
                <ReasonDialog
                  label={t('danger.readAgain')} of={`left-out-${one.package}`} title={t('danger.readAgain.title', { name: nameOf(one) })} confirm={t('danger.readAgain')} confirmLook="main" reasonLabel={null}
                  send={() => client('danger_reports.read_package', { params: { area: area.id, package: one.package }, body: { isRead: true } })}
                  failed={(failure) => <NotDone {...failure} />} refresh={() => void known.refresh()} at={known.at} said={() => t('danger.readAgain.said', { name: nameOf(one) })} onDone={() => void known.refresh()}
                  goesAway={() => document.getElementById('left-out')}
                >
                  <p className="text-label">{t('danger.readAgain.more')}</p>
                </ReasonDialog>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function LeaveOut({ area, packages, notRead, known }: { area: string } & Omit<LeftOutProps, 'area'>) {
  const { t } = useTexts()
  const { client } = useConsole()
  const [chosen, setChosen] = useState('')
  const [isMissing, setMissing] = useState(false)
  const one = packages.find((other) => other.package === chosen)
  const ready = (): boolean => {
    setMissing(one === undefined)
    if (one === undefined) document.getElementById('leave-out-package')?.focus()
    return one !== undefined
  }
  const name = one && nameOf(one)
  return (
    <ReasonDialog
      label={t('danger.leaveOut')} title={t('danger.leaveOut.title')} confirm={t('danger.leaveOut')} confirmLook="main" reasonLabel={t('danger.leaveOut.why')} isForm isReady={ready}
      onOpen={() => { setChosen(''); setMissing(false) }}
      send={(reason) => client('danger_reports.read_package', { params: { area, package: chosen }, body: { isRead: false, reason } })}
      failed={(failure) => <NotDone {...failure} />} refresh={() => void known.refresh()} at={known.at} hasArrived={() => notRead.some((other) => other.package === chosen)}
      said={() => t('danger.leaveOut.said', { name: name ?? chosen })} onDone={() => void known.refresh()} goesAway={() => document.getElementById('left-out')}
    >
      <p className="text-label">{t('danger.leaveOut.more')}</p>
      <div>
        <label htmlFor="leave-out-package" className="mb-1 block text-label font-medium">{t('danger.leaveOut.package')}</label>
        <select id="leave-out-package" value={chosen} onChange={(event) => { setChosen(event.target.value); setMissing(false) }} aria-invalid={isMissing} aria-describedby={isMissing ? 'leave-out-missing' : undefined} className={FIELD}>
          <option value="">{t('danger.choose')}</option>
          {packages.map((other) => <option key={other.package} value={other.package}>{nameOf(other)}</option>)}
        </select>
        {isMissing && <p id="leave-out-missing" role="alert" className="mt-1 text-label font-medium text-destructive">{t('danger.leaveOut.missing')}</p>}
      </div>
    </ReasonDialog>
  )
}

/** How a judge that is a program comes out of a project into the library (EVA-5): somebody proposes it, and somebody else reads the program before any other project can take it. */
import { useCallback, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { STUDIO_PROJECT_LIMITS, type StudioJudge, type StudioJudgeInfo, type StudioJudgePropose, type StudioProjectJudge } from '@nexgile/platform-client'
import type { JudgeValues } from '@nexgile/agent-spec/schema'
import { written } from '@nexgile/agent-spec/signs'
import { formatDateTime } from '../../format'
import { SecondaryButton, TextField } from '../../pages/page-parts'
import { reasonOf } from '../../shell/errors'
import { ShellLink } from '../../shell/ShellLink'
import { LINK } from '../changes/parts'
import type { StudioClient } from '../home-store'
import { useOnce } from '../once'
import { useStep } from '../release/parts'
import { nameOr } from '../release/words'
import { useSeen } from '../seen'
import { useKeptFresh } from '../tests/use-kept'
import { isGroup } from '../unsent'
import { Card, Refused } from './parts'
import { programProblem } from './words'

interface IntoLibraryProps {
  client: StudioClient
  params: { orgId: string; projectId: string }
  /** The newest version of the project. */
  version: number
  /** What the project has of it. Undefined: nobody has saved it yet. */
  own: StudioProjectJudge | undefined
  /** The judge of the library that it is. */
  info: StudioJudgeInfo | undefined
  /** What is set for the program in this project. */
  values: JudgeValues
  /** Something on the page is not saved. */
  isUnsaved: boolean
  mayEdit: boolean
  hrefOf(judge: string): string
  onMove(): void
  onProposed(judge: StudioJudge): Promise<void>
}

export function IntoLibrary({ client, params, version, own, info, values, isUnsaved, mayEdit, hrefOf, onMove, onProposed }: IntoLibraryProps) {
  const { t } = useTranslation()
  const id = useId()
  const { orgId } = params
  const of = own?.of ?? null
  // eslint-disable-next-line react-hooks/exhaustive-deps -- another version of it is a reason to ask again
  const ask = useCallback((signal: AbortSignal) => client.call('studio.judges.get', { params: { orgId, judgeId: of!.id } }, { signal }), [client, orgId, of?.id, info?.version, info?.waiting])
  const read = useKeptFresh(of === null ? null : ask)
  const [note, setNote] = useState('')
  const once = useOnce()
  const { busy, error, run } = useStep(read.again, programProblem)
  const versions = read.value?.versions ?? []
  const newest = versions.reduce((most, one) => Math.max(most, one.version), of?.version ?? 0)
  const [seen, orTold] = useSeen(newest, (one) => one, note !== '')
  const here = versions.find((one) => one.version === of?.version)
  // what a project sets for the program is no change of the judge, and it can be the new beginning for everybody
  const theirs = (read.value?.judge.version === of?.version && isGroup(read.value?.file.code) ? read.value.file.code.values : undefined) ?? values
  const hasOtherValues = of !== null && !of.changed && JSON.stringify(theirs) !== JSON.stringify(values)
  const isReady = own !== undefined && !isUnsaved && (of === null || read.value !== null)
  const mayPropose = mayEdit && isReady && (of === null || of.changed || hasOtherValues)
  const propose = () => void run('propose', async () => {
    const body: StudioJudgePropose = { name: own!.name, base: version, was: of === null ? null : seen, note: note.replaceAll(/\s+/g, ' ').trim() }
    const judge = await orTold(once(body, (idempotencyKey) => client.call('studio.judges.propose', { params, body }, { idempotencyKey }))).catch(async (caught: unknown) => {
      // the page shows the newer one, and its button names it
      if (reasonOf(caught) === 'newer_judge') read.again()
      throw caught
    })
    setNote('')
    await onProposed(judge)
  })
  const says = (): string => {
    if (own === undefined) return t('studio.judges.program.library.notSaved')
    if (of === null) return t('studio.judges.program.library.notThere')
    if (of.changed) return t('studio.judges.program.library.changed', { version: of.version })
    if (of.state === 'waits') return t('studio.judges.program.library.waits', { version: of.version })
    if (of.state === 'refused') return t('studio.judges.program.library.refused', { version: of.version, name: here ? nameOr(t, here.decidedBy) : '' })
    return t(of.newest > of.version ? 'studio.judges.program.library.older' : 'studio.judges.program.library.open', { version: of.version, newest: of.newest })
  }
  return (
    <Card name="into-library" title={t('studio.judges.program.library.title')}>
      <p className="text-label-sm text-secondary">{t('studio.judges.program.library.about')}</p>
      <div className="flex min-w-0 flex-col gap-1 text-label-sm" data-library-state={own === undefined ? 'unsaved' : of === null ? 'none' : of.changed ? 'changed' : of.state}>
        <p className="wrap-anywhere">{says()}</p>
        {hasOtherValues && <p className="text-secondary" data-other-values="">{t('studio.judges.program.library.otherValues')}</p>}
        {of?.state === 'refused' && here?.reason && <p dir="auto" className="rounded-md bg-sunken px-3 py-2 wrap-anywhere" data-library-reason="">{written(here.reason)}</p>}
        {of && here?.decidedAt && <p className="text-secondary wrap-anywhere">{t('studio.judges.program.library.decided', { name: nameOr(t, here.decidedBy), time: formatDateTime(here.decidedAt) })}</p>}
        {of && <p><ShellLink href={hrefOf(of.id)} onClick={onMove} className={LINK} data-open-in-library="">{t('studio.judges.program.library.toIt')}</ShellLink></p>}
      </div>
      {read.error !== null && <Refused error={read.error} />}
      {mayEdit && own !== undefined && isUnsaved && (of === null || of.changed) && <p className="text-label-sm">{t('studio.judges.program.library.saveFirst')}</p>}
      {mayPropose && (
        <>
          <TextField
            id={`${id}-note`} label={t('studio.judges.form.note')} hint={t('studio.judges.program.library.noteHint')} value={note} maxLength={STUDIO_PROJECT_LIMITS.message} dir="auto" autoComplete="off" disabled={busy !== null}
            onChange={(event) => setNote(event.target.value)}
          />
          <SecondaryButton onClick={propose} disabled={busy !== null} className="w-fit" data-propose-judge="">
            {busy ? t('studio.judges.program.library.proposing') : newest > 0 ? t('studio.judges.program.library.proposeAs', { version: newest + 1 }) : t('studio.judges.program.library.propose')}
          </SecondaryButton>
        </>
      )}
      <Refused error={error} problemOf={programProblem} />
    </Card>
  )
}

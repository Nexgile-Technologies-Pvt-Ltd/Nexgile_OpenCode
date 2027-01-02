/** The way of the decided runs into the project (EVA-6): somebody proposes the change, and somebody else, who may decide in this project, accepts it. */
import { type RefObject, useCallback, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { written } from '@nexgile/agent-spec/signs'
import { STUDIO_SET_PARTS, type StudioSetChange, type StudioSetPart, type StudioTestSet } from '@nexgile/platform-client'
import { formatDateTime, formatNumber } from '../../../format'
import { PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { apart } from '../../../shell/display'
import { LoadingRows } from '../../../shell/LoadingState'
import { useSession } from '../../../shell/session'
import { Problem } from '../../changes/parts'
import type { StudioClient } from '../../home-store'
import { useOnce } from '../../once'
import { useStep } from '../../release/parts'
import { Refused, Section } from '../parts'
import { testsProblem } from '../problems'
import { useKeptFresh } from '../use-kept'

interface IntoProjectProps {
  client: StudioClient
  params: { orgId: string; projectId: string; setId: string }
  set: StudioTestSet
  mayEdit: boolean
  heading: RefObject<HTMLHeadingElement>
  /** The set as it is after a press. `isNew`: the project has another version now. */
  onDone(words: string, isNew: boolean): void
  /** The press was refused: the page shows what is true now. */
  onRefused(): void
}

const personOf = (t: TFunction, by: { name: string | null } | null): string => by?.name ?? t('studio.registry.somebody')
const counted = (t: TFunction, key: string, count: number): string => t(key, { count, number: formatNumber(count) })

export function IntoProject({ client, params, set, mayEdit, heading, onDone, onRefused }: IntoProjectProps) {
  const { t } = useTranslation()
  const id = useId()
  const { counts, asked, answered } = set.runs!
  const [as, setAs] = useState<StudioSetPart>('rows')
  const { busy, error, run } = useStep(onRefused, testsProblem)
  const propose = () => run('ask', async (press) => {
    await client.call('studio.tests.ask', { params, body: { as } })
    onDone(counted(t, 'studio.tests.runs.into.did.asked', counts.decided), false)
    press.focus(heading.current)
  })
  return (
    <Section title={t('studio.tests.runs.into.title')} name="into-project" heading={heading}>
      {!asked && (
        <p data-into-counts={counts.decided}>
          {t('studio.tests.runs.into.about')} {counted(t, 'studio.tests.runs.into.decided', counts.decided)}{counts.toLookAt > 0 && ` ${counted(t, 'studio.tests.runs.into.wait', counts.toLookAt)}`}
        </p>
      )}
      {counts.rows > 0 && <p data-into-rows={counts.rows}>{counted(t, 'studio.tests.runs.into.rows', counts.rows)}</p>}
      {counts.files > 0 && <p data-into-files={counts.files}>{counted(t, 'studio.tests.runs.into.files', counts.files)}</p>}
      {asked && <Asked client={client} params={params} set={set} asked={asked} heading={heading} onDone={onDone} onRefused={onRefused} />}
      {!asked && mayEdit && counts.decided > 0 && (
        <>
          <fieldset className="flex min-w-0 flex-col gap-1.5">
            <legend className="mb-1 text-label-sm font-medium text-secondary">{t('studio.tests.runs.into.as')}</legend>
            {STUDIO_SET_PARTS.map((part) => (
              <label key={part} className="flex min-w-0 items-start gap-2">
                <input type="radio" name={`${id}-as`} value={part} checked={as === part} disabled={busy !== null} onChange={() => setAs(part)} className="mt-1 shrink-0 accent-[var(--color-accent-solid)]" data-into-as={part} />
                <span className="min-w-0">{t(`studio.tests.runs.into.part.${part}`)}</span>
              </label>
            ))}
          </fieldset>
          <PrimaryButton onClick={() => void propose()} disabled={busy !== null} className="w-fit" data-propose="">{t(busy === 'ask' ? 'studio.tests.runs.into.proposing' : 'studio.tests.runs.into.propose')}</PrimaryButton>
        </>
      )}
      {!asked && counts.decided === 0 && counts.toLookAt > 0 && <p className="text-label-sm text-secondary" data-into-nothing="">{t('studio.tests.runs.into.lookFirst')}</p>}
      {!asked && !mayEdit && counts.decided > 0 && <p className="text-label-sm text-secondary">{t('studio.tests.runs.into.whoProposes')}</p>}
      <Refused error={error} />
      {!asked && answered && (
        <p dir="auto" className="text-label-sm text-secondary wrap-anywhere" data-into-answered={answered.how}>
          {t(`studio.tests.runs.into.answered.${answered.how}`, { count: answered.cases, number: formatNumber(answered.cases), name: personOf(t, answered.by), time: formatDateTime(answered.at) })}
          {answered.version !== null && ` ${t('studio.tests.runs.into.answered.version', { version: formatNumber(answered.version) })}`}
        </p>
      )}
    </Section>
  )
}

/** A change that waits: what it would do, for whoever may answer it. */
function Asked({ client, params, set, asked, heading, onDone, onRefused }: Omit<IntoProjectProps, 'mayEdit'> & { asked: StudioSetChange['asked'] }) {
  const { t } = useTranslation()
  const { session } = useSession()
  const { decided, toLookAt } = set.runs!.counts
  // eslint-disable-next-line react-hooks/exhaustive-deps -- with another decision about a run, other cases would come
  const ask = useCallback((signal: AbortSignal) => client.call('studio.tests.change', { params }, { signal }), [client, params, decided, toLookAt])
  const { value: change, error: unread, again } = useKeptFresh(ask)
  const { busy, error, run } = useStep(() => { again(); onRefused() }, testsProblem)
  const once = useOnce()
  const accept = (seen: string) => run('accept', async (press) => {
    const { runs } = await once(seen, (idempotencyKey) => client.call('studio.tests.accept', { params, body: { seen } }, { idempotencyKey }))
    const version = runs?.answered?.version ?? null
    onDone(version === null ? counted(t, 'studio.tests.runs.into.did.accepted', runs?.answered?.cases ?? 0) : t('studio.tests.runs.into.did.files', { version: formatNumber(version) }), version !== null)
    press.focus(heading.current)
  })
  const decline = () => run('decline', async (press) => {
    await client.call('studio.tests.decline', { params })
    onDone(t('studio.tests.runs.into.did.declined'), false)
    press.focus(heading.current)
  })
  const takeBack = () => run('back', async (press) => {
    await client.call('studio.tests.takeBack', { params })
    onDone(t('studio.tests.runs.into.did.back'), false)
    press.focus(heading.current)
  })
  return (
    <div className="flex min-w-0 flex-col gap-3" data-change-asked={asked.for}>
      <p dir="auto" className="wrap-anywhere">{t(`studio.tests.runs.into.asked.${asked.for}`, { name: personOf(t, asked.by), time: formatDateTime(asked.at) })}</p>
      {!change && (unread === null ? <LoadingRows label={t('studio.tests.reading')} /> : <Problem error={unread} onRetry={again} />)}
      {change && (
        <>
          <ul className="flex list-disc flex-col gap-1 ps-5" data-change-cases={change.cases}>
            <li>{counted(t, 'studio.tests.runs.into.change.cases', change.cases)}</li>
            {change.corrected > 0 && <li>{counted(t, 'studio.tests.runs.into.change.corrected', change.corrected)}</li>}
            {change.asked.for === 'files' && change.locked > 0 && <li>{counted(t, 'studio.tests.runs.into.change.locked', change.locked)}</li>}
            {change.stay > 0 && <li>{counted(t, 'studio.tests.runs.into.change.stay', change.stay)}</li>}
          </ul>
          {change.allProblems > 0 && (
            <details data-change-problems={change.allProblems}>
              <summary className="w-fit cursor-pointer rounded-md font-medium outline-none focus-visible:ring-2 focus-visible:ring-accent">{counted(t, 'studio.tests.runs.into.change.problems', change.allProblems)}</summary>
              <ul className="mt-2 flex list-disc flex-col gap-1 ps-5 text-label-sm">
                {change.problems.map(({ caseId, title, message }) => <li key={caseId} className="wrap-anywhere">{apart(written(title))}: {written(message)}</li>)}
                {change.allProblems > change.problems.length && <li>{counted(t, 'studio.tests.runs.into.change.moreProblems', change.allProblems - change.problems.length)}</li>}
              </ul>
            </details>
          )}
          {change.mayAnswer && (
            <div className="flex flex-wrap gap-2">
              <PrimaryButton onClick={() => void accept(change.seen)} disabled={busy !== null || change.cases === 0} data-accept-change="">{t(busy === 'accept' ? 'studio.tests.runs.into.accepting' : 'studio.tests.runs.into.accept')}</PrimaryButton>
              <SecondaryButton onClick={() => void decline()} disabled={busy !== null} data-decline-change="">{t('studio.tests.runs.into.decline')}</SecondaryButton>
            </div>
          )}
          {change.whyNot !== null && <p className="text-label-sm text-secondary" data-why-not={change.whyNot}>{t(`studio.tests.runs.into.whyNot.${change.whyNot}`)}</p>}
        </>
      )}
      {asked.by !== null && asked.by.id === session?.user.id && <SecondaryButton onClick={() => void takeBack()} disabled={busy !== null} className="w-fit" data-take-back="">{t('studio.tests.runs.into.takeBack')}</SecondaryButton>}
      <Refused error={error} />
    </div>
  )
}

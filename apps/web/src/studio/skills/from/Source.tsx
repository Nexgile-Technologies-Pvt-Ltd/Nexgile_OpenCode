/** Where a skill comes from (BLD-7): the place that somebody looks at once a day, what the last look there has found, and what a person can say about it. */
import { useCallback, useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioSkill, StudioSkillChange, StudioSkillFollows } from '@nexgile/platform-client'
import { formatDateTime, formatNumber } from '../../../format'
import { Notice, PRIMARY_BUTTON_CLASS, SecondaryButton } from '../../../pages/page-parts'
import { ConfirmDialog } from '../../../settings/components/ConfirmDialog'
import { useCurrentOrg } from '../../../shell/OrgRoute'
import { ShellLink } from '../../../shell/ShellLink'
import { LINK, Reading, SaidHere } from '../../changes/parts'
import { useRead } from '../../changes/use-read'
import type { StudioClient } from '../../home-store'
import { CARD, SECTION_TITLE } from '../../layout'
import { usePress } from '../../meanwhile'
import { useOnce } from '../../once'
import { studioSkillPath } from '../../paths'
import { useStep } from '../../release/parts'
import { Badge, Refused } from '../parts'
import { skillProblem } from '../skill-words'
import { differenceWords, isPassing, licenceName, placeName, problemWords, refWords, sinceWords } from './from-words'

export interface SourceProps {
  client: StudioClient
  of: StudioSkill
  follows: StudioSkillFollows
  onChanged(words: string | null, next: StudioSkill | null): void
}

function Newer({ of, children }: { of: NonNullable<StudioSkillFollows['newer']>; children: ReactNode }) {
  const { t } = useTranslation()
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-border bg-sunken px-4 py-3 text-label" data-source-newer={of.commit}>
      <p className="min-w-0 wrap-anywhere first-letter:uppercase">{t('studio.skills.from.newer.line', { since: sinceWords(t, of.since), what: differenceWords(t, of) })}</p>
      {of.marked > 0 && <Badge look="bad">{t('studio.skills.from.newer.marked')}</Badge>}
      {children}
    </div>
  )
}

export function Source({ client, of: { skill, shown, mayChange }, follows, onChanged }: SourceProps) {
  const { t } = useTranslation()
  const { orgId, slug } = useCurrentOrg()
  const id = useId()
  const [isStopping, setStopping] = useState(false)
  const [said, setSaid] = useState<string | null>(null)
  const press = usePress(skillProblem)
  const { busy, error, run } = useStep(() => onChanged(null, null), skillProblem)
  const params = { orgId, textId: skill.id }
  const once = useOnce()
  const { repository, url, isConnected, ref, folder, lookedAt, newer, problem } = follows
  const licence = shown.source.kind === 'git' ? shown.source.licence : undefined
  const tell = (source: NonNullable<StudioSkillChange['source']>) => once(source, (idempotencyKey) => client.call('studio.skills.change', { params, body: { source } }, { idempotencyKey }))
  const lookNow = () => { setSaid(null); void run('look', async () => { onChanged(null, await client.call('studio.skills.lookAgain', { params })); setSaid(t('studio.skills.from.source.looked')) }) }
  const move = () => { setSaid(null); void run('move', async () => { onChanged(null, await tell({ do: 'move' })); setSaid(t('studio.skills.from.source.moved', { name: placeName(problem?.to ?? '') })) }) }
  const values = { repository: written(repository), ref: refWords(t, ref), folder: written(folder) }
  const isBusy = busy !== null
  return (
    <section aria-labelledby={id} className={CARD} data-skill-part="source" data-source-problem={problem?.code}>
      <h3 id={id} className={SECTION_TITLE}>{t('studio.skills.from.source.title')}</h3>
      <div className="flex min-w-0 flex-col gap-1 text-label-sm">
        <p className="text-label wrap-anywhere" data-source-place="">{t(folder === '' ? 'studio.skills.from.source.placeAll' : 'studio.skills.from.source.place', values)}{url !== null && <> <a href={url} target="_blank" rel="noreferrer noopener" className={`${LINK} underline underline-offset-2`}>{t('studio.skills.from.source.toPage')}<span className="sr-only"> {t('studio.skills.source.newTab')}</span></a></>}</p>
        <p className="text-secondary">{t(isConnected ? 'studio.skills.from.source.connected' : 'studio.skills.from.source.open')}{licence && <> {t('studio.skills.from.licence.is', { name: licenceName(t, licence) })}.</>}</p>
        <p className="text-secondary" data-source-looked={lookedAt ?? ''}>{lookedAt === null ? t('studio.skills.from.source.notYet') : t('studio.skills.from.source.lookedAt', { time: formatDateTime(lookedAt) })}{newer === null && problem === null && lookedAt !== null && <> {t('studio.skills.from.source.nothingNew')}</>}</p>
      </div>
      {newer !== null && <Newer of={newer}>{mayChange && <ShellLink href={studioSkillPath(slug, skill.id, {}, '/newer')} className={`${PRIMARY_BUTTON_CLASS} inline-flex items-center`} data-source-compare="">{t('studio.skills.from.newer.look')}</ShellLink>}</Newer>}
      {problem !== null && <Notice tone={isPassing(problem.code) ? 'info' : 'error'}><span data-source-words="">{problemWords(t, follows)}</span></Notice>}
      {busy === 'look' && <Reading text={t('studio.skills.from.source.looking')} />}
      <Refused error={error} />
      <SaidHere isResult>{said !== null && <p className="text-label-sm font-medium" data-source-said="">{said}</p>}</SaidHere>
      {mayChange && (
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {problem !== null && problem.to !== null && <SecondaryButton onClick={move} disabled={isBusy} className="max-w-full wrap-anywhere" data-source-move="">{t('studio.skills.from.source.move', { name: placeName(problem.to) })}</SecondaryButton>}
          <SecondaryButton onClick={lookNow} disabled={isBusy} aria-busy={busy === 'look'} data-source-look="">{t('studio.skills.from.source.lookNow')}</SecondaryButton>
          <SecondaryButton onClick={() => setStopping(true)} disabled={isBusy} data-source-stop="">{t('studio.skills.from.source.stop')}</SecondaryButton>
        </div>
      )}
      {isStopping && (
        <ConfirmDialog
          name="studio-skill-stop" title={t('studio.skills.from.source.stopTitle')} description={t('studio.skills.from.source.stopText')} confirmLabel={t('studio.skills.from.source.stopButton')} busyLabel={t('studio.skills.from.source.stopping')} describe={(caught) => skillProblem(t, caught)} onClose={() => setStopping(false)}
          onConfirm={() => press().watch((async () => {
            const next = await tell({ do: 'stop' })
            setStopping(false)
            onChanged(t('studio.skills.from.source.stopped'), next)
          })())}
        />
      )}
    </section>
  )
}

/** Beside a version that waits: that others came in with it, and the way to where somebody decides about all of them. Nobody misses this line when it could not be read. */
export function CameWith({ client, textId, version }: { client: StudioClient; textId: string; version: number }) {
  const { t } = useTranslation()
  const { orgId, slug } = useCurrentOrg()
  const { value } = useRead(useCallback((signal: AbortSignal) => client.call('studio.skills.together', { params: { orgId, textId } }, { signal }), [client, orgId, textId, version])) // eslint-disable-line react-hooks/exhaustive-deps -- another version came in with others
  const count = value?.skills.filter(({ id }) => id !== textId).length ?? 0
  if (count === 0) return null
  return <ShellLink href={studioSkillPath(slug, textId, {}, '/together')} className={`${LINK} inline-flex min-h-8 items-center self-start`} data-came-with={count}>{t('studio.skills.from.together.link', { count, number: formatNumber(count) })}</ShellLink>
}

/**
 * What would be different in the newer version of a skill at the place where it came from, `/o/:orgSlug/studio/skills/:textId/newer` (BLD-7): file by file, with
 * what the look finds in it. A person takes it, and it waits for a second one. Where somebody changed the same places here, they say whose words count.
 */
import { useCallback, useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft } from 'lucide-react'
import { written } from '@nexgile/agent-spec/signs'
import { STUDIO_PROJECT_LIMITS, type StudioSkill, type StudioSkillNewer, type StudioSkillTakeNewer } from '@nexgile/platform-client'
import { formatNumber } from '../../../format'
import { PAGE_TITLE, PROJECT_BACK } from '../../../pages/page-headings'
import { Notice, PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { reasonOf } from '../../../shell/errors'
import { LoadingRows } from '../../../shell/LoadingState'
import { useCurrentOrg } from '../../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../../shell/page-heading'
import { platform } from '../../../shell/platform'
import { navigateShell, useShellSearch } from '../../../shell/router'
import { ShellLink } from '../../../shell/ShellLink'
import { useShellTitle } from '../../../shell/titles'
import { hunksOf, type FilePair } from '../../changes/comparison'
import { FileChooser, Lines } from '../../changes/InFiles'
import { LINK, Problem } from '../../changes/parts'
import { useRead } from '../../changes/use-read'
import type { StudioClient } from '../../home-store'
import { CARD, SECTION_TITLE, STUDIO_PAGE } from '../../layout'
import { useOnce } from '../../once'
import { studioSkillPath } from '../../paths'
import { textOf } from '../../project/name'
import { LABEL, useStep, WordsField } from '../../release/parts'
import { useUnsentText } from '../../unsent'
import { useWhileOn } from '../../while-on'
import { FoundLines } from '../LookedAt'
import { Refused } from '../parts'
import { skillProblem } from '../skill-words'
import { licenceName, refWords, shortCommit, sinceWords } from './from-words'

type NewerFile = StudioSkillNewer['files'][number]
type SideOf = NonNullable<StudioSkillTakeNewer['choices']>[number]['side']
const WHAT: Readonly<Record<NewerFile['change'], FilePair['what']>> = { new: 'new', gone: 'deleted', changed: 'changed' }
/** The person chose the own places, and nothing else of this file is new. */
const staysAsItIs = ({ own, before, kept }: NewerFile, side: SideOf | undefined): boolean => own === 'against' && side === 'own' && before !== null && kept === before
const OWN = { none: 'studio.skills.from.next.own.none', apart: 'studio.skills.from.next.own.apart' } as const

/** The lines of one file as it would be. With the own places, when the person chose them. */
function OneNewer({ file, side, onSide, disabled }: { file: NewerFile; side: SideOf | undefined; onSide(side: SideOf): void; disabled: boolean }) {
  const { t } = useTranslation()
  const id = useId()
  const { path, before, after, kept, own, isLong, change } = file
  const to = side === 'own' && own === 'against' ? kept : after
  const hunks = useMemo(() => (isLong || (before === null && to === null) ? null : hunksOf(before ?? '', to ?? '')), [isLong, before, to])
  return (
    <div className="flex min-w-0 flex-col gap-3">
      {own === 'against' && (
        <fieldset className="flex min-w-0 flex-col gap-1 rounded-lg border border-border bg-sunken p-3" disabled={disabled} data-newer-choose={side ?? 'open'}>
          <legend className="float-start mb-1 w-full text-label-sm font-medium">{t('studio.skills.from.next.choose')}</legend>
          {(['new', 'own'] as const).map((one) => (
            <label key={one} className="flex min-h-7 min-w-0 items-center gap-2 text-label-sm"><input type="radio" name={`${id}-side`} checked={side === one} onChange={() => onSide(one)} className="size-4 shrink-0" data-newer-side={one} />{t(one === 'new' ? 'studio.skills.from.next.side.new' : 'studio.skills.from.next.side.own')}</label>
          ))}
        </fieldset>
      )}
      {own === 'apart' && <p className="text-label-sm text-secondary">{t('studio.skills.from.next.isOwn')}</p>}
      {isLong ? <p className="text-label-sm" data-newer-long="">{t('studio.skills.from.next.isLong')}</p>
        : hunks === null ? <p className="text-label-sm" data-newer-no-text="">{t(change === 'gone' ? 'studio.changes.files.deleted' : 'studio.skills.from.next.noText')}</p>
        : staysAsItIs(file, side) ? <p className="text-label-sm" data-newer-stays="">{t('studio.skills.from.next.stays')}</p>
        : <Lines key={`${path} ${side}`} hunks={hunks} wanted={null} name={t('studio.changes.files.linesOf', { file: path })} />}
    </div>
  )
}

function Newer({ client, now, next, onAgain }: { client: StudioClient; now: StudioSkill; next: StudioSkillNewer; onAgain(): void }) {
  const { t } = useTranslation()
  const { orgId, slug } = useCurrentOrg()
  const textId = now.skill.id
  const query = new URLSearchParams(useShellSearch())
  const [sides, setSides] = useState<ReadonlyMap<string, SideOf>>(new Map())
  const [note, setNote] = useUnsentText(`skills.newer.${textId}.${next.commit}`)
  const once = useOnce()
  const { busy, error, run } = useStep(undefined, skillProblem)
  const { commit, url, ref, since, version, base, files, own, notices, licence, licenceBefore } = next
  const against = files.filter((file) => file.own === 'against')
  const open = against.filter(({ path }) => !sides.has(path)).length
  // then there is nothing to ask a second person for
  const isNothing = files.length > 0 && files.every((file) => staysAsItIs(file, sides.get(file.path)))
  const isBusy = busy !== null
  const params = { orgId, textId }
  const back = () => navigateShell(studioSkillPath(slug, textId))
  const take = () => void run('take', async () => {
    const body: StudioSkillTakeNewer = { base, commit, note: textOf(note), choices: against.flatMap(({ path }) => { const side = sides.get(path); return side ? [{ path, side }] : [] }) }
    await once({ ...params, ...body }, (idempotencyKey) => client.call('studio.skills.takeNewer', { params, body }, { idempotencyKey }))
    setNote('')
    back()
  })
  const leave = () => void run('leave', async () => {
    await client.call('studio.skills.change', { params, body: { source: { do: 'leave', commit } } })
    back()
  })
  const pairs = files.map(({ path, change }): FilePair => ({ path, what: WHAT[change] }))
  const isOvertaken = ['newer_source', 'newer_version', 'no_newer'].includes(reasonOf(error) ?? '')
  const isOtherLicence = licence !== null && licenceBefore !== null && (licence.kind !== licenceBefore.kind || licence.name !== licenceBefore.name)
  const follows = now.skill.follows
  return (
    <>
      <section aria-labelledby="newer-files" className={CARD} data-newer={commit} data-newer-own={own}>
        <h2 id="newer-files" className={SECTION_TITLE}>{t('studio.skills.from.next.files')}</h2>
        <p className="text-label-sm text-secondary wrap-anywhere" data-newer-place="">
          {t('studio.skills.from.next.place', { repository: written(follows?.repository ?? ''), ref: refWords(t, ref), commit: shortCommit(commit), since: sinceWords(t, since), version: formatNumber(version) })}
          {url !== null && <> <a href={url} target="_blank" rel="noreferrer noopener" className={`${LINK} underline underline-offset-2`}>{t('studio.skills.from.openCommit')}<span className="sr-only"> {t('studio.skills.source.newTab')}</span></a></>}
        </p>
        <p className="text-label" data-newer-own-words="">{own === 'against' ? t('studio.skills.from.next.own.against', { count: against.length, number: formatNumber(against.length) }) : t(OWN[own])}</p>
        {isOtherLicence && <Notice tone={licence.kind === 'none' || licence.kind === 'forbids' ? 'error' : 'info'}>{t('studio.skills.from.licence.changed', { before: licenceName(t, licenceBefore), after: licenceName(t, licence) })}</Notice>}
        {pairs.length === 0 ? <p className="text-label" data-equal="">{t('studio.skills.compare.equal')}</p> : (
          <FileChooser files={pairs} file={query.get('file')} pathOf={({ file }) => studioSkillPath(slug, textId, { file: file ?? null }, '/newer')}>
            {({ path }) => <OneNewer key={path} file={files.find((one) => one.path === path)!} side={sides.get(path)} disabled={isBusy} onSide={(side) => setSides((before) => new Map(before).set(path, side))} />}
          </FileChooser>
        )}
      </section>
      <section aria-labelledby="newer-look" className={CARD}>
        <h2 id="newer-look" className={SECTION_TITLE}>{t('studio.skills.from.next.look')}</h2>
        <FoundLines list={[]} count={null} sizeBytes={0} notices={notices} />
        <div className="flex min-w-0 max-w-2xl flex-col gap-1">
          <WordsField name="newer-note" label={t('studio.skills.from.next.note')} hint={t('studio.skills.from.next.noteHint')} value={note} maxLength={STUDIO_PROJECT_LIMITS.message} disabled={isBusy} onChange={setNote} />
        </div>
        <Refused error={error} />
        {isOvertaken && <SecondaryButton onClick={onAgain} className="self-start" data-newer-again="">{t('common.retry')}</SecondaryButton>}
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
          <PrimaryButton onClick={take} disabled={isBusy || open > 0 || isNothing} aria-busy={busy === 'take'} aria-describedby={open > 0 ? 'newer-open' : isNothing ? 'newer-nothing' : undefined} data-newer-take="">{t('studio.skills.from.next.take')}</PrimaryButton>
          <SecondaryButton onClick={leave} disabled={isBusy} aria-describedby="newer-leave" data-newer-leave="">{t('studio.skills.from.next.leave')}</SecondaryButton>
          {open > 0 ? <p id="newer-open" className={LABEL} data-newer-open={open}>{t('studio.skills.from.next.sideOpen', { count: open, number: formatNumber(open) })}</p> : null}
          {isNothing && <p id="newer-nothing" className={LABEL} data-newer-nothing="">{t('studio.skills.from.next.nothing')}</p>}
          <p id="newer-leave" className="text-label-sm text-secondary">{t('studio.skills.from.next.leaveHint')}</p>
        </div>
      </section>
    </>
  )
}

function OpenNewer({ client, textId }: { client: StudioClient; textId: string }) {
  const { t } = useTranslation()
  const { orgId, slug } = useCurrentOrg()
  const heading = usePageHeadingFocus()
  useShellTitle('studio.skills.from.next.short')
  const read = useCallback(async (signal: AbortSignal) => {
    const [now, next] = await Promise.all([client.call('studio.skills.get', { params: { orgId, textId }, query: {} }, { signal }), client.call('studio.skills.newer', { params: { orgId, textId } }, { signal })])
    return { now, next }
  }, [client, orgId, textId])
  const { value, error, reading, again } = useRead(read)
  const off = useWhileOn(error, orgId)
  if (off) return off
  const problem = error === null ? null : skillProblem(t, error)
  return (
    <div className={STUDIO_PAGE} data-newer-page={textId} data-ready={value ? '' : undefined}>
      <header className="flex min-w-0 flex-col items-start gap-3">
        <ShellLink href={studioSkillPath(slug, textId)} className={`${PROJECT_BACK} min-h-6`}><ArrowLeft aria-hidden="true" className="size-4 text-accent rtl:rotate-180" />{t('studio.skills.from.next.back')}</ShellLink>
        <h1 ref={heading} tabIndex={-1} dir="auto" className={PAGE_TITLE}>{value ? t('studio.skills.from.next.title', { title: written(value.now.skill.title) }) : t('studio.skills.from.next.short')}</h1>
      </header>
      {problem && (problem.isRefusal ? <Refused error={error} /> : <Problem error={error} reading={reading} onRetry={again} />)}
      {!value && error === null && <LoadingRows label={t('studio.skills.from.next.loading')} />}
      {value && <Newer key={value.next.commit} client={client} now={value.now} next={value.next} onAgain={again} />}
    </div>
  )
}

export default function NewerPage({ textId, client = platform }: { textId: string; client?: StudioClient }) {
  return <OpenNewer key={`${useCurrentOrg().orgId} ${textId}`} textId={textId} client={client} />
}

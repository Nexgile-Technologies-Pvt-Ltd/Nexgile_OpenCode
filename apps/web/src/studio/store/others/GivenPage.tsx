/**
 * One project that another organisation gave, `/o/:orgSlug/studio/store/given/:givenId` (LIB-4), with `?version=` for an older one and `?from=` for what is different from it.
 * Everything of it can be read before anybody uses it, as for the other projects of the store. Whoever finds something in it that should not be there tells Nexgile.
 */
import { useCallback, useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { bytesOfWords } from '@nexgile/agent-spec/files'
import { written } from '@nexgile/agent-spec/signs'
import { STUDIO_GIVEN_LIMITS, STUDIO_GIVEN_REPORTS, type StudioGivenOne, type StudioGivenReported, type StudioGivenReportKind } from '@nexgile/platform-client'
import { formatDate, formatNumber } from '../../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { SettingsDialog } from '../../../settings/components/SettingsDialog'
import { statusOf } from '../../../shell/errors'
import { LoadingRows } from '../../../shell/LoadingState'
import NotFoundPage from '../../../shell/NotFoundPage'
import { useCurrentOrg } from '../../../shell/OrgRoute'
import { platform } from '../../../shell/platform'
import { useShellSearch } from '../../../shell/router'
import { ShellLink } from '../../../shell/ShellLink'
import { LINK, Problem, SaidHere } from '../../changes/parts'
import { useReadBack } from '../../changes/use-read'
import type { StudioClient } from '../../home-store'
import { useOnce } from '../../once'
import { studioGivenPath, studioGivingPath } from '../../paths'
import { textOf } from '../../project/name'
import { FIELD, LABEL, useStep, WordsField } from '../../release/parts'
import { useUnsentText } from '../../unsent'
import { useWhileOn } from '../../while-on'
import { Different, LOADING, Look, type Opened, openFiles, Part, type Place } from '../LookPage'
import { MadeBy } from '../ProjectCard'
import { givenOnShelf } from '../shelf'
import { givenProblem, REPORT_WORDS } from './given-words'
import { GivenRefused, LicenceLine } from './parts'

const numberIn = (text: string | null): number | null => (text !== null && /^[1-9]\d{0,8}$/.test(text) ? Number(text) : null)

export default function GivenPage({ givenId, client = platform }: { givenId: string; client?: StudioClient }) {
  const { t } = useTranslation()
  const { orgId } = useCurrentOrg()
  const asked = numberIn(new URLSearchParams(useShellSearch()).get('version'))
  const read = useCallback(async (signal: AbortSignal): Promise<{ one: StudioGivenOne; number: number; opened: Opened } | null> => {
    const one = await client.call('studio.given.get', { params: { orgId, givenId } }, { signal })
    const number = asked ?? one.project.number
    if (!one.versions.some((version) => version.number === number)) return null
    const { files } = await client.call('studio.given.package', { params: { orgId, givenId, number } }, { signal })
    return { one, number, opened: await openFiles(new Map(files.map(({ path, content }) => [path, bytesOfWords(content)]))) }
  }, [client, orgId, givenId, asked])
  const { value, error, reading, again } = useReadBack(read)
  const off = useWhileOn(error, orgId)
  if (off) return off
  if (error !== null && statusOf(error) === 404) return <NotFoundPage />
  if (error !== null) return <div className={LOADING}><Problem error={error} onRetry={again} /></div>
  if (reading) return <LoadingRows className={LOADING} label={t('studio.store.loadingOne')} />
  if (!value) return <NotFoundPage />
  return <Given key={value.number} client={client} {...value} asked={asked} />
}

function Given({ client, one: { project, versions, reported: before }, number, opened, asked }: { client: StudioClient; one: StudioGivenOne; number: number; opened: Opened; asked: number | null }) {
  const { t } = useTranslation()
  const { orgId, slug } = useCurrentOrg()
  const query = new URLSearchParams(useShellSearch())
  const wantedFrom = numberIn(query.get('from'))
  const from = wantedFrom !== null && wantedFrom < number && versions.some((version) => version.number === wantedFrom) ? wantedFrom : null
  const { id } = project
  const version = versions.find((other) => other.number === number)!
  const isNewest = number === project.number
  // What the service said of the newest version does not hold for an older one: the page reads that from its files
  const shown = useMemo(() => ({ ...givenOnShelf({ ...project, number, checkedAt: version.checkedAt }), ...(!isNewest && { summary: null }) }), [project, number, version, isNewest])
  const hrefOf = useCallback((place: Place) => studioGivenPath(slug, id, { version: asked === null ? null : String(asked), from: from === null ? null : String(from), ...place }), [slug, id, asked, from])
  const compare = useCallback((signal: AbortSignal) => client.call('studio.given.compare', { params: { orgId, givenId: id }, query: { from: from!, to: number } }, { signal }), [client, orgId, id, from, number])
  const [reported, setReported] = useState(before)
  const [isReporting, setIsReporting] = useState(false)
  const [said, setSaid] = useState(false)
  return (
    <Look client={client} one={shown} opened={opened} hrefOf={hrefOf} onChanged={() => {}} made={<MadeBy given={{ ...project, checkedAt: version.checkedAt }} />}>
      <Notice tone="info"><p>{t('studio.gift.look.before')}</p></Notice>
      {!isNewest && <Notice tone="info"><p>{t('studio.gift.look.older', { number: formatNumber(number), newest: formatNumber(project.number) })} <ShellLink href={studioGivenPath(slug, id, { from: String(number) })} className={LINK} data-given-newest="">{t('studio.gift.look.newest')}</ShellLink></p></Notice>}
      {version.note && <Part name="note" title={t('studio.store.note.new')}><p dir="auto" className="text-label-sm whitespace-pre-line wrap-anywhere">{written(version.note)}</p></Part>}
      {from !== null && <Different read={compare} from={from} model={opened.read.package.model} hrefOf={hrefOf} />}
      <div className="grid min-w-0 grid-cols-1 items-start gap-4 lg:grid-cols-2">
        <Part name="licence" title={t('studio.gift.licence.title')}>
          <LicenceLine licence={project.licence} />
          {versions.length > 1 && (
            <ul role="list" aria-label={t('studio.gift.look.versions')} className="flex min-w-0 flex-col gap-1.5 text-label-sm" data-given-versions={versions.length}>
              {versions.map((other) => {
                const words = t('studio.gift.look.version', { number: formatNumber(other.number), date: formatDate(other.checkedAt) })
                return <li key={other.number}>{other.number === number ? <span aria-current="true" className="font-medium">{words}</span> : <ShellLink href={studioGivenPath(slug, id, { version: other.number === project.number ? null : String(other.number) })} className={LINK}>{words}</ShellLink>}</li>
              })}
            </ul>
          )}
        </Part>
        {project.isOurs ? (
          <Part name="ours" title={t('studio.gift.ours.title')}>
            <p className="text-label-sm">{t('studio.gift.ours.about')}</p>
            <ShellLink href={studioGivingPath(slug)} className={`self-start ${LINK}`}>{t('studio.gift.card.page')}</ShellLink>
          </Part>
        ) : (
          <Part name="report" title={t('studio.gift.report.title')}>
            <p className="text-label-sm text-secondary">{t('studio.gift.report.when')}</p>
            <SaidHere isResult>{said && <p className="text-label-sm" data-given-reported="">{t('studio.gift.report.done')}</p>}</SaidHere>
            {reported.length > 0 && <Reported reported={reported} />}
            <SecondaryButton onClick={() => setIsReporting(true)} className="self-start" data-given-report="">{t('studio.gift.report.button')}</SecondaryButton>
          </Part>
        )}
      </div>
      {isReporting && <ReportDialog client={client} givenId={id} number={number} title={project.title} onClose={() => setIsReporting(false)} onDone={(one) => { setReported((last) => [one, ...last]); setIsReporting(false); setSaid(true) }} />}
    </Look>
  )
}

/** What the person has reported, with the answers. `isAll`: of several projects, so each says of which. */
export function Reported({ reported, isAll = false }: { reported: readonly StudioGivenReported[]; isAll?: boolean }) {
  const { t } = useTranslation()
  return (
    <ul role="list" className="flex min-w-0 flex-col gap-3 text-label-sm" data-given-own-reports={reported.length}>
      {reported.map(({ id, title, number, kind, words, at, answer }) => (
        <li key={id} className="flex min-w-0 flex-col gap-1" data-given-own-report={answer ? 'answered' : 'open'}>
          {isAll && <p dir="auto" className="font-medium wrap-anywhere">{t('studio.gift.titleAndVersion', { title: written(title), number: formatNumber(number) })}</p>}
          <p className="text-secondary">{t('studio.gift.report.at', { kind: t(REPORT_WORDS[kind]), date: formatDate(at) })}</p>
          <p dir="auto" className="whitespace-pre-line wrap-anywhere">{written(words)}</p>
          {answer ? (
            <div className="flex min-w-0 flex-col gap-0.5 border-s-2 border-accent ps-3">
              <p className="text-secondary">{t('studio.gift.report.answer', { date: formatDate(answer.at) })}</p>
              <p dir="auto" className="whitespace-pre-line wrap-anywhere">{written(answer.words)}</p>
            </div>
          ) : <p className="text-secondary">{t('studio.gift.report.waits')}</p>}
        </li>
      ))}
    </ul>
  )
}

function ReportDialog({ client, givenId, number, title, onClose, onDone }: { client: StudioClient; givenId: string; number: number; title: string; onClose(): void; onDone(one: StudioGivenReported): void }) {
  const { t } = useTranslation()
  const id = useId()
  const { orgId } = useCurrentOrg()
  const [kind, setKind] = useState<StudioGivenReportKind | ''>('')
  const [words, setWords] = useUnsentText(`gift.report.${givenId}`)
  const [isAsked, setIsAsked] = useState(false)
  const once = useOnce()
  const { busy, error, run } = useStep(undefined, givenProblem)
  const said = textOf(words)
  const [noKind, noWords] = [isAsked && kind === '', isAsked && said === '']
  const close = () => { setWords(''); onClose() }
  const send = () => {
    setIsAsked(true)
    if (kind === '') return document.getElementById(`${id}-kind`)?.focus()
    if (said === '') return document.querySelector<HTMLElement>('[data-release-words="given-report"]')?.focus()
    void run('report', async () => {
      const body = { number, kind, words: said }
      const one = await once(body, (idempotencyKey) => client.call('studio.given.report', { params: { orgId, givenId }, body }, { idempotencyKey }))
      setWords('')
      onDone(one)
    })
  }
  return (
    <SettingsDialog
      name="studio-given-report" title={t('studio.gift.report.titleOf', { title: written(title) })} wide scrollBody busy={busy !== null} onClose={close} onSubmit={send}
      actions={<><SecondaryButton onClick={close} disabled={busy !== null}>{t('common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy !== null}>{busy ? t('studio.gift.report.busy') : t('studio.gift.report.send')}</PrimaryButton></>}
    >
      <p className="text-label-sm text-secondary">{t('studio.gift.report.about')}</p>
      <div className="flex min-w-0 flex-col gap-1">
        <label htmlFor={`${id}-kind`} className={LABEL}>{t('studio.gift.report.kind')}</label>
        <select id={`${id}-kind`} value={kind} disabled={busy !== null} aria-required="true" aria-invalid={noKind || undefined} aria-describedby={noKind ? `${id}-kind-missing` : undefined} onChange={(event) => setKind(event.target.value as StudioGivenReportKind)} className={`${FIELD} h-9 w-full`} data-given-report-kind="">
          <option value="">{t('studio.gift.choose')}</option>
          {STUDIO_GIVEN_REPORTS.map((one) => <option key={one} value={one}>{t(REPORT_WORDS[one])}</option>)}
        </select>
        {noKind && <p id={`${id}-kind-missing`} className="text-label-sm text-destructive">{t('studio.gift.report.kindMissing')}</p>}
      </div>
      <WordsField name="given-report" label={t('studio.gift.report.words')} hint={t('studio.gift.report.wordsHint')} value={words} maxLength={STUDIO_GIVEN_LIMITS.words} isMissing={noWords} disabled={busy !== null} onChange={setWords} />
      <GivenRefused error={error} />
    </SettingsDialog>
  )
}

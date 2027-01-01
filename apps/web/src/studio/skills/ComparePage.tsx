/** What is different between two versions of a skill (LIB-2): its files, and the lines of each. */
import { useCallback, useId, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft } from 'lucide-react'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioSkill, StudioSkillVersion } from '@nexgile/platform-client'
import { formatDate, formatNumber } from '../../format'
import { PAGE_TITLE, PROJECT_BACK } from '../../pages/page-headings'
import { LoadingRows } from '../../shell/LoadingState'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { platform } from '../../shell/platform'
import { navigateShell, useShellSearch } from '../../shell/router'
import { ShellLink } from '../../shell/ShellLink'
import { filePairs, type Side } from '../changes/comparison'
import { FileChooser, OneFile } from '../changes/InFiles'
import { Problem, Reading } from '../changes/parts'
import { useRead } from '../changes/use-read'
import type { StudioClient } from '../home-store'
import { CARD, STUDIO_PAGE } from '../layout'
import { studioSkillPath } from '../paths'
import { FIELD, LABEL } from '../release/parts'
import { useWhileOn } from '../while-on'
import { Refused } from './parts'
import { skillProblem } from './skill-words'
import { useEntryTitle } from '../project/title'

const numberIn = (text: string | null): number | null => (text !== null && /^[1-9]\d{0,4}$/.test(text) ? Number(text) : null)

const STATES: Readonly<Record<StudioSkillVersion['state'], string>> = { open: 'studio.skills.compare.optionOpen', waits: 'studio.skills.compare.optionWaits', refused: 'studio.skills.compare.optionRefused' }

function Chooser({ label, value, versions, onChoose, name }: { label: string; value: number; versions: readonly StudioSkillVersion[]; onChoose(version: number): void; name: Side }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <div className="flex min-w-0 flex-1 basis-56 flex-col gap-1">
      <label htmlFor={id} className={LABEL}>{label}</label>
      <select id={id} value={value} onChange={({ target }) => onChoose(Number(target.value))} className={`${FIELD} h-9 w-full text-label-sm`} data-compare-side={name}>
        {versions.map(({ version, state, writtenAt }) => <option key={version} value={version}>{t(STATES[state], { version: formatNumber(version), date: formatDate(writtenAt) })}</option>)}
      </select>
    </div>
  )
}

function Comparison({ client, now, from, to, file, pathOf }: { client: StudioClient; now: StudioSkill; from: number; to: number; file: string | null; pathOf(place: { file?: string | null }): string }) {
  const { t } = useTranslation()
  const { orgId } = useCurrentOrg()
  const textId = now.skill.id
  const read = useCallback(async (signal: AbortSignal) => {
    const at = (version: number) => client.call('studio.skills.get', { params: { orgId, textId }, query: { version } }, { signal })
    const [before, after] = await Promise.all([at(from), at(to)])
    return { before: before.shown, after: after.shown, files: filePairs(before.shown.list, after.shown.list) }
  }, [client, orgId, textId, from, to])
  const contentOf = useCallback(async (side: Side, path: string, signal: AbortSignal) =>
    (await client.call('studio.skills.file', { params: { orgId, textId, version: side === 'before' ? from : to }, query: { path } }, { signal })).content, [client, orgId, textId, from, to])
  const { value, error, again } = useRead(read)
  if (error !== null) return skillProblem(t, error).isRefusal ? <Refused error={error} /> : <Problem error={error} onRetry={again} />
  if (!value) return <Reading text={t('studio.changes.files.reading')} />
  const { before, after, files } = value
  return (
    <>
      {before.title !== after.title && <p className="text-label wrap-anywhere" data-compare-title="">{t('studio.skills.compare.title', { before: written(before.title), after: written(after.title) })}</p>}
      {files.length === 0 ? <p className="text-label" data-equal="">{t('studio.skills.compare.equal')}</p> : <FileChooser files={files} file={file} pathOf={pathOf}>{(open) => <OneFile key={`${from} ${to} ${open.path}`} contentOf={contentOf} file={open} />}</FileChooser>}
    </>
  )
}

function OpenComparison({ client, textId }: { client: StudioClient; textId: string }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const heading = usePageHeadingFocus()
  const search = useShellSearch()
  const query = useMemo(() => new URLSearchParams(search), [search])
  const { value: now, error, reading, again } = useRead(useCallback((signal: AbortSignal) => client.call('studio.skills.get', { params: { orgId: org.orgId, textId }, query: {} }, { signal }), [client, org.orgId, textId]))
  useEntryTitle(now?.skill.title, t('studio.skills.compare.button'))
  const off = useWhileOn(error, org.orgId)
  if (off) return off
  const versions = now?.versions ?? []
  // The address names both, or the newest one is compared with the one before it
  const to = numberIn(query.get('to')) ?? versions[0]?.version ?? 1
  const from = numberIn(query.get('from')) ?? versions.find(({ version }) => version < to)?.version ?? to
  const pathOf = (place: { from?: number; to?: number; file?: string | null }) => studioSkillPath(org.slug, textId, { from: String(place.from ?? from), to: String(place.to ?? to), file: place.file ?? null }, '/compare')
  const problem = error === null ? null : skillProblem(t, error)
  return (
    <div className={STUDIO_PAGE} data-skill-compare-page={textId} data-ready={now ? '' : undefined}>
      <header className="flex min-w-0 flex-col items-start gap-3">
        <ShellLink href={studioSkillPath(org.slug, textId)} className={`${PROJECT_BACK} min-h-6`}><ArrowLeft aria-hidden="true" className="size-4 text-accent rtl:rotate-180" />{now ? written(now.skill.title) : t('studio.skills.title')}</ShellLink>
        <h1 ref={heading} tabIndex={-1} className={PAGE_TITLE}>{t('studio.skills.compare.heading', { from: formatNumber(from), to: formatNumber(to) })}</h1>
      </header>
      {problem && (problem.isRefusal ? <Refused error={error} /> : <Problem error={error} reading={reading} onRetry={again} />)}
      {!now && error === null && <LoadingRows label={t('studio.skills.loadingOne')} />}
      {now && (
        <section aria-label={t('studio.skills.compare.button')} className={CARD}>
          {versions.length > 1 && (
            <div className="flex min-w-0 flex-wrap gap-3">
              <Chooser name="before" label={t('studio.file.before')} value={from} versions={versions} onChoose={(version) => navigateShell(pathOf({ from: version }), { replace: true })} />
              <Chooser name="after" label={t('studio.file.after')} value={to} versions={versions} onChoose={(version) => navigateShell(pathOf({ to: version }), { replace: true })} />
            </div>
          )}
          <Comparison client={client} now={now} from={from} to={to} file={query.get('file')} pathOf={pathOf} />
        </section>
      )}
    </div>
  )
}

export default function ComparePage({ textId, client = platform }: { textId: string; client?: StudioClient }) {
  return <OpenComparison key={`${useCurrentOrg().orgId} ${textId}`} textId={textId} client={client} />
}

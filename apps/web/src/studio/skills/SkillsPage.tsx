/**
 * The library of skills, `/o/:orgSlug/studio/skills` (LIB-2, docs/agents/skills.md): how something is done in the company, written once. The
 * list stands beside the skill that is open. On a narrow page, each of them has the page for itself.
 */
import { startOfMaybe } from '@nexgile/agent-spec/cut'
import { Suspense, useCallback, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, ArrowUpFromLine, GitBranch, Plus, Search, Sparkles } from 'lucide-react'
import { memberAllows, STUDIO_PROJECT_LIMITS, type StudioSkillInfo, type StudioSkillList } from '@nexgile/platform-client'
import { lazyPart } from '@nexgile/ui/lazy-part'
import { LookFor } from '@nexgile/ui/look-for'
import { formatNumber } from '../../format'
import { HEADER_ACTION, PAGE_DESCRIPTION, PAGE_TITLE, PROJECT_BACK } from '../../pages/page-headings'
import { PRIMARY_BUTTON_CLASS, SecondaryButton } from '../../pages/page-parts'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { LoadingRows } from '../../shell/LoadingState'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { useOpenedHeadingFocus, usePageHeadingFocus } from '../../shell/page-heading'
import { platform } from '../../shell/platform'
import { navigateShell, useShellSearch, useWayFromHere } from '../../shell/router'
import { ShellLink } from '../../shell/ShellLink'
import { useTypedSearch } from '../../shell/use-typed-search'
import { useMedia } from '../../specs/hooks/use-media'
import { Problem, SaidHere } from '../changes/parts'
import { useRead } from '../changes/use-read'
import type { StudioClient } from '../home-store'
import { CARD, STUDIO_PAGE } from '../layout'
import { studioNewSkillPath, studioPath, studioSkillPath, studioSkillsPath } from '../paths'
import { FIELD } from '../release/parts'
import { useWhileOn } from '../while-on'
import { fits } from './skill-words'
import { SkillTabs } from './from/SkillTabs'
import { SkillTable } from './SkillTable'
import { SkillView } from './SkillView'
import { useEntryTitle } from '../project/title'

const ZipDialog = lazyPart(() => import('./TakeInDialogs').then(({ ZipDialog: dialog }) => ({ default: dialog })))
const GitDialog = lazyPart(() => import('./TakeInDialogs').then(({ GitDialog: dialog }) => ({ default: dialog })))

/** What somebody else writes or approves shows without a reload. */
const REFRESH_MS = 30_000
/** With more skills than these, the list can be searched. */
const FEW = 8
const WIDE = '(min-width: 64rem)'

const stampOf = ({ version, waiting, projects, older, title, audience, owner, follows, ready }: StudioSkillInfo): string => JSON.stringify([version, waiting, projects, older, title, audience, owner, follows?.newer?.commit, follows?.problem?.code, follows?.lookedAt, ready?.newer])
/** There is a newer version of it, at its source or among the ready skills. */
const hasNewer = ({ follows, ready }: StudioSkillInfo): boolean => Boolean(follows?.newer ?? ready?.newer)
const numberIn = (text: string | null): number | null => (text !== null && /^[1-9]\d{0,6}$/.test(text) ? Number(text) : null)

/** One kind of skills that somebody has to look at: how many, and only those. */
function Chip({ isOn, onPress, children, ...props }: { isOn: boolean; onPress(): void; children: string } & Record<`data-${string}`, unknown>) {
  return <button type="button" aria-pressed={isOn} onClick={onPress} className={`inline-flex min-h-8 items-center rounded-full border px-3 py-1 text-label-sm font-medium outline-none hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-accent max-sm:min-h-11 ${isOn ? 'border-accent bg-accent-tint text-accent' : 'border-border bg-raised'}`} {...props}>{children}</button>
}

interface Wanted {
  search: string
  /** Only those that wait for somebody to approve them. */
  waits: boolean
  /** Only those with a newer version where they come from (BLD-7, BLD-6). */
  newer: boolean
}
function Tools({ list, search, waits, newer, onChange }: Wanted & { list: StudioSkillList; onChange(next: Partial<Wanted>): void }) {
  const { t } = useTranslation()
  const [words, setWords] = useTypedSearch(search, (next) => onChange({ search: next }))
  const waiting = list.skills.filter((one) => one.waiting !== null).length
  const newerOnes = list.skills.filter(hasNewer).length
  return (
    <div role="search" aria-label={t('studio.skills.find')} className="flex min-w-0 flex-wrap items-center gap-2">
      {(list.skills.length > FEW || search !== '') && (
        <div className="relative flex min-w-0 flex-1 basis-48 items-center">
          <Search aria-hidden="true" className="pointer-events-none absolute start-2.5 size-4 text-secondary" />
          <LookFor dir="auto" aria-label={t('studio.skills.find')} placeholder={t('studio.skills.find')} maxLength={STUDIO_PROJECT_LIMITS.title} value={words} onLook={setWords} className={`${FIELD} h-9 w-full ps-8 text-label-sm max-sm:h-11`} data-find-skill="" />
        </div>
      )}
      {(waiting > 0 || waits) && <Chip isOn={waits} onPress={() => onChange({ waits: !waits })} data-skills-waiting={waiting}>{t('studio.skills.waitingCount', { count: waiting, number: formatNumber(waiting) })}</Chip>}
      {(newerOnes > 0 || newer) && <Chip isOn={newer} onPress={() => onChange({ newer: !newer })} data-skills-newer={newerOnes}>{t('studio.skills.from.newer.count', { count: newerOnes, number: formatNumber(newerOnes) })}</Chip>}
    </div>
  )
}

function OpenSkills({ client, textId }: { client: StudioClient; textId: string | null }) {
  const leadOn = useWayFromHere()
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const { orgId, slug } = org
  const heading = usePageHeadingFocus()
  const query = new URLSearchParams(useShellSearch())
  const [search, waits, newer] = [startOfMaybe(query.get('search'), STUDIO_PROJECT_LIMITS.title) ?? '', query.get('waits') === '1', query.get('newer') === '1']
  const isWide = useMedia(WIDE)
  const read = useCallback((signal: AbortSignal) => client.call('studio.skills.list', { params: { orgId } }, { signal }), [client, orgId])
  const { value, error, reading, again } = useRead(read)
  /** While the list is read again, the one of before stays. */
  const known = useRef<StudioSkillList | null>(null)
  if (value) known.current = value
  useEntryTitle(known.current?.skills.find(({ id }) => id === textId)?.title, t('studio.skills.title'))
  usePeriodicRefresh(again, REFRESH_MS)
  const [dialog, setDialog] = useState<'zip' | 'git' | null>(null)
  const isAlone = textId !== null && !isWide
  const skillHeading = useOpenedHeadingFocus(textId, isAlone)
  const off = useWhileOn(error, orgId)
  if (off) return off
  const list = known.current
  const mayWrite = memberAllows(org, 'studio.package.edit')
  const isFull = list !== null && list.skills.length >= list.limit
  const placeOf = (of: Wanted) => ({ search: of.search || null, waits: of.waits ? '1' : null, newer: of.newer ? '1' : null })
  const place = placeOf({ search, waits, newer })
  const found = list?.skills.filter((skill) => (!waits || skill.waiting !== null) && (!newer || hasNewer(skill)) && (search.trim() === '' || fits(search, skill))) ?? []
  const openId = textId ?? (isWide ? found[0]?.id ?? null : null)
  const info = list?.skills.find(({ id }) => id === openId)
  const onChange = (next: Partial<Wanted>) => {
    const now = placeOf({ search, waits, newer, ...next })
    navigateShell(textId === null ? studioSkillsPath(slug, now) : studioSkillPath(slug, textId, now), { replace: true })
  }
  const close = (id: string | null) => {
    setDialog(null)
    if (id !== null) navigateShell(studioSkillPath(slug, id))
  }
  const newSkill = <ShellLink href={studioNewSkillPath(slug)} className={`${PRIMARY_BUTTON_CLASS} ${HEADER_ACTION} inline-flex items-center`} data-skill-new=""><Plus aria-hidden="true" className="size-4 shrink-0" />{t('studio.skills.new')}</ShellLink>
  const actions = mayWrite && !isFull && (
    <div className="flex min-w-0 flex-wrap items-center gap-2 sm:gap-3">
      <SecondaryButton onClick={() => setDialog('zip')} className={HEADER_ACTION} data-skill-zip=""><ArrowUpFromLine aria-hidden="true" className="size-4 shrink-0" />{t('studio.skills.takeIn.zip')}</SecondaryButton>
      <SecondaryButton onClick={() => setDialog('git')} className={HEADER_ACTION} data-skill-git=""><GitBranch aria-hidden="true" className="size-4 shrink-0" />{t('studio.skills.takeIn.git')}</SecondaryButton>
      {newSkill}
    </div>
  )
  return (
    <div className={STUDIO_PAGE} data-studio-skills="" data-ready={list ? '' : undefined}>
      <header className="flex min-w-0 flex-col items-start gap-3">
        <ShellLink href={isAlone ? studioSkillsPath(slug, place) : studioPath(slug)} className={`${PROJECT_BACK} min-h-6`} data-skills-back=""><ArrowLeft aria-hidden="true" className="size-4 text-accent rtl:rotate-180" />{t(isAlone ? 'studio.skills.back' : 'studio.project.back')}</ShellLink>
        <div className="flex w-full min-w-0 flex-col gap-3 lg:flex-row lg:items-start lg:justify-between lg:gap-6">
          <div className="flex min-w-0 max-w-5xl flex-1 flex-col gap-1">
            <h1 ref={heading} tabIndex={-1} className={PAGE_TITLE}>{t('studio.skills.title')}</h1>
            {!isAlone && <p className={PAGE_DESCRIPTION}>{t('studio.skills.intro')}</p>}
          </div>
          {!isAlone && list && list.skills.length > 0 && actions}
        </div>
      </header>
      {!isAlone && <SkillTabs open="library" count={list?.skills.length ?? null} ready={list?.ready ?? null} />}
      {error !== null && <Problem error={error} reading={reading} onRetry={again} />}
      {!list && error === null && <LoadingRows label={t('studio.skills.loading')} />}
      {isFull && !isAlone && <p className="text-label-sm" data-skills-full="">{t('studio.skills.refused.tooMany', { max: formatNumber(list.limit) })}</p>}
      {list?.skills.length === 0 && textId === null && (
        <section className="flex flex-col items-center gap-3 rounded-2xl border border-border bg-raised px-4 py-10 text-center shadow-lift-1" data-skills-none="">
          <span className="grid size-12 place-items-center rounded-2xl border border-accent/15 bg-accent-tint text-accent"><Sparkles aria-hidden="true" className="size-6" strokeWidth={1.75} /></span>
          <h2 className="text-label-lg font-semibold">{t('studio.skills.noneTitle')}</h2>
          <p className="max-w-md text-label text-secondary">{t(mayWrite ? 'studio.skills.noneText' : 'studio.skills.noneTextView')}</p>
          {actions}
        </section>
      )}
      {list && (list.skills.length > 0 || textId !== null) && (
        <div className="grid min-w-0 grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(20rem,7fr)_minmax(0,13fr)]">
          {!isAlone && (
            <section aria-label={t('studio.skills.title')} className={`${CARD} lg:sticky lg:top-4 lg:max-h-[calc(100dvh-6rem)] lg:overflow-y-auto`}>
              <Tools list={list} search={search} waits={waits} newer={newer} onChange={onChange} />
              <SaidHere>{(search !== '' || waits || newer) && <p className="text-label-sm text-secondary" data-skills-found={found.length}>{t('studio.skills.found', { count: found.length, number: formatNumber(found.length), all: formatNumber(list.skills.length) })}</p>}</SaidHere>
              {found.length > 0 && <SkillTable skills={found} projects={list.projects} shown={openId} pathOf={({ id }) => studioSkillPath(slug, id, place)} />}
            </section>
          )}
          {openId !== null && (
            <SkillView
              key={openId} client={client} textId={openId} stamp={info ? stampOf(info) : ''} heading={skillHeading} version={textId === null ? null : numberIn(query.get('version'))} file={textId === null ? null : query.get('file')} line={textId === null ? null : numberIn(query.get('line'))}
              pathOf={({ version, file, line }) => studioSkillPath(slug, openId, { ...place, version: version ? String(version) : null, file: file ?? null, line: line ? String(line) : null })}
              onChanged={again} onGone={() => { again(); leadOn(studioSkillsPath(slug, place)) }}
            />
          )}
        </div>
      )}
      {dialog === 'zip' && <Suspense><ZipDialog client={client} skills={list?.skills ?? []} onTaken={again} onClose={close} /></Suspense>}
      {dialog === 'git' && <Suspense><GitDialog client={client} onTaken={again} onClose={close} /></Suspense>}
    </div>
  )
}

/** Another organisation starts anew: nothing of the one before shows. */
export default function SkillsPage({ textId, client = platform }: { textId: string | null; client?: StudioClient }) {
  return <OpenSkills key={useCurrentOrg().orgId} client={client} textId={textId} />
}

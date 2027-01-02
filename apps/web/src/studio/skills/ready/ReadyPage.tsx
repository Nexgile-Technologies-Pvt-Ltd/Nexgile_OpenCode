/**
 * The ready skills, `/o/:orgSlug/studio/skills/ready` (BLD-6, docs/agents/skills.md#ready-skills): know-how for tasks that every company has. They come with Studio. One of them opens
 * below its row: when it is needed, what lies beside its text, what it needs, how its ten cases ended, and the way to try it and to take it.
 */
import { startOfMaybe } from '@nexgile/agent-spec/cut'
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, Search } from 'lucide-react'
import { memberAllows, STUDIO_PROJECT_LIMITS, STUDIO_READY_AREAS, type StudioReadyArea, type StudioReadySkill } from '@nexgile/platform-client'
import { LookFor } from '@nexgile/ui/look-for'
import { formatNumber } from '../../../format'
import { PAGE_DESCRIPTION, PAGE_TITLE, PROJECT_BACK } from '../../../pages/page-headings'
import { LoadingRows } from '../../../shell/LoadingState'
import { useCurrentOrg } from '../../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../../shell/page-heading'
import { platform } from '../../../shell/platform'
import { navigateShell, useShellSearch } from '../../../shell/router'
import { ShellLink } from '../../../shell/ShellLink'
import { useTypedSearch } from '../../../shell/use-typed-search'
import { useMedia } from '../../../specs/hooks/use-media'
import { FOCUS, LINK, Problem, SaidHere } from '../../changes/parts'
import { useKeptAnswer, useRead } from '../../changes/use-read'
import { useFirstNew } from '../../first-new'
import type { StudioClient } from '../../home-store'
import { STUDIO_PAGE } from '../../layout'
import { studioPath, studioReadySkillPath, studioReadySkillsPath } from '../../paths'
import { FIELD } from '../../release/parts'
import { useWhileOn } from '../../while-on'
import { SkillTabs } from '../from/SkillTabs'
import { Badge } from '../parts'
import { AREA, findReady, languageFor, type ReadyLanguage } from './ready-words'
import { ReadyDetail } from './ReadyDetail'
import { useEntryTitle } from '../../project/title'

/** Cards at first, and with each press of the button below them. */
const CARDS = 60
const WIDE = '(min-width: 64rem)'
const areaIn = (text: string | null): StudioReadyArea | null => STUDIO_READY_AREAS.find((area) => area === text) ?? null
const CHIP = `inline-flex min-h-8 items-center rounded-full border px-3 py-1 text-label-sm font-medium hover:bg-fill-hover max-sm:min-h-11 ${FOCUS}`

interface Wanted {
  search: string
  area: StudioReadyArea | null
}
function Tools({ search, area, onChange }: Wanted & { onChange(next: Partial<Wanted>): void }) {
  const { t } = useTranslation()
  const [words, setWords] = useTypedSearch(search, (next) => onChange({ search: next }))
  return (
    <div role="search" aria-label={t('studio.skills.find')} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
      <div className="relative flex w-full min-w-0 items-center sm:max-w-72">
        <Search aria-hidden="true" className="pointer-events-none absolute start-2.5 size-4 text-secondary" />
        <LookFor dir="auto" aria-label={t('studio.skills.find')} placeholder={t('studio.skills.find')} maxLength={STUDIO_PROJECT_LIMITS.title} value={words} onLook={setWords} className={`${FIELD} h-10 w-full ps-8 max-sm:h-11`} data-find-ready="" />
      </div>
      <div role="group" aria-label={t('studio.skills.ready.areas')} className="flex min-w-0 flex-wrap gap-2">
        {[null, ...STUDIO_READY_AREAS].map((one) => (
          <button key={one ?? 'all'} type="button" aria-pressed={area === one} onClick={() => onChange({ area: one })} className={`${CHIP} ${area === one ? 'border-accent bg-accent-tint text-accent' : 'border-border bg-raised'}`} data-ready-area={one ?? 'all'}>{t(one === null ? 'studio.skills.ready.area.all' : AREA[one])}</button>
        ))}
      </div>
    </div>
  )
}

function Card({ skill, isOpen, href, language, onOpen }: { skill: StudioReadySkill; isOpen: boolean; href: string; language: ReadyLanguage; onOpen(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const { title, line } = skill.words[language]
  const has = skill.library + skill.projects
  return (
    // The link is the title, for a voice command and a screen reader. Its area is the whole card.
    <div className={`relative flex h-full min-w-0 flex-col gap-1 rounded-xl border bg-raised p-4 shadow-lift-1 hover:border-accent ${isOpen ? 'border-accent ring-1 ring-accent' : 'border-border'}`} data-ready-skill={skill.id}>
      <ShellLink href={href} onClick={onOpen} aria-current={isOpen ? 'true' : undefined} aria-describedby={`${id}-line ${id}-more`} lang={language} className="text-label font-semibold wrap-anywhere outline-none after:absolute after:inset-0 after:rounded-xl focus-visible:after:ring-2 focus-visible:after:ring-accent">{title}</ShellLink>
      <span id={`${id}-line`} lang={language} className="text-label-sm text-secondary wrap-anywhere">{line}</span>
      <span id={`${id}-more`} className="mt-auto flex min-w-0 flex-wrap items-center gap-2 pt-2">
        <Badge look="plain">{t('studio.skills.ready.languages')}</Badge>
        {skill.older > 0 ? <Badge look="wait" data-ready-older={skill.older}>{t('studio.skills.ready.copyIsOlder')}</Badge> : has > 0 && <Badge look="good" data-ready-has={has}>{t('studio.skills.ready.has')}</Badge>}
        <span className="ms-auto text-label-sm text-secondary tabular-nums" data-ready-version={skill.version}><span className="sr-only">{t('studio.skills.column.version')} </span>{skill.version}</span>
      </span>
    </div>
  )
}

function OpenReady({ client, readyId }: { client: StudioClient; readyId: string | null }) {
  const { t, i18n } = useTranslation()
  const org = useCurrentOrg()
  const { orgId, slug } = org
  const heading = usePageHeadingFocus()
  const query = new URLSearchParams(useShellSearch())
  const [search, area] = [startOfMaybe(query.get('search'), STUDIO_PROJECT_LIMITS.title) ?? '', areaIn(query.get('area'))]
  const from = query.get('project')
  /** The words of the page follow the app. The skill itself is there in both languages, and whoever looks at it chooses. */
  const words = languageFor(i18n.language)
  const language = query.has('language') ? languageFor(query.get('language')) : words
  const isWide = useMedia(WIDE)
  const { again, reading, ...answer } = useRead(useCallback((signal: AbortSignal) => client.call('studio.readySkills.list', { params: { orgId } }, { signal }), [client, orgId]))
  const { value: list, error } = useKeptAnswer({ ...answer, reading })
  useEntryTitle(list?.skills.find(({ id }) => id === readyId)?.words[words].title, t('studio.skills.ready.title'))
  const [most, setMost] = useState(CARDS)
  const [cards, goOn] = useFirstNew<HTMLUListElement>()
  /** Set by a press on a card: what opens below it may be out of sight. */
  const wasPressed = useRef(false)
  const opened = useRef<HTMLLIElement>(null)
  const found = findReady(list?.skills ?? [], search, area)
  const openId = readyId ?? (isWide ? found.list[0]?.id ?? null : null)
  useEffect(() => {
    if (!wasPressed.current) return
    wasPressed.current = false
    opened.current?.scrollIntoView({ block: 'nearest' })
  }, [openId])
  const off = useWhileOn(error, orgId)
  if (off) return off
  const placeOf = (of: Partial<Wanted> & { language?: ReadyLanguage }) => {
    const next = { search, area, language, ...of }
    return { search: next.search.trim() || null, area: next.area, language: next.language === words ? null : next.language, project: from }
  }
  const change = (of: Parameters<typeof placeOf>[0]) => navigateShell(readyId === null ? studioReadySkillsPath(slug, placeOf(of)) : studioReadySkillPath(slug, readyId, placeOf(of)), { replace: true })
  const isFiltered = search.trim() !== '' || area !== null
  const known = list?.skills.find(({ id }) => id === openId) ?? null
  // whoever came by a link sees the skill, also when the search of the link does not find it
  const shown = known === null || found.list.includes(known) ? found.list : [known, ...found.list]
  const at = known === null ? 0 : shown.indexOf(known) + 1
  const length = Math.max(most, at)
  const hidden = shown.length - length
  return (
    <div className={STUDIO_PAGE} data-ready-skills={list?.skills.length} data-ready={list ? '' : undefined}>
      <header className="flex min-w-0 flex-col items-start gap-3">
        <ShellLink href={studioPath(slug)} className={`${PROJECT_BACK} min-h-6`}><ArrowLeft aria-hidden="true" className="size-4 text-accent rtl:rotate-180" />{t('studio.project.back')}</ShellLink>
        <div className="flex min-w-0 max-w-5xl flex-col gap-1">
          <h1 ref={heading} tabIndex={-1} className={PAGE_TITLE}>{t('studio.skills.title')}</h1>
          <p className={PAGE_DESCRIPTION}>{t('studio.skills.ready.intro')}</p>
        </div>
      </header>
      <SkillTabs open="ready" count={list?.library ?? null} ready={list?.skills.length ?? null} />
      {error !== null && <Problem error={error} reading={reading} onRetry={again} />}
      {!list && error === null && <LoadingRows label={t('studio.skills.ready.loading')} />}
      {list && (
        <>
          <Tools search={search} area={area} onChange={change} />
          <SaidHere>
            {isFiltered && found.list.length > 0 && <p className="text-label-sm text-secondary" data-ready-found={found.list.length} data-ready-near={found.isNear || undefined}>{t(found.isNear ? 'studio.skills.ready.near' : 'studio.skills.found', { count: found.list.length, number: formatNumber(found.list.length), all: formatNumber(list.skills.length) })}</p>}
            {isFiltered && found.list.length === 0 && <p className="text-label" data-ready-none="">{t('studio.skills.ready.none')}</p>}
          </SaidHere>
          {isFiltered && found.list.length === 0 && <button type="button" onClick={() => change({ search: '', area: null })} className={`${LINK} min-h-8 self-start`} data-ready-all="">{t('studio.skills.ready.showAll')}</button>}
          {readyId !== null && known === null && <p className="text-label" data-ready-gone="">{t('studio.skills.refused.noReadySkill')}</p>}
          {/* What is open fills the row below its card, and the cards after it fill up the row of the card */}
          <ul role="list" ref={cards} className="grid min-w-0 grid-flow-row-dense grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {shown.slice(0, length).flatMap((skill) => [
              <li key={skill.id} className="min-w-0"><Card skill={skill} isOpen={skill.id === openId} href={studioReadySkillPath(slug, skill.id, placeOf({}))} language={words} onOpen={() => { wasPressed.current = true }} /></li>,
              ...(skill.id === openId ? [
                <li key={`${skill.id} open`} ref={opened} className="col-span-full min-w-0 scroll-my-4">
                  <ReadyDetail
                    key={skill.id} client={client} skill={skill} words={words} language={language} onLanguage={(next) => change({ language: next })} from={from} onChanged={again}
                    mayTake={memberAllows(org, 'studio.package.edit')} mayTry={memberAllows(org, 'studio.project.create')}
                  />
                </li>,
              ] : []),
            ])}
          </ul>
          {hidden > 0 && <button type="button" onClick={goOn(() => setMost(length + CARDS))} className={`${LINK} min-h-8 self-center px-2`} data-ready-more="">{t('studio.skills.ready.more', { count: Math.min(hidden, CARDS), number: formatNumber(Math.min(hidden, CARDS)) })}</button>}
        </>
      )}
    </div>
  )
}

/** Another organisation starts anew: nothing of the one before shows. */
export default function ReadyPage({ readyId, client = platform }: { readyId: string | null; client?: StudioClient }) {
  return <OpenReady key={useCurrentOrg().orgId} client={client} readyId={readyId} />
}

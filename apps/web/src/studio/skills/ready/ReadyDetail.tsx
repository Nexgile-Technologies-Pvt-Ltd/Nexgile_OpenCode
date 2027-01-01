/** One ready skill (BLD-6): when it is needed, what is in it, what it needs and how its ten cases ended, with the way to try it, to take it, and to a newer version of a copy. */
import { Suspense, useCallback, useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { CodeXml, FileText } from 'lucide-react'
import { SKILL_TEXT } from '@nexgile/agent-spec/skills'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioReadyPlace, StudioReadySkill, StudioReadySkillOne } from '@nexgile/platform-client'
import { lazyPart } from '@nexgile/ui/lazy-part'
import { formatDay, formatNumber } from '../../../format'
import { PrimaryButton, SECONDARY_BUTTON_CLASS, SecondaryButton } from '../../../pages/page-parts'
import { useCurrentOrg } from '../../../shell/OrgRoute'
import { navigateShell } from '../../../shell/router'
import { ShellLink } from '../../../shell/ShellLink'
import { FOCUS, LINK, Problem, Reading } from '../../changes/parts'
import { useKeptAnswer, useRead } from '../../changes/use-read'
import { useGap } from '../../gaps'
import type { StudioClient } from '../../home-store'
import { CARD, SECTION_TITLE, SUMMARY } from '../../layout'
import { useOnce } from '../../once'
import { studioNewerReadyPath, studioProjectPath, studioSkillPath } from '../../paths'
import { useStep } from '../../release/parts'
import { Badge, Refused } from '../parts'
import { skillProblem } from '../skill-words'
import { Words } from '../Words'
import { besideText, LANGUAGE, measuredWords, needsWords, ownWords, type ReadyLanguage } from './ready-words'

const TakeDialog = lazyPart(() => import('./TakeDialog').then(({ TakeDialog: dialog }) => ({ default: dialog })))

const LINK_BUTTON = `${SECONDARY_BUTTON_CLASS} inline-flex items-center`
const Row = ({ name, title, children }: { name: string; title: string; children: ReactNode }) => (
  <div className="grid min-w-0 grid-cols-[minmax(5.5rem,7rem)_minmax(0,1fr)] gap-x-4 py-2.5 text-label max-sm:grid-cols-1 max-sm:gap-y-0.5" data-ready-row={name}>
    <dt className="text-secondary">{title}</dt>
    <dd className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 wrap-anywhere">{children}</dd>
  </div>
)

/** Its text and the files beside it, in the language that the person chose. */
function Inside({ files, language }: { files: StudioReadySkillOne['files']['en']; language: ReadyLanguage }) {
  const { t } = useTranslation()
  const [path, setPath] = useState(SKILL_TEXT)
  const open = files.find((one) => one.path === path) ?? files[0]!
  return (
    <div className="flex min-w-0 flex-col gap-2" data-ready-open={open.path}>
      <ul role="list" aria-label={t('studio.skills.file.list')} className="flex min-w-0 flex-wrap gap-1.5" data-ready-files={files.length}>
        {files.map((one) => {
          const Icon = one.isProgram ? CodeXml : FileText
          const isOpen = one.path === open.path
          return (
            <li key={one.path} className="min-w-0">
              <button type="button" aria-pressed={isOpen} onClick={() => setPath(one.path)} className={`inline-flex min-h-8 min-w-0 items-center gap-1.5 rounded-md border px-2 text-label-sm hover:bg-fill-hover max-sm:min-h-11 ${FOCUS} ${isOpen ? 'border-accent bg-accent-tint font-medium' : 'border-border'}`} data-ready-file={one.path}>
                <Icon aria-hidden="true" className="size-3.5 shrink-0 text-secondary" /><span dir="ltr" className="min-w-0 wrap-anywhere">{one.path}</span>
                {one.isProgram && <span className="sr-only">{t('studio.skills.file.program')}</span>}
              </button>
            </li>
          )
        })}
      </ul>
      <Words key={`${language} ${open.path}`} label={open.path} lang={language} className="max-h-96">{open.content}</Words>
    </div>
  )
}

function Cases({ cases }: { cases: StudioReadySkillOne['cases'] }) {
  const { t } = useTranslation()
  const list = (words: string, all: readonly string[], language: string) => all.length > 0 && <p className="text-label-sm text-secondary wrap-anywhere"><span className="font-medium text-foreground">{words}</span> <span lang={language}>{all.join(' · ')}</span></p>
  return (
    <details className="min-w-0" data-ready-cases={cases.length}>
      <summary className={SUMMARY}>{t('studio.skills.ready.cases.show', { count: cases.length, number: formatNumber(cases.length) })}</summary>
      <ol role="list" className="flex max-h-[32rem] min-w-0 flex-col divide-y divide-border overflow-y-auto" tabIndex={0} aria-label={t('studio.skills.ready.cases.show', { count: cases.length, number: formatNumber(cases.length) })}>
        {cases.map(({ title, in: language, says, files, has, hasNot, judge }) => (
          <li key={title} className="flex min-w-0 flex-col gap-1 py-2.5">
            <p className="text-label font-medium wrap-anywhere" lang="en">{title}</p>
            <p dir="auto" lang={language} className="text-label-sm whitespace-pre-line wrap-anywhere">{written(says)}</p>
            {files.map(({ name, text }) => (
              <details key={name} className="min-w-0 text-label-sm">
                <summary className={`w-fit cursor-pointer rounded-sm font-medium ${FOCUS}`}>{t('studio.skills.ready.cases.file', { name })}</summary>
                <pre dir="auto" tabIndex={0} aria-label={name} className={`mt-1 max-h-60 min-w-0 overflow-auto rounded-md border border-border bg-sunken p-2 font-mono whitespace-pre-wrap wrap-anywhere ${FOCUS}`}>{written(text)}</pre>
              </details>
            ))}
            {list(t('studio.skills.ready.cases.has'), has, language)}
            {list(t('studio.skills.ready.cases.hasNot'), hasNot, language)}
            {list(t('studio.skills.ready.cases.judge'), judge, 'en')}
          </li>
        ))}
      </ol>
    </details>
  )
}

/** A copy that somebody took: where it stands, of which version it is, and the way to what is new for it. */
function Copy({ copy, title }: { copy: StudioReadyPlace; title: string }) {
  const { t } = useTranslation()
  const { slug } = useCurrentOrg()
  const { in: where, id, name, version, newer, own, mayChange } = copy
  const place = written(copy.title)
  const href = where === 'library' ? studioSkillPath(slug, id) : studioProjectPath(slug, id)
  const link = <ShellLink href={href} dir="auto" className={`${LINK} inline-flex min-h-6 items-center wrap-anywhere`}>{where === 'library' ? t('studio.skills.ready.copy.inLibrary', { title: place }) : t('studio.skills.ready.copy.inProject', { title: place })}</ShellLink>
  const words = ownWords(t, own)
  if (newer === null) return <li className="flex min-w-0 flex-wrap items-center gap-x-2 text-label-sm" data-ready-copy={id} data-ready-copy-of={version}>{link}<span className="text-secondary">{t('studio.skills.ready.copy.of', { version })}{words !== null && own !== 0 && `, ${words}`}</span></li>
  return (
    <li className="flex min-w-0 flex-col items-start gap-2 rounded-lg border border-border bg-sunken px-4 py-3 text-label-sm" data-ready-copy={id} data-ready-copy-of={version} data-ready-copy-newer={newer}>
      <p className="wrap-anywhere">{link}: {t('studio.skills.ready.copy.newer', { newer, version })}{words !== null && ` ${words}`}.</p>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {mayChange
          ? <ShellLink href={studioNewerReadyPath(slug, copy.readyId, where === 'library' ? { in: 'library', textId: id } : { in: 'project', projectId: id, name })} aria-label={t('studio.skills.ready.copy.differenceOf', { title, place })} className={LINK_BUTTON} data-ready-difference="">{t('studio.skills.ready.copy.difference')}</ShellLink>
          : <span className="text-secondary">{t('studio.skills.ready.copy.othersMay')}</span>}
        {own !== null && own > 0 && <Badge look="good" data-ready-own-stays="">{t('studio.skills.ready.copy.stays', { count: own })}</Badge>}
      </div>
    </li>
  )
}

export interface ReadyDetailProps {
  client: StudioClient
  skill: StudioReadySkill
  /** In which language its words stand, and in which one its files are shown, tried and taken. */
  words: ReadyLanguage
  language: ReadyLanguage
  onLanguage(next: ReadyLanguage): void
  /** The project out of which the person came. */
  from: string | null
  /** The person took it: the list is read again. */
  onChanged(): void
  mayTake: boolean
  mayTry: boolean
}

export function ReadyDetail({ client, skill, words, language, onLanguage, from, onChanged, mayTake, mayTry }: ReadyDetailProps) {
  const { t } = useTranslation()
  const { orgId, slug } = useCurrentOrg()
  const id = useId()
  const hasChat = useGap('cht', orgId)
  const { again, reading, ...answer } = useRead(useCallback((signal: AbortSignal) => client.call('studio.readySkills.get', { params: { orgId, readyId: skill.id } }, { signal }), [client, orgId, skill.id]))
  const { value: one, error } = useKeptAnswer({ ...answer, reading })
  const [isTaking, setTaking] = useState(false)
  const once = useOnce()
  const { busy, error: refused, run } = useStep(undefined, skillProblem)
  const tryIt = () => void run('try', async ({ isThere }) => {
    const params = { orgId, readyId: skill.id }
    const { project, agent } = await once({ ...params, language }, (idempotencyKey) => client.call('studio.readySkills.try', { params, body: { language } }, { idempotencyKey }))
    if (isThere()) navigateShell(studioProjectPath(slug, project.id, 'try', hasChat ? { chat: 'new', agent } : {}))
  })
  const { title, when } = skill.words[words]
  const needs = needsWords(t, skill.needs)
  const files = one?.files[language]
  const beside = files ? besideText(files) : null
  const measured = skill.measured && measuredWords(t, skill.measured, skill.cases)
  return (
    <section aria-labelledby={id} className={CARD} data-ready-detail={skill.id} data-ready={one ? '' : undefined}>
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <h2 id={id} lang={words} className={`${SECTION_TITLE} min-w-0 flex-1 basis-48`}>{title}</h2>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {mayTry && <SecondaryButton onClick={tryIt} disabled={busy !== null} aria-busy={busy === 'try'} aria-label={t('studio.skills.ready.tryOf', { title })} data-ready-try="">{t('studio.skills.ready.try')}</SecondaryButton>}
          {mayTake && <PrimaryButton onClick={() => setTaking(true)} disabled={busy !== null || !one} aria-label={t('studio.skills.ready.takeOf', { title })} data-ready-take="">{t('studio.skills.ready.take')}</PrimaryButton>}
        </div>
      </div>
      {busy === 'try' && <Reading text={t('studio.skills.ready.trying')} />}
      <Refused error={refused} />
      {!mayTake && <p className="text-label-sm text-secondary" data-ready-view-only="">{t('studio.skills.ready.viewOnly')}</p>}
      {error !== null && <Problem error={error} reading={reading} onRetry={again} />}
      <div className="grid min-w-0 gap-x-8 gap-y-4 lg:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-3">
          <dl className="flex min-w-0 flex-col divide-y divide-border">
            <Row name="when" title={t('studio.skills.ready.row.when')}><span lang={words}>{when}</span></Row>
            <Row name="files" title={t('studio.skills.ready.row.files')}>
              {beside === null ? <span className="text-secondary">{t('studio.skills.ready.readingFiles')}</span> : (
                <>
                  {beside.others.length + beside.programs.length === 0 ? t('studio.skills.holds.text') : <span dir="ltr">{[...beside.others, ...beside.programs].join(', ')}</span>}
                  {beside.programs.length > 0 && <Badge look="wait" data-ready-sealed={beside.programs.length}>{t('studio.skills.ready.sealed')}</Badge>}
                </>
              )}
            </Row>
            <Row name="needs" title={t('studio.skills.ready.row.needs')}>{needs.length === 0 ? t('studio.skills.ready.needs.nothing') : needs.join(', ')}</Row>
            <Row name="cases" title={t('studio.skills.ready.row.cases', { count: skill.cases, number: formatNumber(skill.cases) })}>
              {measured === null ? <span data-ready-unmeasured="">{t('studio.skills.ready.cases.unmeasured')}</span> : (
                <span data-ready-measured={`${skill.measured!.with}/${skill.measured!.without}/${skill.measured!.of}`}><strong>{measured.with}</strong>, {measured.without} <span className="text-label-sm text-secondary">({t('studio.skills.ready.cases.measured', { model: skill.measured!.model, day: formatDay(skill.measured!.day) })})</span></span>
              )}
            </Row>
            <Row name="language" title={t('studio.skills.ready.row.language')}>
              <span role="group" aria-label={t('studio.skills.ready.row.language')} className="inline-flex min-w-0 flex-wrap gap-1.5">
                {(['en', 'de'] as const).map((code) => <button key={code} type="button" aria-pressed={language === code} onClick={() => onLanguage(code)} className={`inline-flex min-h-8 items-center rounded-full border px-3 text-label-sm font-medium hover:bg-fill-hover max-sm:min-h-11 ${FOCUS} ${language === code ? 'border-accent bg-accent-tint text-accent' : 'border-border bg-raised'}`} data-ready-language={code}>{t(LANGUAGE[code])}</button>)}
              </span>
              <span className="w-full text-label-sm text-secondary">{t('studio.skills.ready.languageHint')}</span>
            </Row>
          </dl>
          {one && one.copies.length > 0 && (
            <ul role="list" aria-label={t('studio.skills.ready.copies')} className="flex min-w-0 flex-col gap-2" data-ready-copies={one.copies.length}>
              {one.copies.map((copy) => <Copy key={`${copy.id} ${copy.name}`} copy={copy} title={title} />)}
              {skill.library + skill.projects > one.copies.length && <li className="text-label-sm text-secondary">{t('studio.skills.ready.copy.more', { count: skill.library + skill.projects - one.copies.length, number: formatNumber(skill.library + skill.projects - one.copies.length) })}</li>}
            </ul>
          )}
        </div>
        <div className="flex min-w-0 flex-col gap-3">
          <h3 className="text-label font-semibold">{t('studio.skills.ready.inside')}</h3>
          {!one && error === null && <Reading text={t('studio.skills.ready.readingFiles')} />}
          {files && <Inside files={files} language={language} />}
          {one && <Cases cases={one.cases} />}
          {one && (
            <details className="min-w-0" data-ready-changes={one.changes.length}>
              <summary className={SUMMARY}>{t('studio.skills.ready.versions', { version: skill.version })}</summary>
              <ul role="list" className="flex min-w-0 flex-col gap-1 pt-2 text-label-sm">{one.changes.map(({ version, what }) => <li key={version} className="wrap-anywhere"><span className="font-medium tabular-nums">{version}</span> {what}</li>)}</ul>
            </details>
          )}
        </div>
      </div>
      {isTaking && one && <Suspense><TakeDialog client={client} skill={skill} one={one} words={words} language={language} from={from} onTaken={() => { again(); onChanged() }} onClose={() => setTaking(false)} /></Suspense>}
    </section>
  )
}

/** One skill beside the list (LIB-2): its files, what the look at it has found with the approval, the projects that have it, and its versions. */
import { startOf } from '@nexgile/agent-spec/cut'
import { useCallback, useId, useRef, useState, type ReactNode, type Ref } from 'react'
import { useTranslation } from 'react-i18next'
import { CodeXml, FileText } from 'lucide-react'
import { isNoText } from '@nexgile/agent-spec/files'
import { SKILL_TEXT } from '@nexgile/agent-spec/skills'
import { written } from '@nexgile/agent-spec/signs'
import { STUDIO_PROJECT_LIMITS, type StudioSkill, type StudioSkillFile, type StudioTextTake, type StudioTextUse } from '@nexgile/platform-client'
import { formatBytes, formatDateTime, formatNumber } from '../../format'
import { DangerButton, SECONDARY_BUTTON_CLASS, SecondaryButton } from '../../pages/page-parts'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { ShellLink } from '../../shell/ShellLink'
import { FOCUS, LINK, Problem, Reading, SaidHere } from '../changes/parts'
import { useRead } from '../changes/use-read'
import { NoText } from '../files/NoText'
import type { StudioClient } from '../home-store'
import { CARD, SECTION_TITLE } from '../layout'
import { usePress } from '../meanwhile'
import { MoreNotSeen, WhoKeeps } from '../not-seen'
import { useOnce } from '../once'
import { studioNewerReadyPath, studioProjectPath, studioReadySkillPath, studioSkillPath } from '../paths'
import { useStep } from '../release/parts'
import { untilGone } from '../studio-errors'
import { VersionMark } from '../texts/parts'
import { Belongs } from '../units/Belongs'
import { CameWith, Source } from './from/Source'
import { LookedAt } from './LookedAt'
import { Refused, VersionBadge } from './parts'
import { ShareDialog } from './ShareDialog'
import { ownerName, skillProblem, sourceWords } from './skill-words'
import { Words } from './Words'

export interface SkillViewProps {
  client: StudioClient
  textId: string
  /** What the list says about it now. Another word there reads it again. */
  stamp: string
  /** Null: the newest one that is approved or waits. */
  version: number | null
  file: string | null
  line: number | null
  /** Another version, or another file of this one. */
  pathOf(place: { version?: number | null; file?: string | null; line?: number | null }): string
  heading: Ref<HTMLHeadingElement>
  /** Something about it is different now: the list is read again. */
  onChanged(): void
  onGone(): void
}

// ── the files ────────────────────────────────────────────────────────────────

function OtherFile({ client, textId, version, file: { path }, line }: { client: StudioClient; textId: string; version: number; file: StudioSkillFile; line: number | null }) {
  const { t } = useTranslation()
  const { orgId } = useCurrentOrg()
  const read = useCallback((signal: AbortSignal) => client.call('studio.skills.file', { params: { orgId, textId, version }, query: { path } }, { signal }), [client, orgId, textId, version, path])
  const { value, error, again } = useRead(read)
  if (error !== null) return <Problem error={error} onRetry={again} />
  if (!value) return <Reading text={t('studio.skills.file.reading', { file: path })} />
  return isNoText(value.content) ? <div className="rounded-lg border border-border bg-sunken"><NoText path={path} words={value.content} /></div> : <Words label={path} line={line}>{value.content}</Words>
}

function Files({ client, now: { skill, shown }, file, line, pathOf }: Pick<SkillViewProps, 'client' | 'file' | 'line' | 'pathOf'> & { now: StudioSkill }) {
  const { t } = useTranslation()
  const open = shown.list.find(({ path }) => path === file) ?? shown.list[0]!
  return (
    <div className="grid min-w-0 gap-3 lg:grid-cols-[minmax(10rem,15rem)_minmax(0,1fr)] lg:gap-4">
      <nav aria-label={t('studio.skills.file.list')} className="min-w-0">
        <ul role="list" className="flex max-h-60 min-w-0 flex-col gap-0.5 overflow-y-auto lg:max-h-[32rem]" data-skill-files={shown.list.length}>
          {shown.list.map((one) => {
            const Icon = one.isProgram ? CodeXml : FileText
            const isOpen = one.path === open.path
            return (
              <li key={one.path} className="min-w-0">
                <ShellLink href={pathOf({ file: one.path === SKILL_TEXT ? null : one.path })} aria-current={isOpen ? 'true' : undefined} className={`flex min-h-8 min-w-0 items-start gap-2 rounded-md px-2 py-1 text-label hover:bg-fill-hover focus-visible:ring-inset ${FOCUS} ${isOpen ? 'bg-accent-tint font-semibold' : ''}`} data-skill-file={one.path}>
                  <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-secondary" />
                  <span dir="ltr" className="min-w-0 wrap-anywhere">{written(one.path)}</span>
                  {one.isProgram && <span className="sr-only">{t('studio.skills.file.program')}</span>}
                </ShellLink>
              </li>
            )
          })}
        </ul>
      </nav>
      <div className="flex min-w-0 flex-col gap-2" data-skill-open={open.path}>
        {file !== null && file !== open.path && <p className="text-label-sm" data-skill-no-file="">{t('studio.skills.file.none', { file: written(file) })}</p>}
        {open.path === SKILL_TEXT ? <Words label={SKILL_TEXT} line={line}>{shown.text}</Words> : <OtherFile key={`${shown.version} ${open.path}`} client={client} textId={skill.id} version={shown.version} file={open} line={line} />}
        <p className="text-label-sm text-secondary">
          {formatBytes(open.sizeBytes)}{open.isProgram && <> · {t(open.runsIn === null ? 'studio.skills.file.neverRuns' : 'studio.skills.file.runs')}</>}
        </p>
      </div>
    </div>
  )
}

// ── who has it ───────────────────────────────────────────────────────────────

/** Takes the newest version into a project with one press. Where the project has words of its own in the same place, the person decides there. */
function TakeNewer({ client, skill, use, onTaken }: { client: StudioClient; skill: StudioSkill['skill']; use: StudioTextUse; onTaken(): void }) {
  const { t } = useTranslation()
  const { orgId } = useCurrentOrg()
  const once = useOnce()
  const { busy, error, run } = useStep(undefined, skillProblem)
  const version = skill.version!
  const params = { orgId, projectId: use.project.id }
  const take = () => void run('take', async () => {
    const { version: base } = await client.call('studio.texts.ofProject', { params })
    const body: StudioTextTake = { textId: skill.id, version, base, agents: [], conflicts: 'ask', message: startOf(t('studio.skills.used.message', { name: skill.title, version }), STUDIO_PROJECT_LIMITS.message) }
    await once(body, (idempotencyKey) => client.call('studio.texts.take', { params, body }, { idempotencyKey }))
    onTaken()
  })
  return (
    <>
      <SecondaryButton onClick={take} disabled={busy !== null} aria-label={t('studio.skills.used.takeInto', { version: formatNumber(version), project: written(use.project.title) })} data-skill-take={use.project.id}>{t('studio.texts.choose.newer', { version: formatNumber(version) })}</SecondaryButton>
      {error !== null && <div className="w-full min-w-0"><Refused error={error} /></div>}
    </>
  )
}

function Uses({ client, now: { skill, uses, unseen }, mayTake, onTaken }: { client: StudioClient; now: StudioSkill; mayTake: boolean; onTaken(): void }) {
  const { t } = useTranslation()
  const { slug } = useCurrentOrg()
  return (
    <Part name="uses" title={t('studio.texts.uses')}>
      {(uses.length > 0 || unseen === 0) && <p className="text-label-sm text-secondary">{uses.length === 0 ? t(skill.version === null ? 'studio.skills.used.notYet' : 'studio.skills.used.none') : t('studio.skills.used.about')}</p>}
      {uses.length > 0 && (
        <ul role="list" className="flex max-h-96 min-w-0 flex-col divide-y divide-border overflow-y-auto" data-skill-uses={uses.length}>
          {uses.map((use) => (
            <li key={use.project.id} className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2" data-skill-use={use.project.id} data-skill-has={use.version}>
              <ShellLink href={studioProjectPath(slug, use.project.id)} dir="auto" className={`${LINK} inline-flex min-h-6 min-w-0 flex-1 basis-40 items-center wrap-anywhere`}>{written(use.project.title)}</ShellLink>
              {skill.version !== null && <VersionMark has={use} newest={skill.version} />}
              {mayTake && skill.version !== null && use.version < skill.version && <TakeNewer client={client} skill={skill} use={use} onTaken={onTaken} />}
            </li>
          ))}
        </ul>
      )}
      <MoreNotSeen unseen={unseen} seen={uses.length} />
    </Part>
  )
}

/** It is a copy of a ready skill (BLD-6): of which version, and the way to a newer one. */
function OfReady({ copy: { id, version, language, newer }, textId, mayChange }: { copy: NonNullable<StudioSkill['skill']['ready']>; textId: string; mayChange: boolean }) {
  const { t } = useTranslation()
  const { slug } = useCurrentOrg()
  return (
    <Part name="ready" title={t('studio.skills.ready.part.title')}>
      <p className="text-label" data-skill-ready={`${id} ${version} ${language}`} data-skill-ready-newer={newer ?? undefined}>{newer === null ? t('studio.skills.ready.part.newest', { version }) : t('studio.skills.ready.copy.newer', { newer, version })}{newer !== null && '.'}</p>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
        {newer !== null && mayChange && <ShellLink href={studioNewerReadyPath(slug, id, { in: 'library', textId })} className={LINK_BUTTON} data-skill-ready-look="">{t('studio.skills.ready.copy.difference')}</ShellLink>}
        <ShellLink href={studioReadySkillPath(slug, id)} className={`${LINK} inline-flex min-h-8 items-center`}>{t('studio.skills.ready.next.toReady')}</ShellLink>
      </div>
    </Part>
  )
}

// ── its versions ─────────────────────────────────────────────────────────────

const Part = ({ name, title, children }: { name: string; title: string; children: ReactNode }) => {
  const id = useId()
  return <section aria-labelledby={id} className={CARD} data-skill-part={name}><h3 id={id} className={SECTION_TITLE}>{title}</h3>{children}</section>
}

function Versions({ now: { skill, shown, versions }, pathOf }: Pick<SkillViewProps, 'pathOf'> & { now: StudioSkill }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <Part name="versions" title={t('studio.texts.versions')}>
      <ul role="list" className="flex max-h-[32rem] min-w-0 flex-col divide-y divide-border overflow-y-auto" data-skill-versions={versions.length}>
        {versions.map((one) => {
          const { version, note, source, writtenBy, writtenAt, reason } = one
          return (
            <li key={version} className="flex min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-1 py-2.5" data-skill-at={version}>
              <div className="flex min-w-0 flex-1 basis-60 flex-col items-start gap-1">
                <VersionBadge of={one} newest={skill.version} />
                <p className="text-label-sm text-secondary wrap-anywhere">
                  <span id={`${id}-${version}`}>{t('studio.skills.version.by', { name: writtenBy?.name || t('studio.changes.maker.nobody'), time: formatDateTime(writtenAt) })} · {sourceWords(t, source)}</span>
                  {source.kind === 'git' && source.url !== null && <> <a href={source.url} aria-describedby={`${id}-${version}`} target="_blank" rel="noreferrer noopener" className={`${LINK} underline underline-offset-2`}>{t('studio.skills.source.open')}<span className="sr-only"> {t('studio.skills.source.newTab')}</span></a></>}
                </p>
                {note !== '' && <p dir="auto" className="text-label-sm wrap-anywhere">{written(note)}</p>}
                {reason !== '' && <blockquote dir="auto" className="border-s-2 border-border ps-3 text-label-sm whitespace-pre-line wrap-anywhere">{written(reason)}</blockquote>}
              </div>
              {version === shown.version ? <span className="text-label-sm text-secondary">{t('studio.skills.version.isShown')}</span> : <ShellLink href={pathOf({ version, file: null })} className={`${LINK} inline-flex min-h-8 items-center`} aria-label={t('studio.texts.showOf', { version: formatNumber(version) })} data-skill-show={version}>{t('studio.texts.show')}</ShellLink>}
            </li>
          )
        })}
      </ul>
    </Part>
  )
}

// ── all of it ────────────────────────────────────────────────────────────────

const LINK_BUTTON = `${SECONDARY_BUTTON_CLASS} inline-flex items-center`

/** The version to compare the shown one with: the newest approved one before it, or whichever is next to it. */
export function comparedWith({ shown, versions }: Pick<StudioSkill, 'shown' | 'versions'>): { from: number; to: number } | null {
  const older = versions.filter(({ version }) => version < shown.version)
  const before = older.find(({ state }) => state === 'open') ?? older[0]
  if (before) return { from: before.version, to: shown.version }
  const next = versions.filter(({ version }) => version > shown.version).at(-1)
  return next ? { from: shown.version, to: next.version } : null
}

export function SkillView({ client, textId, stamp, version, file, line, pathOf, heading, onChanged, onGone }: SkillViewProps) {
  const { t } = useTranslation()
  const { orgId, slug } = useCurrentOrg()
  const read = useCallback((signal: AbortSignal) => client.call('studio.skills.get', { params: { orgId, textId }, query: { ...(version !== null && { version }) } }, { signal }), [client, orgId, textId, version, stamp]) // eslint-disable-line react-hooks/exhaustive-deps -- the list says that something is different
  const { value, error, reading, again } = useRead(read)
  /** While it is read again, what was there stays. */
  const known = useRef<StudioSkill | null>(null)
  if (value) known.current = value
  const [dialog, setDialog] = useState<'share' | 'delete' | null>(null)
  const [said, setSaid] = useState<string | null>(null)
  const press = usePress(skillProblem)
  const id = useId()
  const now = value ?? (error === null ? known.current : null)
  /** `next`: what came back from the step, so that nothing old stands beside what the page says until it has read again. */
  const renew = (words: string | null = null, next: StudioSkill | null = null) => {
    if (next) known.current = next
    setSaid(words)
    again()
    onChanged()
  }
  if (!now) {
    const problem = error === null ? null : skillProblem(t, error)
    return <section className={CARD} aria-label={t('studio.skills.title')} data-studio-skill={textId}>{error === null ? <Reading text={t('studio.skills.loadingOne')} /> : problem!.isRefusal ? <Refused error={error} /> : <Problem error={error} reading={reading} onRetry={again} />}</section>
  }
  const { skill, shown, mayChange } = now
  const pair = comparedWith(now)
  return (
    <div className="flex min-w-0 flex-col gap-4" data-studio-skill={textId} data-ready={value ? '' : undefined}>
      <section aria-labelledby={id} className={CARD}>
        <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-2">
          <h2 id={id} ref={heading} tabIndex={-1} dir="auto" className={`${SECTION_TITLE} min-w-0 flex-1 basis-48`}>{written(shown.title)}</h2>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <VersionBadge of={shown} newest={skill.version} />
            {pair && <ShellLink href={studioSkillPath(slug, textId, { from: String(pair.from), to: String(pair.to) }, '/compare')} className={LINK_BUTTON} data-skill-compare="">{t('studio.skills.compare.button')}</ShellLink>}
            {mayChange && <SecondaryButton onClick={() => setDialog('share')} data-skill-share="">{t('studio.skills.share.button')}</SecondaryButton>}
            {mayChange && <ShellLink href={studioSkillPath(slug, textId, { from: shown.version === now.versions[0]!.version ? null : String(shown.version) }, '/change')} className={LINK_BUTTON} data-skill-change="">{t('studio.skills.form.change')}</ShellLink>}
          </div>
        </div>
        <p className="text-label-sm text-secondary wrap-anywhere" data-skill-about="">
          {t('studio.skills.about', { name: skill.name, owner: ownerName(t, skill.owner) })}{' '}
          {skill.audience === 'everybody' ? (skill.unit ? t('studio.skills.share.everybodyInHas', { unit: written(skill.unit.name) }) : t('studio.skills.share.everybodyHas')) : t('studio.skills.share.someHave', { count: now.shares.length, number: formatNumber(now.shares.length) })}
          {skill.proposed && <span data-skill-proposed={skill.proposed}>{' '}{t(skill.proposed === 'always' ? 'studio.skills.proposed.always' : 'studio.skills.proposed.whenNeeded')}</span>}
        </p>
        <Belongs client={client} what="skill" id={textId} name={skill.title} unit={skill.unit} mayPlace={mayChange} onPlaced={() => renew()} />
        {skill.version !== null && shown.version !== skill.version && <p className="text-label-sm" data-skill-other-version="">{t(shown.state === 'waits' ? 'studio.skills.version.projectsHave' : 'studio.skills.version.notNewest', { version: formatNumber(skill.version) })}</p>}
        <SaidHere isResult>{said !== null && <p className="text-label-sm font-medium" data-skill-said="">{said}</p>}</SaidHere>
        <Files client={client} now={now} file={file} line={line} pathOf={(place) => pathOf({ version, ...place })} />
      </section>
      <LookedAt
        key={shown.version} client={client} of={now} pathOf={(at, where) => pathOf({ version, file: at === SKILL_TEXT ? null : at, line: where ?? null })}
        onChanged={(next) => renew(next === null ? null : next.shown.state === 'open' ? t('studio.skills.decide.approved', { version: formatNumber(next.shown.version) }) : t('studio.skills.decide.refused', { version: formatNumber(next.shown.version) }), next)}
      >{shown.state === 'waits' && shown.source.kind === 'git' && <CameWith client={client} textId={textId} version={shown.version} />}</LookedAt>
      {skill.follows && <Source client={client} of={now} follows={skill.follows} onChanged={renew} />}
      {skill.ready && <OfReady copy={skill.ready} textId={textId} mayChange={mayChange} />}
      <Uses client={client} now={now} mayTake={mayChange} onTaken={renew} />
      <Versions now={now} pathOf={pathOf} />
      {mayChange && <DangerButton onClick={() => setDialog('delete')} className="self-start" data-skill-delete="">{t('studio.skills.remove.open')}</DangerButton>}
      {dialog === 'share' && <ShareDialog client={client} of={now} onClose={() => setDialog(null)} onShared={() => { setDialog(null); renew(t('studio.skills.share.done')) }} />}
      {dialog === 'delete' && (
        <ConfirmDialog
          name="studio-delete-skill" title={t('studio.texts.removeTitle', { name: written(skill.title) })} description={<WhoKeeps text={now} />}
          confirmLabel={t('studio.skills.remove.button')} busyLabel={t('studio.texts.removing')} danger describe={(caught) => skillProblem(t, caught)} onClose={() => setDialog(null)}
          onConfirm={() => press().watch((async () => {
            await untilGone(client.call('studio.texts.delete', { params: { orgId, textId } }))
            setDialog(null)
            onGone()
          })())}
        />
      )}
    </div>
  )
}

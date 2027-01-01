/**
 * The shared texts for one project (#1771): takes one over, or its newer version, and says which agents read it. Where the project has words
 * of its own in the same place, the person decides, and nothing is lost before that.
 */
import { startOf as textStart } from '@nexgile/agent-spec/cut'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { PackageFiles } from '@nexgile/agent-spec/files'
import { written } from '@nexgile/agent-spec/signs'
import { CALLS_FOR_SKILLS } from '@nexgile/agent-spec/skills'
import { STUDIO_PROJECT_LIMITS, type StudioProject, type StudioProjectText, type StudioTextTake } from '@nexgile/platform-client'
import { formatList, formatNumber } from '../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { reasonOf } from '../../shell/errors'
import { LoadingRows } from '../../shell/LoadingState'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { ShellLink } from '../../shell/ShellLink'
import { placesOf } from '../changes/both'
import { BothChanged, type BothSides } from '../changes/BothChanged'
import { LINK, Problem, SaidHere } from '../changes/parts'
import type { StudioClient } from '../home-store'
import { useOnce } from '../once'
import { studioReadySkillsPath } from '../paths'
import { FIELD, useStep } from '../release/parts'
import { isUnanswered } from '../studio-errors'
import { useKept } from '../tests/use-kept'
import { useLibraryWords } from './library-words'
import { Refused, VersionMark } from './parts'
import { useGap } from '../gaps'
import { readersOf } from './readers'
import { firstCalls, isTaken, newReaders, startOf, whatNext, type Reader, type Reading } from './taking'
import { textProblem } from './text-words'

export interface ProjectTextsProps {
  client: StudioClient
  project: StudioProject
  files: PackageFiles
  /** The project has a new version, or somebody else saved one. */
  onTaken(): Promise<void>
  onClose(): void
}

const SIDES: BothSides = [['theirs', 'studio.store.place.ours'], ['mine', 'studio.store.place.newer']]

function Row({ of: { text, has, isNameTaken }, orgSlug, onChoose }: { of: StudioProjectText; orgSlug: string; onChoose(): void }) {
  const { t } = useTranslation()
  const library = useLibraryWords(useCurrentOrg().orgId)
  const isOld = has !== null && has.version < text.version
  return (
    <li className="flex min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-2 py-3" data-project-text={text.name} data-text-has={has?.version}>
      <div className="flex min-w-0 flex-1 basis-72 flex-col items-start gap-1">
        <ShellLink href={library.pathOf(orgSlug, text.id)} dir="auto" className={`${LINK} inline-flex min-h-6 items-center wrap-anywhere`}>{written(text.title)}</ShellLink>
        <p dir="auto" className="line-clamp-2 text-label-sm text-secondary wrap-anywhere">{written(text.description)}</p>
        {!has && text.proposed && <p className="text-label-sm text-secondary" data-text-proposed="">{t('studio.texts.proposed.here')}</p>}
        {has ? <VersionMark has={has} newest={text.version} /> : isNameTaken && <p className="text-label-sm">{t('studio.texts.choose.nameTaken', { name: text.name })}</p>}
      </div>
      <SecondaryButton onClick={onChoose} aria-label={t(isOld ? 'studio.texts.choose.newerOf' : has ? 'studio.texts.choose.agentsOf' : 'studio.texts.choose.of', { name: written(text.title), version: text.version })} data-text-choose={text.name}>
        {isOld ? t('studio.texts.choose.newer', { version: text.version }) : has ? t('studio.texts.choose.agents') : t('studio.texts.choose.button')}
      </SecondaryButton>
    </li>
  )
}

/** With the library, each agent reads it always, when it needs it, or not at all. */
export function Readers({ readers, reading, onChange, busy, hasAlways, hasFiles = false }: { readers: readonly Reader[]; reading: Reading; onChange(next: Reading): void; busy: boolean; hasAlways: boolean; /** The text has files beside it. */ hasFiles?: boolean }) {
  const { t } = useTranslation()
  const first = firstCalls(readers, reading, hasFiles)
  const library = useLibraryWords(useCurrentOrg().orgId)
  if (readers.length === 0) return <p className="text-label-sm">{t(library.noAgents)}</p>
  return (
    <fieldset className="flex min-w-0 flex-col gap-1" disabled={busy}>
      <legend className="mb-1 text-label-sm font-medium">{t('studio.texts.choose.who')}</legend>
      {hasAlways && <p className="text-label-sm text-secondary">{t('studio.texts.choose.ways')}</p>}
      {readers.map(({ id, title, reads }) => (hasAlways ? (
        <label key={id} className="flex min-h-8 min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 text-label-sm">
          <span dir="auto" className="min-w-0 flex-1 basis-40 wrap-anywhere">{written(title)}</span>
          <select
            value={reading.get(id) ?? reads ?? ''} disabled={reads === 'always'} className={`${FIELD} h-8 min-w-0 flex-1 basis-40 py-0 text-label-sm`} data-text-reader={id}
            onChange={({ target: { value } }) => { const next = new Map(reading); if (value === '' || value === reads) next.delete(id); else next.set(id, value as 'always' | 'when_needed'); onChange(next) }}
          >
            {reads === null && <option value="">{t('studio.texts.choose.notAtAll')}</option>}
            {reads !== 'always' && <option value="when_needed">{t('studio.edit.texts.whenNeeded')}</option>}
            <option value="always">{t('studio.texts.choose.always')}</option>
          </select>
        </label>
      ) : (
        <label key={id} className="flex min-h-7 min-w-0 items-center gap-2 text-label-sm">
          <input
            type="checkbox" checked={reads !== null || reading.has(id)} disabled={reads !== null} className="size-4 shrink-0 accent-[var(--accent-solid)]" data-text-reader={id}
            onChange={({ target }) => { const next = new Map(reading); if (target.checked) next.set(id, 'when_needed'); else next.delete(id); onChange(next) }}
          />
          <span dir="auto" className="min-w-0 wrap-anywhere">{written(title)}</span>
          {reads && <span className="shrink-0 text-secondary">{t('studio.texts.choose.reads')}</span>}
        </label>
      )))}
      {readers.length > 0 && !readers.some(({ id, reads }) => reads || reading.has(id)) && <p className="text-label-sm text-secondary" data-text-unread="">{t(library.nobody)}</p>}
      {first.length > 0 && <p className="text-label-sm text-secondary wrap-anywhere" data-text-first-calls={first.length}>{t('studio.texts.choose.firstCalls', { names: formatList(first.map(({ title }) => written(title))), number: formatNumber(CALLS_FOR_SKILLS) })}</p>}
    </fieldset>
  )
}

type Conflicts = NonNullable<StudioTextTake['conflicts']>

function Taking({ client, project, files, version, of, onTaken, onStale, onBack }: Omit<ProjectTextsProps, 'onClose' | 'onTaken'> & { version: number; of: StudioProjectText; onTaken(said: string): Promise<void>; onStale(): Promise<void>; onBack(): void }) {
  const { t } = useTranslation()
  const { orgId } = useCurrentOrg()
  const library = useLibraryWords(orgId)
  const { text, has, isNameTaken } = of
  const readers = useMemo(() => readersOf(files, text.name), [files, text.name])
  const hasAlways = useGap('lib', orgId)
  const [reading, setReading] = useState<Reading>(() => startOf(readers, has !== null, hasAlways ? text.proposed : null))
  const once = useOnce()
  const { busy, error, run } = useStep(undefined, textProblem)
  const { agents, always } = newReaders(readers, reading)
  const next = whatNext(of, agents.length + always.length, reasonOf(error))
  const tellTaken = () => onTaken(t('studio.texts.choose.done', { name: written(text.title), version: text.version }))
  // The answer got lost, and the project has the text: the page goes on as with an answer
  const [sent, setSent] = useState<Conflicts | null>(null)
  const isThere = sent !== null && isUnanswered(error) && isTaken(of, agents.length + always.length, sent)
  const telling = useRef(tellTaken)
  useEffect(() => { telling.current = tellTaken })
  useEffect(() => { if (isThere) void telling.current() }, [isThere])
  const take = (conflicts: Conflicts) => () => void run('take', async () => {
    setSent(conflicts)
    const message = textStart(t(has && has.version === text.version && conflicts !== 'replace' ? library.messageAgents : library.message, { name: text.title, version: text.version }), STUDIO_PROJECT_LIMITS.message)
    const body: StudioTextTake = { textId: text.id, version: text.version, base: version, agents, ...(always.length > 0 && { always }), conflicts, message }
    try {
      await once(body, (idempotencyKey) => client.call('studio.texts.take', { params: { orgId, projectId: project.id }, body }, { idempotencyKey }))
    } catch (caught) {
      // Shows what is true now, beside why nothing was taken or that no answer came
      if (isUnanswered(caught) || ['newer_version', 'newer_text'].includes(reasonOf(caught) ?? '')) await onStale()
      throw caught
    }
    await tellTaken()
  })
  // The button that the person came with is gone
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => heading.current?.focus(), [])
  return (
    <div className="flex min-w-0 flex-col gap-4" data-text-taking={text.name}>
      <div className="flex min-w-0 flex-col items-start gap-1">
        <h3 ref={heading} tabIndex={-1} dir="auto" className="text-label font-semibold outline-none wrap-anywhere">{written(text.title)}</h3>
        <p dir="auto" className="text-label-sm text-secondary wrap-anywhere">{written(text.description)}</p>
        {has && <VersionMark has={has} newest={text.version} />}
        {has && has.version < text.version && text.note && <p dir="auto" className="text-label-sm wrap-anywhere"><span className="font-medium">{t('studio.texts.choose.whatIsNew')}</span> {written(text.note)}</p>}
      </div>
      <Readers readers={readers} reading={reading} onChange={setReading} busy={busy !== null} hasAlways={hasAlways} />
      {next.question === null && <Refused error={error} />}
      {/* A question, and no mistake */}
      {next.question && (
        <Notice tone="info">
          <p data-text-question={next.question}>{t(next.question === 'both' ? 'studio.texts.question.both' : library[next.question], { name: text.name })}</p>
          {next.question === 'both' && <ul role="list" className="mt-2 flex min-w-0 flex-col gap-3" data-text-both="">{placesOf(error)?.conflicts.map((one, index) => <BothChanged key={index} conflict={one} sides={SIDES} />)}</ul>}
          <div className="mt-3 flex flex-wrap gap-2">
            {next.question === 'both' && <SecondaryButton onClick={take('keep')} disabled={busy !== null} data-text-take="keep">{t('studio.texts.choose.keep')}</SecondaryButton>}
            <SecondaryButton onClick={take('replace')} disabled={busy !== null} data-text-take="replace">{t(isNameTaken ? library.replaceSkill : library.replace)}</SecondaryButton>
          </div>
        </Notice>
      )}
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {next.button && <PrimaryButton onClick={take('ask')} disabled={busy !== null || !next.can} data-text-take="ask">{t(next.button, { version: text.version })}</PrimaryButton>}
        <SecondaryButton onClick={onBack} disabled={busy !== null} data-text-back="">{t('studio.texts.choose.back')}</SecondaryButton>
      </div>
    </div>
  )
}

export function ProjectTextsDialog({ client, project, files, onTaken, onClose }: ProjectTextsProps) {
  const { t } = useTranslation()
  const { orgId, slug } = useCurrentOrg()
  const library = useLibraryWords(orgId)
  const hasLibrary = useGap('lib', orgId)
  const read = useCallback((signal: AbortSignal) => client.call('studio.texts.ofProject', { params: { orgId, projectId: project.id } }, { signal }), [client, orgId, project.id])
  // what somebody chooses stays while it is read again, and so does why a press did nothing
  const { value, error, again } = useKept(read)
  const [chosen, setChosen] = useState<string | null>(null)
  const [said, setSaid] = useState<string | null>(null)
  const list = useRef<HTMLDivElement>(null)
  const one = value?.texts.find(({ text }) => text.id === chosen)
  const back = () => {
    setChosen(null)
    list.current?.focus()
  }
  const renew = async () => {
    await onTaken()
    again()
  }
  return (
    <SettingsDialog
      name="studio-project-texts" title={t(library.title)} wide="lg" scrollBody onClose={onClose}
      actions={<SecondaryButton onClick={onClose}>{t('common.close')}</SecondaryButton>}
    >
      <div ref={list} tabIndex={-1} className="flex min-w-0 flex-col gap-3 outline-none">
        {!one && <p className="text-label-sm text-secondary">{t(library.about)}</p>}
        <SaidHere isResult>{said && <p className="text-label-sm font-medium" data-text-said="">{said}</p>}</SaidHere>
        {error !== null && <Problem error={error} onRetry={again} />}
        {!value && error === null && <LoadingRows label={t(library.loading)} />}
        {!one && hasLibrary && <p className="text-label-sm">{t('studio.skills.ready.fromProject')} <ShellLink href={studioReadySkillsPath(slug, { project: project.id })} className={LINK} data-texts-ready="">{t('studio.skills.ready.fromProjectLink')}</ShellLink></p>}
        {value?.texts.length === 0 && <p className="text-label-sm" data-texts-none="">{t(library.none)} <ShellLink href={library.listOf(slug)} className={LINK}>{t('studio.texts.choose.write')}</ShellLink></p>}
        {value && one && (
          <Taking
            key={one.text.id} client={client} project={project} files={files} version={value.version} of={one} onStale={renew} onBack={back}
            onTaken={async (words) => { await renew(); setSaid(words); back() }}
          />
        )}
        {value && !one && value.texts.length > 0 && (
          <ul role="list" className="flex min-w-0 flex-col divide-y divide-border" data-project-texts={value.texts.length}>
            {value.texts.map((of) => <Row key={of.text.id} of={of} orgSlug={slug} onChoose={() => { setSaid(null); setChosen(of.text.id) }} />)}
          </ul>
        )}
      </div>
    </SettingsDialog>
  )
}

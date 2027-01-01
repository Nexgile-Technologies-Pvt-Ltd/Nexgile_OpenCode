/**
 * Skills from an address, `/o/:orgSlug/studio/skills/address` (BLD-7, docs/agents/skills.md#from-an-address): a person pastes the link to a repository of
 * somebody else, sees each skill that stands there, and takes several in with one press. They wait for a second person. Below stands what is newer where
 * the skills of the library come from, and which addresses the organisation allows.
 */
import { startOfMaybe } from '@nexgile/agent-spec/cut'
import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, CircleCheck } from 'lucide-react'
import { written } from '@nexgile/agent-spec/signs'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { memberAllows, STUDIO_PROJECT_LIMITS, STUDIO_SKILL_SOURCE_LIMITS, type StudioSkillFound, type StudioSkillsFound, type StudioSkillsTaken } from '@nexgile/platform-client'
import { formatDate, formatNumber } from '../../../format'
import { PAGE_DESCRIPTION, PAGE_TITLE, PROJECT_BACK } from '../../../pages/page-headings'
import { Notice, PRIMARY_BUTTON_CLASS, PrimaryButton, SecondaryButton, TextField } from '../../../pages/page-parts'
import { detailString } from '../../../shell/errors'
import { useCurrentOrg } from '../../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../../shell/page-heading'
import { platform } from '../../../shell/platform'
import { navigateShell, useShellSearch } from '../../../shell/router'
import { ShellLink } from '../../../shell/ShellLink'
import { useShellTitle } from '../../../shell/titles'
import { LINK, Problem, Reading } from '../../changes/parts'
import { useRead } from '../../changes/use-read'
import type { StudioClient } from '../../home-store'
import { CARD, SECTION_TITLE, STUDIO_PAGE } from '../../layout'
import { useOnce } from '../../once'
import { studioPath, studioSkillPath, studioSkillsAddressPath } from '../../paths'
import { LABEL, useStep } from '../../release/parts'
import { UnitField } from '../../units/Belongs'
import type { UnitId } from '../../units/unit-words'
import { keepUnsent, unsentOf } from '../../unsent'
import { useWhileOn } from '../../while-on'
import { FoundLines } from '../LookedAt'
import { Mistakes, Refused } from '../parts'
import { noteWords, skillProblem } from '../skill-words'
import { canComeIn, choiceFault, isThere, type Choice } from '../taking-in'
import { AddressRule } from './AddressRule'
import { choicesAgain, chosenOf, faultyOf, hasNew, isKeptChoices, takeOf, type Choices } from './choosing'
import { refWords, shortCommit } from './from-words'
import { LookTable, type LookRow } from './LookTable'
import { NewerSkills } from './NewerSkills'
import { SkillTabs } from './SkillTabs'

/** Without a colour alone: the words say it too. */
const OUT = `${LINK} underline underline-offset-2`
const FAULTS = { title: 'studio.skills.form.titleMissing', name: 'studio.skills.takeIn.nameWrong', sameName: 'studio.skills.takeIn.nameSame' } as const

function LastChange({ of }: { of: StudioSkillFound['changed'] }) {
  const { t } = useTranslation()
  if (of === null) return <span className="text-secondary"><span aria-hidden="true">—</span><span className="sr-only">{t('studio.skills.from.changedUnknown')}</span></span>
  const date = formatDate(of.at)
  return <span><span className="text-secondary sm:hidden">{t('studio.skills.from.column.changed')}: </span>{of.isOlder ? t('studio.skills.from.changedBefore', { date }) : date}</span>
}

/** What is in one of them, and as what it comes in. */
function Details({ skill, choice, onChoose, isAsked, disabled }: { skill: StudioSkillFound; choice: Choice; onChoose(next: Choice): void; isAsked: boolean; disabled: boolean }) {
  const { t } = useTranslation()
  const id = useId()
  const { name, folder, description, list, sizeBytes, notes, notices, mistakes, has } = skill
  const fault = isAsked && choice.isChosen ? choiceFault(choice, skill) : null
  if (!canComeIn(skill)) {
    return (
      <>
        <p className="text-label-sm font-medium text-destructive">{t('studio.skills.takeIn.cannot', { count: mistakes.length, number: formatNumber(mistakes.length) })}</p>
        <Mistakes of={mistakes} />
      </>
    )
  }
  return (
    <>
      <p dir="auto" className="text-label wrap-anywhere">{written(description)}</p>
      {folder !== '' && <p dir="ltr" className="font-mono text-label-sm text-secondary wrap-anywhere">{written(folder)}</p>}
      <FoundLines list={list} sizeBytes={sizeBytes} notices={notices} />
      {notes.length > 0 && (
        <details className="min-w-0 text-label-sm" open={notes.length <= 3}>
          <summary className="w-fit cursor-pointer rounded-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-accent">{t('studio.skills.takeIn.notes', { count: notes.length, number: formatNumber(notes.length) })}</summary>
          <ul role="list" className="mt-1 flex max-h-40 min-w-0 flex-col gap-0.5 overflow-y-auto ps-4">{notes.map((note, at) => <li key={at} dir="auto" className="wrap-anywhere">{noteWords(t, note)}</li>)}</ul>
        </details>
      )}
      {isThere(skill) && <p className="text-label-sm font-medium" data-look-same="">{t('studio.skills.from.same')}</p>}
      {has && !isThere(skill) && (
        <fieldset className="flex min-w-0 flex-col gap-1" disabled={disabled}>
          <legend className="mb-1 text-label-sm font-medium">{t('studio.skills.takeIn.has', { name })}</legend>
          {(['version', 'own'] as const).map((as) => (
            <label key={as} className="flex min-h-7 min-w-0 items-center gap-2 text-label-sm">
              <input type="radio" name={`${id}-as`} checked={choice.as === as} onChange={() => onChoose({ ...choice, as })} className="size-4 shrink-0" data-look-as={as} />
              <span dir="auto" className="min-w-0 wrap-anywhere">{as === 'version' ? t('studio.skills.takeIn.asVersion', { title: written(has.title), version: formatNumber(has.newest + 1) }) : t('studio.skills.takeIn.asOwn')}</span>
            </label>
          ))}
        </fieldset>
      )}
      {choice.as === 'own' && (
        <div role="group" aria-label={written(name)} className="grid min-w-0 gap-3 sm:grid-cols-2">
          <TextField id={`${id}-title`} label={t('studio.texts.form.title')} value={choice.title} maxLength={STUDIO_PROJECT_LIMITS.title} dir="auto" autoComplete="off" disabled={disabled} error={fault === 'title' ? t(FAULTS.title) : null} onChange={({ target }) => onChoose({ ...choice, title: target.value })} data-look-title="" />
          <TextField id={`${id}-name`} label={t('studio.skills.takeIn.name')} value={choice.name} maxLength={64} dir="ltr" autoComplete="off" spellCheck={false} disabled={disabled} className="min-w-0 font-mono" error={fault === 'name' || fault === 'sameName' ? t(FAULTS[fault]) : null} onChange={({ target }) => onChoose({ ...choice, name: target.value })} data-look-name="" />
        </div>
      )}
    </>
  )
}

interface Seen {
  /** What was looked at, whatever stands in the field by now. */
  address: string
  found: StudioSkillsFound
}

/** Where the skills stand, and what a person has to know of the place itself. */
function Place({ of: { found } }: { of: Seen }) {
  const { t } = useTranslation()
  const { repository, ref, folder, skills, isMore } = found
  const isApart = skills.some(({ notices }) => notices.some(({ code }) => code === 'commit_elsewhere'))
  const values = { count: skills.length, number: formatNumber(skills.length), repository: written(repository.name), ref: refWords(t, ref), folder: written(folder) }
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <p className="text-label font-medium wrap-anywhere" data-look-place={skills.length}>
        {t(folder === '' ? 'studio.skills.from.found' : 'studio.skills.from.foundIn', values)}{repository.url !== null && <> <a href={repository.url} target="_blank" rel="noreferrer noopener" className={OUT}>{t('studio.skills.from.source.toPage')}<span className="sr-only"> {t('studio.skills.source.newTab')}</span></a></>}
      </p>
      {repository.before !== null && <Notice tone="info">{t('studio.skills.from.renamed', { name: written(repository.name) })}</Notice>}
      {repository.id !== null && <p className="text-label-sm text-secondary" data-look-connected="">{t('studio.skills.from.isConnected')}</p>}
      {repository.id === null && repository.host === 'azure_devops' && <p className="text-label-sm text-secondary" data-look-not-tried="">{t('studio.skills.from.notTried')}</p>}
      {isApart && <Notice>{t('studio.skills.from.elsewhere')}</Notice>}
      {isMore && <p className="text-label-sm text-secondary" data-look-more="">{t('studio.skills.from.more', { count: skills.length, number: formatNumber(skills.length) })}</p>}
    </div>
  )
}

/** What came in, and the way to where somebody decides about it. */
function Taken({ of, onAnother }: { of: StudioSkillsTaken['skills']; onAnother(): void }) {
  const { t } = useTranslation()
  const { slug } = useCurrentOrg()
  const said = useRef<HTMLParagraphElement>(null)
  // the button that was pressed is gone: the focus comes to what became of it
  useEffect(() => { if (isFocusLost()) said.current?.focus() }, [])
  const fresh = of.filter(({ wasThere }) => !wasThere)
  return (
    <div className="flex min-w-0 flex-col gap-3" data-look-taken={fresh.length}>
      <p ref={said} tabIndex={-1} className="flex items-start gap-2 text-label font-medium outline-none"><CircleCheck aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-success" />{fresh.length === 0 ? t('studio.skills.from.doneNone') : t('studio.skills.from.done', { count: fresh.length, number: formatNumber(fresh.length) })}</p>
      <ul role="list" className="flex max-h-80 min-w-0 flex-col gap-1 overflow-y-auto">
        {of.map(({ id, name, version, wasThere }) => (
          <li key={id} className="min-w-0 text-label-sm wrap-anywhere"><ShellLink href={studioSkillPath(slug, id)} className={`${LINK} inline-flex min-h-6 items-center`} data-taken-skill={name}><bdi>{written(name)}</bdi></ShellLink> <span className="text-secondary">{t(wasThere ? 'studio.skills.from.doneThere' : 'studio.skills.from.doneNew', { version: formatNumber(version) })}</span></li>
        ))}
      </ul>
      <div className="flex min-w-0 flex-wrap items-center gap-3">
        {fresh.length > 0 && <ShellLink href={studioSkillPath(slug, fresh[0]!.id, {}, '/together')} className={`${PRIMARY_BUTTON_CLASS} inline-flex items-center`} data-taken-together="">{t(fresh.length === 1 ? 'studio.skills.from.toOne' : 'studio.skills.from.toTogether')}</ShellLink>}
        <SecondaryButton onClick={onAnother} data-look-another="">{t('studio.skills.from.another')}</SecondaryButton>
      </div>
    </div>
  )
}

function FromAddress({ client, onTaken }: { client: StudioClient; onTaken(): void }) {
  const { t } = useTranslation()
  const { orgId, slug } = useCurrentOrg()
  const id = useId()
  const search = useShellSearch()
  // the address of the page keeps the link: a reload, or a sign-in in between, brings it back
  const [address, setAddress] = useState(() => startOfMaybe(new URLSearchParams(search).get('address'), STUDIO_SKILL_SOURCE_LIMITS.address) ?? '')
  const [isMissing, setMissing] = useState(false)
  const [seen, setSeen] = useState<Seen | null>(null)
  const [choices, setChoices] = useState<Choices>(new Map())
  const [unitId, setUnitId] = useState<UnitId | undefined>(undefined)
  const [isAsked, setAsked] = useState(false)
  const [taken, setTaken] = useState<StudioSkillsTaken['skills'] | null>(null)
  const field = useRef<HTMLInputElement>(null)
  const place = `skills.address.${orgId}`
  const once = useOnce()
  const look = useStep(undefined, skillProblem)
  const take = useStep(undefined, skillProblem)
  const [isLooking, isSending] = [look.busy !== null, take.busy !== null]
  const lookThere = (event: FormEvent) => {
    event.preventDefault()
    const said = address.trim()
    setMissing(said === '')
    if (said === '') return field.current?.focus()
    if (isLooking || isSending) return
    navigateShell(studioSkillsAddressPath(slug, { address: said }), { replace: true })
    setTaken(null)
    void look.run('look', async () => {
      const found = await client.call('studio.skills.look', { params: { orgId }, body: { address: said } })
      setSeen({ address: said, found })
      setChoices(choicesAgain(found, unsentOf(place, isKeptChoices)))
      setAsked(false)
    })
  }
  const skills = seen?.found.skills ?? []
  const chosen = chosenOf(skills, choices).length
  const faulty = isAsked ? faultyOf(skills, choices) : undefined
  const send = () => {
    setAsked(true)
    if (!seen || chosen === 0 || faultyOf(skills, choices)) return
    const body = takeOf(seen.address, seen.found, choices, unitId)
    void take.run('take', async () => {
      const { skills: came } = await once({ orgId, ...body }, (idempotencyKey) => client.call('studio.skills.take', { params: { orgId }, body }, { idempotencyKey }))
      keepUnsent(place, null)
      setTaken(came)
      setSeen(null)
      onTaken()
    })
  }
  /** They are there again after a reload and after a sign-in that ended, once the same address was looked at. */
  const change = (next: Choices) => {
    keepUnsent(place, { commit: seen!.found.commit, choices: [...next] })
    setChoices(next)
  }
  const choose = (folder: string, next: Choice) => change(new Map(choices).set(folder, next))
  /** The skill that a refusal speaks of. */
  const refusedFolder = take.error === null ? null : detailString(take.error, 'folder') ?? null
  const refused = skills.find(({ folder }) => folder === refusedFolder)
  const rows = skills.map((skill): LookRow => {
    const { folder, name, description, list, licence, notices, changed } = skill
    const choice = choices.get(folder)!
    return {
      key: folder, name, sentence: description, files: list.length, programs: list.filter(({ isProgram }) => isProgram).length, licence, notices, cannot: !canComeIn(skill), last: <LastChange of={changed} />,
      tick: canComeIn(skill) ? { isChosen: choice.isChosen, onChange: (isChosen) => choose(folder, { ...choice, isChosen }) } : null,
      details: <Details skill={skill} choice={choice} onChoose={(next) => choose(folder, next)} isAsked={isAsked} disabled={isSending} />,
    }
  })
  return (
    <>
      <form onSubmit={lookThere} noValidate className="flex min-w-0 flex-col gap-1">
        <label htmlFor={`${id}-address`} className={LABEL}>{t('studio.skills.from.address')}</label>
        <div className="flex min-w-0 items-start gap-2 max-sm:flex-col max-sm:items-stretch">
          <input
            ref={field} id={`${id}-address`} type="text" inputMode="url" value={address} maxLength={STUDIO_SKILL_SOURCE_LIMITS.address} disabled={isSending} dir="ltr" autoComplete="off" autoCapitalize="none" spellCheck={false}
            aria-invalid={isMissing || undefined} aria-describedby={`${id}-hint${isMissing ? ` ${id}-missing` : ''}`} onChange={({ target }) => { setAddress(target.value); setMissing(false) }}
            className="h-10 w-full min-w-0 flex-1 rounded-md border border-[color:var(--border-control)] bg-background px-3 font-mono text-label outline-none focus-visible:ring-2 focus-visible:ring-accent aria-[invalid]:border-destructive max-sm:h-11 max-sm:flex-none" data-address=""
          />
          <SecondaryButton type="submit" disabled={isLooking || isSending} aria-busy={isLooking} className="h-10 shrink-0 max-sm:h-11 max-sm:self-start" data-address-look="">{t('studio.skills.from.look')}</SecondaryButton>
        </div>
        <p id={`${id}-hint`} className="text-label-sm text-secondary wrap-anywhere">{t('studio.skills.from.hint')}</p>
        {isMissing && <p id={`${id}-missing`} className="text-label-sm text-destructive">{t('studio.skills.from.addressMissing')}</p>}
      </form>
      {isLooking && <Reading text={t('studio.skills.from.looking')} />}
      <Refused error={look.error} />
      {taken && <Taken of={taken} onAnother={() => { setTaken(null); setAddress(''); field.current?.focus() }} />}
      {seen && !isLooking && look.error === null && (
        <section aria-label={t('studio.skills.from.table')} className="flex min-w-0 flex-col gap-4" data-address-seen={seen.found.commit}>
          <Place of={seen} />
          <LookTable
            caption={t('studio.skills.from.table')} lastColumn={t('studio.skills.from.column.changed')} rows={rows} disabled={isSending} toOpen={faulty?.folder ?? refusedFolder}
            onAll={(isChosen) => change(new Map(skills.map((skill) => { const choice = choices.get(skill.folder)!; return [skill.folder, canComeIn(skill) ? { ...choice, isChosen } : choice] })))}
          />
          {hasNew(skills, choices) && <UnitField client={client} value={unitId} onChange={setUnitId} disabled={isSending} hint={t('studio.unit.place.text.skill')} />}
          {take.error !== null && <div className="flex min-w-0 flex-col gap-1" data-take-refused={refusedFolder ?? ''}>{refused && <p className="text-label-sm font-medium wrap-anywhere">{t('studio.skills.from.about.skill', { name: written(refused.name) })}</p>}<Refused error={take.error} /></div>}
          <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
            <PrimaryButton onClick={send} disabled={isSending || chosen === 0} aria-busy={isSending} data-address-take={chosen}>{t('studio.skills.from.send', { count: chosen, number: formatNumber(chosen) })}</PrimaryButton>
            <p className="text-label-sm text-secondary" data-address-commit="">
              {t('studio.skills.from.kept', { commit: shortCommit(seen.found.commit) })}{seen.found.url !== null && <> <a href={seen.found.url} target="_blank" rel="noreferrer noopener" className={OUT}>{t('studio.skills.from.openCommit')}<span className="sr-only"> {t('studio.skills.source.newTab')}</span></a></>}
            </p>
          </div>
          {chosen === 0 && skills.every(({ has }) => has?.same) && <p className="text-label-sm" data-look-all-there="">{t('studio.skills.from.allThere')}</p>}
          {isSending && <Reading text={t('studio.skills.from.sending')} />}
          <p className="text-label-sm text-secondary">{t('studio.skills.from.licence.about')}</p>
        </section>
      )}
    </>
  )
}

function OpenAddress({ client }: { client: StudioClient }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const { orgId, slug } = org
  const heading = usePageHeadingFocus()
  const id = useId()
  useShellTitle('studio.skills.from.title')
  const { value: list, error, reading, again } = useRead(useCallback((signal: AbortSignal) => client.call('studio.skills.list', { params: { orgId } }, { signal }), [client, orgId]))
  const off = useWhileOn(error, orgId)
  if (off) return off
  const mayWrite = memberAllows(org, 'studio.package.edit')
  return (
    <div className={STUDIO_PAGE} data-skills-address="" data-ready={list ? '' : undefined}>
      <header className="flex min-w-0 flex-col items-start gap-3">
        <ShellLink href={studioPath(slug)} className={`${PROJECT_BACK} min-h-6`}><ArrowLeft aria-hidden="true" className="size-4 text-accent rtl:rotate-180" />{t('studio.project.back')}</ShellLink>
        <div className="flex min-w-0 max-w-5xl flex-col gap-1">
          <h1 ref={heading} tabIndex={-1} className={PAGE_TITLE}>{t('studio.skills.title')}</h1>
          <p className={PAGE_DESCRIPTION}>{t('studio.skills.intro')}</p>
        </div>
      </header>
      <SkillTabs open="address" count={list?.skills.length ?? null} ready={list?.ready ?? null} />
      {error !== null && <Problem error={error} reading={reading} onRetry={again} />}
      <section aria-labelledby={id} className={CARD}>
        <h2 id={id} className={SECTION_TITLE}>{t('studio.skills.from.title')}</h2>
        <p className="max-w-3xl text-label-sm text-secondary">{t(mayWrite ? 'studio.skills.from.about' : 'studio.skills.from.noRight')}</p>
        {mayWrite && <FromAddress client={client} onTaken={again} />}
        {list && <NewerSkills skills={list.skills} mayWrite={mayWrite} />}
      </section>
      <AddressRule client={client} />
    </div>
  )
}

/** Another organisation starts anew: nothing of the one before shows. */
export default function AddressPage({ client = platform }: { client?: StudioClient }) {
  return <OpenAddress key={useCurrentOrg().orgId} client={client} />
}

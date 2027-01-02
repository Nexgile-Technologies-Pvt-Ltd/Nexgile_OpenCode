/** Writes a skill by hand (LIB-2): a new one, or the next version of one. What is written waits in the library until somebody else approves it. */
import { useCallback, useEffect, useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft } from 'lucide-react'
import { SKILL_TEXT } from '@nexgile/agent-spec/skills'
import { written } from '@nexgile/agent-spec/signs'
import { memberAllows, STUDIO_PROJECT_LIMITS, STUDIO_TEXT_LIMITS, type StudioSkill } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { PAGE_DESCRIPTION, PAGE_TITLE, PROJECT_BACK } from '../../pages/page-headings'
import { Notice, PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { detailNumber, reasonOf } from '../../shell/errors'
import { LoadingRows } from '../../shell/LoadingState'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { platform } from '../../shell/platform'
import { navigateShell, useShellSearch } from '../../shell/router'
import { ShellLink } from '../../shell/ShellLink'
import { Problem, SaidHere } from '../changes/parts'
import { useRead } from '../changes/use-read'
import type { StudioClient } from '../home-store'
import { CARD, STUDIO_PAGE } from '../layout'
import { useOnce } from '../once'
import { studioSkillPath, studioSkillsPath } from '../paths'
import { nameOf } from '../project/name'
import { FIELD, LABEL, useStep, WordsField } from '../release/parts'
import { UnitField } from '../units/Belongs'
import type { UnitId } from '../units/unit-words'
import { keepUnsent, unsentOf } from '../unsent'
import { useWhileOn } from '../while-on'
import { FormFiles } from './FormFiles'
import { Refused } from './parts'
import { areSame, EMPTY, filesOf, givenBy, isKept, isSameWords, missingIn, pathFault, placeOf, textWith, wordsIn, type Fields, type FormFile } from './skill-form'
import { skillProblem } from './skill-words'
import { useEntryTitle } from '../project/title'

interface FormProps {
  client: StudioClient
  /** The version that is changed. Null: a new skill. */
  now: StudioSkill | null
}

/** The first number that somebody else's version has, while this one was written. */
type Behind = { version: number; name: string } | null

function Form({ client, now }: FormProps) {
  const { t } = useTranslation()
  const { orgId, slug } = useCurrentOrg()
  const id = useId()
  const skill = now?.skill ?? null
  const place = placeOf(skill?.id ?? null)
  const before = useMemo(() => (now ? filesOf(now) : []), [now])
  const start: Fields = useMemo(() => (now ? { title: now.shown.title, ...wordsIn(now.skill.name, now.shown.text), note: '' } : EMPTY), [now])
  const from = now?.shown.version ?? 0
  const [kept] = useState(() => {
    const found = unsentOf(place, isKept)
    // Words that somebody wrote on another version than this one are not put over it
    return found && Number(found.from) === from ? found : null
  })
  const [fields, setFields] = useState<Fields>(kept ? { title: kept.title, description: kept.description, body: kept.body, note: kept.note } : start)
  const [base, setBase] = useState(Number(kept?.base ?? now?.versions[0]!.version ?? 0))
  const [behind, setBehind] = useState<Behind>(null)
  const [files, setFiles] = useState<FormFile[]>(before)
  const [unitId, setUnitId] = useState<UnitId | undefined>(undefined)
  const [missing, setMissing] = useState<ReadonlyArray<ReturnType<typeof missingIn>[number]>>([])
  const [isAsked, setAsked] = useState(false)
  const [said, setSaid] = useState<string | null>(null)
  const once = useOnce()
  const { busy, error, run } = useStep(undefined, skillProblem)
  // The first field that is missing, in the order of the form
  useEffect(() => {
    if (missing.length > 0 || isAsked) document.getElementById(id)?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()
  }, [missing, isAsked, id])
  const change = (field: keyof Fields) => (text: string) => {
    const next = { ...fields, [field]: text }
    setFields(next)
    setMissing([])
    setSaid(null)
    keepUnsent(place, isSameWords(next, start) && next.note === '' ? null : { ...next, base: String(base), from: String(from) })
  }
  const changeFiles = (next: FormFile[]) => {
    setFiles(next)
    setAsked(false)
    setSaid(null)
  }
  const contentOf = useCallback(async (path: string) => (await client.call('studio.skills.file', { params: { orgId, textId: skill!.id, version: from }, query: { path } })).content, [client, orgId, skill, from])
  const isEqual = now !== null && isSameWords(fields, start) && areSame(files, before)
  const send = () => {
    const without = missingIn(fields)
    const isWrong = files.some((file) => pathFault(files, file) !== null)
    setMissing(without)
    setAsked(isWrong)
    if (without.length > 0 || isWrong) return
    if (isEqual) return setSaid(t('studio.texts.nothingNew'))
    void run('save', async ({ isThere }) => {
      const title = nameOf(fields.title).replaceAll(/\s+/g, ' ')
      const note = nameOf(fields.note).replaceAll(/\s+/g, ' ')
      const given = await givenBy(files, before, { was: now?.shown.text ?? null, now: textWith(skill?.name ?? 'skill', now?.shown.text ?? null, fields) }, contentOf)
      let next: StudioSkill
      if (!skill) {
        const body = { title, given, note, ...(unitId !== undefined && { unitId }) }
        next = await once(body, (idempotencyKey) => client.call('studio.skills.create', { params: { orgId }, body }, { idempotencyKey }))
      } else {
        const body = { base: behind?.version ?? base, from, title, given, note }
        try {
          next = await once(body, (idempotencyKey) => client.call('studio.skills.write', { params: { orgId, textId: skill.id }, body }, { idempotencyKey }))
        } catch (caught) {
          const newest = reasonOf(caught) === 'newer_version' ? detailNumber(caught, 'currentVersion') : undefined
          if (newest === undefined) throw caught
          // What was written stays, and the person looks at the other version before theirs is saved
          const other = await client.call('studio.skills.get', { params: { orgId, textId: skill.id }, query: {} })
          setBehind({ version: other.versions[0]!.version, name: other.versions[0]!.writtenBy?.name || t('studio.changes.maker.nobody') })
          setBase(newest)
          return
        }
      }
      keepUnsent(place, null)
      if (isThere()) navigateShell(studioSkillPath(slug, next.skill.id))
    })
  }
  const disabled = busy !== null
  const isMissing = (field: 'title' | 'description' | 'body') => missing.includes(field)
  const left = STUDIO_TEXT_LIMITS.text - fields.body.length
  const number = formatNumber((behind?.version ?? base) + 1)
  return (
    <form id={id} noValidate className="flex min-w-0 flex-col gap-5" onSubmit={(event) => { event.preventDefault(); if (!disabled) send() }} data-skill-form={skill?.id ?? 'new'}>
      <TextField id={`${id}-title`} label={t('studio.texts.form.title')} hint={t('studio.skills.form.titleHint')} value={fields.title} maxLength={STUDIO_PROJECT_LIMITS.title} dir="auto" autoComplete="off" disabled={disabled} error={isMissing('title') ? t('studio.skills.form.titleMissing') : null} onChange={({ target }) => change('title')(target.value)} />
      <WordsField name="skill-description" label={t('studio.texts.form.when')} hint={t('studio.texts.form.whenHint')} value={fields.description} maxLength={STUDIO_TEXT_LIMITS.description} isMissing={isMissing('description')} disabled={disabled} onChange={change('description')} />
      <div className="flex min-w-0 flex-col gap-1">
        <label htmlFor={`${id}-body`} className={LABEL}>{t('studio.texts.form.body')}</label>
        <p id={`${id}-body-hint`} className="text-label-sm text-secondary">{t('studio.skills.form.bodyHint')}</p>
        <textarea
          id={`${id}-body`} rows={14} dir="auto" value={fields.body} maxLength={STUDIO_TEXT_LIMITS.text} disabled={disabled} aria-required="true" aria-invalid={isMissing('body') || undefined} aria-describedby={`${id}-body-hint${isMissing('body') ? ` ${id}-body-missing` : ''}`}
          onChange={({ target }) => change('body')(target.value)} className={`${FIELD} w-full resize-y py-2 font-mono text-label-sm`} data-skill-body=""
        />
        {isMissing('body') && <p id={`${id}-body-missing`} className="text-label-sm text-destructive">{t('studio.texts.form.bodyMissing')}</p>}
        {left < STUDIO_TEXT_LIMITS.text / 10 && <p className="text-label-sm text-secondary">{t('studio.texts.form.left', { count: left, number: formatNumber(left) })}</p>}
      </div>
      <FormFiles files={files} onChange={changeFiles} contentOf={contentOf} isAsked={isAsked} disabled={disabled} />
      <TextField id={`${id}-note`} label={t(skill ? 'studio.texts.form.note' : 'studio.skills.form.note')} hint={t('studio.skills.form.noteHint')} value={fields.note} maxLength={STUDIO_PROJECT_LIMITS.message} dir="auto" autoComplete="off" disabled={disabled} onChange={({ target }) => change('note')(target.value)} />
      {!skill && <UnitField client={client} value={unitId} onChange={setUnitId} disabled={disabled} hint={t('studio.unit.place.text.skill')} />}
      {kept && <Notice tone="info"><p data-skill-kept="">{t('studio.skills.form.kept')}</p></Notice>}
      {behind && (
        <Notice tone="info">
          <p data-skill-behind={behind.version}>{t('studio.texts.behind', { version: formatNumber(behind.version), name: behind.name })} <a href={studioSkillPath(slug, skill!.id, { from: String(from), to: String(behind.version) }, '/compare')} target="_blank" rel="noreferrer noopener" className="font-medium text-accent underline underline-offset-2">{t('studio.skills.compare.button')}<span className="sr-only"> {t('studio.skills.source.newTab')}</span></a></p>
        </Notice>
      )}
      <Refused error={unitId !== undefined && reasonOf(error) === 'which_unit' ? null : error} />
      <div className="flex min-w-0 flex-wrap items-center gap-3">
        <PrimaryButton type="submit" disabled={disabled} aria-busy={disabled} data-skill-save="">{!skill ? t('studio.skills.form.make') : t(behind ? 'studio.texts.saveOver' : 'studio.texts.save', { version: number })}</PrimaryButton>
        {!isEqual && <SecondaryButton onClick={() => { setFields(start); setFiles(before); setAsked(false); setMissing([]); keepUnsent(place, null) }} disabled={disabled} data-skill-undo="">{t('studio.texts.undo')}</SecondaryButton>}
        <p className="min-w-0 text-label-sm text-secondary">{t('studio.skills.form.waits')}</p>
        <SaidHere isResult>{said !== null && <p className="text-label-sm" data-skill-said="">{said}</p>}</SaidHere>
      </div>
    </form>
  )
}

function OpenForm({ client, textId }: { client: StudioClient; textId: string | null }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const heading = usePageHeadingFocus()
  const asked = new URLSearchParams(useShellSearch()).get('from')
  const version = asked !== null && /^[1-9]\d{0,4}$/.test(asked) ? Number(asked) : null
  const read = useCallback((signal: AbortSignal) => client.call('studio.skills.get', { params: { orgId: org.orgId, textId: textId! }, query: { ...(version !== null && { version }) } }, { signal }), [client, org.orgId, textId, version])
  const { value, error, reading, again } = useRead(textId === null ? null : read)
  useEntryTitle(value?.skill.title, t(textId === null ? 'studio.skills.new' : 'studio.skills.form.change'))
  const off = useWhileOn(error, org.orgId)
  if (off) return off
  const mayWrite = textId === null ? memberAllows(org, 'studio.package.edit') : value?.mayChange !== false
  const problem = error === null ? null : skillProblem(t, error)
  return (
    <div className={STUDIO_PAGE} data-skill-form-page={textId ?? 'new'} data-ready={textId === null || value ? '' : undefined}>
      <header className="flex min-w-0 flex-col items-start gap-3">
        <ShellLink href={textId === null ? studioSkillsPath(org.slug) : studioSkillPath(org.slug, textId)} className={`${PROJECT_BACK} min-h-6`}><ArrowLeft aria-hidden="true" className="size-4 text-accent rtl:rotate-180" />{value ? written(value.skill.title) : t('studio.skills.title')}</ShellLink>
        <div className="flex min-w-0 max-w-5xl flex-col gap-1">
          <h1 ref={heading} tabIndex={-1} dir="auto" className={PAGE_TITLE}>{textId === null ? t('studio.skills.new') : value ? t('studio.skills.form.changeTitle', { name: written(value.skill.title) }) : t('studio.skills.title')}</h1>
          <p className={PAGE_DESCRIPTION}>{t('studio.skills.form.about', { file: SKILL_TEXT })}</p>
        </div>
      </header>
      {problem && (problem.isRefusal ? <Refused error={error} /> : <Problem error={error} reading={reading} onRetry={again} />)}
      {textId !== null && !value && error === null && <LoadingRows label={t('studio.skills.loadingOne')} />}
      {!mayWrite && <Notice tone="info">{t('studio.errors.notAllowed')}</Notice>}
      {mayWrite && (textId === null || value) && <section aria-label={t(textId === null ? 'studio.skills.new' : 'studio.skills.form.change')} className={`${CARD} max-w-5xl`}><Form key={value?.shown.version ?? 0} client={client} now={value} /></section>}
    </div>
  )
}

/** Another organisation, or another skill, starts anew. */
export default function SkillFormPage({ textId, client = platform }: { textId: string | null; client?: StudioClient }) {
  return <OpenForm key={`${useCurrentOrg().orgId} ${textId}`} textId={textId} client={client} />
}

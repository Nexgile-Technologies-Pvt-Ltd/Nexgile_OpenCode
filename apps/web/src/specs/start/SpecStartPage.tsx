/**
 * Where a spec begins, `/o/:orgSlug/specs/start` (docs/cloud/home.md): one question. The project is the one the person
 * worked in last, or a new one that only they see; a name, a type and a flow are nobody's first question. The words of the
 * first page (`home/draft.ts`) are in the box already.
 */
import { ArrowRight, Check, LoaderCircle } from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { takeDraft } from '../../home/draft'
import { StartLayout } from '../../home/StartLayout'
import { Notice } from '../../pages/page-parts'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { platform } from '../../shell/platform'
import { navigateShell } from '../../shell/router'
import { ShellLink, SpecsProblemNotice } from '../components/parts'
import { useSpecsProjects, type SpecsClient } from '../hooks/useSpecsProject'
import { SPEC_DESCRIPTION_MAX } from '../new-spec-form'
import { specPath, specsHomePath } from '../paths'
import { canCreateProject } from '../permissions'
import { PROJECT_NAME_MAX } from '../project-form'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { SpecStarter, startableProjects } from './start-spec'

const NEXT = [
  { name: 'specs.start.next.requirements', does: 'specs.start.next.requirementsDoes', person: 'specs.start.next.approves' },
  { name: 'specs.start.next.design', does: 'specs.start.next.designDoes', person: 'specs.start.next.approves' },
  { name: 'specs.start.next.tasks', does: 'specs.start.next.tasksDoes', person: 'specs.start.next.approves' },
  { name: 'specs.start.next.build', does: 'specs.start.next.buildDoes', person: 'specs.start.next.merges' },
] as const

/** The value of the choice that makes a new project. */
const NEW = ''

export default function SpecStartPage({ client = platform }: { client?: SpecsClient }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const id = useId()
  const heading = usePageHeadingFocus()
  const { snapshot } = useSpecsProjects(org.orgId, client)
  const projects = useMemo(() => startableProjects(snapshot.items), [snapshot.items])
  const mayCreate = canCreateProject(org.role)
  const starter = useMemo(() => new SpecStarter(client, org.orgId), [client, org.orgId])
  const [text, setText] = useState(() => takeDraft('specs', org.slug)?.text ?? '')
  // null: the person said nothing yet, and the project with the latest work is taken
  const [chosen, setChosen] = useState<string | null>(null)
  const [name, setName] = useState(org.personal ? '' : org.name)
  const [busy, setBusy] = useState(false)
  const [missing, setMissing] = useState<'text' | 'name' | null>(null)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const box = useRef<HTMLTextAreaElement>(null)
  const nameField = useRef<HTMLInputElement>(null)
  const here = useRef(true)
  useEffect(() => {
    here.current = true
    return () => void (here.current = false)
  }, [])

  const isRead = snapshot.status === 'ready' || snapshot.status === 'error'
  const selected = chosen ?? projects[0]?.id ?? NEW
  const project = projects.find(one => one.id === selected)
  const isNew = isRead && !project && mayCreate

  async function start(event?: FormEvent) {
    event?.preventDefault()
    if (busy || !isRead) return
    if (text.trim() === '') {
      setMissing('text')
      return box.current?.focus()
    }
    if (!project && name.trim() === '') {
      setMissing('name')
      return nameField.current?.focus()
    }
    setMissing(null)
    setProblem(null)
    setBusy(true)
    try {
      const started = await starter.start({ text, project: project ? { id: project.id, key: project.key } : { name: name.trim() } })
      if (here.current) navigateShell(specPath(org.slug, started.projectKey, started.spec.slug))
    } catch (error) {
      if (!here.current) return
      setProblem(specsProblem(error))
      setBusy(false)
    }
  }

  const aside = (
    <>
      <p>{t('specs.start.next.title')}</p>
      <ol className="start-steps">
        {NEXT.map(step => (
          <li key={step.name}>
            <div>
              <b>{t(step.name)}</b>
              <p>{t(step.does)}</p>
              <small><Check aria-hidden="true" className="size-4" />{t(step.person)}</small>
            </div>
          </li>
        ))}
      </ol>
    </>
  )
  if (isRead && !mayCreate && projects.length === 0) {
    return (
      <StartLayout product="specs" title={t('specs.start.title')} line={t('specs.start.line')} heading={heading} aside={aside}>
        <div className="mt-7 grid gap-4">
          <Notice tone="info">{t('specs.start.notAllowed')}</Notice>
          <ShellLink href={specsHomePath(org.slug)} className="w-fit text-label font-medium text-accent underline underline-offset-2">{t('specs.start.toProjects')}</ShellLink>
        </div>
      </StartLayout>
    )
  }
  return (
    <StartLayout product="specs" title={t('specs.start.title')} line={t('specs.start.line')} heading={heading} aside={aside}>
      <form className="start-box" onSubmit={event => void start(event)} aria-busy={busy} data-spec-start="">
        <textarea
          ref={box} value={text} maxLength={SPEC_DESCRIPTION_MAX} readOnly={busy} dir="auto" autoFocus
          aria-label={t('specs.start.title')} placeholder={t('specs.start.placeholder')} aria-invalid={missing === 'text' || undefined} aria-describedby={missing === 'text' ? `${id}-missing` : undefined}
          onChange={(event) => {
            setText(event.target.value)
            if (missing === 'text') setMissing(null)
          }}
        />
        <div className="start-foot">
          {missing === 'text' && <p id={`${id}-missing`} role="alert" className="text-label-sm text-destructive">{t('specs.start.textMissing')}</p>}
          <div className="grid gap-4 sm:grid-cols-2">
            {(projects.length > 0 || !isRead) && (
              <div className="start-field">
                <label htmlFor={`${id}-project`}>{t('specs.start.project')}</label>
                <select id={`${id}-project`} value={selected} disabled={busy || !isRead} onChange={event => setChosen(event.target.value)} data-spec-start-project="">
                  {!isRead && <option value={NEW}>{t('specs.start.projectsLoading')}</option>}
                  {projects.map(one => <option key={one.id} value={one.id}>{one.name}</option>)}
                  {isRead && mayCreate && <option value={NEW}>{t('specs.start.newProject')}</option>}
                </select>
              </div>
            )}
            {isNew && (
              <div className="start-field">
                <label htmlFor={`${id}-name`}>{t('specs.start.projectName')}</label>
                <input
                  ref={nameField} id={`${id}-name`} value={name} maxLength={PROJECT_NAME_MAX} disabled={busy} autoComplete="off" dir="auto"
                  aria-invalid={missing === 'name' || undefined} aria-describedby={`${id}-name-hint`}
                  onChange={(event) => {
                    setName(event.target.value)
                    if (missing === 'name') setMissing(null)
                  }}
                />
                <small id={`${id}-name-hint`} className={missing === 'name' ? 'text-destructive' : undefined}>{missing === 'name' ? t('specs.project.form.nameRequired') : t('specs.start.projectNameHint')}</small>
              </div>
            )}
          </div>
          <SpecsProblemNotice problem={problem} />
          <div className="start-go">
            <p>{project ? (project.visibility === 'private' ? t('specs.start.seenByMembers') : t('specs.start.seenByAll')) : t('specs.start.seenByYou')}</p>
            <button type="submit" className="start-button" disabled={busy || !isRead} data-spec-start-go="">
              {busy ? t('specs.start.starting') : t('specs.start.go')}
              {busy ? <LoaderCircle aria-hidden="true" className="size-4 motion-safe:animate-spin" /> : <ArrowRight aria-hidden="true" className="size-4 rtl:rotate-180" />}
            </button>
          </div>
        </div>
      </form>
    </StartLayout>
  )
}

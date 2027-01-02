/**
 * **Repository templates** on `/o/<slug>/settings/git` (SCP-9): what new repositories start from, who may use each, and
 * the rule for the names of new ones. Every member reads them; owners and admins (`git.installation.manage`) add,
 * change and remove them. After a save the host is asked, and the card says when the repository is no template there or
 * Nexgile cannot see it: it is kept all the same. A project's settings, Repositories, is where a repository is started
 * (`specs/new-repository/`).
 */
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CopyPlus, FolderGit2 } from 'lucide-react'
import type { RepositoryOwnerChoice, RepositoryTemplate, RepositoryTemplateList, RepositoryTemplateUsers, SavedRepositoryTemplate } from '@nexgile/platform-client'
import { REPOSITORY_NAME_LIMITS, REPOSITORY_TEMPLATE_LIMITS } from '@nexgile/platform-client'
import { useErrorSummary } from '../pages/error-summary'
import { Notice, PrimaryButton, SecondaryButton, TextField } from '../pages/page-parts'
import { useCurrentOrg } from '../shell/OrgRoute'
import { platform } from '../shell/platform'
import { exampleName } from '../specs/new-repository/model'
import { useOpened } from '../shell/opened'
import { ConfirmDialog } from './components/ConfirmDialog'
import { ProblemNotice } from './components/ProblemNotice'
import { SettingsCard } from './components/SettingsCard'
import { SettingsDialog } from './components/SettingsDialog'
import { ListEmpty } from './components/SettingsList'
import { SettingsLoading } from './components/SettingsLoading'
import { CHECK_KEYS, ruleFault, templateFaults, templatePathOf, templateProblem, type TemplateProblem } from './pages/repository-templates-model'
import type { SettingsProblem } from './settings-errors'

type Editing = { template: RepositoryTemplate | null } | null

export function RepositoryTemplatesPanel() {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const id = useId()
  const [list, setList] = useState<RepositoryTemplateList | null>(null)
  const [loadProblem, setLoadProblem] = useState<SettingsProblem | null>(null)
  const [round, setRound] = useState(0)
  const [editing, setEditing] = useState<Editing>(null)
  const [removing, setRemoving] = useState<RepositoryTemplate | null>(null)
  const [notice, setNotice] = useState<{ tone: 'info' | 'error'; text: string } | null>(null)
  /** Takes the focus after a removal: the button that had it is gone with its row. */
  const said = useRef<HTMLDivElement>(null)
  const [toNotice, setToNotice] = useState(false)
  useEffect(() => {
    if (!toNotice || removing) return
    said.current?.focus()
    setToNotice(false)
  }, [toNotice, removing])

  useEffect(() => {
    let live = true
    setLoadProblem(null)
    platform.call('specs.repositoryTemplates.list', { params: { orgId: org.orgId } }).then(
      (answer) => { if (live) setList(answer) },
      (error: unknown) => { if (live) setLoadProblem(templateProblem(error)) },
    )
    return () => {
      live = false
    }
  }, [org.orgId, round])

  if (loadProblem) {
    return (
      <div className="flex flex-col items-start gap-2">
        <ProblemNotice problem={loadProblem} inline />
        <SecondaryButton onClick={() => setRound(n => n + 1)}>{t('cloud.common.retry')}</SecondaryButton>
      </div>
    )
  }
  if (!list) return <SettingsLoading />
  // no connection to start from: the page says how to make one
  if (list.items.length === 0 && list.owners.length === 0) return null
  const canChange = list.mayManage && list.enabled

  const saved = (template: SavedRepositoryTemplate) => {
    const { check, ...row } = template
    setList(l => l && { ...l, items: [...l.items.filter(x => x.id !== row.id), row].sort((a, b) => a.fullName.localeCompare(b.fullName, 'en')) })
    setEditing(null)
    setNotice({ tone: check === 'template' ? 'info' : 'error', text: t(CHECK_KEYS[check], { name: row.fullName }) })
  }

  return (
    <div data-repository-templates={list.items.length}>
      <SettingsCard
        id={`${id}-title`}
        icon={CopyPlus}
        title={t('web.settings.git.templates.title')}
        subtitle={t('web.settings.git.templates.description')}
        toolbar={canChange && list.items.length < REPOSITORY_TEMPLATE_LIMITS.perOrg ? <PrimaryButton className="max-sm:w-full" onClick={() => { setNotice(null); setEditing({ template: null }) }}>{t('web.settings.git.templates.add')}</PrimaryButton> : undefined}
        accent
      >
        {!list.enabled && <Notice tone="info">{t('web.settings.git.templates.off')}</Notice>}
        {notice && <div ref={said} tabIndex={-1} className="focus-visible:outline-none"><Notice tone={notice.tone}>{notice.text}</Notice></div>}
        {list.items.length === 0
          ? <ListEmpty icon={FolderGit2} title={t('web.settings.git.templates.empty')}>{list.mayManage ? t('web.settings.git.templates.emptyManage') : t('web.settings.git.templates.emptyRead')}</ListEmpty>
          : (
              <ul className="flex flex-col divide-y divide-border rounded-md border border-border" aria-label={t('web.settings.git.templates.title')}>
                {list.items.map(template => (
                  <li key={template.id} className="flex flex-wrap items-start justify-between gap-3 p-3 text-label-sm" data-repository-template={template.fullName}>
                    <div className="flex min-w-0 flex-1 basis-60 flex-col gap-0.5">
                      <a href={template.url} target="_blank" rel="noopener noreferrer" className="w-fit font-mono font-medium text-accent wrap-anywhere hover:underline">{template.fullName}</a>
                      <span className="wrap-anywhere">{template.purpose}</span>
                      {/* a personal space has one person, who may use every one */}
                      {!org.personal && <span className="text-secondary">{t(USER_KEYS[template.usableBy])}</span>}
                    </div>
                    {list.mayManage && (
                      <div className="flex flex-wrap gap-2">
                        {list.enabled && <SecondaryButton aria-label={t('web.settings.git.templates.editOf', { name: template.fullName })} onClick={() => { setNotice(null); setEditing({ template }) }}>{t('web.settings.git.templates.edit')}</SecondaryButton>}
                        <SecondaryButton aria-label={t('web.settings.git.templates.removeOf', { name: template.fullName })} onClick={() => { setNotice(null); setRemoving(template) }}>{t('web.settings.git.templates.remove')}</SecondaryButton>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
        <NameRule key={list.nameRule ?? ''} rule={list.nameRule} canChange={canChange} onSaved={nameRule => setList(l => l && { ...l, nameRule })} />
      </SettingsCard>

      {editing && (
        <TemplateDialog
          template={editing.template}
          owners={list.owners}
          onClose={() => setEditing(null)}
          onSaved={saved}
          onStale={() => {
            setEditing(null)
            setNotice({ tone: 'error', text: t('web.settings.git.templates.errors.stale') })
            setRound(n => n + 1)
          }}
        />
      )}
      {removing && (
        <ConfirmDialog
          name="remove-repository-template"
          danger
          title={t('web.settings.git.templates.removeTitle', { name: removing.fullName })}
          description={<p>{t('web.settings.git.templates.removeDescription')}</p>}
          confirmLabel={t('web.settings.git.templates.remove')}
          busyLabel={t('web.settings.git.templates.removing')}
          describe={templateProblem}
          onClose={() => setRemoving(null)}
          onConfirm={async () => {
            const gone = removing
            await platform.call('specs.repositoryTemplates.delete', { params: { orgId: org.orgId, templateId: gone.id } }).catch((error: unknown) => {
              // an other admin was faster
              if (!templateProblem(error).gone) throw error
            })
            setList(l => l && { ...l, items: l.items.filter(x => x.id !== gone.id) })
            setRemoving(null)
            setNotice({ tone: 'info', text: t('web.settings.git.templates.removed', { name: gone.fullName }) })
            setToNotice(true)
          }}
        />
      )}
    </div>
  )
}

const USER_KEYS: Readonly<Record<RepositoryTemplateUsers, string>> = {
  project_admins: 'web.settings.git.templates.usersProjectAdmins',
  org_admins: 'web.settings.git.templates.usersOrgAdmins',
}

function TemplateDialog({ template, owners, onClose, onSaved, onStale }: { template: RepositoryTemplate | null; owners: readonly RepositoryOwnerChoice[]; onClose(): void; onSaved(template: SavedRepositoryTemplate): void; onStale(): void }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const id = useId()
  const [installationId, setInstallationId] = useState(template?.installationId ?? owners[0]?.installationId ?? '')
  const [path, setPath] = useState(template?.fullName ?? '')
  const [purpose, setPurpose] = useState(template?.purpose ?? '')
  const [usableBy, setUsableBy] = useState<RepositoryTemplateUsers>(template?.usableBy ?? 'project_admins')
  const [touched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<TemplateProblem | null>(null)
  // a template of a single GitLab project's connection is not in the list of places for new repositories
  const choices = template && !owners.some(o => o.installationId === template.installationId)
    ? [{ installationId: template.installationId, provider: template.provider, host: template.host, owner: template.fullName.split('/')[0]! }, ...owners]
    : owners
  const chosen = choices.find(o => o.installationId === installationId)
  const provider = chosen?.provider ?? null
  const faults = templateFaults({ path, purpose, provider, host: chosen?.host ?? null })
  const words = (w: { key: string; values?: Record<string, string | number> } | null) => (w ? t(w.key, w.values) : null)
  const pathError = (touched ? words(faults.path) : null) ?? (problem?.field === 'path' ? words(problem) : null)
  const purposeError = touched ? words(faults.purpose) : null
  const errors = useErrorSummary([
    { id: `${id}-path`, label: t('web.settings.git.templates.path'), message: pathError },
    { id: `${id}-purpose`, label: t('web.settings.git.templates.purpose'), message: purposeError },
  ])

  async function save() {
    if (busy) return
    setTouched(true)
    setProblem(null)
    if (faults.path || faults.purpose || !installationId) {
      errors.show(true)
      return
    }
    setBusy(true)
    const body = { installationId, fullName: templatePathOf(path), purpose: purpose.trim(), usableBy }
    try {
      onSaved(
        template
          ? await platform.call('specs.repositoryTemplates.update', { params: { orgId: org.orgId, templateId: template.id }, body: { ...body, revision: template.revision } })
          : await platform.call('specs.repositoryTemplates.create', { params: { orgId: org.orgId }, body }),
      )
    } catch (error) {
      const found = templateProblem(error)
      if (found.stale || (template && found.gone)) {
        onStale()
        return
      }
      setProblem(found)
      setBusy(false)
      if (found.field) errors.show(true)
    }
  }

  return (
    <SettingsDialog
      name="repository-template"
      wide
      title={template ? t('web.settings.git.templates.editTitle') : t('web.settings.git.templates.addTitle')}
      description={<p>{t('web.settings.git.templates.dialogDescription')}</p>}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void save()}
      actions={
        <>
          <SecondaryButton onClick={onClose} onMouseDown={event => event.preventDefault()} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} aria-disabled={busy}>{busy ? t('web.settings.git.templates.saving') : t('web.settings.git.templates.save')}</PrimaryButton>
        </>
      }
    >
      {errors.summary}
      {choices.length > 1 && (
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-connection`} className="text-label-sm font-medium">{t('web.settings.git.templates.connection')}</label>
          <select id={`${id}-connection`} value={installationId} disabled={busy} onChange={event => setInstallationId(event.target.value)} className="h-9 min-w-0 rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent">
            {choices.map(o => <option key={o.installationId} value={o.installationId}>{t('web.settings.git.templates.connectionOption', { owner: o.owner, host: o.host })}</option>)}
          </select>
        </div>
      )}
      <TextField id={`${id}-path`} label={t('web.settings.git.templates.path')} hint={provider === 'gitlab' ? t('web.settings.git.templates.pathHintGitLab') : t('web.settings.git.templates.pathHint')} value={path} disabled={busy} maxLength={REPOSITORY_TEMPLATE_LIMITS.fullNameChars + 200} autoComplete="off" autoCapitalize="off" spellCheck={false} error={pathError} onChange={(event) => { setPath(event.target.value); if (problem?.field) setProblem(null) }} className="font-mono" />
      <TextField id={`${id}-purpose`} label={t('web.settings.git.templates.purpose')} hint={t('web.settings.git.templates.purposeHint')} value={purpose} disabled={busy} maxLength={REPOSITORY_TEMPLATE_LIMITS.purposeChars} autoComplete="off" error={purposeError} onChange={event => setPurpose(event.target.value)} />
      {!org.personal && <fieldset className="flex flex-col gap-2 text-label-sm" disabled={busy}>
        <legend className="mb-1.5 font-medium">{t('web.settings.git.templates.users')}</legend>
        {(['project_admins', 'org_admins'] as const).map(value => (
          <label key={value} className="flex items-start gap-2">
            <input type="radio" name={`${id}-users`} value={value} checked={usableBy === value} onChange={() => setUsableBy(value)} className="mt-0.5" />
            {t(USER_KEYS[value])}
          </label>
        ))}
      </fieldset>}
      {problem && !problem.field && <ProblemNotice problem={problem} inline />}
    </SettingsDialog>
  )
}

/** The rule for the names of new repositories: a field for owners and admins, the rule in words for everybody else. */
function NameRule({ rule, canChange, onSaved }: { rule: string | null; canChange: boolean; onSaved(rule: string | null): void }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const id = useId()
  const opened = useOpened({ nameRule: rule })
  const [value, setValue] = useState(rule ?? '')
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)
  const [problem, setProblem] = useState<SettingsProblem | null>(null)
  const fault = ruleFault(value)
  const typed = value.trim()
  const example = typed && !fault ? exampleName(typed, t('specs.newRepository.exampleWord')) : null
  const changed = typed !== (rule ?? '')

  if (!canChange) {
    return (
      <p className="text-label-sm text-secondary wrap-anywhere" data-name-rule={rule ?? ''}>
        {rule === null ? t('web.settings.git.templates.anyName') : t('web.settings.git.templates.nameRuleIs', { rule })}
      </p>
    )
  }

  async function save() {
    if (busy || fault || !changed) return
    setBusy(true)
    setProblem(null)
    try {
      const answer = await opened.send((was) => platform.call('specs.repositoryTemplates.rule', { params: { orgId: org.orgId }, body: { nameRule: typed === '' ? null : typed, was } }))
      opened.saw({ nameRule: answer.nameRule })
      setSaved(true)
      onSaved(answer.nameRule)
    } catch (error) {
      setProblem(templateProblem(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        void save()
      }}
      className="flex flex-col gap-3 border-t border-border pt-4"
      data-name-rule={rule ?? ''}
    >
      <TextField
        id={`${id}-rule`}
        label={t('web.settings.git.templates.nameRule')}
        hint={t('web.settings.git.templates.nameRuleHint')}
        value={value}
        disabled={busy}
        maxLength={REPOSITORY_NAME_LIMITS.ruleChars + 50}
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        error={fault ? t(fault.key) : null}
        onChange={(event) => {
          setValue(event.target.value)
          setSaved(false)
        }}
        className="font-mono"
      />
      <p role="status" data-press-result="" className="min-h-5 text-label-sm text-secondary wrap-anywhere">
        {saved && !changed ? t('web.settings.git.templates.ruleSaved') : example ? t('web.settings.git.templates.ruleExample', { example }) : ''}
      </p>
      {problem && <ProblemNotice problem={problem} inline />}
      <div><SecondaryButton type="submit" disabled={busy || !changed || fault !== null} aria-disabled={busy || !changed || fault !== null}>{busy ? t('web.settings.git.templates.saving') : t('web.settings.git.templates.saveRule')}</SecondaryButton></div>
    </form>
  )
}

/**
 * "Open pull requests" among the tools of an agent (TOL-5, docs/agents/repositories.md): a switch, who says yes, and the actions that stand behind it.
 * An administrator of the area says in which repositories and on which branches agents may work; the step names the ones of a run.
 */
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronRight } from 'lucide-react'
import { lookAt, type PackageFiles } from '@nexgile/agent-spec/files'
import { filePath, partOfPath } from '@nexgile/agent-spec/schema'
import { isError } from '@nexgile/agent-picture'
import { FOCUS } from '../changes/parts'
import { roleWords } from '../words'
import { ABOUT_RIGHTS } from './AllowIt'
import { giveGit, takeGit, type GitToolsNow, type GitWords } from './git-tools'
import { startsOn } from './new-things'
import { SwitchRow } from './SwitchRow'
import { titleOfThing } from './things'
import type { Editing } from './use-editing'

export interface GitRowProps {
  editing: Pick<Editing, 'files' | 'findings' | 'run' | 'isLocked'>
  /** The file of the agent, and what the person knows it by. */
  file: string
  title: string
  now: GitToolsNow
  onOpen(action: string): void
  /** The fields that say who has to say yes to this action. */
  children(action: string): ReactNode
}

/** Who says yes before a pull request is opened. `isWhole`: nothing is missing there any more. */
function approvalOf(files: PackageFiles, id: string): { by: string | null; isWhole: boolean } {
  const { approval } = (lookAt(files, filePath('actions', id))?.value ?? {}) as { approval?: { when?: unknown; by?: unknown; stand_in?: unknown; reason?: unknown } | null }
  if (approval?.when === 'never') return { by: null, isWhole: typeof approval.reason === 'string' }
  const by = typeof approval?.by === 'string' && approval.by !== '' ? approval.by : null
  return { by, isWhole: by !== null && typeof approval?.stand_in === 'string' && approval.stand_in !== '' }
}

export function GitRow({ editing: { files, findings, run, isLocked }, file, title, now, onOpen, children }: GitRowProps) {
  const { t } = useTranslation()
  const { isOn, has } = now
  const opens = has.find(({ git }) => git === 'open_pull_request')
  const { by, isWhole } = opens ? approvalOf(files, opens.id) : { by: null, isWhole: false }
  // whoever fills it in goes on from one field to the next, so they stay when all are there
  const [isAsked, setIsAsked] = useState(isOn && !isWhole)
  const name = t('studio.edit.git')
  const words: GitWords = {
    connection: t('studio.edit.git.connection'), object: t('studio.edit.git.object'), goesOn: t('studio.edit.git.goesOn'), answers: t('studio.edit.git.answers'),
    calls: {
      open_pull_request: t('studio.edit.git.call.open'), push: t('studio.edit.git.call.push'), answer_review: t('studio.edit.git.call.answer'),
      pull_requests: t('studio.edit.git.call.pullRequests'), branch: t('studio.edit.git.call.branch'), comments: t('studio.edit.git.call.comments'),
    },
    fields: {
      repository: t('studio.edit.git.field.repository'), branch: t('studio.edit.git.field.branch'), into: t('studio.edit.git.field.into'), commit: t('studio.edit.git.field.commit'), title: t('studio.edit.git.field.title'),
      text: t('studio.edit.git.field.text'), commits: t('studio.edit.git.field.commits'), files: t('studio.edit.git.field.files'), added: t('studio.edit.git.field.added'), removed: t('studio.edit.git.field.removed'),
      pull_request: t('studio.edit.git.field.pullRequest'), comment: t('studio.edit.git.field.comment'),
    },
  }
  const turn = (): void => {
    setIsAsked(!isOn)
    if (isOn) run(takeGit(partOfPath(file)!.id!, now), t('studio.edit.did.taken', { field: name, title }))
    else run(giveGit(files, partOfPath(file)!.id!, words, startsOn(files)), t('studio.edit.did.changed', { field: name, title }))
  }
  /** Of an action behind it, or of its place in the list: here is where somebody looks for it. */
  const mistakes = findings.filter((finding) => isError(finding) && !ABOUT_RIGHTS.has(finding.code))
  const problem = (mistakes.find((one) => has.some(({ id }) => one.file === filePath('actions', id))) ?? mistakes.find((one) => one.file === file && one.path[0] === 'tools' && has.some(({ index }) => index === one.path[1])))?.message ?? null
  return (
    <SwitchRow
      name={name} about={by === null ? t('studio.edit.git.about') : t('studio.edit.git.asks', { who: roleWords(by) })} mark="git" isOn={isOn} disabled={isLocked} problem={problem} onTurn={turn}
      more={isWhole ? { words: t('studio.edit.git.who'), label: t('studio.edit.git.whoOf', { name }) } : null} isOpen={isOn && (isAsked || !isWhole)} onOpen={() => setIsAsked(!isAsked)}
    >
      <div className="flex min-w-0 flex-col gap-3">
        {opens && children(opens.id)}
        <p className="text-label-sm text-secondary">{t('studio.edit.git.where')}</p>
        <ul role="list" aria-label={t('studio.edit.git.behind')} className="flex min-w-0 flex-col gap-1">
          {has.map(({ id, index }) => (
            <li key={index}>
              <button type="button" onClick={() => onOpen(id)} className={`flex min-h-7 w-full min-w-0 items-center gap-1 rounded-md text-start text-label-sm hover:bg-fill-hover ${FOCUS}`} data-git-action={id}>
                <span dir="auto" className="min-w-0 flex-1 wrap-anywhere">{titleOfThing(files, { part: 'actions', id })}</span>
                <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-secondary rtl:rotate-180" />
              </button>
            </li>
          ))}
        </ul>
      </div>
    </SwitchRow>
  )
}

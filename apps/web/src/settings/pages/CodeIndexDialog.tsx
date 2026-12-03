/**
 * The "Code index" dialog of a workspace on the Workspaces settings page (SAG-07 step 5): one line per repository the
 * workspace checks out, saying how fresh the runner's index of its default branch is (`workspaces.codeIndex.get`), and
 * **Rebuild index** for the workspace's owner and organisation owners and admins while the workspace runs
 * (`workspaces.codeIndex.rebuild`). The lines are in an `aria-live="polite"` region, read again while the dialog is
 * open (`nextReadMs`), so a screen reader hears "Ready" when it is and a push shows its commit within a minute.
 *
 * Repository names are React text, never HTML; the runner's own error text is never shown (a fixed sentence per code).
 */
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { createIdempotencyKey, type CodeIndexAnswer, type Workspace } from '@nexgile/platform-client'
import { SecondaryButton } from '../../pages/page-parts'
import { reasonOf } from '../../shell/errors'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { ProblemNotice } from '../components/ProblemNotice'
import { SettingsDialog } from '../components/SettingsDialog'
import { settingsProblem, type SettingsProblem } from '../settings-errors'
import { mayRebuild, nextReadMs } from './code-index-model'
import { CodeIndexLines } from './CodeIndexLines'

/** A refusal of the rebuild in words: a stopped workspace has its own sentence. */
export function codeIndexProblem(error: unknown): SettingsProblem {
  if (reasonOf(error) === 'workspace_not_running') return { key: 'specs.codeIndex.startToRebuild' }
  return settingsProblem(error)
}

export function CodeIndexDialog({ ws, onClose, onGone }: { ws: Workspace; onClose(): void; onGone(): void }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const [answer, setAnswer] = useState<CodeIndexAnswer | null>(null)
  const [problem, setProblem] = useState<SettingsProblem | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [round, setRound] = useState(0)
  const [rebuilding, setRebuilding] = useState<string | null>(null)
  const [asked, setAsked] = useState(false)
  const running = useRef(false)

  useEffect(() => {
    let live = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const read = () => {
      platform.call('workspaces.codeIndex.get', { params: { orgId: org.orgId, workspaceId: ws.id } }).then(
        (found) => {
          if (!live) return
          setAnswer(found)
          timer = setTimeout(read, nextReadMs(found.repositories, asked))
        },
        (error: unknown) => {
          if (!live) return
          const found = codeIndexProblem(error)
          if (found.gone) return onGone()
          setProblem(found)
        },
      )
    }
    read()
    return () => {
      live = false
      if (timer) clearTimeout(timer)
    }
  }, [org.orgId, ws.id, round, asked])

  async function rebuild(repositoryId: string, fullName: string) {
    if (running.current) return
    running.current = true
    setRebuilding(repositoryId)
    setProblem(null)
    setNotice(null)
    try {
      await platform.call('workspaces.codeIndex.rebuild', { params: { orgId: org.orgId, workspaceId: ws.id }, body: { repositoryId } }, { idempotencyKey: createIdempotencyKey() })
      setNotice(t('specs.codeIndex.rebuildQueued', { repository: fullName }))
      setAsked(true)
      setRound(r => r + 1)
    } catch (error) {
      // A 404 here is the repository (taken off the workspace) or the workspace: reading again tells which
      const found = codeIndexProblem(error)
      setProblem(found)
      if (found.gone) setRound(r => r + 1)
    } finally {
      running.current = false
      setRebuilding(null)
    }
  }

  return (
    <SettingsDialog
      name="code-index"
      wide
      title={t('specs.codeIndex.title', { name: ws.name })}
      description={<p>{t('specs.codeIndex.help')}</p>}
      busy={rebuilding !== null}
      onClose={onClose}
      actions={<SecondaryButton onClick={onClose}>{t('web.settings.workspaces.done')}</SecondaryButton>}
    >
      <CodeIndexLines
        ws={ws}
        answer={answer}
        failed={problem !== null}
        manager={mayRebuild(ws, org.role)}
        rebuilding={rebuilding}
        onRebuild={(repositoryId, fullName) => void rebuild(repositoryId, fullName)}
      />
      {notice && <p role="status" className="text-label-sm">{notice}</p>}
      <ProblemNotice problem={problem} />
      {problem && (
        <div>
          <SecondaryButton
            onClick={() => {
              setProblem(null)
              setRound(r => r + 1)
            }}
          >
            {t('cloud.common.retry')}
          </SecondaryButton>
        </div>
      )}
    </SettingsDialog>
  )
}

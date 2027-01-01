/**
 * Servers started by skills (MCP-11). A skill's own mcp.json declares MCP servers that start
 * only in the session that loads the skill. Before a definition first runs, the person
 * approves it, as a folder's MCP files are approved (MCP-03): a notification opens the review,
 * which shows what the server runs. Settings → MCP Servers lists them under "Started by skills".
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Globe, Terminal } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { SettingsCard, SettingsSection } from '@/components/settings'
import { settingsUI } from '@/components/settings/SettingsUIConstants'
import { useRegisterModal } from '@/context/ModalContext'
import { useRoleAllows } from '@/host'
import { cn } from '@/lib/utils'
import { SKILL_MCP_STATE_ORDER, type SkillMcpServerEntry, type SkillMcpServerState } from '@nexgile/shared/skills/skill-mcp-types'
import { writtenOut } from '@nexgile/shared/utils/written-out'

/** What a server's state is called, here and beside its skill in Settings → Skills. */
export const SKILL_MCP_STATE_LABEL_KEYS: Record<SkillMcpServerState, string> = {
  'pending-approval': 'mcpServers.skillServers.state.pendingApproval',
  connecting: 'mcpServers.skillServers.state.connecting',
  connected: 'mcpServers.skillServers.state.connected',
  declined: 'mcpServers.skillServers.state.declined',
  failed: 'mcpServers.skillServers.state.failed',
  disconnected: 'mcpServers.skillServers.state.disconnected',
}

/** The servers skills started in the workspace's sessions, kept current. */
export function useSkillMcpServers(workspaceId: string | null | undefined): { entries: SkillMcpServerEntry[]; reload: () => void } {
  const [entries, setEntries] = React.useState<SkillMcpServerEntry[]>([])
  const reload = React.useCallback(() => {
    if (!workspaceId) return
    window.electronAPI.listSkillMcpServers(workspaceId).then(setEntries).catch(() => {})
  }, [workspaceId])
  React.useEffect(() => {
    setEntries([])
    reload()
    if (!workspaceId) return
    return window.electronAPI.onSkillMcpChanged((id) => {
      if (id === workspaceId) reload()
    })
  }, [workspaceId, reload])
  return { entries, reload }
}

/** One row per definition (sessions running the same one share it). */
interface SkillServerGroup {
  key: string
  first: SkillMcpServerEntry
  state: SkillMcpServerState
  sessions: number
  tools: number
}

function groupByDefinition(entries: SkillMcpServerEntry[]): SkillServerGroup[] {
  const groups = new Map<string, SkillServerGroup>()
  for (const entry of entries) {
    const group = groups.get(entry.key)
    if (!group) {
      groups.set(entry.key, { key: entry.key, first: entry, state: entry.state, sessions: 1, tools: entry.tools.length })
      continue
    }
    group.sessions++
    group.tools = Math.max(group.tools, entry.tools.length)
    if (SKILL_MCP_STATE_ORDER.indexOf(entry.state) < SKILL_MCP_STATE_ORDER.indexOf(group.state)) group.state = entry.state
  }
  return [...groups.values()]
}

async function decide(t: (key: string, options?: Record<string, unknown>) => string, key: string, approve: boolean): Promise<boolean> {
  try {
    await window.electronAPI.decideSkillMcp({ key, approve })
    toast.success(t(approve ? 'skillMcp.approvedToast' : 'skillMcp.declinedToast'))
    return true
  } catch (error) {
    toast.error(t('skillMcp.decideFailed'), { description: error instanceof Error ? error.message : String(error) })
    return false
  }
}

/** What one server runs or connects to, and the environment it is given (names only). */
function ServerTarget({ entry }: { entry: SkillMcpServerEntry }) {
  const { t } = useTranslation()
  const local = !/^https?:\/\//i.test(entry.commandLine)
  return (
    <>
      <div className="mt-1.5 flex items-center gap-2 text-label-sm text-muted-foreground">
        {local ? <Terminal className="size-3.5" aria-hidden /> : <Globe className="size-3.5" aria-hidden />}
        {local ? t('mcpInstall.localRuns') : t('mcpInstall.remoteConnects')}
      </div>
      <code className="mt-1 block break-all font-mono text-mono-ui text-foreground" data-skill-mcp-command>{writtenOut(entry.commandLine)}</code>
      {entry.env.length > 0 && (
        <p className="mt-1 text-label-sm text-muted-foreground">{t('mcpInstall.env', { names: entry.env.join(', ') })}</p>
      )}
    </>
  )
}

/** Settings → MCP Servers: "Started by skills". Hidden while no session loaded such a skill. */
export function SkillMcpServersSection({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation()
  const { entries } = useSkillMcpServers(workspaceId)
  const groups = React.useMemo(() => groupByDefinition(entries), [entries])
  const mayDecide = useRoleAllows('skills:mcpDecide')
  if (groups.length === 0) return null
  return (
    <SettingsSection title={t('mcpServers.skillServers.title')} description={t('mcpServers.skillServers.hint')}>
      <SettingsCard>
        <div data-testid="skill-mcp-servers">
          {groups.map(group => (
            <div
              key={group.key}
              className={cn(settingsUI.cardPadding, 'flex flex-col gap-1')}
              data-skill-mcp-server={group.first.server}
              data-skill-mcp-state={group.state}
            >
              <div className="flex items-center gap-3">
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className={cn(settingsUI.label, 'truncate')}>{group.first.server}</span>
                  <span className="text-caption text-tertiary" data-skill-mcp-summary>
                    {t('mcpServers.skillServers.row', { skill: group.first.skillName, state: t(SKILL_MCP_STATE_LABEL_KEYS[group.state]), count: group.tools })}
                  </span>
                </div>
                {mayDecide && (group.state === 'pending-approval' || group.state === 'declined') && (
                  <div className="flex shrink-0 items-center gap-1.5">
                    {group.state === 'pending-approval' && (
                      <Button size="sm" variant="ghost" onClick={() => void decide(t, group.key, false)} data-testid="skill-mcp-decline">
                        {t('skillMcp.decline')}
                      </Button>
                    )}
                    <Button size="sm" variant="secondary" onClick={() => void decide(t, group.key, true)} data-testid="skill-mcp-approve">
                      {t('skillMcp.approve')}
                    </Button>
                  </div>
                )}
              </div>
              <ServerTarget entry={group.first} />
              {group.state === 'failed' && group.first.error && (
                <p className="text-label-sm text-destructive" data-skill-mcp-error>{group.first.error}</p>
              )}
            </div>
          ))}
        </div>
      </SettingsCard>
    </SettingsSection>
  )
}

/** The servers of one skill waiting for approval, as one review. */
interface SkillMcpReview {
  id: string
  skillName: string
  entries: SkillMcpServerEntry[]
}

function pendingReviews(entries: SkillMcpServerEntry[]): SkillMcpReview[] {
  const reviews = new Map<string, SkillMcpReview>()
  for (const entry of entries) {
    if (entry.state !== 'pending-approval') continue
    const id = `${entry.skill}\u0000${entry.scope}\u0000${entry.folder ?? ''}`
    let review = reviews.get(id)
    if (!review) reviews.set(id, review = { id, skillName: entry.skillName, entries: [] })
    if (!review.entries.some(e => e.key === entry.key)) review.entries.push(entry)
  }
  return [...reviews.values()]
}

function SkillMcpReviewDialog({ review, onClose }: { review: SkillMcpReview; onClose: () => void }) {
  const { t } = useTranslation()
  const [busy, setBusy] = React.useState(false)
  const mayDecide = useRoleAllows('skills:mcpDecide')
  useRegisterModal(true, onClose)
  const first = review.entries[0]!
  const answer = async (approve: boolean) => {
    setBusy(true)
    let ok = true
    for (const entry of review.entries) ok = (await decide(t, entry.key, approve)) && ok
    setBusy(false)
    if (ok) onClose()
  }
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent className="sm:max-w-[560px]" data-testid="skill-mcp-review-dialog">
        <DialogHeader>
          <DialogTitle>{t('skillMcp.reviewTitle')}</DialogTitle>
          <DialogDescription>{t('skillMcp.reviewDesc', { skill: review.skillName, count: review.entries.length })}</DialogDescription>
        </DialogHeader>
        <div className="flex min-w-0 flex-col gap-3">
          <ul className="flex max-h-[45vh] flex-col gap-2 overflow-y-auto" aria-label={t('skillMcp.serversLabel')}>
            {review.entries.map(entry => (
              <li key={entry.key} className="rounded-lg border border-subtle px-3 py-2.5" data-testid="skill-mcp-review-server">
                <span className="truncate text-label font-medium text-foreground">{entry.server}</span>
                <ServerTarget entry={entry} />
              </li>
            ))}
          </ul>
          <p className="text-label-sm text-muted-foreground" data-testid="skill-mcp-review-scope">
            {first.scope === 'folder' && first.folder ? t('skillMcp.scopeFolder', { folder: first.folder }) : t('skillMcp.scopeGlobal')}
          </p>
          <p className="text-label-sm text-muted-foreground">{t('skillMcp.trustWarning')}</p>
          {!mayDecide && <p className="text-label text-secondary" data-testid="skill-mcp-owner-only">{t('cloud.sources.ownerOnly')}</p>}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => void answer(false)} disabled={busy || !mayDecide} data-testid="skill-mcp-review-decline">
            {t('skillMcp.decline')}
          </Button>
          <Button variant="primary" onClick={() => void answer(true)} disabled={busy || !mayDecide} data-testid="skill-mcp-review-approve">
            {t('skillMcp.approve')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Asks, with a notification, to review a skill's servers waiting for approval. */
export function SkillMcpReviewHost({ workspaceId }: { workspaceId: string | null | undefined }) {
  const { t } = useTranslation()
  const { entries } = useSkillMcpServers(workspaceId)
  const reviews = React.useMemo(() => pendingReviews(entries), [entries])
  const [open, setOpen] = React.useState<string | null>(null)
  // Only a cloud workspace's owner approves; the others learn who does
  const mayDecide = useRoleAllows('skills:mcpDecide')
  // Definitions already announced in this window, so a change elsewhere does not notify again
  const announced = React.useRef(new Set<string>())
  // Reviews with a notification up, so one answered elsewhere loses it
  const announcedReviews = React.useRef(new Set<string>())

  React.useEffect(() => {
    for (const review of reviews) {
      const fresh = review.entries.filter(entry => !announced.current.has(entry.key))
      if (fresh.length === 0) continue
      for (const entry of fresh) announced.current.add(entry.key)
      toast(t('skillMcp.notificationTitle'), {
        id: `skill-mcp:${review.id}`,
        description: t(mayDecide ? 'skillMcp.notificationDesc' : 'skillMcp.notificationDescOwner', { skill: review.skillName, count: review.entries.length }),
        duration: Infinity,
        action: { label: t('skillMcp.review'), onClick: () => setOpen(review.id) },
      })
    }
    // Answered elsewhere (Settings, another window): its notification goes
    const waiting = new Set(reviews.map(review => review.id))
    for (const id of announcedReviews.current) {
      if (!waiting.has(id)) toast.dismiss(`skill-mcp:${id}`)
    }
    announcedReviews.current = waiting
  }, [reviews, mayDecide, t])

  const review = open ? reviews.find(r => r.id === open) : undefined
  if (!workspaceId || !review) return null
  return <SkillMcpReviewDialog review={review} onClose={() => setOpen(null)} />
}

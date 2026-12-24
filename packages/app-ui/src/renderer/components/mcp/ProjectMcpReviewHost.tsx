/**
 * Project MCP servers (MCP-03): when a folder the user works in declares MCP servers that are
 * not approved for their current contents, a notification asks to review them. The dialog lists
 * what each server runs or connects to; only Approve lets them start. Keep disabled is
 * remembered for that folder.
 */

import * as React from 'react'
import { lazyPart } from '@nexgile/ui/lazy-part'
import { useTranslation } from 'react-i18next'
import { useSetAtom } from 'jotai'
import { toast } from 'sonner'
import { PROJECT_MCP_REVIEW_EVENT, projectMcpReviewsAtom } from '@/atoms/project-mcp'
import { getPathBasename } from '@/lib/platform'
import type { ProjectMcpReview } from '../../../shared/types'

const ProjectMcpReviewDialog = lazyPart(() => import('./ProjectMcpReviewDialog'))

export function ProjectMcpReviewHost({ workspaceId }: { workspaceId: string | null | undefined }) {
  const { t } = useTranslation()
  const setReviews = useSetAtom(projectMcpReviewsAtom)
  const [reviews, setLocalReviews] = React.useState<ProjectMcpReview[]>([])
  const [open, setOpen] = React.useState<string | null>(null)
  // Folder + contents already announced in this window, so a refresh does not notify again.
  const announced = React.useRef(new Set<string>())

  const refresh = React.useCallback(async () => {
    if (!workspaceId) return
    try {
      const next = await window.electronAPI.listProjectMcp(workspaceId)
      setLocalReviews(next)
      setReviews(next)
    } catch {
      // The list stays as it was; the next change event retries.
    }
  }, [workspaceId, setReviews])

  React.useEffect(() => {
    setLocalReviews([])
    setReviews([])
    void refresh()
    const offProject = window.electronAPI.onProjectMcpChanged((changedWorkspaceId) => {
      if (changedWorkspaceId === workspaceId) void refresh()
    })
    const offSources = window.electronAPI.onSourcesChanged((changedWorkspaceId) => {
      if (changedWorkspaceId === workspaceId) void refresh()
    })
    return () => {
      offProject()
      offSources()
    }
  }, [workspaceId, refresh, setReviews])

  React.useEffect(() => {
    const onRequest = (event: Event) => {
      const projectRoot = (event as CustomEvent<string>).detail
      if (typeof projectRoot === 'string') setOpen(projectRoot)
    }
    window.addEventListener(PROJECT_MCP_REVIEW_EVENT, onRequest)
    return () => window.removeEventListener(PROJECT_MCP_REVIEW_EVENT, onRequest)
  }, [])

  // Notify once per folder and contents: "Review MCP servers".
  React.useEffect(() => {
    for (const review of reviews) {
      if (review.status !== 'pending') continue
      const key = `${review.projectRoot}\u0000${review.hash}`
      if (announced.current.has(key)) continue
      announced.current.add(key)
      toast(t('mcpProject.notificationTitle'), {
        id: `project-mcp:${review.projectRoot}`,
        description: t('mcpProject.notificationDesc', { count: review.servers.length, folder: getPathBasename(review.projectRoot) }),
        duration: Infinity,
        action: { label: t('mcpProject.review'), onClick: () => setOpen(review.projectRoot) },
      })
    }
  }, [reviews, t])

  const review = open ? reviews.find(r => r.projectRoot === open) : undefined
  if (!workspaceId || !review) return null
  return (
    <React.Suspense fallback={null}>
      <ProjectMcpReviewDialog
        workspaceId={workspaceId}
        review={review}
        onDecided={(next) => {
          toast.dismiss(`project-mcp:${next.projectRoot}`)
          setLocalReviews(prev => prev.map(r => (r.projectRoot === next.projectRoot ? next : r)))
          void refresh()
        }}
        onClose={() => setOpen(null)}
      />
    </React.Suspense>
  )
}

/**
 * Project MCP folders of the active workspace and their approval (MCP-03).
 * ProjectMcpReviewHost keeps it current; Sources reads it for "Waiting for approval".
 */

import { atom } from 'jotai'
import type { ProjectMcpReview } from '../../shared/types'

export const projectMcpReviewsAtom = atom<ProjectMcpReview[]>([])

/** Ask the host to open the review dialog for a folder (detail: projectRoot). */
export const PROJECT_MCP_REVIEW_EVENT = 'nexgile:project-mcp-review'

export function requestProjectMcpReview(projectRoot: string): void {
  window.dispatchEvent(new CustomEvent(PROJECT_MCP_REVIEW_EVENT, { detail: projectRoot }))
}

/** The review covering a project source, if any. */
export function reviewForProjectRoot(reviews: ProjectMcpReview[], projectRoot: string | undefined): ProjectMcpReview | undefined {
  return projectRoot ? reviews.find(r => r.projectRoot === projectRoot) : undefined
}

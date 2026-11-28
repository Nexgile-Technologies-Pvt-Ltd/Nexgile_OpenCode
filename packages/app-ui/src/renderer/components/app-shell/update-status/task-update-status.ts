/**
 * What the in-task update strip shows (#87, CW-22): the update status inside
 * the task, not only in Settings → App.
 */
import type { UpdateInfo } from '../../../../shared/types'

export type TaskUpdateStatus =
  | { kind: 'setting-up'; version: string; fromVersion: string }
  | { kind: 'installing'; version: string | null }
  | { kind: 'ready'; version: string }
  | { kind: 'downloading'; version: string | null; progress: number }
  | { kind: 'updated'; version: string; fromVersion: string }

/**
 * The status to show, by priority: setting up after an update, installing,
 * ready to restart, downloading, then a dismissible "Updated to …" notice.
 * Null when there is nothing to say.
 */
export function getTaskUpdateStatus(info: UpdateInfo | null, dismissedNoticeVersion: string | null): TaskUpdateStatus | null {
  if (!info) return null
  const post = info.postUpdate
  if (post?.state === 'setting-up') {
    return { kind: 'setting-up', version: post.toVersion, fromVersion: post.fromVersion }
  }
  if (info.downloadState === 'installing') return { kind: 'installing', version: info.latestVersion }
  if (info.available && info.downloadState === 'ready' && info.latestVersion) {
    return { kind: 'ready', version: info.latestVersion }
  }
  if (info.available && info.downloadState === 'downloading') {
    return { kind: 'downloading', version: info.latestVersion, progress: Math.max(0, Math.min(100, Math.round(info.downloadProgress || 0))) }
  }
  if (post?.state === 'done' && dismissedNoticeVersion !== post.toVersion) {
    return { kind: 'updated', version: post.toVersion, fromVersion: post.fromVersion }
  }
  return null
}

/** Window event AppShell listens to, to open the What's New overlay. */
export const OPEN_WHATS_NEW_EVENT = 'nexgile:open-whats-new'

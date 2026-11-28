/** #87 (CW-22): update status shown inside the task. */
import { describe, expect, it } from 'bun:test'
import type { UpdateInfo } from '../../../../../shared/types'
import { getTaskUpdateStatus } from '../task-update-status'

const base: UpdateInfo = { available: false, currentVersion: '0.16.0', latestVersion: null, downloadState: 'idle', downloadProgress: 0 }

describe('getTaskUpdateStatus', () => {
  it('shows nothing when there is no update activity', () => {
    expect(getTaskUpdateStatus(null, null)).toBeNull()
    expect(getTaskUpdateStatus(base, null)).toBeNull()
  })

  it('shows "Setting up workspace" first on the launch after an update', () => {
    const info: UpdateInfo = { ...base, available: true, downloadState: 'downloading', postUpdate: { fromVersion: '0.15.8', toVersion: '0.16.0', state: 'setting-up' } }
    expect(getTaskUpdateStatus(info, null)).toEqual({ kind: 'setting-up', version: '0.16.0', fromVersion: '0.15.8' })
  })

  it('shows download progress, ready to restart, and installing', () => {
    expect(getTaskUpdateStatus({ ...base, available: true, latestVersion: '0.17.0', downloadState: 'downloading', downloadProgress: 42.4 }, null))
      .toEqual({ kind: 'downloading', version: '0.17.0', progress: 42 })
    expect(getTaskUpdateStatus({ ...base, available: true, latestVersion: '0.17.0', downloadState: 'ready', downloadProgress: 100 }, null))
      .toEqual({ kind: 'ready', version: '0.17.0' })
    expect(getTaskUpdateStatus({ ...base, latestVersion: '0.17.0', downloadState: 'installing' }, null))
      .toEqual({ kind: 'installing', version: '0.17.0' })
  })

  it('shows "Updated to" after setup until dismissed for that version', () => {
    const info: UpdateInfo = { ...base, postUpdate: { fromVersion: '0.15.8', toVersion: '0.16.0', state: 'done' } }
    expect(getTaskUpdateStatus(info, null)).toEqual({ kind: 'updated', version: '0.16.0', fromVersion: '0.15.8' })
    expect(getTaskUpdateStatus(info, '0.15.0')).toEqual({ kind: 'updated', version: '0.16.0', fromVersion: '0.15.8' })
    expect(getTaskUpdateStatus(info, '0.16.0')).toBeNull()
  })
})

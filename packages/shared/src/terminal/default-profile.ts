/**
 * The default terminal profile on this machine (#32): the Settings choice, resolved against the
 * shells that are installed. See ./profiles.ts.
 */

import { existsSync } from 'node:fs'
import { getDefaultTerminalProfileId, getGitBashPath } from '../config/storage.ts'
import {
  detectTerminalProfiles,
  resolveTerminalProfile,
  type ProfileDetectContext,
  type TerminalProfile,
  type TerminalProfileId,
} from './profiles.ts'

export function localProfileContext(): ProfileDetectContext {
  return {
    platform: process.platform,
    env: process.env,
    exists: (path) => {
      try {
        return existsSync(path)
      } catch {
        return false
      }
    },
    gitBashPath: process.platform === 'win32' ? getGitBashPath() : undefined,
  }
}

/** The installed profiles, for Settings. */
export function listTerminalProfiles(): TerminalProfile[] {
  return detectTerminalProfiles(localProfileContext())
}

/**
 * The profile agent commands and new terminals use, or null for "Automatic" (the previous
 * behavior). A chosen profile that is no longer installed also falls back to Automatic.
 */
export function getDefaultTerminalProfile(preferred: TerminalProfileId | null = safeGetPreferredId()): TerminalProfile | null {
  return resolveTerminalProfile(preferred, localProfileContext())
}

function safeGetPreferredId(): TerminalProfileId | null {
  try {
    return getDefaultTerminalProfileId()
  } catch {
    return null
  }
}

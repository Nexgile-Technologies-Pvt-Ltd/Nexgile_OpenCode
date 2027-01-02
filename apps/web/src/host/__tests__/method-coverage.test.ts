/**
 * WEB-02 step 9: every `ElectronAPI` method has a web behaviour, and it agrees with RUN-10's
 * channel table (`CLOUD_CHANNELS`).
 *
 * - every `CHANNEL_MAP` method and every method the desktop preload answers itself has an entry;
 *   every local-only method has its own line in `LOCAL_ONLY_DISPOSITIONS`;
 * - an entry agrees with RUN-10's entry for its channel: `web` is `browser` (or hidden until the
 *   named issue), `runner` available is `runner` (or the tab's own), `runner` planned is
 *   `runner-channel` until that issue (or a named later issue), `platform` is hidden until that
 *   issue, `none` is hidden for a reason that never brings it back by itself. The channels of
 *   `KNOWN_RUN10_DIFFERENCES` are skipped and printed, and fail once RUN-10 agrees;
 * - every `browser` method is answered by one of the groups in `methods/`;
 * - a `runner` method on a local-only channel is handled in `packages/server-core/src` or by the
 *   cloud runner's own handlers (`apps/cloud-runner/src`, RUN-04's credential protector), or the
 *   runner would never answer it.
 *
 * The counts are printed for the issue's closing comment.
 */
import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { RPC_CHANNELS } from '@nexgile/app-ui/shared/types'
import { CHANNEL_MAP } from '@nexgile/app-ui/transport/channel-map'
import { isLocalOnly } from '@nexgile/shared/protocol'
import { cloudChannel, PLAN_ISSUE_ID, type CloudChannelEntry } from '@nexgile/shared/protocol/cloud-availability'
import {
  KNOWN_RUN10_DIFFERENCES,
  LOCAL_ONLY_DISPOSITIONS,
  METHOD_DISPOSITIONS,
  PRELOAD_ONLY_DISPOSITIONS,
  REMOTE_OVERRIDES,
  methodChannel,
  type Disposition,
} from '../method-dispositions'
import { renderPage } from '../../../scripts/print-dispositions'
import { setupHost } from './fakes'

/** The parity test's list (`packages/app-ui/src/transport/__tests__/channel-map-parity.test.ts`). */
const PRELOAD_ONLY = [
  'performOAuth', 'submitOAuthCode', 'getTransportConnectionState', 'getRuntimeEnvironment', 'revealSessionPopup',
  'showBrowserPanelMenu', 'setConfirmDialogHandler', 'setFolderDialogHandler', 'onTransportConnectionStateChanged', 'reconnectTransport',
  'isChannelAvailable', 'getSystemWarnings', 'getWindowVibrancy', 'removeWorkspace', 'getDefaultZoomLevel',
  'setDefaultZoomLevel', 'transferSessionToWorkspace', 'onTransferProgress', 'changeLanguage', 'getFilePath',
  // Only in the browser: a large file for a chat, a folder as one .zip file
  'uploadLargeFile', 'downloadFolder',
  // HND-05: the desktop window's cloud workspace
  'getActiveCloudWorkspace', 'onActiveCloudWorkspaceChanged', 'getActiveCloudMember',
]

const table = METHOD_DISPOSITIONS as Readonly<Record<string, Disposition>>
const channelMapMethods = Object.keys(CHANNEL_MAP)
const localOnlyMethods = channelMapMethods.filter(method => isLocalOnly(methodChannel(method)!))

const describeDisposition = (d: Disposition | undefined) =>
  !d ? 'none' : d.kind === 'hidden' ? `hidden ${d.reason}${d.until ? ` until ${d.until}` : ''}` : d.kind

/** Why the entry disagrees with RUN-10's, or null when it agrees. */
function disagreement(method: string, disposition: Disposition, entry: CloudChannelEntry | undefined): string | null {
  const hidden = disposition.kind === 'hidden' ? disposition : null
  if (!entry) return disposition.kind === 'runner' ? null : 'a channel without a RUN-10 entry is the client\'s own and must be runner'
  switch (entry.host) {
    case 'web':
      if (disposition.kind === 'browser') return null
      if (entry.status === 'planned' && hidden?.reason === 'later-issue' && hidden.until === entry.issue) return null
      return `RUN-10 says web ${entry.status}${entry.issue ? ` (${entry.issue})` : ''}`
    case 'runner':
      if (entry.status === 'available') return disposition.kind === 'runner' || disposition.kind === 'browser' ? null : 'RUN-10 says runner, available'
      if (hidden?.reason === 'runner-channel' && hidden.until === entry.issue && hidden.showWhenChannel === methodChannel(method)) return null
      if (hidden?.reason === 'later-issue' && hidden.until) return null
      return `RUN-10 says runner, planned (${entry.issue}): runner-channel until ${entry.issue}, with its channel`
    case 'platform':
      return hidden && hidden.reason !== 'runner-channel' && hidden.until === entry.issue ? null : `RUN-10 says platform (${entry.issue}): hidden until it`
    case 'none':
      return hidden && hidden.reason !== 'runner-channel' ? null : 'RUN-10 says none: hidden, for a reason that does not bring it back with a channel'
  }
}

/** `RPC_CHANNELS.<group>.<KEY>` for each channel string. */
const CHANNEL_CONSTANTS: ReadonlyMap<string, string> = (() => {
  const map = new Map<string, string>()
  for (const [group, keys] of Object.entries(RPC_CHANNELS as unknown as Record<string, Record<string, unknown>>)) {
    for (const [key, value] of Object.entries(keys)) if (typeof value === 'string') map.set(value, `RPC_CHANNELS.${group}.${key}`)
  }
  return map
})()

/** The source of the folders that answer runner channels: server-core, and the cloud runner's own handlers. */
function runnerSource(): string {
  const parts: string[] = []
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name)
      if (statSync(path).isDirectory()) {
        if (name !== '__tests__' && name !== 'node_modules') walk(path)
      } else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) {
        parts.push(readFileSync(path, 'utf8'))
      }
    }
  }
  for (const folder of ['packages/server-core/src', 'apps/cloud-runner/src']) walk(resolve(import.meta.dir, '../../../../..', folder))
  return parts.join('\n')
}

describe('method coverage (WEB-02)', () => {
  test('every method has a disposition, and nothing else does', () => {
    const expected = new Set([...channelMapMethods, ...PRELOAD_ONLY])
    const missing = [...expected].filter(method => !table[method])
    const extra = Object.keys(table).filter(method => !expected.has(method))
    expect(missing).toEqual([])
    expect(extra).toEqual([])
    expect(Object.keys(PRELOAD_ONLY_DISPOSITIONS).sort()).toEqual([...PRELOAD_ONLY].sort())
  })

  test('every local-only method has its own line, and every line is for a local-only method', () => {
    const unwritten = localOnlyMethods.filter(method => !LOCAL_ONLY_DISPOSITIONS[method as keyof typeof LOCAL_ONLY_DISPOSITIONS])
    expect(unwritten).toEqual([])
    const stale = Object.keys(LOCAL_ONLY_DISPOSITIONS).filter(method => !methodChannel(method) || !isLocalOnly(methodChannel(method)!))
    expect(stale).toEqual([])
    const overridesOnLocal = Object.keys(REMOTE_OVERRIDES).filter(method => !methodChannel(method) || isLocalOnly(methodChannel(method)!))
    expect(overridesOnLocal).toEqual([])
  })

  test('every disposition agrees with RUN-10\'s channel table (except KNOWN_RUN10_DIFFERENCES)', () => {
    const problems: string[] = []
    const skipped: string[] = []
    const agreeingExceptions: string[] = []
    for (const method of channelMapMethods) {
      const channel = methodChannel(method)!
      const why = disagreement(method, table[method]!, cloudChannel(channel))
      if (channel in KNOWN_RUN10_DIFFERENCES) {
        skipped.push(`${method} (${channel}): ${KNOWN_RUN10_DIFFERENCES[channel]}`)
        if (!why) agreeingExceptions.push(channel)
        continue
      }
      if (why) problems.push(`${method} (${channel}) is ${describeDisposition(table[method])}: ${why}`)
    }
    for (const line of skipped) console.log(`[web-02] Known difference from RUN-10, skipped: ${line}`)
    expect(problems).toEqual([])
    // An exception that RUN-10 now agrees with is deleted
    expect(agreeingExceptions).toEqual([])
  })

  test('hidden entries are complete: a reason, the issue that brings them back, their channel, a note without a table entry', () => {
    const problems: string[] = []
    for (const [method, disposition] of Object.entries(table)) {
      if (disposition.kind !== 'hidden') continue
      if (!['desktop-only', 'replaced-by-cloud', 'runner-channel', 'later-issue'].includes(disposition.reason)) problems.push(`${method}: unknown reason ${disposition.reason}`)
      if ((disposition.reason === 'later-issue' || disposition.reason === 'runner-channel') && !(disposition.until && PLAN_ISSUE_ID.test(disposition.until))) problems.push(`${method}: ${disposition.reason} needs the plan issue in until`)
      if (disposition.until && !PLAN_ISSUE_ID.test(disposition.until)) problems.push(`${method}: until ${disposition.until} is not a plan issue`)
      if (disposition.reason === 'runner-channel' && !disposition.showWhenChannel) problems.push(`${method}: runner-channel needs showWhenChannel`)
      if (disposition.showWhenChannel && !cloudChannel(disposition.showWhenChannel)) problems.push(`${method}: showWhenChannel ${disposition.showWhenChannel} has no RUN-10 entry`)
      const channel = methodChannel(method)
      if ((!channel || !cloudChannel(channel)) && !disposition.note) problems.push(`${method}: no RUN-10 entry, so it needs a note saying why`)
    }
    expect(problems).toEqual([])
  })

  test('every browser method is answered by the web host, and the web host answers no other', () => {
    const { host } = setupHost()
    const browser = Object.entries(table).filter(([, d]) => d.kind === 'browser').map(([method]) => method).sort()
    const answered = [...host.browserMethods].sort()
    expect(browser.filter(method => !host.browserMethods.has(method))).toEqual([])
    expect(answered.filter(method => table[method]?.kind !== 'browser')).toEqual([])
  })

  test('a runner method on a local-only channel is handled in packages/server-core/src or apps/cloud-runner/src', () => {
    const source = runnerSource()
    const unanswered = localOnlyMethods
      .filter(method => table[method]?.kind === 'runner')
      .filter(method => {
        const channel = methodChannel(method)!
        const constant = CHANNEL_CONSTANTS.get(channel)
        return !(constant && source.includes(constant)) && !source.includes(`'${channel}'`)
      })
    expect(unanswered).toEqual([])
  })

  test('docs/cloud/features-in-the-browser.md is the page print-dispositions.ts writes from this table', () => {
    const page = readFileSync(resolve(import.meta.dir, '../../../../../docs/cloud/features-in-the-browser.md'), 'utf8')
    expect(page).toBe(renderPage())
  })

  test('the counts (for the closing comment)', () => {
    const counts = new Map<string, number>()
    const add = (key: string) => counts.set(key, (counts.get(key) ?? 0) + 1)
    for (const method of localOnlyMethods) add(`local-only ${describeDisposition(table[method]).replace(/ until .*/, '')}`)
    for (const method of PRELOAD_ONLY) add(`preload-only ${describeDisposition(table[method]).replace(/ until .*/, '')}`)
    for (const disposition of Object.values(table)) add(`all ${describeDisposition(disposition).replace(/ until .*/, '')}`)
    console.log(`[web-02] ${channelMapMethods.length} channel map methods, ${localOnlyMethods.length} local-only and ${PRELOAD_ONLY.length} preload-only classified, ${Object.keys(table).length} in all`)
    for (const [key, count] of [...counts].sort()) console.log(`[web-02]   ${key}: ${count}`)
    expect(localOnlyMethods.length).toBeGreaterThanOrEqual(321)
    expect(PRELOAD_ONLY).toHaveLength(25)
  })
})

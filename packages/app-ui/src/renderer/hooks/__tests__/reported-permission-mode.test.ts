/**
 * A session's permission level against the server's reports (COW-05). Shift+Tab pressed as soon as
 * the chip shows the new level sends the next change while the previous one's reconcile is still
 * reading: that read, answered after the new change was asked for, must not move the level back, or
 * the press after it cycles on from the old level and is lost (the end-to-end test saw Plan stay Plan
 * on one runner, Auto stay Auto on another).
 */
import { describe, expect, test } from 'bun:test'
import { defaultSessionOptions, withReportedPermissionMode, type SessionOptions } from '../useSessionOptions'

const at = (permissionMode: SessionOptions['permissionMode'], permissionModeVersion: number): SessionOptions =>
  ({ ...defaultSessionOptions, permissionMode, permissionModeVersion })

describe('withReportedPermissionMode', () => {
  test('a reconcile that read the earlier level keeps the level asked for since', () => {
    // Plan (version 3) is answered; the person presses again and Auto is asked for
    const asked = { ...at('safe', 3), permissionMode: 'guarded' as const }
    // The reconcile after Plan reads Plan at version 3
    const after = withReportedPermissionMode(asked, { permissionMode: 'safe', modeVersion: 3 }, 'guarded')
    expect(after.permissionMode).toBe('guarded')
    expect(after).toBe(asked)
    // Without the pending level it would go back to Plan
    expect(withReportedPermissionMode(asked, { permissionMode: 'safe', modeVersion: 3 }, undefined).permissionMode).toBe('safe')
  })

  test('the echo of an earlier change moves only the version on', () => {
    const asked = { ...at('accept-edits', 1), permissionMode: 'safe' as const }
    const after = withReportedPermissionMode(asked, { permissionMode: 'accept-edits', modeVersion: 2 }, 'safe')
    expect(after).toEqual({ ...asked, permissionModeVersion: 2 })
  })

  test('the report of the level asked for, or any report once nothing is pending, is applied', () => {
    const asked = { ...at('safe', 3), permissionMode: 'guarded' as const }
    expect(withReportedPermissionMode(asked, { permissionMode: 'guarded', modeVersion: 4, previousPermissionMode: 'safe' }, 'guarded'))
      .toEqual({ ...asked, permissionMode: 'guarded', permissionModeVersion: 4, previousPermissionMode: 'safe' })
    // The server refused or another window changed it: its state wins once our change is answered
    expect(withReportedPermissionMode(at('guarded', 4), { permissionMode: 'ask', modeVersion: 5 }, undefined).permissionMode).toBe('ask')
  })

  test('an older report is ignored and logged', () => {
    const logs: string[] = []
    const current = at('guarded', 4)
    expect(withReportedPermissionMode(current, { permissionMode: 'safe', modeVersion: 3 }, undefined, message => logs.push(message))).toBe(current)
    expect(logs).toEqual(['[ModeSync] Ignoring stale permission mode update'])
  })
})

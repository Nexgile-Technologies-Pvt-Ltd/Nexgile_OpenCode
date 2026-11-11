/**
 * NAM-01: "Mode" means the agent role (Code, Plan, Chat, …). Permission levels
 * (Explore, Ask to Edit, Guarded, Execute) are "Permissions" on every screen,
 * so no string uses one word for both.
 */
import { describe, expect, it } from 'bun:test'
import en from '../locales/en.json'

const messages = en as Record<string, string>

/** A permission level called a mode ("Explore mode", "permission mode", "in every mode", "Modes"). */
const PERMISSION_AS_MODE = /\b(?:explore|ask to edit|ask|guarded|execute|permission|safe|allow-all)\s+modes?\b|\bin every mode\b|\bmode default\b|\bmode cycling\b|\bat least \d+ modes\b/i

describe('NAM-01 naming: Mode is the agent role, Permissions is the permission level', () => {
  it('labels the permission control "Permissions"', () => {
    expect(messages['mode.permissionMode']).toBe('Permissions')
    expect(messages['slash.section.permissions']).toBe('Permissions')
    expect(messages['tasks.permissionMode']).toBe('Permissions')
    expect(messages['settings.workspace.defaultMode']).toBe('Default permissions')
    expect(messages['settings.workspace.modeCycling']).toBe('Permissions Cycling')
    expect(messages['shortcuts.action.cyclePermissionMode']).toBe('Cycle Permissions')
  })

  it('keeps "Mode" for the role picker', () => {
    expect(messages['modes.picker.label']).toBe('Mode')
  })

  it('never calls a permission level a mode', () => {
    const offenders = Object.entries(messages)
      .filter(([, value]) => PERMISSION_AS_MODE.test(value))
      .map(([key, value]) => `${key}: ${value}`)
    expect(offenders).toEqual([])
  })
})

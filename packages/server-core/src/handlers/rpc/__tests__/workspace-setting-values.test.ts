import { describe, expect, it } from 'bun:test'
import { invalidWorkspaceSetting } from '../workspace-setting-values'

describe('what a workspace setting may be set to', () => {
  it('refuses a permission mode, a list of modes and a thinking level that do not exist', () => {
    expect(invalidWorkspaceSetting('permissionMode', 'root')).toContain('safe')
    expect(invalidWorkspaceSetting('permissionMode', 7)).not.toBeNull()
    expect(invalidWorkspaceSetting('cyclablePermissionModes', ['ask', 'root'])).not.toBeNull()
    expect(invalidWorkspaceSetting('cyclablePermissionModes', [])).not.toBeNull()
    expect(invalidWorkspaceSetting('cyclablePermissionModes', 'ask')).not.toBeNull()
    expect(invalidWorkspaceSetting('thinkingLevel', 'deepest')).not.toBeNull()
  })

  it('takes the values there are, and none for the default again', () => {
    expect(invalidWorkspaceSetting('permissionMode', 'safe')).toBeNull()
    expect(invalidWorkspaceSetting('permissionMode', undefined)).toBeNull()
    expect(invalidWorkspaceSetting('cyclablePermissionModes', ['safe', 'ask'])).toBeNull()
    expect(invalidWorkspaceSetting('thinkingLevel', 'high')).toBeNull()
    expect(invalidWorkspaceSetting('model', undefined)).toBeNull()
  })

  it('refuses a workspace without a name', () => {
    for (const name of ['  ', '', undefined, 5]) expect(invalidWorkspaceSetting('name', name)).not.toBeNull()
    expect(invalidWorkspaceSetting('name', 'Größe')).toBeNull()
  })
})

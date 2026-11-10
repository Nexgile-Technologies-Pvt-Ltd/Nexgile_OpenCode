/**
 * Save dialogs and exports keep working when the OS can't resolve Documents or Downloads
 * (Electron's app.getPath throws, e.g. a Windows known folder pointing at a missing place).
 */
import { describe, expect, it } from 'bun:test'
import { homedir } from 'os'
import { join } from 'path'
import { userFolderPath, userHomePath } from '../user-folders'

const failing = (name: string) => { throw new Error(`Failed to get '${name}' path`) }

describe('userFolderPath', () => {
  it('returns the OS folder when Electron has one', () => {
    const source = { getPath: (name: string) => `/os/${name}` }
    expect(userFolderPath(source, 'documents')).toBe('/os/documents')
    expect(userFolderPath(source, 'downloads')).toBe('/os/downloads')
  })

  it('falls back to <home>/Documents and <home>/Downloads when getPath throws', () => {
    const source = { getPath: (name: string) => (name === 'home' ? '/users/me' : failing(name)) }
    expect(userFolderPath(source, 'documents')).toBe(join('/users/me', 'Documents'))
    expect(userFolderPath(source, 'downloads')).toBe(join('/users/me', 'Downloads'))
  })

  it('falls back to the account home when even the home path fails', () => {
    const source = { getPath: (name: string) => failing(name) }
    expect(userHomePath(source)).toBe(homedir())
    expect(userFolderPath(source, 'downloads')).toBe(join(homedir(), 'Downloads'))
  })
})

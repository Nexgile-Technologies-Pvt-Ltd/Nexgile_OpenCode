import { describe, expect, it } from 'bun:test'
import { folderName, resolveSpecsFolder, specsDirFor } from '../specs-folder'

describe('resolveSpecsFolder', () => {
  it('prefers the folder chosen in the panel over the focused chat', () => {
    expect(resolveSpecsFolder({ chosen: '/a', sessionFolder: '/b', lastSessionFolder: '/c' })).toEqual({ folder: '/a', source: 'chosen' })
  })
  it('follows the focused chat when nothing is chosen', () => {
    expect(resolveSpecsFolder({ chosen: null, sessionFolder: '/b', lastSessionFolder: '/c' })).toEqual({ folder: '/b', source: 'chat' })
  })
  // QA 2026-11-10 item 14: a chat without a folder emptied the panel
  it('stays on the last chat folder when the focused chat has none', () => {
    expect(resolveSpecsFolder({ sessionFolder: undefined, lastSessionFolder: 'C:\\NexgileQA\\project' })).toEqual({ folder: 'C:\\NexgileQA\\project', source: 'lastChat' })
    expect(resolveSpecsFolder({ sessionFolder: '  ', lastSessionFolder: '/c' })).toEqual({ folder: '/c', source: 'lastChat' })
  })
  it('leaves the choice to the server when nothing is known', () => {
    expect(resolveSpecsFolder({})).toEqual({ source: 'default' })
    expect(resolveSpecsFolder({ chosen: '' })).toEqual({ source: 'default' })
  })
})

describe('folderName', () => {
  it('takes the last segment of POSIX and Windows paths', () => {
    expect(folderName('/home/me/app')).toBe('app')
    expect(folderName('/home/me/app/')).toBe('app')
    expect(folderName('C:\\NexgileQA\\project')).toBe('project')
    expect(folderName('C:\\NexgileQA\\project\\')).toBe('project')
    expect(folderName('C:/dev/app')).toBe('app')
  })
})

describe('specsDirFor', () => {
  it('uses one separator style', () => {
    expect(specsDirFor('/home/me/app')).toBe('/home/me/app/.nexgile/specs')
    expect(specsDirFor('C:\\Users\\qa\\.nexgile\\workspaces\\my-workspace')).toBe('C:\\Users\\qa\\.nexgile\\workspaces\\my-workspace\\.nexgile\\specs')
    expect(specsDirFor('C:/dev/app/')).toBe('C:\\dev\\app\\.nexgile\\specs')
    expect(specsDirFor('\\\\srv\\share\\app')).toBe('\\\\srv\\share\\app\\.nexgile\\specs')
  })
})

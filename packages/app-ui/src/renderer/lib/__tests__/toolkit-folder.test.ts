import { describe, expect, it } from 'bun:test'
import { resolveToolkitFolder } from '../toolkit-folder'

describe('the folder of the Toolkit pages', () => {
  it('is the folder of the selected chat', () => {
    expect(resolveToolkitFolder({ chat: { workingDirectory: '/data/workspace/api' }, startFolder: '/data/workspace' })).toBe('/data/workspace/api')
  })

  it('is no folder for a chat that has none', () => {
    expect(resolveToolkitFolder({ chat: {}, startFolder: '/data/workspace' })).toBeUndefined()
    expect(resolveToolkitFolder({ chat: { workingDirectory: ' ' }, startFolder: '/data/workspace' })).toBeUndefined()
  })

  it('is the folder new chats start in while no chat is selected, such as after a reload', () => {
    expect(resolveToolkitFolder({ startFolder: '/data/workspace' })).toBe('/data/workspace')
    expect(resolveToolkitFolder({})).toBeUndefined()
  })
})

/** DSK-17 (#477): dialogs the server asks for start in the last pick's folder, not in Electron 43's Downloads. */
import { beforeEach, describe, expect, it } from 'bun:test'
import { join } from 'node:path'
import { rememberPick, resetStartFolder, withStartFolder } from '../dialog-start-folder'

const projects = join('/home', 'dana', 'projects')

describe('the start folder of server-asked dialogs (DSK-17)', () => {
  beforeEach(() => resetStartFolder())

  it('leaves the spec alone before the first pick', () => {
    const spec = { title: 'Select Working Directory', properties: ['openDirectory'] }
    expect(withStartFolder(spec)).toBe(spec)
  })

  it('starts in the folder of the last picked file, and a picked folder\'s parent', () => {
    rememberPick([join(projects, 'site', 'notes.md'), join(projects, 'other.md')])
    expect(withStartFolder({ properties: ['openFile'] })).toEqual({ properties: ['openFile'], defaultPath: join(projects, 'site') })
    rememberPick([join(projects, 'api')])
    expect(withStartFolder({ properties: ['openDirectory'] }).defaultPath).toBe(projects)
  })

  it('keeps a defaultPath the spec names, and an empty pick changes nothing', () => {
    rememberPick([join(projects, 'a.txt')])
    rememberPick([])
    const bash = join('C:', 'Program Files', 'Git', 'bin')
    expect(withStartFolder({ defaultPath: bash }).defaultPath).toBe(bash)
    expect(withStartFolder({}).defaultPath).toBe(projects)
  })
})

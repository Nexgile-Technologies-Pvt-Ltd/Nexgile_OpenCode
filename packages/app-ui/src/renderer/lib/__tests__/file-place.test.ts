/** What a file's menu says: on the desktop Finder and friends, in a browser the path on the runner. */
import { afterEach, describe, expect, it } from 'bun:test'
import { installAppHost, resetAppHostForTests } from '../../host'
import { createTestHost } from '../../host/test'
import { filesAreHere, showFileLabel } from '../file-place'
import { getFileManagerName } from '../platform'

const t = (key: string, options?: Record<string, unknown>) => (options ? `${key} ${JSON.stringify(options)}` : key)

afterEach(() => resetAppHostForTests())

describe('showFileLabel', () => {
  it('names the person\'s file manager where the files are on their computer', () => {
    expect(filesAreHere()).toBe(true)
    expect(showFileLabel(t)).toBe(`sessionMenu.showInFileManager ${JSON.stringify({ fileManager: getFileManagerName() })}`)
  })

  it('says that it shows the path where the files are on a runner', () => {
    installAppHost(createTestHost())
    expect(filesAreHere()).toBe(false)
    expect(showFileLabel(t)).toBe('sessionMenu.showPath')
  })
})

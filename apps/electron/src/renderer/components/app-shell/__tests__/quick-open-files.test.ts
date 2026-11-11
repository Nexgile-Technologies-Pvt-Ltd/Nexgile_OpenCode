import { describe, expect, it } from 'bun:test'
import { joinPath, mergeFileLists } from '../quick-open-files'

describe('Quick Open file list', () => {
  it('joins with the folder\'s own separators', () => {
    expect(joinPath('/work/app/', 'src/a.ts')).toBe('/work/app/src/a.ts')
    expect(joinPath('C:\\work\\app', 'src/a.ts')).toBe('C:\\work\\app\\src\\a.ts')
  })

  it('lists every folder of a multi-root session under the folder\'s name (E2-10)', () => {
    const { list, paths } = mergeFileLists(
      ['/work/app', '/work/api', '/other/app'],
      [
        { root: '/work/app', files: ['src/a.ts'], truncated: false },
        { root: '/work/api', files: ['main.go', 'lib/b.go'], truncated: true },
        { root: '/other/app', files: ['x.ts'], truncated: false },
      ],
    )
    expect(list.files).toEqual(['app/src/a.ts', 'api/main.go', 'api/lib/b.go', 'app (2)/x.ts'])
    expect(list.truncated).toBe(true)
    expect(paths.get('api/lib/b.go')).toBe('/work/api/lib/b.go')
    expect(paths.get('app (2)/x.ts')).toBe('/other/app/x.ts')
  })
})

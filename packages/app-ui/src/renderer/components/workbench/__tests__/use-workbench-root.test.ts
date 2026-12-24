import { describe, expect, test } from 'bun:test'
import type { LoadedProject } from '@nexgile/shared/projects/types'
import { resolveWorkbenchRoot, workstreamRoot } from '../use-workbench-root'

const project = (slug: string, workingDirectory?: string) => ({ config: { id: slug, slug, name: slug, workingDirectory } }) as LoadedProject

describe('the folder of the editor\'s side views', () => {
  test('a chat gives its working directory, or its own folder when it has none', () => {
    expect(resolveWorkbenchRoot('s1', '/work/shop', '/data/s1', ['/work/lib'])).toEqual({ root: '/work/shop', roots: ['/work/shop', '/work/lib'], sessionId: 's1' })
    expect(resolveWorkbenchRoot('s1', undefined, '/data/s1')?.root).toBe('/data/s1')
    expect(resolveWorkbenchRoot(null, '/work/shop', undefined)).toBeNull()
  })

  test('a workstream\'s own page gives the workstream\'s folder, not the one of the chat that was open before', () => {
    const projects = [project('shop', '/work/shop'), project('planets', '/work/planets'), project('notes')]
    expect(workstreamRoot(projects, 'planets')).toEqual({ root: '/work/planets', roots: ['/work/planets'], sessionId: null })
    // A workstream without a folder, one that is gone, and any other page: the views stay where they were
    expect(workstreamRoot(projects, 'notes')).toBeNull()
    expect(workstreamRoot(projects, 'gone')).toBeNull()
    expect(workstreamRoot(projects, null)).toBeNull()
  })
})

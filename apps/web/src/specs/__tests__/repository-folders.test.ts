/** SPC-01: what the form that connects a repository says of its two folders, before anything is sent. */
import { describe, expect, test } from 'bun:test'
import { rootFault, steeringRootFault } from '../components/RepositoryPicker'

const key = (name: string) => `specs.project.repositories.${name}`

describe('the folders of a connected repository', () => {
  test('a folder an export never writes to is refused in the form: .github and .gitlab', () => {
    expect(['.nexgile/specs', ' docs/specs ', '.github-specs'].map(rootFault)).toEqual([null, null, null])
    expect(['', '../secret', '.github/specs', '.gitlab'].map(rootFault)).toEqual([key('folderRequired'), ...Array(3).fill(key('folderInvalid'))])
  })

  test('the steering folder lies outside the specs folder, where its files would be read as specs', () => {
    expect(steeringRootFault('docs/specs', 'docs')).toBeNull()
    expect(steeringRootFault('docs', 'docs-steering')).toBeNull()
    expect(steeringRootFault('docs', ' docs ')).toBe(key('steeringInSpecs'))
    expect(steeringRootFault('docs', 'docs/steering')).toBe(key('steeringInSpecs'))
    expect(steeringRootFault('docs', '.github')).toBe(key('folderInvalid'))
  })
})

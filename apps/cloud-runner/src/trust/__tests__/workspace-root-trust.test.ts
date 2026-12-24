/** The folder that holds a workspace's repositories is trusted while every one of them is, and nothing else in it is. */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { addTrustedFolder, isFolderTrusted, removeTrustedFolder, setHostFolderTrustRule } from '@nexgile/shared/config'
import { workspaceRootTrustRule } from '../workspace-root-trust.ts'
import { restoreTrustedFolders, saveTrustedFolders, untrustAllIn } from './fixtures.ts'

let root: string
let saved: string[]
let connected: { path: string; failed?: true }[] = []

beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'workspace-root-trust-')))
  saved = saveTrustedFolders()
  for (const dir of ['acme/orca', 'acme/gate', 'notes']) mkdirSync(join(root, dir), { recursive: true })
})
afterEach(() => {
  setHostFolderTrustRule(null)
  untrustAllIn(root)
})
afterAll(() => {
  restoreTrustedFolders(saved)
  rmSync(root, { recursive: true, force: true })
})

describe('workspaceRootTrustRule', () => {
  it('trusts the root once every repository is trusted, and no longer when one is not', () => {
    const [orca, gate] = [join(root, 'acme', 'orca'), join(root, 'acme', 'gate')]
    connected = [{ path: orca }, { path: gate }]
    setHostFolderTrustRule(workspaceRootTrustRule(root, () => connected))
    expect(isFolderTrusted(root)).toBe(false)
    addTrustedFolder(orca)
    expect(isFolderTrusted(root)).toBe(false)
    addTrustedFolder(gate)
    expect(isFolderTrusted(root)).toBe(true)
    // A folder that is no repository, and the folder between, stay as they were: nothing says what is in them
    expect(isFolderTrusted(join(root, 'notes'))).toBe(false)
    expect(isFolderTrusted(join(root, 'acme'))).toBe(false)
    removeTrustedFolder(gate)
    expect(isFolderTrusted(root)).toBe(false)
  })

  it('trusts nothing while no repository is known, or before a new one is checked out', () => {
    connected = []
    setHostFolderTrustRule(workspaceRootTrustRule(root, () => connected))
    expect(isFolderTrusted(root)).toBe(false)
    addTrustedFolder(join(root, 'acme', 'orca'))
    connected = [{ path: join(root, 'acme', 'orca') }, { path: join(root, 'acme', 'new') }]
    expect(isFolderTrusted(root)).toBe(false)
  })

  it('leaves out a repository whose clone failed, until a sync tries it again', () => {
    const [orca, gate] = [join(root, 'acme', 'orca'), join(root, 'acme', 'unreachable')]
    connected = [{ path: orca }, { path: gate, failed: true }]
    setHostFolderTrustRule(workspaceRootTrustRule(root, () => connected))
    expect(isFolderTrusted(root)).toBe(false)
    addTrustedFolder(orca)
    expect(isFolderTrusted(root)).toBe(true)
    connected = [{ path: orca }, { path: gate }]
    expect(isFolderTrusted(root)).toBe(false)
    connected = [{ path: orca, failed: true }, { path: gate, failed: true }]
    expect(isFolderTrusted(root)).toBe(false)
  })
})

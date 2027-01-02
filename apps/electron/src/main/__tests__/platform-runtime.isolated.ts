import { afterEach, describe, expect, it, mock, spyOn } from 'bun:test'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { ElectronPlatformOptions } from '../platform'
import { resolveBackendRuntimePaths } from '@nexgile/shared/agent/backend/internal/runtime-resolver'

// Keep this test independent of image/native-service initialization.
mock.module('@nexgile/server-core/services', () => ({ ensureDecodableImage: async (value: unknown) => value }))
// what opens an address asks with a window of Electron, and there is none here
mock.module('electron', () => ({ dialog: {}, shell: {} }))
const { createElectronPlatform } = await import('../platform')

describe('Electron backend runtime location', () => {
  const roots: string[] = []
  afterEach(() => {
    mock.restore()
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
  })

  for (const isPackaged of [false, true]) {
    it(`finds the Pi server from the app location with an unrelated launch directory (packaged=${isPackaged})`, () => {
      const root = mkdtempSync(join(tmpdir(), 'nexgile-platform-runtime-'))
      roots.push(root)
      const appRoot = join(root, 'repo', 'apps', 'electron')
      const serverPath = isPackaged
        ? join(appRoot, 'resources', 'pi-agent-server', 'index.js')
        : join(root, 'repo', 'packages', 'pi-agent-server', 'dist', 'index.js')
      mkdirSync(appRoot, { recursive: true })
      mkdirSync(dirname(serverPath), { recursive: true })
      writeFileSync(serverPath, '// Pi server fixture')
      spyOn(process, 'cwd').mockReturnValue(join(root, 'unrelated-launch-directory'))

      const platform = createElectronPlatform({
        app: { isPackaged, getAppPath: () => appRoot, getVersion: () => '0.0.0-test' },
        nativeImage: {}, shell: {}, nativeTheme: {}, logger: {}, isDebugMode: true,
      } as unknown as ElectronPlatformOptions)

      expect(platform.appRootPath).toBe(appRoot)
      expect(resolveBackendRuntimePaths(platform).piServerPath).toBe(serverPath)
    })
  }
})

/**
 * #87 (KR-133): "Export logs" debug zip and log folder listing.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { unzipSync, strFromU8 } from 'fflate'
import { buildDebugZip, buildSystemInfo, debugZipFileName, listLogFiles, resolveExportFolder, writeDebugZip } from '../diagnostics'

let dir: string
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'diag-')) })
afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

describe('listLogFiles', () => {
  it('lists .log, rotated .log.1 and .jsonl files sorted, and skips the rest', () => {
    writeFileSync(join(dir, 'main.log'), 'a')
    writeFileSync(join(dir, 'output-mcp.log.1'), 'bb')
    writeFileSync(join(dir, 'events.jsonl'), 'ccc')
    writeFileSync(join(dir, 'config.json'), '{}')
    mkdirSync(join(dir, 'sub.log'))
    expect(listLogFiles(dir).map(f => [f.name, f.bytes])).toEqual([
      ['events.jsonl', 3],
      ['main.log', 1],
      ['output-mcp.log.1', 2],
    ])
    expect(listLogFiles(join(dir, 'missing'))).toEqual([])
    expect(listLogFiles(null)).toEqual([])
  })
})

describe('buildDebugZip', () => {
  it('zips the log groups with secrets redacted, plus system-info.json and README.txt', () => {
    writeFileSync(join(dir, 'main.log'), 'started\nAuthorization: Bearer abcdefghijklmnop123\n')
    writeFileSync(join(dir, 'output-mcp.log'), '{"message":"api_key=topsecret99"}\n')
    const { data, files } = buildDebugZip({
      groups: [
        { folder: 'app-logs', files: [{ name: 'main.log', path: join(dir, 'main.log') }] },
        { folder: 'nexgile-logs', files: [
          { name: 'output-mcp.log', path: join(dir, 'output-mcp.log') },
          { name: 'gone.log', path: join(dir, 'gone.log') },
        ] },
      ],
      systemInfo: { app: { version: '1.2.3' } },
    })
    expect(files).toEqual(['app-logs/main.log', 'nexgile-logs/output-mcp.log', 'system-info.json', 'README.txt'])
    const unzipped = unzipSync(data)
    const mainLog = strFromU8(unzipped['app-logs/main.log']!)
    expect(mainLog).toContain('started')
    expect(mainLog).not.toContain('abcdefghijklmnop123')
    expect(strFromU8(unzipped['nexgile-logs/output-mcp.log']!)).not.toContain('topsecret99')
    expect(JSON.parse(strFromU8(unzipped['system-info.json']!))).toEqual({ app: { version: '1.2.3' } })
    expect(strFromU8(unzipped['README.txt']!)).toContain('nexgile-logs/gone.log')
  })

  it('writeDebugZip saves a timestamped zip in the target folder', () => {
    const target = join(dir, 'Downloads')
    const result = writeDebugZip(target, { groups: [], systemInfo: {} }, new Date(2026, 10, 9, 8, 5, 3))
    expect(result.path).toBe(join(target, 'nexgile-code-logs-20261109-080503.zip'))
    expect(readFileSync(result.path).byteLength).toBe(result.bytes)
    expect(Object.keys(unzipSync(readFileSync(result.path)))).toEqual(['system-info.json', 'README.txt'])
  })
})

describe('buildSystemInfo', () => {
  it('lists workspaces and sources without URLs, headers or credentials', () => {
    const info = buildSystemInfo({
      appVersion: '0.15.8',
      versions: { ...process.versions, electron: '39.0.0', chrome: '140' } as NodeJS.ProcessVersions,
      isPackaged: true,
      isDebugMode: false,
      locale: 'en-US',
      updateInfo: { available: false },
      workspaces: [{ id: 'w1', name: 'Work', rootPath: '/tmp/w1' }],
      loadSources: () => [
        { config: { slug: 'linear', type: 'mcp', enabled: true, connectionStatus: 'connected', mcp: { transport: 'http', url: 'https://mcp.linear.app/sse?token=abc', headers: { Authorization: 'x' } } } },
        { config: { slug: 'local', type: 'mcp', enabled: false, connectionStatus: 'failed', connectionError: 'token=hunter22 rejected', mcp: { transport: 'stdio', command: 'npx', args: ['--key', 'secret'], env: { API_KEY: 'k' } } } },
      ],
    })
    expect(info.app).toMatchObject({ version: '0.15.8', packaged: true, electron: '39.0.0' })
    const text = JSON.stringify(info)
    for (const secret of ['mcp.linear.app', 'Authorization', 'secret', 'API_KEY', 'hunter22']) expect(text).not.toContain(secret)
    expect((info.workspaces as Array<{ sources: unknown[] }>)[0]!.sources).toEqual([
      { slug: 'linear', type: 'mcp', transport: 'http', enabled: true, connectionStatus: 'connected' },
      { slug: 'local', type: 'mcp', transport: 'stdio', command: 'npx', enabled: false, connectionStatus: 'failed', connectionError: 'token=[REDACTED] rejected' },
    ])
    expect(info.workItems).toBeUndefined()
  })

  it("HND-03: carries the Work items' counts, no keys or text", () => {
    const info = buildSystemInfo({
      appVersion: '1.0.0',
      versions: process.versions,
      isPackaged: false,
      isDebugMode: false,
      locale: 'en-US',
      updateInfo: null,
      workspaces: [],
      loadSources: () => [],
      workItems: { syncCalls: 7, outboxSize: 2, outboxSends: 3, activeRuns: 1 },
    })
    expect(info.workItems).toEqual({ syncCalls: 7, outboxSize: 2, outboxSends: 3, activeRuns: 1 })
  })
})

describe('debugZipFileName', () => {
  it('uses local date and time', () => {
    expect(debugZipFileName(new Date(2026, 0, 2, 3, 4, 5))).toBe('nexgile-code-logs-20260102-030405.zip')
  })
})

describe('resolveExportFolder', () => {
  it('uses the Downloads folder Electron reports', () => {
    expect(resolveExportFolder('/home/a/Downloads', '/home/a')).toBe('/home/a/Downloads')
    expect(resolveExportFolder('/home/a/Téléchargements', '/home/a')).toBe('/home/a/Téléchargements')
  })
  it('falls back to <home>/Downloads when Electron reports the home folder', () => {
    expect(resolveExportFolder('/home/a', '/home/a')).toBe(join('/home/a', 'Downloads'))
    expect(resolveExportFolder('/home/a/', '/home/a')).toBe(join('/home/a', 'Downloads'))
    expect(resolveExportFolder('', '/home/a')).toBe(join('/home/a', 'Downloads'))
  })
})

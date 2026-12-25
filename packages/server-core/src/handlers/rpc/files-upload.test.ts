/**
 * `file:uploadToWorkspace` (WEB-02 step 4): where an upload lands, the names it is written under,
 * the input it refuses, the clean-up after a failed write, and its place in the routing and
 * cloud tables.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join, relative, sep } from 'node:path'
import { addWorkspace } from '@nexgile/shared/config'
import { loadStoredConfig, saveConfig } from '@nexgile/shared/config/storage'
import { isLocalOnly, isRemoteEligible, maxAttachmentBytes, RPC_CHANNELS, runtimeMaxMessageBytes } from '@nexgile/shared/protocol'
import { cloudChannel } from '@nexgile/shared/protocol/cloud-availability'
import { registerFilesHandlers } from './files'
import { uploadFileName, WORKSPACE_UPLOADS_DIR, WorkspaceUploadError, writeWorkspaceUpload, type UploadFileSystem } from './files-upload'
import type { RpcServer } from '../../transport'
import type { HandlerDeps } from '../handler-deps'

const b64 = (text: string | Buffer) => Buffer.from(text).toString('base64')
const MAX = 1024

let root: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'upload-ws-'))
})
afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

/** Every file under the uploads folder, relative to it. */
function uploadsListing(): string[] {
  const uploads = join(root, WORKSPACE_UPLOADS_DIR)
  if (!existsSync(uploads)) return []
  return readdirSync(uploads, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile())
    .map(entry => relative(uploads, join(entry.parentPath, entry.name)))
}

async function refusal(promise: Promise<unknown>): Promise<WorkspaceUploadError> {
  try {
    await promise
  } catch (error) {
    expect(error).toBeInstanceOf(WorkspaceUploadError)
    return error as WorkspaceUploadError
  }
  throw new Error('expected the upload to be refused')
}

describe('writeWorkspaceUpload', () => {
  it('writes to .nexgile/uploads/<uuid>/<name> with the same bytes', async () => {
    const bytes = Buffer.from(Array.from({ length: 300 }, (_, i) => i % 256))
    const { path, bytes: size } = await writeWorkspaceUpload(root, { name: 'report.bin', base64: b64(bytes) }, { maxBytes: MAX, folderName: () => 'f1' })
    expect(path).toBe(join(root, '.nexgile', 'uploads', 'f1', 'report.bin'))
    expect(size).toBe(300)
    expect(createHash('sha256').update(readFileSync(path)).digest('hex')).toBe(createHash('sha256').update(bytes).digest('hex'))
  })

  it('keeps a name with path parts inside its folder: ../../etc/passwd is written as passwd', async () => {
    const { path } = await writeWorkspaceUpload(root, { name: '../../etc/passwd', base64: b64('x') }, { maxBytes: MAX })
    expect(relative(join(root, WORKSPACE_UPLOADS_DIR), path).split(sep)).toEqual([expect.stringMatching(/^[0-9a-f-]{36}$/), 'passwd'])
    expect(existsSync(join(root, '..', 'etc', 'passwd.upload-test'))).toBe(false)
  })

  it('names: NUL and newlines removed, leading dots dropped, backslashes stripped, long names keep their end', () => {
    expect(uploadFileName('.env')).toBe('env')
    expect(uploadFileName('a\u0000b\nc\r.txt')).toBe('abc.txt')
    // SEC-013: with it, the name shows as "invoice_exe.png"
    expect(uploadFileName('invoice_\u202Egnp.exe')).toBe('invoice_gnp.exe')
    expect(uploadFileName('\u05D3\u05D5\u05D7.pdf')).toBe('\u05D3\u05D5\u05D7.pdf')
    // On Windows a backslash separates folders, so only the last part is kept
    expect(uploadFileName('..\\..\\windows\\win.ini')).toBe(process.platform === 'win32' ? 'win.ini' : 'windowswin.ini')
    expect(uploadFileName('/')).toMatch(/^asset_[0-9a-f]{8}$/)
    const long = `${'n'.repeat(300)}.pdf`
    expect(uploadFileName(long)).toHaveLength(120)
    expect(uploadFileName(long).endsWith('.pdf')).toBe(true)
  })

  it('refuses an empty file and contents that decode to nothing, writing nothing', async () => {
    expect((await refusal(writeWorkspaceUpload(root, { name: 'a.txt', base64: '' }, { maxBytes: MAX }))).code).toBe('empty')
    expect((await refusal(writeWorkspaceUpload(root, { name: 'a.txt', base64: '====' }, { maxBytes: MAX }))).code).toBe('empty')
    expect((await refusal(writeWorkspaceUpload(root, { name: 'a.txt', base64: '!!!!' }, { maxBytes: MAX }))).code).toBe('empty')
    expect(uploadsListing()).toEqual([])
    expect(existsSync(join(root, '.nexgile'))).toBe(false)
  })

  it('refuses input that is not a name and base64 contents', async () => {
    for (const input of [null, 'text', 42, {}, { name: 'a' }, { base64: b64('x') }, { name: 3, base64: b64('x') }, { name: 'a', base64: 3 }]) {
      expect((await refusal(writeWorkspaceUpload(root, input, { maxBytes: MAX }))).code).toBe('bad_input')
    }
    expect(uploadsListing()).toEqual([])
  })

  it('refuses a file over the limit, by its decoded size or before decoding a far larger body', async () => {
    expect((await refusal(writeWorkspaceUpload(root, { name: 'big', base64: b64(Buffer.alloc(MAX + 1, 1)) }, { maxBytes: MAX }))).code).toBe('too_large')
    expect((await refusal(writeWorkspaceUpload(root, { name: 'big', base64: 'A'.repeat(MAX * 4) }, { maxBytes: MAX }))).code).toBe('too_large')
    // Exactly the limit is accepted
    await writeWorkspaceUpload(root, { name: 'edge', base64: b64(Buffer.alloc(MAX, 1)) }, { maxBytes: MAX })
    expect(uploadsListing()).toHaveLength(1)
  })

  it('puts two uploads with the same name in two folders', async () => {
    const first = await writeWorkspaceUpload(root, { name: 'notes.txt', base64: b64('one') }, { maxBytes: MAX })
    const second = await writeWorkspaceUpload(root, { name: 'notes.txt', base64: b64('two') }, { maxBytes: MAX })
    expect(first.path).not.toBe(second.path)
    expect(readFileSync(first.path, 'utf8')).toBe('one')
    expect(readFileSync(second.path, 'utf8')).toBe('two')
  })

  it('leaves no file and no folder behind when the write fails (ENOSPC)', async () => {
    const real: UploadFileSystem = await import('node:fs/promises')
    const failing: UploadFileSystem = {
      mkdir: real.mkdir,
      rm: real.rm,
      realpath: real.realpath,
      writeFile: async (path, data, options) => {
        // Part of the file reaches the disk, then the disk is full
        await real.writeFile(path, data.subarray(0, 10), options)
        throw Object.assign(new Error('no space left on device'), { code: 'ENOSPC' })
      },
    }
    const error = await refusal(writeWorkspaceUpload(root, { name: 'big.log', base64: b64('x'.repeat(100)) }, { maxBytes: MAX, fs: failing, folderName: () => 'f2' }))
    expect(error.code).toBe('write_failed')
    expect(error.message).toContain('ENOSPC')
    expect(uploadsListing()).toEqual([])
    expect(existsSync(join(root, WORKSPACE_UPLOADS_DIR, 'f2'))).toBe(false)
  })

  it('refuses an uploads folder that is a link to outside the workspace', async () => {
    const outside = mkdtempSync(join(tmpdir(), 'upload-outside-'))
    try {
      mkdirSync(join(root, '.nexgile'), { recursive: true })
      symlinkSync(outside, join(root, WORKSPACE_UPLOADS_DIR), 'dir')
      expect((await refusal(writeWorkspaceUpload(root, { name: 'a.txt', base64: b64('x') }, { maxBytes: MAX }))).code).toBe('outside_workspace')
      expect(readdirSync(outside)).toEqual([])
    } finally {
      rmSync(outside, { recursive: true, force: true })
    }
  })
})

describe('the file:uploadToWorkspace handler', () => {
  beforeEach(() => {
    // addWorkspace writes config.json: only into the run's throwaway config dir (test preload)
    if (!loadStoredConfig()) saveConfig({ workspaces: [], activeWorkspaceId: null, activeSessionId: null } as never)
  })

  function handler(deps: Partial<HandlerDeps> = {}) {
    const handlers = new Map<string, (...args: any[]) => Promise<any>>()
    const logs: string[] = []
    registerFilesHandlers(
      { handle: (channel: string, fn: any) => handlers.set(channel, fn) } as unknown as RpcServer,
      { platform: { logger: { info: (m: string) => logs.push(m), warn() {}, error() {}, debug() {} } }, ...deps } as unknown as HandlerDeps,
    )
    return { upload: handlers.get(RPC_CHANNELS.file.UPLOAD_TO_WORKSPACE)!, logs }
  }

  it('writes into the named workspace and logs the size, never the name', async () => {
    const workspace = addWorkspace({ name: 'Upload handler', rootPath: root })
    const { upload, logs } = handler()
    const { path } = await upload({ workspaceId: workspace.id }, workspace.id, { name: 'secret-plan.txt', base64: b64('hello') })
    // The workspace's root (a new workspace's is the `.nexgile` folder inside the one picked)
    expect(path.startsWith(join(workspace.rootPath, WORKSPACE_UPLOADS_DIR) + sep)).toBe(true)
    expect(readFileSync(path, 'utf8')).toBe('hello')
    expect(logs.join('\n')).not.toContain('secret-plan')
    expect(logs.join('\n')).toContain('about 0 MB')
  })

  it('refuses another workspace than the caller\'s, an unknown workspace and a missing one', async () => {
    const workspace = addWorkspace({ name: 'Upload owner', rootPath: root })
    const { upload } = handler()
    await expect(upload({ workspaceId: 'someone-else' }, workspace.id, { name: 'a', base64: b64('x') })).rejects.toThrow('only to the workspace')
    await expect(upload({}, 'no-such-workspace', { name: 'a', base64: b64('x') })).rejects.toThrow('Workspace not found')
    await expect(upload({}, '', { name: 'a', base64: b64('x') })).rejects.toThrow('needs its workspace')
    expect(existsSync(join(workspace.rootPath, WORKSPACE_UPLOADS_DIR))).toBe(false)
  })

  it('uses the attachment limit of the message size', async () => {
    const workspace = addWorkspace({ name: 'Upload limit', rootPath: root })
    const { upload } = handler()
    const limit = maxAttachmentBytes(runtimeMaxMessageBytes())
    const tooBig = Buffer.alloc(limit + 1, 7).toString('base64')
    await expect(upload({ workspaceId: workspace.id }, workspace.id, { name: 'big.bin', base64: tooBig })).rejects.toThrow(`larger than ${limit} bytes`)
  })
})

describe('file:uploadToWorkspace in the protocol tables', () => {
  it('is remote-eligible, so the runner that owns the workspace answers it', () => {
    expect(RPC_CHANNELS.file.UPLOAD_TO_WORKSPACE).toBe('file:uploadToWorkspace')
    expect(isRemoteEligible(RPC_CHANNELS.file.UPLOAD_TO_WORKSPACE)).toBe(true)
    expect(isLocalOnly(RPC_CHANNELS.file.UPLOAD_TO_WORKSPACE)).toBe(false)
  })

  it('is offered on a cloud runner to editors (RUN-10)', () => {
    expect(cloudChannel(RPC_CHANNELS.file.UPLOAD_TO_WORKSPACE)).toMatchObject({ host: 'runner', status: 'available', minRole: 'editor', kind: 'invoke' })
  })
})

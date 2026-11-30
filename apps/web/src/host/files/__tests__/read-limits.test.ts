/**
 * WEB-09 step 2: every file read the web host makes asks `file:stat` first and reads only what one
 * answer carries; over the limit it rejects with `HostFileTooLargeError` and sends no read.
 */
import { describe, expect, test } from 'bun:test'
import { setupI18n } from '@nexgile/shared/i18n'
import en from '@nexgile/shared/i18n/locales/en.json' with { type: 'json' }
import { DEFAULT_MAX_MESSAGE_BYTES, fileTooLargeOf, formatAttachmentBytes, maxAttachmentBytes, RPC_CHANNELS } from '@nexgile/shared/protocol'
import { CHANNEL_MAP } from '@nexgile/app-ui/transport/channel-map'
import { setupHost } from '../../__tests__/fakes'
import { HostFileTooLargeError, readLimitBytes } from '../read-limits'

setupI18n()

const LIMIT = maxAttachmentBytes(16 * 1024 * 1024)
const PATH = '/work/agents/site/big.pdf'

function hostWithFile(size: number, options: Parameters<typeof setupHost>[0] = {}) {
  const crumbs: unknown[] = []
  const setup = setupHost({ ...options, deps: { crash: { enabled: true, consentChanged: () => {}, captureException: () => {}, addBreadcrumb: crumb => { crumbs.push(crumb) } }, ...options.deps } })
  setup.client.state = { ...setup.client.state, maxMessageBytes: 16 * 1024 * 1024 }
  setup.client.answers.set(RPC_CHANNELS.file.STAT, () => ({ size, mtimeMs: 1, kind: 'file' }))
  setup.client.answers.set(RPC_CHANNELS.file.READ_BINARY, () => new Uint8Array([1, 2, 3]))
  setup.client.answers.set(RPC_CHANNELS.file.READ_DATA_URL, () => 'data:image/png;base64,AA==')
  setup.client.answers.set(RPC_CHANNELS.file.READ, () => '# notes')
  return { ...setup, crumbs }
}

const channelsAsked = (client: { invoked: Array<[string, unknown[]]> }) => client.invoked.map(([channel]) => channel).filter(channel => channel.startsWith('file:'))

describe('readLimitBytes', () => {
  test('70% of the runner\'s message limit; the default limit before a handshake or for a bad value', () => {
    expect(readLimitBytes(16 * 1024 * 1024)).toBe(11_744_051)
    expect(readLimitBytes(1000)).toBe(700)
    for (const bad of [undefined, 0, -1, Number.NaN, Number.POSITIVE_INFINITY]) expect(readLimitBytes(bad)).toBe(maxAttachmentBytes(DEFAULT_MAX_MESSAGE_BYTES))
  })
})

describe('reads with a size check first', () => {
  test('stat, then the read, for each of readFileBinary, readFileDataUrl and readFile', async () => {
    const { api, client } = hostWithFile(1234)
    expect(await api.readFileBinary(PATH)).toEqual(new Uint8Array([1, 2, 3]))
    expect(await api.readFileDataUrl(PATH)).toBe('data:image/png;base64,AA==')
    expect(await api.readFile(PATH)).toBe('# notes')
    expect(channelsAsked(client)).toEqual(['file:stat', 'file:readBinary', 'file:stat', 'file:readDataUrl', 'file:stat', 'file:read'])
    expect(client.invoked.filter(([channel]) => channel === 'file:stat').every(([, args]) => args[0] === PATH)).toBe(true)
  })

  test('exactly at the limit is read; one byte over rejects with the size and limit and sends no read', async () => {
    const atLimit = hostWithFile(LIMIT)
    expect(await atLimit.api.readFileBinary(PATH)).toBeInstanceOf(Uint8Array)

    const over = hostWithFile(LIMIT + 1)
    for (const read of [over.api.readFileBinary, over.api.readFileDataUrl, over.api.readFile]) {
      const error = await read(PATH).then(() => null, (e: unknown) => e)
      expect(error).toBeInstanceOf(HostFileTooLargeError)
      expect(fileTooLargeOf(error)).toEqual({ code: 'file_too_large', size: LIMIT + 1, limit: LIMIT, downloadable: false })
      expect((error as HostFileTooLargeError).use).toBe('preview')
      expect((error as Error).message).toBe(en['web.files.tooLargeToPreview'].replace('{{size}}', formatAttachmentBytes(LIMIT + 1)).replace('{{limit}}', formatAttachmentBytes(LIMIT)))
    }
    expect(channelsAsked(over.client)).toEqual(['file:stat', 'file:stat', 'file:stat'])
  })

  test('a 20 MB PDF: the error says 20.0 MB and 11.7 MB, and a breadcrumb notes kind and size in MB, never the path', async () => {
    const { api, crumbs } = hostWithFile(20_000_000)
    await expect(api.readFileBinary(PATH)).rejects.toThrow('This file is 20.0 MB. Files up to 11.7 MB open in the browser for now.')
    expect(crumbs).toEqual([{ category: 'files', message: 'file_too_large', data: { area: 'files', kind: 'preview', sizeMb: 20 } }])
    expect(JSON.stringify(crumbs)).not.toContain('big.pdf')
  })

  test('the limit follows the handshake\'s maxMessageBytes', async () => {
    const { api, client } = hostWithFile(800)
    client.state = { ...client.state, maxMessageBytes: 1000 }
    await expect(api.readFileBinary(PATH)).rejects.toBeInstanceOf(HostFileTooLargeError)
    client.state = { ...client.state, maxMessageBytes: 2000 }
    expect(await api.readFileBinary(PATH)).toBeInstanceOf(Uint8Array)
  })

  test('a folder or other kind is read as before (the runner answers its own error)', async () => {
    const { api, client } = hostWithFile(0)
    client.answers.set(RPC_CHANNELS.file.STAT, () => ({ size: 0, mtimeMs: 1, kind: 'directory' }))
    client.answers.set(RPC_CHANNELS.file.READ, () => Promise.reject(new Error('Failed to read file: EISDIR')))
    await expect(api.readFile('/work/site')).rejects.toThrow('EISDIR')
  })

  test('a refused or missing path: the stat\'s error, no read, and a breadcrumb with only the code', async () => {
    const { api, client, crumbs } = hostWithFile(10)
    client.answers.set(RPC_CHANNELS.file.STAT, () => Promise.reject(Object.assign(new Error('Access denied: /etc/passwd is outside allowed directories'), { code: 'HANDLER_ERROR' })))
    await expect(api.readFileBinary('/etc/passwd')).rejects.toThrow('Access denied')
    expect(channelsAsked(client)).toEqual(['file:stat'])
    expect(crumbs).toEqual([{ category: 'files', message: 'file_read_failed', data: { area: 'files', code: 'HANDLER_ERROR' } }])
  })

  test('a file that grew past the limit after the stat: the runner\'s TRANSFER_TOO_LARGE becomes the too-large error', async () => {
    const { api, client } = hostWithFile(LIMIT - 10)
    client.answers.set(RPC_CHANNELS.file.READ_BINARY, () => Promise.reject(Object.assign(new Error('The answer is 17.0 MB, more than one message can carry (16.8 MB).'), { code: 'TRANSFER_TOO_LARGE' })))
    const error = await api.readFileBinary(PATH).then(() => null, (e: unknown) => e)
    expect(fileTooLargeOf(error)).toMatchObject({ size: LIMIT + 1, limit: LIMIT })
  })

  test('a read that fails mid-way rejects with its error and notes the code', async () => {
    const { api, client, crumbs } = hostWithFile(10)
    client.answers.set(RPC_CHANNELS.file.READ_BINARY, () => Promise.reject(new Error('Connection lost')))
    await expect(api.readFileBinary(PATH)).rejects.toThrow('Connection lost')
    expect(crumbs).toEqual([{ category: 'files', message: 'file_read_failed', data: { area: 'files', code: 'unknown' } }])
  })

  test('a cloud runner without file:stat (older) is read as before, with no stat', async () => {
    const { api, client } = hostWithFile(LIMIT * 2, { kind: 'cloud-runner', registered: [RPC_CHANNELS.file.READ_BINARY, RPC_CHANNELS.file.READ] })
    expect(await api.readFileBinary(PATH)).toBeInstanceOf(Uint8Array)
    expect(channelsAsked(client)).toEqual(['file:readBinary'])
  })

  test('the reads stay runner methods (the coverage table): the web host lists none of them as its own', () => {
    const { host } = hostWithFile(1)
    for (const method of ['readFileBinary', 'readFileDataUrl', 'readFile']) expect(host.browserMethods.has(method)).toBe(false)
  })

  test('the desktop is untouched: its channel map still sends each read straight to its channel', () => {
    expect(CHANNEL_MAP.readFileBinary.channel).toBe(RPC_CHANNELS.file.READ_BINARY)
    expect(CHANNEL_MAP.readFileDataUrl.channel).toBe(RPC_CHANNELS.file.READ_DATA_URL)
    expect(CHANNEL_MAP.readFile.channel).toBe(RPC_CHANNELS.file.READ)
    expect(CHANNEL_MAP.statFile.channel).toBe(RPC_CHANNELS.file.STAT)
  })
})

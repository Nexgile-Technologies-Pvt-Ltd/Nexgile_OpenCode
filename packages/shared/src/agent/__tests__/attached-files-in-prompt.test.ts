/** What an agent of either engine is told of the files of a message: a picture that it sees has a place as well, and one that it does not see is no secret (#2305). */
import { afterAll, describe, expect, it } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { aboutAttached } from '../../utils/attached-file.ts'
import type { FileAttachment } from '../../utils/files.ts'
import type { BackendConfig } from '../backend/types.ts'
import type { ClaudeAgent } from '../claude-agent.ts'
import { buildSDKUserMessage, buildTextPrompt, mapImageMediaType } from '../claude-agent/prompt-building.ts'
import { ensureConfigDir } from '../../config/storage.ts'
import { PiAgent } from '../pi-agent.ts'

ensureConfigDir()

const dir = mkdtempSync(join(tmpdir(), 'attached-files-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const logo: FileAttachment = { type: 'image', path: 'logo.svg', name: 'logo.svg', mimeType: 'image/png', size: 9, base64: 'UE5H', storedPath: '/chat/1_logo.png', originalPath: '/chat/1_original_logo.svg' }
const fax: FileAttachment = { type: 'image', path: 'fax.tif', name: 'fax.tif', mimeType: 'image/png', size: 9, base64: 'RkFY', storedPath: '/chat/2_fax.png', originalPath: '/chat/2_original_fax.tif', inside: ['/chat/2_fax-page-2.png', '/chat/2_fax-page-3.png'] }
const offer: FileAttachment = { type: 'office', path: 'offer.docx', name: 'offer.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', size: 9, storedPath: '/chat/3_offer.docx', markdownPath: '/chat/3_offer.docx.md' }

const ABOUT = {
  logo: '[Attached image: logo.svg]\n[Stored at: /chat/1_original_logo.svg]\n[You are shown this copy of it: /chat/1_logo.png]',
  fax: '[Attached image: fax.tif]\n[Stored at: /chat/2_original_fax.tif]\n[You are shown this copy of it: /chat/2_fax.png]\n[It has more pages. You are shown the first, and the next 2 are pictures at: /chat/2_fax-page-2.png, /chat/2_fax-page-3.png]',
  offer: '[Attached file: offer.docx]\n[Stored at: /chat/3_offer.docx]\n[Markdown version: /chat/3_offer.docx.md]',
}
const UNSEEN = '[You are not shown this image: the model in use takes no images, or it could not be read]'

describe('the lines about a file', () => {
  it('a picture that is shown as it is has one place', () => {
    expect(aboutAttached({ name: 'board.png', mimeType: 'image/png', base64: 'UE5H', storedPath: '/chat/board.png' })).toBe('[Attached image: board.png]\n[Stored at: /chat/board.png]')
  })

  it('of one that is not shown the agent knows where it is, and that it has not seen it', () => {
    expect(aboutAttached({ ...logo, base64: undefined })).toBe(`[Attached image: logo.svg]\n[Stored at: /chat/1_original_logo.svg]\n[A copy as a plain picture: /chat/1_logo.png]\n${UNSEEN}`)
  })

  it('a file that lies nowhere has none', () => {
    expect(aboutAttached({ name: 'x.txt', mimeType: 'text/plain' })).toBeNull()
  })
})

/** The made-up program keeps each message that it is sent. */
const SERVER = (heard: string) => `
  const { appendFileSync } = require('node:fs')
  const say = message => process.stdout.write(JSON.stringify(message) + '\\n')
  require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
    const message = JSON.parse(line)
    if (message.type === 'init') say({ type: 'ready' })
    if (message.type === 'set_auto_compaction') say({ type: 'set_auto_compaction_result', id: message.id, success: true, enabled: true })
    if (message.type === 'prompt') { appendFileSync(${JSON.stringify(heard)}, line + '\\n'); say({ type: 'event', event: { type: 'agent_start' } }); say({ type: 'event', event: { type: 'agent_end', messages: [] } }) }
    if (message.type === 'shutdown') process.exit(0)
  })
`

it('Pi: pictures are shown, and each file is named with its place', async () => {
  const [server, heard] = [join(dir, 'server.cjs'), join(dir, 'heard')]
  writeFileSync(server, SERVER(heard))
  const agent = new PiAgent({
    provider: 'pi', providerType: 'pi_compat', authType: 'none', isHeadless: true,
    workspace: { id: 'ws-test', name: 'Test', rootPath: dir },
    session: { id: 'chat', workspaceRootPath: dir, createdAt: 0, lastUsedAt: 0, workingDirectory: dir, sdkCwd: dir },
    runtime: { paths: { piServer: server, node: process.execPath }, baseUrl: 'http://127.0.0.1:9/v1', customEndpoint: { api: 'openai-completions' } },
  } as unknown as BackendConfig)
  try {
    for await (const event of agent.chat('Put the logo on the page', [logo, fax, offer, { ...logo, name: 'unseen.svg', base64: undefined }])) expect(event.type).not.toBe('error')
    const prompt = JSON.parse(readFileSync(heard, 'utf8').trim()) as { message: string; images: { data: string }[] }
    for (const about of Object.values(ABOUT)) expect(prompt.message).toContain(about)
    expect(prompt.message).toContain(UNSEEN)
    expect(prompt.images.map(({ data }) => data)).toEqual(['UE5H', 'RkFY'])
  } finally {
    agent.destroy()
  }
}, 30_000)

it('Claude: the same lines stand before the picture, and in a message of text alone', () => {
  const self = {
    modeSessionId: 'chat', workspaceRootPath: dir, debug: () => {}, memoryPolicyNotice: () => null,
    promptBuilder: { buildContextParts: () => [] }, sourceManager: { formatSourceState: () => '' },
    mapImageMediaType,
  } as unknown as ClaudeAgent
  const blocks = buildSDKUserMessage.call(self, 'Put the logo on the page', [logo, offer]).message.content as { type: string; text?: string; source?: { media_type: string } }[]
  expect(blocks.map(({ text, source }) => text ?? source?.media_type)).toEqual([ABOUT.logo, 'image/png', ABOUT.offer, 'Put the logo on the page'])
  expect(buildTextPrompt.call(self, 'Read it', [offer])).toBe(`${ABOUT.offer}\n\nRead it`)
})

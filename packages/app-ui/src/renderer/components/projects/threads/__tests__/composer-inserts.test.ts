/** #1113: the workstream's Browser panel said "Sent to chat", and the picture and its notes reached no message box. */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { projectBrowserDockId } from '@nexgile/shared/projects/browser-dock'
import { listenForInserts } from '../composer-inserts'

const send = (target: EventTarget, name: string, detail: unknown) => target.dispatchEvent(new CustomEvent(name, { detail }))
const picture = { type: 'image', path: 'browser-annotated.png', name: 'browser-annotated.png', mimeType: 'image/png', size: 3, base64: 'AAAA' }

describe('what the Browser panel sends to the workstream chat', () => {
  test('reaches its message box, under the id of the coordinator\'s chat or of the panel', () => {
    const target = new EventTarget()
    const got: unknown[] = []
    const dock = projectBrowserDockId('ws', 'p1')
    const end = listenForInserts(target, ['coordinator-chat', dock], {
      onText: (text, append) => got.push([text, append]),
      onFiles: files => got.push(files.map(file => file.name)),
    })
    send(target, 'craft:insert-text', { text: 'Say platform 6 too', sessionId: 'coordinator-chat', append: true })
    send(target, 'craft:add-attachments', { attachments: [picture], sessionId: dock })
    expect(got).toEqual([['Say platform 6 too', true], ['browser-annotated.png']])

    // Another chat's, one for whichever box is in front, and nothing after the box is gone
    send(target, 'craft:insert-text', { text: 'x', sessionId: 'another-chat' })
    send(target, 'craft:insert-text', { text: 'x' })
    end()
    send(target, 'craft:insert-text', { text: 'x', sessionId: dock })
    expect(got).toHaveLength(2)
  })

  test('is what the workstream\'s message box listens for', () => {
    expect(readFileSync(join(import.meta.dir, '../ProjectChatComposer.tsx'), 'utf8')).toContain('listenForInserts(window, insertsFor')
  })
})

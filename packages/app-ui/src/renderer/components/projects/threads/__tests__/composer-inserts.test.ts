/** #1113: the workstream's Browser panel said "Sent to chat", and the picture and its notes reached no message box. */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { projectBrowserDockId } from '@nexgile/shared/projects/browser-dock'
import { listenForInserts, withInserted } from '../composer-inserts'

const send = (target: EventTarget, name: string, detail: unknown) => target.dispatchEvent(new CustomEvent(name, { detail }))
const picture = { type: 'image', path: 'browser-annotated.png', name: 'browser-annotated.png', mimeType: 'image/png', size: 3, base64: 'AAAA' }

describe('what the Browser panel sends to the workstream chat', () => {
  test('reaches its message box, under the id of the coordinator\'s chat or of the panel', () => {
    const target = new EventTarget()
    const got: unknown[] = []
    const dock = projectBrowserDockId('ws', 'p1')
    const end = listenForInserts(target, ['coordinator-chat', dock], {
      onText: text => got.push(text),
      onFiles: files => got.push(files.map(file => file.name)),
    })
    send(target, 'craft:insert-text', { text: 'Say platform 6 too', sessionId: 'coordinator-chat' })
    send(target, 'craft:add-attachments', { attachments: [picture], sessionId: dock })
    expect(got).toEqual(['Say platform 6 too', ['browser-annotated.png']])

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

describe('what another part of the app puts into a message box', () => {
  test('goes below what the person already wrote, and never replaces it (#1121)', () => {
    expect(withInserted('', 'Rerun e2e/leak.spec.ts')).toBe('Rerun e2e/leak.spec.ts')
    expect(withInserted('  \n', '[skill:report-a-leak] ')).toBe('[skill:report-a-leak] ')
    expect(withInserted('Look at this button 🚰\n', 'Rerun e2e/leak.spec.ts')).toBe('Look at this button 🚰\n\nRerun e2e/leak.spec.ts')
  })

  test('is put in the same way in both message boxes', () => {
    const chat = readFileSync(join(import.meta.dir, '../../../app-shell/input/FreeFormInput.tsx'), 'utf8')
    expect(chat).toContain('withInserted(inputRef.current, coerceInputText(e.detail?.text))')
    expect(readFileSync(join(import.meta.dir, '../ProjectChatComposer.tsx'), 'utf8')).toContain('setText(withInserted(text, inserted))')
  })
})

import { describe, expect, it } from 'bun:test'
import type { StoredAttachment } from '@nexgile/core/types'
import type { FileAttachment } from '../dto.ts'
import { toSend, toStore } from '../sent-attachments.ts'

const log: FileAttachment = { type: 'text', path: 'server.log', name: 'server.log', mimeType: 'text/plain', size: 6, base64: 'aMOkbGxv', text: 'hällo' }
const photo: FileAttachment = { type: 'image', path: 'whiteboard.heic', name: 'whiteboard.heic', mimeType: 'image/heic', size: 9, base64: 'AAAA' }
const kept = (file: FileAttachment, more: Partial<StoredAttachment> = {}): StoredAttachment => ({ id: 'a1', type: file.type, name: file.name, mimeType: file.mimeType, size: file.size, storedPath: `/chat/attachments/a1_${file.name}`, ...more })

describe('the files of a message on their way', () => {
  it('a text goes once to be stored, and what has no bytes goes as it is', () => {
    expect(toStore(log)).toEqual({ ...log, text: undefined } as never)
    expect('text' in toStore(log)).toBe(false)
    const typed = { ...log, base64: undefined }
    expect(toStore(typed)).toBe(typed)
    expect(toStore(photo)).toBe(photo)
  })

  it('the message only says where each lies and what it became', () => {
    const { attachments, stored } = toSend([log, photo], [
      kept(log, { holdsContent: true }),
      kept(photo, { holdsContent: true, mimeType: 'image/jpeg', storedPath: '/chat/attachments/a1_whiteboard.jpg', resizedBase64: 'BBBB', wasResized: true }),
    ])
    expect(attachments).toEqual([
      { type: 'text', path: 'server.log', name: 'server.log', mimeType: 'text/plain', size: 6, storedPath: '/chat/attachments/a1_server.log' },
      { type: 'image', path: 'whiteboard.heic', name: 'whiteboard.heic', mimeType: 'image/jpeg', size: 9, storedPath: '/chat/attachments/a1_whiteboard.jpg' },
    ])
    // nor do the bytes go along with what the chat shows
    expect(JSON.stringify(stored)).not.toContain('BBBB')
    expect(stored[1]).toMatchObject({ storedPath: '/chat/attachments/a1_whiteboard.jpg', wasResized: true })
    expect(stored[1]).not.toHaveProperty('holdsContent')
  })

  it('with a picture goes where the file itself lies, and where its other pages are; what nothing can show is a plain file', () => {
    const places = { storedPath: '/chat/a1_fax.png', originalPath: '/chat/a1_original_fax.tif', inside: ['/chat/a1_fax-page-2.png'] }
    const { attachments, stored } = toSend([photo, photo], [kept(photo, { holdsContent: true, mimeType: 'image/png', ...places }), kept(photo, { holdsContent: true, type: 'unknown', mimeType: 'application/octet-stream' })])
    expect(attachments[0]).toMatchObject({ type: 'image', mimeType: 'image/png', ...places })
    expect(stored[0]).toMatchObject(places)
    expect(attachments[1]).toMatchObject({ type: 'unknown', mimeType: 'application/octet-stream' })
  })

  it('an older server still gets the content, which is all that it shows a model', () => {
    const { attachments } = toSend([log, photo], [kept(log, { markdownPath: '/chat/attachments/a1_server.md' }), kept(photo, { mimeType: 'image/jpeg', resizedBase64: 'BBBB' })])
    expect(attachments[0]).toMatchObject({ base64: log.base64, text: 'hällo', markdownPath: '/chat/attachments/a1_server.md' })
    expect(attachments[1]).toMatchObject({ base64: 'BBBB', mimeType: 'image/jpeg' })
  })
})

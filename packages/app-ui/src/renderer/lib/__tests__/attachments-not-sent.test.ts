import { describe, expect, it } from 'bun:test'
import { attachmentsNotSentText } from '../attachments-not-sent'

const t = (key: string, options?: Record<string, unknown>) => `${key} ${JSON.stringify(options)}`

describe('attachmentsNotSentText', () => {
  it('names each file with the reason the server gave, without the words of the program around it', () => {
    const errors = [
      new Error("Error invoking remote method 'file:storeAttachment': Error: Failed to store attachment: Could not decode HEIC/HEIF image \"a.heic\": bad data"),
      new Error('Failed to store attachment: Image still too large after resize (6.1MB). Please use a smaller image.'),
    ]
    expect(attachmentsNotSentText(['a.heic', 'plan.png'], errors, t)).toBe([
      `chat.attachmentNotSentBecause ${JSON.stringify({ name: 'a.heic', reason: 'Could not decode HEIC/HEIF image "a.heic": bad data' })}`,
      `chat.attachmentNotSentBecause ${JSON.stringify({ name: 'plan.png', reason: 'Image still too large after resize (6.1MB). Please use a smaller image' })}`,
    ].join('\n'))
  })

  it('names the file alone when no reason is known', () => {
    expect(attachmentsNotSentText(['a.txt'], [undefined], t)).toBe('chat.attachmentNotSent {"name":"a.txt"}')
  })
})

import { describe, expect, it } from 'bun:test'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { writeClipboard } from '../clipboard-write'

setupI18n()

describe('a write to the clipboard', () => {
  it('says what to do when the browser refuses, or has no clipboard, not the browser\'s own words', async () => {
    const refused = new Error("Failed to execute 'writeText' on 'Clipboard': Write permission denied.")
    const said = await writeClipboard(async () => { throw refused }).catch(error => error as Error)
    expect(said?.message).toStartWith('Your browser did not let the app write to the clipboard.')
    expect(said?.cause).toBe(refused)
    const none = undefined as unknown as Clipboard
    expect(await writeClipboard(async () => none.writeText('x')).catch(error => (error as Error).message)).toBe(i18n.t('artifacts.viewer.copyRefused'))
  })

  it('is quiet when it works', async () => {
    expect(await writeClipboard(async () => {})).toBeUndefined()
  })
})

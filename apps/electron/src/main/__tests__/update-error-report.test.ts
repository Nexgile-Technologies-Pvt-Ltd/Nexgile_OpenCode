/**
 * DSK-05 step 9: what an updater error report carries to Sentry. The wiring (an `error` event of electron-updater calls
 * the reporter once) is in update-error-sentry.isolated.ts.
 */
import { describe, expect, it } from 'bun:test'
import {
  reportUpdateError,
  reportUpdateVerifyFailure,
  scrubUpdateError,
  scrubUpdateText,
  updateErrorStage,
  UPDATE_VERIFY_FAILED_MESSAGE,
  type UpdateErrorReporter,
} from '../update-error-report'

const POSIX = { home: '/home/dana', user: 'dana' }
const WINDOWS = { home: 'C:\\Users\\Dana', user: 'Dana' }

describe('scrubUpdateText', () => {
  it('drops the query string of every URL and keeps the rest of the URL', () => {
    expect(scrubUpdateText('Cannot download "https://code.nexgile.com/releases/latest/Nexgile-Code-x64.exe?X-Amz-Signature=abc&token=s3cr3t", status 403', POSIX))
      .toBe('Cannot download "https://code.nexgile.com/releases/latest/Nexgile-Code-x64.exe", status 403')
    expect(scrubUpdateText('GET http://127.0.0.1:9/releases/latest/latest.yml?noCache=1abc failed; then https://a.example/x?y=1#frag', POSIX))
      .toBe('GET http://127.0.0.1:9/releases/latest/latest.yml failed; then https://a.example/x#frag')
    // A question mark outside a URL is left alone
    expect(scrubUpdateText('Is the server up? No.', POSIX)).toBe('Is the server up? No.')
  })

  it('replaces the home folder, with either slash and in any case, and the user name as a path segment', () => {
    expect(scrubUpdateText('ENOENT: open /home/dana/.cache/nexgile-code-updater/pending/update.AppImage', POSIX))
      .toBe('ENOENT: open ~/.cache/nexgile-code-updater/pending/update.AppImage')
    expect(scrubUpdateText('EPERM C:\\Users\\Dana\\AppData\\Local\\nexgile-code-updater and c:/users/dana/AppData', WINDOWS))
      .toBe('EPERM ~\\AppData\\Local\\nexgile-code-updater and ~/AppData')
    // Another folder that names the user (a mounted volume, another drive)
    expect(scrubUpdateText('copy to /Volumes/dana/Nexgile Code.app failed', POSIX)).toBe('copy to /Volumes/<user>/Nexgile Code.app failed')
    expect(scrubUpdateText('D:\\dana\\Downloads\\x.exe', POSIX)).toBe('D:\\<user>\\Downloads\\x.exe')
    // Only whole segments: a folder that merely starts with the home path, or a word, is kept
    expect(scrubUpdateText('/home/danaxyz/file and dana said', POSIX)).toBe('/home/danaxyz/file and dana said')
  })

  it('keeps the name, the code and a scrubbed stack', () => {
    const error = Object.assign(new Error('sha512 checksum mismatch, expected abc, got def (/home/dana/.cache/x.zip from https://h/x.zip?sig=1)'), { code: 'ERR_CHECKSUM_MISMATCH' })
    error.stack = `Error: ${error.message}\n    at verify (/home/dana/app/node_modules/builder-util-runtime/out/httpExecutor.js:391:19)`
    const scrubbed = scrubUpdateError(error, POSIX) as Error & { code?: string }
    expect(scrubbed.message).toBe('sha512 checksum mismatch, expected abc, got def (~/.cache/x.zip from https://h/x.zip)')
    expect(scrubbed.code).toBe('ERR_CHECKSUM_MISMATCH')
    expect(scrubbed.name).toBe('Error')
    expect(scrubbed.stack).not.toContain('/home/dana')
    expect(scrubbed.stack).not.toContain('?sig')
    expect(scrubUpdateError('plain text from /home/dana', POSIX).message).toBe('plain text from ~')
  })
})

describe('updateErrorStage', () => {
  it('tells a check, a download (and its checksum or signature) and an install apart', () => {
    expect(updateErrorStage(new Error('net::ERR_CONNECTION_REFUSED'), 'idle')).toBe('check')
    expect(updateErrorStage(new Error('net::ERR_CONNECTION_RESET'), 'downloading')).toBe('download')
    expect(updateErrorStage(Object.assign(new Error('sha512 checksum mismatch'), { code: 'ERR_CHECKSUM_MISMATCH' }), 'idle')).toBe('download')
    expect(updateErrorStage(Object.assign(new Error('New version 1.0.0 is not signed by the application owner: publisherNames: Nexgile'), { code: 'ERR_UPDATER_INVALID_SIGNATURE' }), 'ready')).toBe('download')
    expect(updateErrorStage(new Error('pkexec: dpkg exited with 1'), 'installing')).toBe('install')
    expect(updateErrorStage(null, 'error')).toBe('check')
  })
})

describe('reportUpdateError', () => {
  it('reports once with update.stage and update.version, and never throws', () => {
    const calls: Array<{ error: Error; tags: Record<string, string> }> = []
    const reporter: UpdateErrorReporter = (error, context) => { calls.push({ error, tags: { ...context.tags } }) }
    reportUpdateError(reporter, new Error('Cannot download https://h/x.exe?t=1 to /home/dana/x'), { stage: 'download', version: '0.16.1' }, POSIX)
    expect(calls).toEqual([{ error: expect.any(Error), tags: { 'update.stage': 'download', 'update.version': '0.16.1' } }])
    expect(calls[0]!.error.message).toBe('Cannot download https://h/x.exe to ~/x')
    reportUpdateError(reporter, new Error('offline'), { stage: 'check', version: null }, POSIX)
    expect(calls[1]!.tags).toEqual({ 'update.stage': 'check', 'update.version': 'unknown' })
    expect(() => reportUpdateError(() => { throw new Error('transport down') }, new Error('x'), { stage: 'check', version: null })).not.toThrow()
    expect(() => reportUpdateError(null, new Error('x'), { stage: 'check', version: null })).not.toThrow()
  })
})

describe('reportUpdateVerifyFailure (DSK-15)', () => {
  it('a warning with stage verify, the version and the reason; one message for every failure; never throws', () => {
    const calls: Array<{ message: string; context: Parameters<UpdateErrorReporter>[1] }> = []
    const reporter: UpdateErrorReporter = (error, context) => { calls.push({ message: error.message, context }) }
    reportUpdateVerifyFailure(reporter, { version: '0.16.1', reason: 'signature-invalid' })
    reportUpdateVerifyFailure(reporter, { version: null, reason: 'hash-mismatch' })
    expect(calls).toEqual([
      { message: UPDATE_VERIFY_FAILED_MESSAGE, context: { tags: { 'update.stage': 'verify', 'update.version': '0.16.1', 'update.reason': 'signature-invalid' }, level: 'warning' } },
      { message: UPDATE_VERIFY_FAILED_MESSAGE, context: { tags: { 'update.stage': 'verify', 'update.version': 'unknown', 'update.reason': 'hash-mismatch' }, level: 'warning' } },
    ])
    expect(() => reportUpdateVerifyFailure(() => { throw new Error('transport down') }, { version: '1', reason: 'list-missing' })).not.toThrow()
    expect(() => reportUpdateVerifyFailure(null, { version: '1', reason: 'list-missing' })).not.toThrow()
  })
})

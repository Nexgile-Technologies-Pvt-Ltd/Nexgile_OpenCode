/** Two people take the same link away: whoever is second has what they wanted, and only another reason is told. */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError } from '@nexgile/platform-client'
import { unlessGone } from '../errors'

const refused = (status: number, code: string) => Promise.reject(new PlatformApiError({ status, code, message: code } as never))

describe('unlessGone', () => {
  test('taken away, and taken away by somebody else already', async () => {
    await unlessGone(Promise.resolve(undefined))
    await unlessGone(refused(404, 'not_found'))
  })

  test('every other reason stays one', async () => {
    for (const [status, code] of [[403, 'forbidden'], [409, 'conflict'], [500, 'internal']] as const) await expect(unlessGone(refused(status, code))).rejects.toMatchObject({ code })
    await expect(unlessGone(Promise.reject(new TypeError('Failed to fetch')))).rejects.toBeInstanceOf(TypeError)
  })
})

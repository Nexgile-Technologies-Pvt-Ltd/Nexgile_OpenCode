/** CTL-5: who sets something for the repositories of an organisation asks for all of them. No other list knows the word, and the client sends nothing that its route does not know. */
import { describe, expect, test } from 'bun:test'
import { resolve } from 'node:path'
import { ROUTES } from '@nexgile/platform-client'

describe('the whole list', () => {
  test('is asked of the repositories alone, and their route knows it', async () => {
    const src = resolve(import.meta.dir, '../..')
    const asked: string[] = []
    for await (const name of new Bun.Glob('**/*.{ts,tsx}').scan({ cwd: src })) {
      if (name.includes('__tests__')) continue
      for (const [, route] of (await Bun.file(resolve(src, name)).text()).matchAll(/call\('([\w.]+)',[^\n]*\.\.\.wholeList\(/g)) asked.push(`${name.replaceAll('\\', '/')}: ${route}`)
    }
    expect(asked.length).toBeGreaterThan(4)
    expect(asked.filter((one) => !one.endsWith(': repositories.list'))).toEqual([])
    expect(asked).toContain('settings/pages/SystemAccessDialog.tsx: repositories.list')
    expect(ROUTES['repositories.list'].query.safeParse({ whole: 'true' }).success).toBe(true)
  })
})

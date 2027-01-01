import { expect, test } from 'bun:test'
import { resolve } from 'node:path'
import { afterComposing } from '../after-composing'

test('what is typed is changed at once, and what an input method puts together once it is chosen', () => {
  const written: string[] = []
  const { onChange, onCompositionEnd } = afterComposing((value) => written.push(value), (typed) => typed.toUpperCase())
  const typed = (value: string, isComposing: boolean) => onChange({ target: { value }, nativeEvent: { isComposing } } as never)
  typed('api', false)
  typed('api_k', true)
  typed('api_key', true)
  onCompositionEnd({ currentTarget: { value: 'api_key' } } as never)
  expect(written).toEqual(['API', 'api_k', 'api_key', 'API_KEY'])
})

test('no field of ours puts letters or signs in the place of others while somebody writes', async () => {
  const ROOT = resolve(import.meta.dir, '../../../../..')
  const changes = /onChange=\{[^\n]*?\.(?:target|currentTarget)\.value(?:\.trim\(\))?\.(?:toUpperCase|toLowerCase|normalize|replace(?:All)?\((?:'[^']{1,3}'|"[^"]{1,3}"))/g
  const found: string[] = []
  for (const place of ['apps/web/src', 'apps/agent-console/src', 'packages/ui/src', 'packages/app-ui/src'])
    for (const name of new Bun.Glob('**/*.tsx').scanSync(resolve(ROOT, place)))
      if (!name.includes('__tests__') && changes.test(await Bun.file(resolve(ROOT, place, name)).text())) found.push(`${place}/${name}`)
  expect(found).toEqual([])
})

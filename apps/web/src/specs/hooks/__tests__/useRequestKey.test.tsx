import { describe, expect, test } from 'bun:test'
import { renderToString } from 'react-dom/server'
import { useRequestKey } from '../useRequestKey'

function keys(): (said: unknown) => string {
  let keyFor: ((said: unknown) => string) | null = null
  function Form() {
    keyFor = useRequestKey()
    return null
  }
  renderToString(<Form />)
  return keyFor!
}

describe('the key of a request that makes something', () => {
  test('the same again has the same key, also when it is written down anew', () => {
    const keyFor = keys()
    const first = keyFor({ title: 'Till', body: 'It stands still.' })
    expect(first).toMatch(/^[0-9a-f-]{36}$/)
    expect(keyFor({ title: 'Till', body: 'It stands still.' })).toBe(first)
  })

  test('other words have another key, or the server would refuse them for ever', () => {
    const keyFor = keys()
    const first = keyFor({ title: 'Till' })
    const second = keyFor({ title: 'Till 4' })
    expect(second).not.toBe(first)
    // back to the first words: that is a new wish, not the one before
    expect(keyFor({ title: 'Till' })).not.toBe(second)
  })

  test('two forms never share one', () => {
    expect(keys()('the same')).not.toBe(keys()('the same'))
  })
})

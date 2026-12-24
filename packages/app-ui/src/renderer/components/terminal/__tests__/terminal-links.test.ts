import { describe, expect, it } from 'bun:test'
import { isOpenableTerminalLink, TERMINAL_ADDRESS } from '../terminal-links'

const found = (line: string) => TERMINAL_ADDRESS.exec(line)?.[0]

describe('an address in the terminal', () => {
  it('ends before the marks of a sentence, English or Chinese', () => {
    expect(found('Local: http://localhost:5173/')).toBe('http://localhost:5173/')
    expect(found('see https://example.test/a?b=1&c=[2], or not')).toBe('https://example.test/a?b=1&c=[2')
    expect(found('已启动：http://localhost:8080/（按 Ctrl+C 停止）')).toBe('http://localhost:8080/')
    expect(found('请打开“https://git.test/pull/1”。')).toBe('https://git.test/pull/1')
    expect(found('https://zh.example.test/wiki/商城，见上')).toBe('https://zh.example.test/wiki/商城')
  })

  it('opens only a web address', () => {
    expect(isOpenableTerminalLink('https://example.test/')).toBe(true)
    expect(isOpenableTerminalLink('javascript:alert(1)')).toBe(false)
  })
})

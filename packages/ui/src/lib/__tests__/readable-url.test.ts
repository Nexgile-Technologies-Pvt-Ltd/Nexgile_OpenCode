import { describe, expect, it } from 'bun:test'
import { readableUrl } from '../readable-url'

describe('readableUrl', () => {
  it('shows the letters of any script', () => {
    expect(readableUrl('http://localhost:8088/%E6%90%9C%E7%B4%A2?q=%E6%89%8B%E6%9C%BA%20%F0%9F%98%80')).toBe('http://localhost:8088/搜索?q=手机%20😀')
    expect(readableUrl('https://example.org/stra%C3%9Fe#%d0%b0')).toBe('https://example.org/straße#а')
  })

  it('leaves what ASCII means in an address: a slash, a space, a percent sign', () => {
    const url = 'https://example.org/a%2Fb?next=%2Fc%3Fd%3D1&x=100%25&y=%zz'
    expect(readableUrl(url)).toBe(url)
  })

  it('keeps invisible characters, those that turn the direction, and other encodings as they are', () => {
    for (const url of ['https://example.org/%E2%80%AEgpj.exe', 'https://example.org/a%E2%80%8Bb', 'https://example.org/%C2%A0', 'https://example.org/%CA%D6%BB%FA']) expect(readableUrl(url)).toBe(url)
  })

  it('leads to the same page', () => {
    const url = 'http://localhost:8088/%E6%90%9C%E7%B4%A2/%E2%80%AE?q=%E6%89%8B%E6%9C%BA%20%F0%9F%98%80#%E4%BB%B7'
    expect(new URL(readableUrl(url)).href).toBe(url)
  })
})

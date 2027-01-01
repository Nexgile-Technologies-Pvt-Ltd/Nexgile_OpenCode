import { describe, expect, test } from 'bun:test'
import { actOfKey, type Pressed } from '../keys'

const press = (key: string, more: Partial<Pressed> = {}): Pressed => ({ key, code: /^[a-z]$/i.test(key) ? `Key${key.toUpperCase()}` : '', ctrlKey: false, metaKey: false, altKey: false, repeat: false, ...more })

describe('the keys of the graph', () => {
  test('one letter for each thing that is done, large or small', () => {
    expect(['l', 'j', 'a', 'r', 'm', 't', '?'].map((key) => actOfKey(press(key)))).toEqual(['link', 'join', 'approve', 'reject', 'menu', 'list', 'keys'])
    expect(['L', 'J', 'A', 'R', 'M', 'T'].map((key) => actOfKey(press(key)))).toEqual(['link', 'join', 'approve', 'reject', 'menu', 'list'])
  })
  test('the rest of the keyboard is for the browser, the screen reader and the picture', () => {
    for (const key of ['b', 'h', 'k', 'd', '1', ' ', 'Enter', 'Escape', 'Tab', 'ArrowLeft', 'F10', '+', '-', '0', 'Dead', 'Process', 'Unidentified', '']) expect(actOfKey(press(key)), key).toBeNull()
    for (const more of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }]) for (const key of ['l', 'j', 'a', 'r', 't']) expect(actOfKey(press(key, more))).toBeNull()
  })
  test('a key that is held down, and a letter that is still being put together, do nothing', () => {
    expect(actOfKey(press('a', { repeat: true }))).toBeNull()
    expect(actOfKey(press('a', { isComposing: true }))).toBeNull()
  })
  test('another layout: what the letter says counts where it is Latin, and else where the key lies', () => {
    // on a French keyboard A lies where Q is on an English one
    expect(actOfKey(press('a', { code: 'KeyQ' }))).toBe('approve')
    expect(actOfKey(press('q', { code: 'KeyA' }))).toBeNull()
    // Russian, Greek, Arabic, Hebrew: none of their letters is one of ours
    expect(actOfKey(press('ф', { code: 'KeyA' }))).toBe('approve')
    expect(actOfKey(press('Д', { code: 'KeyL' }))).toBe('link')
    expect(actOfKey(press('ρ', { code: 'KeyR' }))).toBe('reject')
    expect(actOfKey(press('ت', { code: 'KeyJ' }))).toBe('join')
    expect(actOfKey(press('א', { code: 'KeyT' }))).toBe('list')
    expect(actOfKey(press('и', { code: 'KeyB' }))).toBeNull()
    // a letter with a mark is a letter of its own
    for (const key of ['ä', 'å', 'ł', 'ŕ']) expect(actOfKey(press(key, { code: 'KeyA' })), key).toBeNull()
  })
})

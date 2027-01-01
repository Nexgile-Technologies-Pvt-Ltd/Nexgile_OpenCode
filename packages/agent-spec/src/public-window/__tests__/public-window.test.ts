import { expect, test } from 'bun:test'
import { isMarkedSite, lettersOn, markOfSite } from '../index.ts'

test('a website is known by its mark, and one below another one by the mark of all below it', () => {
  const marks = ['https://shop.example', 'https://*.lamps.example', 'http://localhost:8080'].map(markOfSite)
  expect(marks.join(' ')).not.toMatch(/shop|lamps|example/)
  for (const origin of ['https://shop.example', 'https://a.lamps.example', 'https://a.b.lamps.example', 'http://localhost:8080']) expect([origin, isMarkedSite(marks, origin)]).toEqual([origin, true])
  for (const origin of ['http://shop.example', 'https://shop.example:8443', 'https://a.shop.example', 'https://lamps.example', 'http://a.lamps.example', 'https://a.lamps.example:8443', 'https://evillamps.example', 'https://shop.example.evil.example', 'http://localhost', 'null', '']) {
    expect([origin, isMarkedSite(marks, origin)]).toEqual([origin, false])
  }
})

test('the letters on a colour can always be read', () => {
  expect(['#0f3a66', '#000000', '#00665e', '#ffffff', '#ffd400', '#777777'].map(lettersOn)).toEqual(['#ffffff', '#ffffff', '#ffffff', '#000000', '#000000', '#000000'])
})

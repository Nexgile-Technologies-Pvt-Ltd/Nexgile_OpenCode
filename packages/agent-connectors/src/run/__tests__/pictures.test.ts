/** What kind of picture some bytes are, and how large it is, without a program that draws it (ACT-11, #2145). */
import { expect, test } from 'bun:test'
import { isPicture, sizeOfPicture } from '../pictures.ts'

const bytes = (base64: string): Uint8Array => Uint8Array.from(atob(base64), (sign) => sign.charCodeAt(0))
/** 640 by 480 in each kind, cut behind the part that says so. */
const PICTURES = {
  'PNG': 'iVBORw0KGgoAAAANSUhEUgAAAoAAAAHgCAIAAAC6s0uzAAAHZUlEQQ==',
  'JPG': '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAHgAoADASIAAhEBAxEB/w==',
  'a JPG that comes in steps': '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wgARCAHgAoADASIAAhEBAxEB/w==',
  'WebP': 'UklGRnICAABXRUJQVlA4IGYCAABQRACdASqAAuABPm02mkmkIyKhIA==',
  'WebP without loss': 'UklGRjAAAABXRUJQVlA4TCQAAAAvf8J3AAdQ5CrUo/8BAUnS//9hRA==',
  'WebP with a see-through ground': 'UklGRqoCAABXRUJQVlA4WAoAAAAQAAAAfwIA3wEAQUxQSB0AAAABBw==',
}

test.each(Object.entries(PICTURES))('%s says how large it is', (_, base64) => {
  expect([isPicture(bytes(base64)), sizeOfPicture(bytes(base64))]).toEqual([true, { width: 640, height: 480 }])
})
test('one that was cut before its size is a picture of an unknown size, and anything else is none', () => {
  for (const base64 of Object.values(PICTURES)) {
    const all = bytes(base64)
    for (let length = 12; length < all.length; length++) expect([length, [null, 640].includes(sizeOfPicture(all.slice(0, length))?.width ?? null)]).toEqual([length, true])
    expect(isPicture(all.slice(0, 12))).toBe(true)
  }
  for (const text of ['', 'no picture', 'RIFF1234WAVEfmt ', '%PDF-1.7', '<svg xmlns="http://www.w3.org/2000/svg"/>', '\u0089PNG']) expect([text, isPicture(new TextEncoder().encode(text)), sizeOfPicture(new TextEncoder().encode(text))]).toEqual([text, false, null])
})

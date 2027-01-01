import { expect, test } from 'bun:test'
import { download, hearsBreaks, whoHears } from '../http/downloads.ts'

async function* pieces(...made: Array<string | Uint8Array | Error>): AsyncGenerator<string | Uint8Array> {
  for (const one of made) {
    if (one instanceof Error) throw one
    yield one
  }
}

test('the pieces leave one after the other, as text or as bytes', async () => {
  expect(await new Response(download(pieces('a;b\n', new TextEncoder().encode('c;ü\n')))).text()).toBe('a;b\nc;ü\n')
})

test('an answer that breaks off in its middle does not look whole, and the reason is told once', async () => {
  const heard: unknown[] = []
  const away = new Error('away')
  const body = hearsBreaks((err) => void heard.push(err), () => download(pieces('a', away)))
  expect(await new Response(body).text().then(() => 'whole', (err: Error) => err.message)).toBe('away')
  expect(heard).toEqual([away])
})

test('whoever makes the rest later tells the request that it began with, and without one nobody hears', () => {
  const heard: string[] = []
  const first = hearsBreaks(() => void heard.push('first'), whoHears)
  const second = hearsBreaks(() => void heard.push('second'), whoHears)
  first(new Error('x'))
  second(new Error('x'))
  whoHears()(new Error('x'))
  expect(heard).toEqual(['first', 'second'])
})

test('who leaves in the middle ends the work on the rest', async () => {
  let isOver = false
  const endless = async function* (): AsyncGenerator<string> {
    try {
      for (;;) yield 'x'
    } finally {
      isOver = true
    }
  }
  const reader = download(endless()).getReader()
  await reader.read()
  await reader.cancel()
  expect(isOver).toBe(true)
})

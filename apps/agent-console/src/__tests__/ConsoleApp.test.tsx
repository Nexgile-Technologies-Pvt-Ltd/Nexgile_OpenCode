import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { ConsoleApp } from '../ConsoleApp.tsx'
import '../i18n/all.ts'
import { DEV_PORT } from '../port.ts'
import { ConsoleProvider, createConsole } from '../state/console.tsx'

/** What stands there before the first answer. What follows, e2e/ sees in real browsers with the real Runtime. */
test('the shell has one heading', () => {
  const window = { location: new URL('https://tools.example.com/agents/'), history: {}, addEventListener() {}, removeEventListener() {} } as unknown as Window
  const console = createConsole({ base: 'https://tools.example.com/agents/', build: '', window, memory: { get: () => 'en', set() {} }, fetch: () => Promise.reject(new Error('nobody asks yet')) })
  const page = renderToStaticMarkup(
    <ConsoleProvider console={console}>
      <ConsoleApp />
    </ConsoleProvider>,
  )
  expect(page.match(/<h1[ >]/g)).toHaveLength(1)
})

test('the development server has a port of its own', () => {
  expect(DEV_PORT).toBe(5182)
})

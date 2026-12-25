import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { ConsoleApp } from '../ConsoleApp.tsx'
import { DEV_PORT } from '../port.ts'

test('the shell has one heading', () => {
  expect(renderToStaticMarkup(<ConsoleApp />).match(/<h1>/g)).toHaveLength(1)
})

test('the development server has a port of its own', () => {
  expect(DEV_PORT).toBe(5182)
})

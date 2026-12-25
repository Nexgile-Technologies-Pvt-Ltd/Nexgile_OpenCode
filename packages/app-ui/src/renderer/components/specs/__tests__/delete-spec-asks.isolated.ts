/** Deleting a spec takes its whole folder away, so both places that offer it ask first (#1123). */
import { beforeAll, expect, it, mock } from 'bun:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const asked: string[][] = []
const deleted: string[] = []
let answer = false
mock.module('@/lib/confirm-delete', () => ({ confirmDelete: async (kind: string, name: string) => { asked.push([kind, name]); return answer } }))
mock.module('sonner', () => ({ toast: { success: () => {}, error: () => {} } }))

let useSpecActions: typeof import('../useSpecActions').useSpecActions
beforeAll(async () => {
  Object.assign(globalThis, { window: { electronAPI: { deleteSpec: async (_workspace: string, name: string) => { deleted.push(name) } } } })
  useSpecActions = (await import('../useSpecActions')).useSpecActions
})

it('deletes a spec only when the person confirms', async () => {
  let actions!: ReturnType<typeof useSpecActions>
  const Host = () => { actions = useSpecActions('w', '/w'); return null }
  renderToStaticMarkup(createElement(Host))

  expect(await actions.deleteSpec('shop-holidays')).toBe(false)
  expect(asked).toEqual([['spec', 'shop-holidays']])
  expect(deleted).toEqual([])

  answer = true
  expect(await actions.deleteSpec('shop-holidays')).toBe(true)
  expect(deleted).toEqual(['shop-holidays'])
})

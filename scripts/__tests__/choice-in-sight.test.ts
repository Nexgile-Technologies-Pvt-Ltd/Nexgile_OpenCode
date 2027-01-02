/**
 * In a list whose focus stays in a field, the arrow keys go through the choices by `aria-activedescendant`. The browser scrolls only to what has the focus itself,
 * so whoever worked without a mouse chose one of fifty people below the edge of the list, unseen. Each such list says how the choice stays in sight.
 */
import { expect, test } from 'bun:test'
import { join } from 'node:path'

const ROOT = join(import.meta.dir, '../..')
const FOLDERS = ['apps/web/src', 'apps/agent-console/src', 'packages/app-ui/src', 'packages/ui/src']
const KEEPS = /\buseListRoom\([^)]*,[^)]*,|\buseChoiceInSight\(|scrollIntoView|scrollToItem/
/** Lists that are never higher than their room, and things that are no lists. */
const OTHERS: Record<string, string> = {
  'apps/web/src/specs/search/SearchBox.tsx': 'five results at most',
  'apps/web/src/specs/design-docs/DiagramArea.tsx': 'the boxes of a drawing',
  'packages/app-ui/src/renderer/crafty/pie/CraftyPie.tsx': 'a round menu',
  'packages/ui/src/components/artifacts/sheet/SheetGrid.tsx': 'the cells of a table, which scrolls to them by itself',
}

test('the choice at which the arrow keys are stays in sight', async () => {
  const without: string[] = []
  let seen = 0
  for (const folder of FOLDERS)
    for await (const name of new Bun.Glob('**/*.tsx').scan(join(ROOT, folder))) {
      const file = `${folder}/${name.replaceAll('\\', '/')}`
      if (file.includes('__tests__')) continue
      const text = await Bun.file(join(ROOT, file)).text()
      if (!/aria-activedescendant/.test(text)) continue
      seen++
      if (!KEEPS.test(text) && !OTHERS[file]) without.push(file)
    }
  expect(seen).toBeGreaterThan(15)
  expect(without).toEqual([])
})

test('the exceptions are still there', async () => {
  for (const file of Object.keys(OTHERS)) expect(await Bun.file(join(ROOT, file)).text(), file).toContain('aria-activedescendant')
})

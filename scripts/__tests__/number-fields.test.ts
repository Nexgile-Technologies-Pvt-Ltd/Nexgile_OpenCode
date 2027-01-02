/**
 * No form takes a number with the number field of the browser (`type="number"`): Chrome in English swallows the comma of "2,50" and hands on 250, and what Firefox and
 * Safari cannot read arrives as an empty text, which in many forms means "no limit". An amount of money is a hundred times as much then, without a word (#2524).
 *
 * A field for a number is a text field with `inputMode`, read by `@nexgile/ui/typed-number`.
 */
import { expect, test } from 'bun:test'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dir, '../..')
const SOURCES = ['apps/web/src', 'apps/agent-console/src', 'apps/electron/src', 'packages/ui/src', 'packages/app-ui/src']
/** Not a part of a product: the tests and the page that shows the parts to us. */
const LEFT_OUT = /__tests__|\/renderer\/playground\//
/** In the tag of a component; the axis of a chart has a `type="number"` too. */
const NUMBER_FIELD = /(?<!Axis )\btype=(?:"number"|'number'|\{[^{}]*['"]number['"][^{}]*\})/g

test('no form has the number field of the browser', async () => {
  const fields = (text: string) => text.match(NUMBER_FIELD)?.length ?? 0
  expect(['<input type="number" />', "<Field type={isWhole ? 'number' : 'text'} />", '<input type="text" inputMode="numeric" />', "{ type: 'number' }", '<XAxis type="number" />'].map(fields)).toEqual([1, 1, 0, 0, 0])
  const found: string[] = []
  for (const folder of SOURCES) {
    for await (const file of new Bun.Glob('**/*.tsx').scan({ cwd: join(root, folder) })) {
      const path = `${folder}/${file.replaceAll('\\', '/')}`
      if (!LEFT_OUT.test(path) && fields(await Bun.file(join(root, path)).text()) > 0) found.push(path)
    }
  }
  expect(found.sort()).toEqual([])
})

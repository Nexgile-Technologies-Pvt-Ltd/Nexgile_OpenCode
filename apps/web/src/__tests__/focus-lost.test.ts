/**
 * Whether the focus is lost says `isFocusLost` (`@nexgile/ui/focus-soon`). The web app gives a lost focus to a heading
 * nearby at once (`keepFocusIn`), so a page that asks only whether `<body>` has it finds that heading, and leaves the
 * focus there instead of moving it to where the person goes on.
 */
import { expect, test } from 'bun:test'
import { join } from 'node:path'

const SRC = join(import.meta.dir, '..')
/** The opener of a dialog is nothing when nothing has the focus; what stands in for it opens none. */
const OWN = new Set(['settings/components/SettingsDialog.tsx'])

test('no page asks the body whether the focus is lost', async () => {
  const asks: string[] = []
  let files = 0
  for await (const path of new Bun.Glob('**/*.{ts,tsx}').scan(SRC)) {
    const file = path.replaceAll('\\', '/')
    if (/(^|\/)__tests__\//.test(file) || OWN.has(file)) continue
    files++
    const lines = (await Bun.file(join(SRC, file)).text()).split('\n')
    lines.forEach((line, i) => {
      if (/activeElement\)? *[!=]==? *document\.body\b|\bdocument\.body *[!=]==? *document\.activeElement/.test(line)) asks.push(`${file}:${i + 1}`)
    })
  }
  expect(asks).toEqual([])
  expect(files).toBeGreaterThan(500)
})

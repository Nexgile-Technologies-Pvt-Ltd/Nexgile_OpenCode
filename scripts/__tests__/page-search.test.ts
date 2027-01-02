/**
 * The browser's own search (Ctrl+F) finds what the page has drawn. A list that draws only the rows in view, or its next rows when somebody comes
 * near its end, says "0 of 0" for a name that stands in it. So each such part draws all of itself once the keys of the search are pressed. And the
 * browser opens a fold (`<details>`) by itself when it finds something in it, so what the page already knows stands in the fold by then. And a list with
 * "Show more" shows all of the lines that the page has at hand.
 */
import { expect, test } from 'bun:test'
import { join } from 'node:path'

const ROOT = join(import.meta.dir, '../..')
const FOLDERS = ['apps/web/src', 'apps/agent-console/src', 'packages/app-ui/src', 'packages/ui/src', 'packages/agent-picture/src']
const LATE = /\buse(Window)?Virtualizer(<[^(]*>)?\(|\buseListInPage\(|new IntersectionObserver\(|\brangeExtractor\b/
const DRAWS = /\b(useWhole|usePageSearch|whenPageIsSearched|useMoreLines|useLinesShown)\(/
/** Parts that leave no words out of the page. */
const OTHERS: Record<string, string> = {
  'apps/agent-console/src/window/button.ts': 'the button of a chat on a page of a customer',
  'apps/web/src/cloud/review/ReviewPart.tsx': 'asks for news only while it is in sight',
  'apps/web/src/specs/components/long-list.ts': 'what the lists with rows in view have in common',
  'apps/web/src/specs/hooks/useStaysInSight.ts': 'keeps a line in its place',
  'apps/web/src/specs/views/BoardColumn.tsx': 'the next cards are not read yet, and a button says how many',
  'packages/app-ui/src/renderer/hooks/useInView.ts': 'small pictures are fetched when they come near',
  'packages/ui/src/components/code-viewer/LongCode.tsx': 'all its lines are in the page, only their colours come later',
}
/** Folds whose content is read from the service when somebody opens them, that are a form, or that say once more, as the text of a file, what stands on the page (`AsFile.tsx`). */
const READ_WHEN_OPENED = [
  'apps/agent-console/src/chat/pages/ToolLines.tsx',
  'apps/agent-console/src/files/WrittenLook.tsx',
  'apps/agent-console/src/help/pages/Looks.tsx',
  'apps/agent-console/src/inbox/pages/OnWorkbench.tsx',
  'apps/agent-console/src/knowledge/pages/WhoHasRead.tsx',
  'apps/web/src/budgets/GroupsCard.tsx',
  'apps/web/src/company-map/AsFile.tsx',
  'apps/web/src/company-map/versions/ChangedEntry.tsx',
  'apps/web/src/specs/approvals/PolicyFields.tsx',
  'apps/web/src/specs/lost-programs/parts.tsx',
  'apps/web/src/specs/recovery/RunView.tsx',
  'apps/web/src/specs/views/FiltersBar.tsx',
]
/** `{isOpen && …`, `{isShown && …` inside a fold. */
const EMPTY_UNTIL_OPENED = /\{\(?\w*(?:open|shown)\w*\)? && /i

async function* sources(): AsyncGenerator<{ file: string; text: string }> {
  for (const folder of FOLDERS)
    for await (const name of new Bun.Glob('**/*.{ts,tsx}').scan(join(ROOT, folder))) {
      const file = `${folder}/${name.replaceAll('\\', '/')}`
      if (!/__tests__|\/dist\/|\/playground\//.test(file)) yield { file, text: await Bun.file(join(ROOT, file)).text() }
    }
}

test('a part that draws itself as somebody comes near draws all of it for the search', async () => {
  const without: string[] = []
  const seen = new Set<string>()
  for await (const { file, text } of sources()) {
    if (!LATE.test(text)) continue
    seen.add(file)
    if (!DRAWS.test(text) && !OTHERS[file]) without.push(file)
  }
  expect(seen.size).toBeGreaterThan(18)
  expect(without).toEqual([])
  expect(Object.keys(OTHERS).filter((file) => !seen.has(file))).toEqual([])
})

test('a fold that is empty until somebody opens it is filled for the search', async () => {
  const empty: string[] = []
  for await (const { file, text } of sources()) {
    const folds = text.split(/<details\b/).slice(1).map((one) => one.split('</details>')[0]!.split('<summary')[1] ?? '')
    if (folds.some((one) => EMPTY_UNTIL_OPENED.test(one)) && !DRAWS.test(text)) empty.push(file)
  }
  expect(empty.sort()).toEqual(READ_WHEN_OPENED)
})

/** `const [most, setMost] = useState(…)`, and the same for what is kept for whoever goes back. */
const COUNTED = /const \[(\w+), set\w+\] = (?:React\.)?(?:useState|useOpened)(?:<number>)?\(/g
/** A number that is the place of a caret, lines that come by themselves, or a list of which the page has only these. */
const COUNTS_ELSE = [
  'apps/agent-console/src/files/PieceForm.tsx',
  'apps/web/src/specs/components/filling-list.ts',
  'apps/web/src/specs/design-docs/DiagramArea.tsx',
  'apps/web/src/specs/editor/DocumentAlerts.tsx',
  'apps/web/src/specs/suggestions/SuggestionsPanel.tsx',
  'packages/app-ui/src/renderer/components/projects/threads/ProjectPullRequests.tsx',
  'packages/app-ui/src/renderer/components/ui/label-menu.tsx',
  'packages/app-ui/src/renderer/components/ui/mention-menu.tsx',
  'packages/app-ui/src/renderer/components/ui/skill-mention-menu.tsx',
  'packages/app-ui/src/renderer/components/ui/slash-command-menu.tsx',
]

test('a list with "Show more" shows all of its lines to the search: `useMoreLines`', async () => {
  const short: string[] = []
  let good = 0
  for await (const { file, text } of sources()) {
    if (/\b(useMoreLines|useLinesShown|useKeptMost)\(/.test(text)) good++
    if ([...text.matchAll(COUNTED)].some(([, name]) => new RegExp(`\\.slice\\(0, ${name}\\b`).test(text))) short.push(file)
  }
  expect(good).toBeGreaterThan(90)
  expect(short.sort()).toEqual(COUNTS_ELSE)
})

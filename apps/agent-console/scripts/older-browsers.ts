/**
 * `vite build` stops when a page calls what the oldest browsers of the guide (docs/agents/console.md#browsers) do not have: nobody here would see it, because every
 * browser of a developer and of the tests is a new one. Only names that nothing else has are looked for; what the tests in an older browser find belongs here too.
 */
import type { Plugin } from 'vite'

const LIST_METHODS = 'map|filter|some|every|find|flatMap|reduce|take|drop|forEach|toArray'
const NEWER = new RegExp(
  [
    String.raw`\b(?:Promise\.try|Array\.fromAsync|Iterator\.(?:from|concat)|RegExp\.escape|Math\.sumPrecise|Error\.isError|Uint8Array\.from(?:Base64|Hex)|Intl\.DurationFormat|ReadableStream\.from|scheduler\.(?:yield|postTask)|requestIdleCallback)\(`,
    String.raw`\bnew (?:Intl\.DurationFormat|Highlight|CloseWatcher|DisposableStack|AsyncDisposableStack)\b`,
    // with `?.(` the page works without it
    String.raw`\.(?:checkVisibility|startViewTransition|moveBefore|caretPositionFromPoint|showPopover|hidePopover|togglePopover|isSubsetOf|isSupersetOf|isDisjointFrom|symmetricDifference|toBase64|toHex|setFromBase64|transferToFixedLength)\(`,
    // a list has these, and what goes through a map or through the finds of a pattern does not
    String.raw`\.(?:values|keys|entries)\(\)\.(?:${LIST_METHODS})\(`,
    // a part of a pattern that looks at small and large letters in another way than the rest
    String.raw`\(\?(?:[ims]+(?:-[ims]*)?|-[ims]+):`,
    String.raw`\.matchAll\([^()]*\)\.(?:${LIST_METHODS})\(`,
  ].join('|'),
  'g',
)

/** What this code calls and an older browser does not have. */
export const newerIn = (code: string): string[] => [...new Set(code.match(NEWER))]

export function olderBrowsers(): Plugin {
  return {
    name: 'console-older-browsers',
    apply: 'build',
    generateBundle(_, files) {
      for (const [name, file] of Object.entries(files)) {
        const newer = file.type === 'chunk' ? newerIn(file.code) : []
        if (newer.length > 0) this.error(`${name} calls ${newer.join(' and ')}, which Chrome 113, Firefox 125 or Safari 16.4 does not have. Do it in another way, or add it to packages/ui/src/lib/older-browsers.ts.`)
      }
    },
  }
}

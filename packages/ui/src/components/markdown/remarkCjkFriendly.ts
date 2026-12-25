// Gives `data()` its `micromarkExtensions`, also in a program that takes this file without the parser itself
import type {} from 'remark-parse'
import type { Processor } from 'unified'
import { cjkFriendlyExtension } from 'micromark-extension-cjk-friendly'

/**
 * Bold and italic words in Chinese, Japanese and Korean, which put no space around them. CommonMark expects one where a
 * bold passage begins or ends with a mark such as a colon or a quote, so `**注意：**每人限一张` kept its stars. The editor of
 * Specs reads it by the same rule (`packages/spec-editor/src/inline.ts`).
 */
export default function remarkCjkFriendly(this: Processor): undefined {
  const data = this.data()
  data.micromarkExtensions = [...(data.micromarkExtensions ?? []), cjkFriendlyExtension()]
}

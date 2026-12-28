/** PGE-1: the name of the document over its text. A text that begins with the same words shows them itself; a screen reader finds the page's heading here all the same. */
import { nameProps } from '../../shell/display'
import { usePageHeadingFocus } from '../../shell/page-heading'

/** Whether the first heading of the text is the document's name. */
export const isSameName = (one: string, other: string): boolean => one.trim().toLowerCase() === other.trim().toLowerCase()

export function DocumentName({ title, isInText }: { title: string; isInText: boolean }) {
  const heading = usePageHeadingFocus()
  return <h1 ref={heading} tabIndex={-1} className={isInText ? 'sr-only' : 'document-name'} data-document-name="" data-names-page=""><span {...nameProps(title, 200)} /></h1>
}

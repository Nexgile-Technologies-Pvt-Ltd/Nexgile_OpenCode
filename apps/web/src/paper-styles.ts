/**
 * The rules for a page on paper (`print.css`) come behind the app's own styles, which everybody loads before the first page: a browser gets a
 * stylesheet for `print` without letting the first page wait for it, and has it when somebody prints.
 */
import paperStyles from './print.css?url'

export function installPaperStyles(): () => void {
  const link = document.createElement('link')
  link.rel = 'stylesheet'
  link.media = 'print'
  link.href = paperStyles
  document.head.append(link)
  return () => link.remove()
}

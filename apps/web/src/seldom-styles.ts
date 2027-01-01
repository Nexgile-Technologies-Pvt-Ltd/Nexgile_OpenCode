/**
 * Rules that few pages need: for a page on paper (`print.css`), and for a contrast theme of the system (`forced-colors.css`). They come behind the
 * app's own styles, which everybody loads before the first page. A browser gets a stylesheet whose `media` does not hold without letting the first
 * page wait for it, and has it when somebody prints, or turns their contrast theme on.
 */
import contrastStyles from '../../../packages/ui/src/styles/forced-colors.css?url'
import paperStyles from './print.css?url'

const SELDOM = [['(forced-colors: active)', contrastStyles], ['print', paperStyles]] as const

export function installSeldomStyles(): () => void {
  const links = SELDOM.map(([media, href]) => {
    const link = document.createElement('link')
    Object.assign(link, { rel: 'stylesheet', media, href })
    return link
  })
  document.head.append(...links)
  return () => links.forEach((link) => link.remove())
}

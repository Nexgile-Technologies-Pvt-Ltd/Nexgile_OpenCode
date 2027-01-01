/**
 * Rules that the first page does not need: for a page on paper (`print.css`), for a contrast theme of the system (`forced-colors.css`), for a list to
 * choose from that is open (`select-list.css`), for a notice (`notices.css`), and for the keyboard of a telephone (`above-keyboard.css`). They come behind the app's own styles, which everybody loads before the first page. A browser gets a
 * stylesheet whose `media` does not hold, or that a script put there, without letting the first page wait for it, and has it when somebody prints, turns
 * their contrast theme on, opens a list, is told something or writes.
 */
import keyboardStyles from './above-keyboard.css?url'
import contrastStyles from '../../../packages/ui/src/styles/forced-colors.css?url'
import noticeStyles from './notifications/notices.css?url'
import paperStyles from './print.css?url'
import listStyles from './shell/select-list.css?url'

const SELDOM = [['all', listStyles], ['all', noticeStyles], ['(pointer: coarse)', keyboardStyles], ['(forced-colors: active)', contrastStyles], ['print', paperStyles]] as const

export function installSeldomStyles(): () => void {
  const links = SELDOM.map(([media, href]) => {
    const link = document.createElement('link')
    Object.assign(link, { rel: 'stylesheet', media, href })
    return link
  })
  document.head.append(...links)
  return () => links.forEach((link) => link.remove())
}

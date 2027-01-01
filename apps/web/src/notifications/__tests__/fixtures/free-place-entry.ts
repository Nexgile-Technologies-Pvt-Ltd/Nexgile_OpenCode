/** `freePlace` on an empty page, for `free-place.browser.test.ts`. */
import { freePlace, notePressed } from '../../free-place'

Object.assign(window, { freePlace })
document.addEventListener('click', notePressed, true)

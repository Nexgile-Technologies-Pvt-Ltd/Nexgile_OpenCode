/** Page fixture of ../finger.browser.test.ts: a bar that can be taken, and what was pressed. */
import { installFinger } from '../../finger'
import { whenHeld } from '../../long-press'

const said: string[] = []
Object.assign(window, { said })
installFinger()

const bar = document.getElementById('bar')!
document.getElementById('scroller')!.addEventListener('touchmove', () => {}, { passive: false })
bar.addEventListener('pointerdown', (press) => {
  let isMoved = false
  whenHeld(press, () => {
    said.push('taken')
    const over = new AbortController()
    window.addEventListener('pointermove', () => {
      if (!isMoved) said.push('moved')
      isMoved = true
    }, { signal: over.signal })
    for (const end of ['pointerup', 'pointercancel'] as const) window.addEventListener(end, () => { said.push(end === 'pointerup' ? 'up' : 'canceled'); over.abort() }, { signal: over.signal })
  })
})
for (const one of document.querySelectorAll('button, a')) one.addEventListener('click', () => said.push(`click:${one.id}`))
document.documentElement.dataset.ready = ''

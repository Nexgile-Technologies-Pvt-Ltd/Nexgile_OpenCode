/**
 * A diagram in its own size, over the page. Beside its source a drawing gets half the width of the text, so one of ten
 * or more boxes is far too small to read there. The dialog shows the same drawing without shrinking it; what does not
 * fit is scrolled to. Plain DOM, as the editor's node view that opens it.
 */
type Translate = (key: string) => string

/** Opens the dialog and gives it back. Escape, **Close** and a click beside it close it; the focus goes back to where it was. */
export function openLargeDiagram(drawing: Element, t: Translate): HTMLDialogElement {
  const dialog = document.createElement('dialog')
  dialog.className = 'spec-mermaid-large'
  dialog.setAttribute('aria-label', t('specs.designDocs.mermaid.preview'))
  dialog.setAttribute('data-mermaid-large', '')

  const bar = document.createElement('div')
  bar.className = 'spec-mermaid-large-bar'
  const close = document.createElement('button')
  close.type = 'button'
  close.className = 'spec-mermaid-button'
  close.textContent = t('common.close')
  close.addEventListener('click', () => dialog.close())
  bar.append(close)

  const area = document.createElement('div')
  area.className = 'spec-mermaid-large-area'
  // The arrow keys scroll it: a drawing may be wider and higher than the screen
  area.tabIndex = 0
  area.setAttribute('role', 'region')
  area.setAttribute('aria-label', t('specs.designDocs.mermaid.preview'))
  area.append(drawing.cloneNode(true))

  dialog.append(bar, area)
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close()
  })
  dialog.addEventListener('close', () => dialog.remove())
  document.body.append(dialog)
  dialog.showModal()
  return dialog
}

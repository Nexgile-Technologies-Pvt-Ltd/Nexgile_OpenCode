/**
 * Takes the person to the first thing a long form refuses: its message may stand above what the dialog shows, and then
 * the button seemed to do nothing. A message (`role="alert"`) stands in the same block as its field.
 */
export function showFirstError(form: Pick<HTMLElement, 'querySelector'> | null | undefined): void {
  const message = form?.querySelector<HTMLElement>('[role="alert"]')
  if (!message) return
  message.parentElement?.querySelector<HTMLElement>('input, textarea, select')?.focus({ preventScroll: true })
  message.scrollIntoView({ block: 'center' })
}

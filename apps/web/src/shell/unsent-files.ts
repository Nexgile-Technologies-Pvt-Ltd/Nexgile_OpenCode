/**
 * Whether this tab has files that are not sent yet. When its sign-in ends, they wait here and go on after the next one, but only as long as
 * the tab is not left: the sign-in page says it and opens the way in beside it. Only this word, so that the page needs nothing of Specs.
 */
let doWait = false

export const sayFilesWait = (is: boolean): void => {
  doWait = is
}
export const filesWait = (): boolean => doWait

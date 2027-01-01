/** Gives the browser a text as a file that somebody keeps. The Runtime has given it with an answer, so nobody asks for it a second time. */
export const saveText = (name: string, text: string): void => saveFile(name, new Blob([text], { type: 'text/plain;charset=utf-8' }))

/** The same for what this page has made itself, such as a picture. */
export function saveFile(name: string, file: Blob): void {
  const url = URL.createObjectURL(file)
  const link = Object.assign(document.createElement('a'), { href: url, download: name })
  link.click()
  // a browser may begin to read it only after the click
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

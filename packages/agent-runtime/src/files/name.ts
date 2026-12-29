/** The name of a file as somebody gave it. It is shown to people and to agents, and never a place anywhere. */
export const MOST_OF_A_NAME = 200

/** What a file system or a header reads as something else, and the signs that turn the writing around: with one of them, "invoice[...]fdp.exe" looks like a PDF. */
const NOT_IN_A_NAME = /[\u0000-\u001f\u007f-\u009f"\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g

/** The last part of a path, cut in the middle when it is too long, so that its ending stays. Null: nothing is left of it. */
export function fileName(given: string): string | null {
  const name = given.split(/[/\\]/).at(-1)!.replace(NOT_IN_A_NAME, '').toWellFormed().trim()
  if (name === '' || name === '.' || name === '..') return null
  const signs = [...name]
  if (signs.length <= MOST_OF_A_NAME) return name
  const ending = /\.[a-z0-9]{1,10}$/i.exec(name)?.[0] ?? ''
  return `${signs.slice(0, MOST_OF_A_NAME - ending.length - 1).join('')}…${ending}`
}

/** The file that is made out of a page of a website or of another system. People see it in the list of all files, so it has the title of the page. */
export const nameOfPage = (title: string): string => `${fileName(title.replace(/[/\\\s]+/g, ' ')) ?? 'page'}.md`

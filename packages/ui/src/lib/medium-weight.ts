/**
 * The weight of what stands out a little: a name, a label, the head of a table (`font-medium`, `var(--font-weight-medium, 500)`). The pages take the letters
 * of the computer, and Segoe UI on Windows has 400, 600 and 700 but no 500: a browser shows 400 for it, so nothing stood out there. Where the letters have no
 * 500 and a 600 that is lighter than their bold, what stands out a little is 600. Where only the bold is heavier, as in DejaVu Sans, it stays as it is: so
 * much bold would be too loud. `text-caption` keeps its 500 on purpose: it makes small letters easier to read, and they do not stand out.
 */
export function mediumWeightOf(widthOf: (weight: number) => number): 500 | 600 {
  const [plain, medium, semibold, bold] = [400, 500, 600, 700].map(widthOf)
  return medium === plain && semibold !== plain && semibold !== bold ? 600 : 500
}

/** Before the first drawing: a weight that changes later would move the page. */
export function setMediumWeight(): void {
  const ink = document.createElement('canvas').getContext('2d')
  if (!ink) return
  const weight = mediumWeightOf((one) => {
    ink.font = `${one} 99px system-ui`
    return ink.measureText('Hamburgefonstiv').width
  })
  if (weight !== 500) document.documentElement.style.setProperty('--font-weight-medium', `${weight}`)
}

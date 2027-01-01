/** The picture as a file, and on paper (GRF-1). */
import { saveAs } from '../../studio/save-as'

export const svgFile = (svg: string): Blob => new Blob([svg], { type: 'image/svg+xml' })
export const saveSvg = (svg: string, name: string): void => saveAs(svgFile(svg), `${name}.svg`)
export const savePng = (png: Blob, name: string): void => saveAs(png, `${name}.png`)

/** Prints the picture alone, on a sheet of its own (`map-print.css`), and takes the sheet away again. */
export async function printSvg(svg: string, title: string): Promise<void> {
  const sheet = document.createElement('div')
  sheet.className = 'print-sheet company-map-sheet'
  sheet.dataset.printSheet = 'company-map'
  const picture = document.createElement('img')
  const address = URL.createObjectURL(svgFile(svg))
  picture.alt = title
  picture.src = address
  sheet.append(picture)
  document.body.append(sheet)
  const over = (): void => {
    sheet.remove()
    URL.revokeObjectURL(address)
  }
  try {
    // a sheet is made of what is there at that moment
    await picture.decode()
    window.addEventListener('afterprint', over, { once: true })
    window.print()
  } catch (error) {
    over()
    throw error
  }
}

/** The signs in front of the lines of a list: Word and PowerPoint draw them in many ways, and each of them only says that here a point begins. */
import { POINT } from './marks.ts'

/** The numbers of the signs in the fonts of Windows. */
export const SIGN_NUMBERS = /[\uf020-\uf0ff]/g

const POINTS = new Set('•▪➢❖■●○◆❑❒◉❍★→▶◀')
export const isPoint = (sign: string): boolean => POINTS.has(sign.trim())
/** With a mark, until it is known where in its line the sign stands. */
export const asPoint = (sign: string): string => sign.replace(/\S/u, (one) => `${POINT}${one}`)
const BEGINS = new RegExp(`^${POINT}.(?=\\s*\\S)`, 'gmu')

/** In front of a line all of them are a point. In a table "●" says one thing and "○" another. */
export const withPoints = (text: string): string => text.replace(BEGINS, '•').replaceAll(POINT, '')

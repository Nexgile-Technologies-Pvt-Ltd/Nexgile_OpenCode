/**
 * Long numbers that a spreadsheet has changed. It keeps 15 digits of a number: of `400000012345678901` it has 400000012345679000 left, shows
 * `4.00000012345679E+17`, and that is what it writes into a CSV file. Of an amount nothing is missed. The number of an account or of a case is
 * another one then, and two of them can have become the same.
 */
const POWER = /^[+-]?\d(?:[.,]\d+)?E\+(\d{2,3})$/i
const ENDS_IN_ZERO = /^[+-]?[1-9]\d{14,}0$/

/** A cell of a text file that a spreadsheet wrote so. It shows numbers of up to eleven digits whole, so `1E+05` is somebody's own. */
export const isPowerOfTen = (text: string): boolean => Number(POWER.exec(text)?.[1] ?? 0) >= 11

/**
 * A number cell of a workbook, with the digits it has. One that ends in many zeros, such as 1,500,000,000,000,000, was hardly another one; and
 * some spreadsheets keep a 16th digit, so a number that does not end in zero has all of its own.
 */
export const hasLostDigits = (number: string): boolean => ENDS_IN_ZERO.test(number) && number.replace(/^[+-]|0+$/g, '').length >= 13

/** As a spreadsheet shows it: what reads the text knows then that digits are gone. */
export const asPowerOfTen = (number: string): string => Number(number).toExponential().replace('e', 'E')

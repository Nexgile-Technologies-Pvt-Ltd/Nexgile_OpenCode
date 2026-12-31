/** Programs that agents write to calculate and to draw (SBX-3, #2074). docs/agents/calculate.md is the guide. */
export { type AgainCall, type CalculationAnswer, type Calculations, CALCULATE, CALCULATED, ON_WORKBENCH, type CaseFileInFolder, type KeptRun, type RunAgain, StoredCalculations, type Written } from './calculations.ts'
export { bytesOfValue, endingOf, type FolderFile, type FolderPlace, INPUT_NAME, nameInFolder, ONLY_FOR_PROGRAMS, withFiles } from './folder.ts'
export { withReadable } from './known.ts'
export { type Made, type MadeBy, MadeFiles, MOST_MADE } from './made-files.ts'

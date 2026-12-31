/** The program that reads a workbook with variants beside the page (STP-2): the page answers while it does. */
import { answerQuestions } from '../../code/files-worker'
import { answerSheets } from './from-sheets'
import type { SheetsAnswer, SheetsQuestion } from './take-in'

answerQuestions<SheetsQuestion, SheetsAnswer>(answerSheets)

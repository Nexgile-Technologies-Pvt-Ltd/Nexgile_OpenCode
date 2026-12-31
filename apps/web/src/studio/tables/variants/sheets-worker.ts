/** The program that reads a workbook with variants beside the page (STP-2): the page answers while it does. */
import { answerQuestions } from '../../code/files-worker'
import { answerSheets, type SheetsAnswer, type SheetsQuestion } from './from-sheets'

answerQuestions<SheetsQuestion, SheetsAnswer>(answerSheets)

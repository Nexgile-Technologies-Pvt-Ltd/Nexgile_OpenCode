/** The program that reads a file with tables beside the page (DAT-6): the page answers while it does. */
import { answerQuestions } from '../code/files-worker'
import { answerTableFile, type TableFileAnswer, type TableFileQuestion } from './table-file'

answerQuestions<TableFileQuestion, TableFileAnswer>(answerTableFile)

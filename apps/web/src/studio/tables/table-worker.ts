/** The program of the check of a decision table beside the page (STU-9). */
import { answerQuestions } from '../code/files-worker'
import { answerTable, type TableAnswer, type TableQuestion } from './checking'

answerQuestions<TableQuestion, TableAnswer>((_files, question) => answerTable(question))

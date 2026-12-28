/** The program that reads an example file beside the page (FIL-3): the page answers while it does. */
import { answerQuestions } from '../code/files-worker'
import { answerExample, type ExampleAnswer, type ExampleQuestion } from './example-file'

answerQuestions<ExampleQuestion, ExampleAnswer>(answerExample)

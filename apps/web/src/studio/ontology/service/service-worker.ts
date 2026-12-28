/** The program of the worker that reads the file of a service (CNX-12). A file of 40 MB takes some seconds, and the page goes on meanwhile. */
import { answerQuestions } from '../../code/files-worker'
import { answer } from './answers'

answerQuestions(answer)

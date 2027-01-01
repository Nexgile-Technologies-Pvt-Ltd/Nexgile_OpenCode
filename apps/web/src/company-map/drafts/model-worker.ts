/** The program of the worker that reads a model (DRF-4). A model with thousands of numbers takes some seconds, and the page goes on meanwhile. */
import { answerQuestions } from '../../studio/code/files-worker'
import { answer } from './answers'

answerQuestions(answer)

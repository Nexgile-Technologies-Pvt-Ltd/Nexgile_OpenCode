/** The common list of tests, against a made-up system that uses everything a description can say. */
import { appTests } from '../../../testing/app-tests.ts'
import { ODD, ODD_EXAMPLES, ODD_FUNCTIONS } from './odd-app.ts'

appTests(ODD, ODD_EXAMPLES, ODD_FUNCTIONS)

/** The common list of tests, against a made-up system that uses everything a description can say. */
import { appTests } from './app-tests.ts'
import { ODD, ODD_EXAMPLES, ODD_FIELDS, ODD_FUNCTIONS, ODD_PREPARES } from './odd-app.ts'

appTests(ODD, ODD_EXAMPLES, { functions: ODD_FUNCTIONS, prepares: ODD_PREPARES, fieldReaders: ODD_FIELDS })

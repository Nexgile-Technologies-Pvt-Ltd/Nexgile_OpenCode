/** Every kind of setting that asks nobody outside is made, read, changed and deleted by a token (CLI-10), against PostgreSQL. */
import { eachKind } from './each-kind.ts'
import { SAMPLES } from './samples.ts'
import { openSettingsWorld } from './settings-world.ts'

openSettingsWorld()
eachKind(SAMPLES)

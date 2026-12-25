/**
 * The made-up company around the Runtime (../compose.yaml): its sign-in service with a page that lists the people, its finance system
 * Ledgerly, and a model. All of it holds its data in memory: a restart begins again.
 */
import { readFileSync } from 'node:fs'
import { startFakeBusiness } from '../../dev/fake-business.ts'
import { startFakeSignIn } from '../../dev/fake-sign-in.ts'
import { answerAsModel } from './model.ts'
import { BUSINESS_PORT, CLIENT_ID, MODEL_PORT, PEOPLE, SIGN_IN, SIGN_IN_PORT } from './people.ts'

export const business = await startFakeBusiness({ port: BUSINESS_PORT })
const model = Bun.serve({ port: MODEL_PORT, hostname: '127.0.0.1', fetch: answerAsModel })
const signIn = await startFakeSignIn({
  // a browser outside of the container asks it too
  host: '0.0.0.0',
  port: SIGN_IN_PORT,
  issuer: SIGN_IN,
  clientId: CLIENT_ID,
  clientSecret: readFileSync('/keys/runtime/sign-in-secret', 'utf8'),
  users: PEOPLE,
})
console.log(`The made-up company works: sign-in ${signIn.issuer}, Ledgerly ${business.url}, model ${model.url}`)

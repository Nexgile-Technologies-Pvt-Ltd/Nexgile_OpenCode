/** The people of the made-up company. Their roles stand in runtime.yaml. */
export const PEOPLE = [
  { email: 'ida@acme.test', name: 'Ida Installer' },
  { email: 'lena@acme.test', name: 'Lena Lead of finance' },
  { email: 'hugo@acme.test', name: 'Hugo Head of finance' },
  { email: 'olga@acme.test', name: 'Olga Auditor' },
  { email: 'nils@acme.test', name: 'Nils Nobody (no role)' },
]

export const BUSINESS_PORT = 4151
export const SIGN_IN_PORT = 4152
export const MODEL_PORT = 4153
export const CLIENT_ID = 'nexgile-agents'

/** On one machine a browser and the Runtime have to reach the sign-in service under the same address. The test of the chart has others. */
export const RUNTIME = process.env.COMPANY_RUNTIME ?? 'http://127.0.0.1:4150'
export const SIGN_IN = process.env.COMPANY_SIGN_IN ?? `http://127.0.0.1:${SIGN_IN_PORT}`

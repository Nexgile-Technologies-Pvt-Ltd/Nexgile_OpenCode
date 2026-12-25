/** Settings without a mistake, for tests that change one thing. */
export const SOUND = `# where people open this Runtime
address: https://tools.example.com/agents
listen: 127.0.0.1:0
database:
  url: { env: DB_URL }
  ownerUrl: { env: DB_OWNER_URL }
objects:
  folder: ./objects
encryptionKeys:
  - { id: key-1, key: { env: ENCRYPTION_KEY } }
signIn:
  issuer: https://sign-in.example.com
  clientId: agents
  clientSecret: { env: CLIENT_SECRET }
mail:
  folder: ./mail
studio:
  address: https://studio.example.com
areas:
  finance:
    name: Finance
    timeZone: Europe/Berlin
    roles:
      administrator: { people: [owner@acme.test] }
      approver: { groups: [finance-leads] }
      finance-lead: { groups: [finance-leads] }
  sales:
    name: Sales
    timeZone: America/New_York
    roles:
      administrator: { groups: [sales-admins] }
`

export const ENV: Record<string, string> = {
  DB_URL: 'postgres://program:hidden-word@db.example.com/agents',
  DB_OWNER_URL: 'postgres://owner:hidden-word@db.example.com/agents',
  ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
  CLIENT_SECRET: 'hidden-word',
  DEVELOPMENT_KEY: 'made-up-development-key_of_a_test',
}

/** The same for a Runtime in development, as `nexgile-agents dev` writes them. */
export const DEVELOPMENT = `address: http://127.0.0.1:4170
listen: 127.0.0.1:0
database:
  url: { env: DB_URL }
  ownerUrl: { env: DB_OWNER_URL }
objects:
  folder: ./objects
encryptionKeys:
  - { id: key-1, key: { env: ENCRYPTION_KEY } }
development:
  key: { env: DEVELOPMENT_KEY }
areas:
  development:
    name: Development
    timeZone: Europe/Berlin
    roles:
      administrator: { people: [developer@localhost, colleague@localhost] }
      operator: { people: [developer@localhost] }
      auditor: { people: [colleague@localhost] }
      finance-lead: { people: [Colleague@localhost] }
`

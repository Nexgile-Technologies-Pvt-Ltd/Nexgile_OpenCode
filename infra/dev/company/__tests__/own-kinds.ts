/** The ERP in a SQL Server and Support in a MySQL, as the company has them, for the tests that hold numbers and questions against a count by hand. Only when somebody asks for it: it needs Docker. */
import { randomBytes } from 'node:crypto'
import { createServer } from 'node:net'
import type { OwnKinds } from '../asked-way.ts'
import { docker, ERP_DATABASE, installInMySql, installInSqlServer, startMySql, startSqlServer, SUPPORT_DATABASE } from '../containers.ts'
import { LOGINS } from '../install.ts'
import type { Company } from '../truth.ts'

const freePort = (): Promise<number> => new Promise((resolve, reject) => {
  const server = createServer()
  server.once('error', reject)
  server.listen(0, '127.0.0.1', () => { const { port } = server.address() as { port: number }; server.close(() => resolve(port)) })
})

export function ownKinds(company: Company): { start(): Promise<Required<OwnKinds>>; remove(): Promise<void> } | null {
  if (process.env.COMPANY_TEST_KINDS !== '1') return null
  const name = `lumina-test-${randomBytes(4).toString('hex')}`
  const [erp, support] = [`${name}-erp`, `${name}-support`]
  const { name: user, password } = LOGINS.reader
  return {
    async start() {
      const [erpPort, supportPort] = [await freePort(), await freePort()]
      await Promise.all([
        startSqlServer(erp, erpPort).then(() => installInSqlServer(erp, company)),
        startMySql(support, supportPort).then(() => installInMySql(support, company)),
      ])
      return {
        erp: `sqlserver://${user}:${password}@127.0.0.1:${erpPort}/${ERP_DATABASE}?encrypt=false`,
        support: `mysql://${user}:${password}@127.0.0.1:${supportPort}/${SUPPORT_DATABASE}?encrypt=false`,
      }
    },
    async remove() {
      await docker(['rm', '-f', '-v', erp, support]).catch(() => {})
    },
  }
}

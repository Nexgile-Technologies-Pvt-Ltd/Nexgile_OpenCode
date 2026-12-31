/**
 * The scanners of the made-up companies of the local stack (SCN-3, `fake-documents.ts`): a SonarQube of their own, the SonarQube of the cloud, and a Snyk. They
 * hold a few entries of two repositories from the start; `POST /_dev/scanner` puts more there for any repository, and `POST /_dev/scannerentry` shows what
 * became of one, which is how a test sees that a state was written back. What GitHub and GitLab find themselves stands in their own servers
 * (`/_dev/repos/<owner>/<name>/alerts`, `/_dev/findings`).
 */
import { createFakeSnyk, createFakeSonar, type FakeSnyk, type FakeSonar, type SnykIssue, type SonarHotspot, type SonarIssue } from '../../apps/platform-api/test/fakes/fake-scanners.ts'
import { BadCommand, type Commands, type Input } from './made-up-server.ts'

/** What to enter in Nexgile. Made up: these open nothing but this server. */
export const DEV_SCANNERS = {
  sonarqube: { address: 'https://sonar.fabrikam.test', key: 'made-up-sonarqube-key' },
  sonarcloud: { address: 'https://sonarcloud.io', organization: 'fabrikam', key: 'made-up-sonarcloud-key' },
  snyk: { organization: '4a18d42f-0706-4ad0-b127-24078731fbed', key: 'made-up-snyk-key' },
} as const

export interface FakeScanners {
  sonarqube: FakeSonar
  sonarcloud: FakeSonar
  snyk: FakeSnyk
}

export function startFakeScanners(): FakeScanners {
  const scanners: FakeScanners = {
    sonarqube: createFakeSonar({ host: new URL(DEV_SCANNERS.sonarqube.address).host }),
    sonarcloud: createFakeSonar({ host: new URL(DEV_SCANNERS.sonarcloud.address).host, organization: DEV_SCANNERS.sonarcloud.organization }),
    snyk: createFakeSnyk(),
  }
  for (const name of ['sonarqube', 'sonarcloud'] as const) {
    const sonar = scanners[name]
    sonar.token(DEV_SCANNERS[name].key, { administer: true })
    sonar.rule('typescript:S2077', 'Formatting SQL queries is security-sensitive', [89])
    sonar.rule('typescript:S5131', 'Endpoints should not be vulnerable to reflected cross-site scripting (XSS) attacks', [79])
    sonar.rule('typescript:S2068', 'Hard-coded credentials are security-sensitive', [798])
    for (const repository of ['shop', 'billing']) {
      const { key } = sonar.project(`fabrikam_${repository}`, { name: repository, url: `https://github.com/fabrikam/${repository}` })
      sonar.issue(key, { rule: 'typescript:S5131', message: 'Change this code to not reflect user-controlled data.', file: 'src/search.ts', line: 31, severity: 'CRITICAL' })
      sonar.hotspot(key, { rule: 'typescript:S2077', category: 'sql-injection', message: 'Make sure using a dynamically formatted SQL query is safe here.', file: 'src/orders.ts', line: 52, probability: 'HIGH' })
    }
  }
  scanners.snyk.token(DEV_SCANNERS.snyk.key, { orgs: [DEV_SCANNERS.snyk.organization], write: true })
  for (const repository of ['shop', 'billing']) {
    const { id } = scanners.snyk.project(DEV_SCANNERS.snyk.organization, `https://github.com/fabrikam/${repository}`, 'package-lock.json')
    scanners.snyk.issue(id, { key: 'SNYK-JS-LODASH-1040724', title: 'Command Injection', severity: 'high', cwe: [77], problems: ['CVE-2021-23337'], dependency: { name: 'lodash', version: '4.17.15', fixedIn: '4.17.21' } })
    scanners.snyk.issue(id, { key: 'SNYK-JS-MINIMIST-559764', title: 'Prototype Pollution', severity: 'medium', cwe: [1321], problems: ['CVE-2020-7598'], dependency: { name: 'minimist', version: '1.2.0', fixedIn: '1.2.2' } })
  }
  return scanners
}

export const scannersToEnter = ({ sonarqube, snyk }: FakeScanners): object => ({
  ...DEV_SCANNERS, projects: [...sonarqube.projects.keys(), ...[...snyk.projects.values()].map(({ name }) => name)],
})

/** Every entry of the scanners with its state, by its id. */
const entryOf = (scanners: FakeScanners, id: string): SonarIssue | SonarHotspot | SnykIssue | null => {
  for (const { projects } of [scanners.sonarqube, scanners.sonarcloud]) for (const { issues, hotspots } of projects.values()) {
    const found = issues.find(({ key }) => key === id) ?? hotspots.find(({ key }) => key === id)
    if (found) return found
  }
  for (const { issues } of scanners.snyk.projects.values()) for (const one of issues) if (one.id === id) return one
  return null
}

export function scannerCommands(scanners: FakeScanners, need: <T>(value: T | null | undefined, what: string) => T): Commands {
  const sonarOf = (i: Input): FakeSonar | null => (i.of === 'sonarqube' || i.of === 'sonarcloud' ? scanners[i.of as 'sonarqube' | 'sonarcloud'] : null)
  const known = (i: Input) => {
    if (!sonarOf(i) && i.of !== 'snyk') throw new BadCommand('of is sonarqube, sonarcloud or snyk')
  }
  return {
    scanner: {
      takes: '{ of: "sonarqube" | "sonarcloud" | "snyk", repository: "https://host/owner/name", key? (of the project of a SonarQube), organization? and file? (of Snyk), branch?, again?: true (looked at now), entries?: [part of an issue], hotspots?: [part of one] }: a repository that the scanner looks at, and what it finds there',
      run(i) {
        known(i)
        const repository = need(i.repository, 'repository') as string
        const sonar = sonarOf(i)
        if (sonar) {
          const key = (i.key as string | undefined) ?? new URL(repository).pathname.slice(1).replaceAll('/', '_')
          const project = sonar.projects.get(key) ?? sonar.project(key, { url: repository, ...(i.branch ? { branch: i.branch } : {}) })
          if (i.again || i.entries || i.hotspots) project.analysed = Date.now()
          return { key, entries: (i.entries ?? []).map((one: Partial<SonarIssue>) => sonar.issue(key, one).key), hotspots: (i.hotspots ?? []).map((one: Partial<SonarHotspot>) => sonar.hotspot(key, one).key) }
        }
        const [org, file] = [i.organization ?? DEV_SCANNERS.snyk.organization, i.file ?? 'package-lock.json'] as [string, string]
        const project = [...scanners.snyk.projects.values()].find((one) => one.org === org && one.repository === repository && one.file === file) ?? scanners.snyk.project(org, repository, file, i.branch ? { branch: i.branch } : {})
        if (i.again || i.entries) project.tested = Date.now()
        return { id: project.id, entries: (i.entries ?? []).map((one: Partial<SnykIssue>) => scanners.snyk.issue(project.id, one).id) }
      },
    },
    scannerentry: {
      takes: '{ id, set?: { status?, resolution?, ignore? } }: an entry as it stands there now, after it was changed',
      run(i) {
        const entry = entryOf(scanners, need(i.id, 'id') as string)
        if (!entry) throw new BadCommand(`there is no entry ${i.id}`)
        return Object.assign(entry, i.set ?? {})
      },
    },
    scannerkey: {
      takes: '{ of, key, projects?: [key of a project] (of a SonarQube: no others are seen), organizations? (of Snyk), readOnly?: true, revoke?: true (of a SonarQube) }: a key of an account there',
      run(i) {
        known(i)
        const key = need(i.key, 'key') as string
        const sonar = sonarOf(i)
        if (!sonar) scanners.snyk.token(key, { orgs: i.revoke ? [] : (i.organizations ?? [DEV_SCANNERS.snyk.organization]), write: i.readOnly !== true })
        else if (i.revoke) sonar.revoke(key)
        else sonar.token(key, { administer: i.readOnly !== true, ...(i.projects ? { sees: i.projects } : {}) })
      },
    },
  }
}

/**
 * OPS-10 step 1: the launch gate. One check per condition of the epic's "Production-launch gate" (#376): G01 to G22,
 * the Specs conditions S01 to S06, the paid-launch conditions P01 to P04, and the GA criteria of OPS-10 step 6 (GA01 to
 * GA07). `bun run launch:check` (scripts/launch/check.ts) runs them; `--write-docs` writes docs/launch/checklist.md
 * from this list.
 *
 * A check is required for a product from its `from` stage on (closed-beta < open-beta < ga < paid). Its automatic part
 * reads GitHub, the repository, the launch status, the metrics or the public web app (checks/*.ts); its manual part is
 * the sign-off lines of docs/launch/<product>.md (signoffs.ts). Nothing passes without evidence: a source that cannot
 * be reached is "unknown", a sign-off that is missing or too old is "missing", and both keep the gate closed.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { issuesClosed, lastRunsPassed, latestDeployment, latestJobPassed, nightlyRuns, noOpenIssues, p1ClosedOrDeferred, productionReviewed, requiredChecks, rollbackDrill, buildOf } from './checks/github'
import { backupsFresh, emailProvider, killSwitches, legalPages, legalVersions, ranWithin, runnerCap, securityTxt, slosMet, statusPage } from './checks/live'
import { adrsAccepted, alertsOn, drillWithin, fileHolds, loggedWithin, pagingRunbooks, pentestRecord, readRepoFile, tableRows, threatModelBlocking } from './checks/repo'
import { allOf, daysBetween, fail, pass, STAGES, unknown, type Deferred, type GateCheck, type GateContext, type GateResult, type Product, type Stage } from './types'

const BOTH: Product[] = ['cloud', 'specs']

/** The jobs of security.yml that must be required on main (OPS-05; `iac` stays advisory). */
export const SECURITY_CHECKS = ['sast', 'custom-rules', 'dependencies', 'secrets', 'workflows']

/** OPS-04's status page components (OPS-04 step 9). */
export const STATUS_COMPONENTS = ['Web app', 'Sign-in', 'API', 'Agent tasks', 'Git integration', 'Specs editing', 'MCP endpoint']

/** The ADRs the gate requires accepted (epic, G20). */
export const GATE_DECISIONS = ['D2', 'D4', 'D6', 'D7', 'D9', 'D10']

/** The legal texts counsel signs off (OPS-14); `notices` is not a legal text. */
const SIGNED_TEXTS = ['terms', 'acceptable-use', 'privacy', 'dpa', 'subprocessors', 'cookies']

/** SECURITY.md's scope names the hosted products. */
function securityPolicy(ctx: GateContext): GateResult {
  const text = readRepoFile(ctx, 'SECURITY.md')
  if (text === null) return unknown('SECURITY.md does not exist (OPS-05)')
  const scope = /###\s*Scope\s*\n([\s\S]*?)(?=\n###|\n## |$)/.exec(text)?.[1] ?? ''
  return /\bCloud\b/.test(scope) && /\bSpecs\b/.test(scope) ? pass('SECURITY.md covers Cloud and Specs') : fail("SECURITY.md's scope does not name the hosted products, Cloud and Specs (OPS-05)")
}

/** G16, P02, GA07: the legal texts are published (`draft: false`), so counsel signed them off (docs/legal/publishing.md). */
function legalTextsPublished(ctx: GateContext, docs: string[]): GateResult {
  const drafts: string[] = []
  for (const doc of docs) {
    const text = readRepoFile(ctx, `apps/web/src/legal/${doc}.md`)
    if (text === null) return unknown(`apps/web/src/legal/${doc}.md does not exist (OPS-14)`)
    if (!/^draft:\s*false\s*$/m.test(/^---\n([\s\S]*?)\n---/.exec(text)?.[1] ?? '')) drafts.push(doc)
  }
  return drafts.length === 0 ? pass(`${docs.length} legal texts published, not drafts`) : fail(`still drafts (counsel has not signed off, OPS-14): ${drafts.join(', ')}`)
}

/** GA07: the terms have no beta section any more. */
function termsWithoutBeta(ctx: GateContext): GateResult {
  const text = readRepoFile(ctx, 'apps/web/src/legal/terms.md')
  if (text === null) return unknown('apps/web/src/legal/terms.md does not exist (OPS-14)')
  const heading = /^#{2,4}\s+.*\bbeta\b.*$/im.exec(text)?.[0]
  return heading ? fail(`terms.md still has "${heading.replace(/^#+\s*/, '')}" (OPS-14)`) : pass('the terms have no beta section')
}

/** G17, S04, GA02: the launch-scale load results (OPS-08) list each scenario as passed within `days`. */
export function loadResults(ctx: GateContext, ids: string[], days: number): GateResult {
  const path = 'docs/cloud/capacity-and-cost.md'
  const text = readRepoFile(ctx, path)
  if (text === null) return unknown(`${path} does not exist (OPS-08)`)
  const header = text.split(/\r?\n/).find((l) => l.startsWith('|') && /Scenario \((launch|staging|production)/i.test(l) && /\|\s*Date\s*\|/i.test(l))
  if (!header) return unknown(`${path} has no launch-scale results with dates yet (OPS-08)`)
  const cols = header.replace(/^\||\|$/g, '').split('|').map((c) => c.trim().toLowerCase())
  const dateCol = cols.indexOf('date')
  const resultCol = cols.indexOf('result')
  const rows = tableRows(text, new RegExp(header.slice(0, 30).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
  const problems: string[] = []
  for (const id of ids) {
    const row = rows.find((r) => new RegExp(`^${id}\\b`).test(r[0] ?? ''))
    if (!row) problems.push(`${id} not run`)
    else if (!/^passed/i.test(row[resultCol] ?? '')) problems.push(`${id} ${row[resultCol]}`)
    else if (!/^\d{4}-\d{2}-\d{2}/.test(row[dateCol] ?? '') || daysBetween(row[dateCol]!.slice(0, 10), ctx.now) > days) problems.push(`${id} ran on ${row[dateCol]} (more than ${days} days ago)`)
  }
  return problems.length === 0 ? pass(`${ids.join(', ')} passed at launch scale within ${days} days`, path) : fail(`${path}: ${problems.join(', ')}`)
}

/** The signature check of G05 (`cosign verify`, read-only); tests replace it. */
export const cosign = {
  available(): boolean {
    return spawnSync('cosign', ['version'], { encoding: 'utf8' }).status === 0
  },
  /** Keyless: signed by a workflow of this repository through GitHub's OIDC issuer (OPS-03 step 4). */
  verify(ref: string, repo: string): boolean {
    const args = ['verify', ref, '--certificate-oidc-issuer', 'https://token.actions.githubusercontent.com', '--certificate-identity-regexp', `^https://github.com/${repo}/`]
    return spawnSync('cosign', args, { encoding: 'utf8', timeout: 60_000 }).status === 0
  },
}

/** G05: the production release manifest's images are signed (cosign), have SBOMs and passed the image scan. */
async function productionImages(ctx: GateContext): Promise<GateResult> {
  const deployment = await latestDeployment(ctx, 'production')
  if (!deployment.ok) return deployment.result
  const manifest = deployment.payload.manifest as { sha?: string; images?: Record<string, string>; sbom?: Record<string, string> } | undefined
  if (!manifest?.images || !manifest.sha) return unknown('the production deployment carries no release manifest (OPS-03 step 4.8)')
  const parts: GateResult[] = []
  const canVerify = cosign.available()
  for (const [name, ref] of Object.entries(manifest.images)) {
    if (!/@sha256:[0-9a-f]{64}$/.test(ref)) {
      parts.push(fail(`${name} is not deployed by digest: ${ref}`))
      continue
    }
    if (!manifest.sbom?.[name]) parts.push(fail(`${name} has no SBOM in the manifest`))
    if (!canVerify) {
      parts.push(unknown('cosign is not installed here, so the signatures are not verified (OPS-03 pins its version)'))
      continue
    }
    parts.push(cosign.verify(ref, ctx.github.repo) ? pass(`${name} signature verifies`) : fail(`${name}: cosign verify failed`))
  }
  parts.push(await buildOf(ctx, manifest.sha, /^images/, 'the image jobs (Trivy: no critical vulnerability with a fix)'))
  return allOf(parts)
}

/** G13: the status page the environment's deployed web build links (`publicEnv` of OPS-03's release manifest) is live. */
async function deployedStatusPage(ctx: GateContext): Promise<GateResult> {
  if (ctx.env === 'local') return unknown('the local stack has no status page (staging and production only)')
  const deployment = await latestDeployment(ctx, ctx.env)
  if (!deployment.ok) return deployment.result
  const web = (deployment.payload.manifest as { web?: Record<string, { publicEnv?: Record<string, string> }> } | undefined)?.web
  const publicEnv = web?.[ctx.env]?.publicEnv
  if (!publicEnv) return unknown(`the ${ctx.env} deployment's release manifest has no web build values (OPS-03 step 1)`)
  return statusPage(ctx, publicEnv.NEXGILE_WEB_PUBLIC_STATUS_URL?.trim() || null, STATUS_COMPONENTS)
}

/** G21: the production deployment recorded a passing `storage.ts check` (OPS-03 step 4.8). */
async function storageCheck(ctx: GateContext): Promise<GateResult> {
  const deployment = await latestDeployment(ctx, 'production')
  if (!deployment.ok) return deployment.result
  const check = deployment.payload.storageCheck as { ok?: boolean; detail?: string } | undefined
  if (!check) return unknown('the production deployment has no storage.ts check result (OPS-03 step 4.8)')
  return check.ok === true ? pass(`storage.ts check passed for the deploy of ${deployment.createdAt.slice(0, 10)}`) : fail(`storage.ts check failed: ${check.detail ?? 'no detail'}`)
}

/** G21: OPS-12's suites hold the object storage cases (and G09 checks that they pass every night). */
function objectStorageCases(ctx: GateContext): GateResult {
  const dir = join(ctx.repoRoot, 'infra', 'tests', 'isolation')
  if (!existsSync(dir)) return unknown('infra/tests/isolation does not exist (OPS-12)')
  const files = readdirSync(dir).filter((f) => /object|storage/i.test(f))
  return files.length ? pass(`OPS-12's object storage cases: ${files.join(', ')}`) : fail('OPS-12 has no object storage case in infra/tests/isolation')
}

const ISOLATION = /isolation/i
/** Cloud CI's `stack` job, or the jobs it is divided over: `stack (1/4)` and so on. */
export const STACK_JOB = /^stack(?: \(\d+\/\d+\))?$/

export const CHECKS: readonly GateCheck[] = [
  {
    id: 'G01', title: 'No open P0 Cloud issue of the plan but OPS-10', products: ['cloud'], from: 'closed-beta', issues: ['all epics'], kind: 'auto',
    how: 'GitHub: no open issue labelled `platform-plan`, `priority: P0` and `product: cloud` other than OPS-10',
    run: (ctx) => noOpenIssues(ctx, 'cloud', 'P0', ['OPS-10']),
  },
  {
    id: 'G02', title: 'The last 10 Cloud CI runs on main passed', products: BOTH, from: 'closed-beta', issues: ['OPS-03', 'FND-02', 'WEB-11'], kind: 'auto',
    how: 'GitHub: the last 10 completed `cloud-ci.yml` push runs on `main` succeeded, each with the `stack` jobs and the WEB-11 end-to-end job',
    run: (ctx) => lastRunsPassed(ctx, 'cloud-ci.yml', 10, [{ label: 'stack', name: STACK_JOB }, { label: 'WEB-11 end-to-end', name: /Web end-to-end/ }]),
  },
  {
    id: 'G03', title: 'The nightly drift check passed for 7 nights', products: BOTH, from: 'closed-beta', issues: ['OPS-02', 'OPS-03'], kind: 'auto',
    how: 'GitHub: the scheduled drift workflow passed on each of the last 7 nights, with a staging and a production job',
    deferred: [{ section: 'A', what: 'staging and production on AWS, where the drift check runs' }],
    run: (ctx) => nightlyRuns(ctx, /drift/i, 'the drift check', 7, [/staging/i, /production/i]),
  },
  {
    id: 'G04', title: 'Reviewed promotion and a rollback drill within 30 days', products: BOTH, from: 'closed-beta', issues: ['OPS-03'], kind: 'auto',
    how: 'GitHub: the `production` environment needs a reviewer (or `main` needs two approvals with code-owner review, OPS-03 step 6); a successful `cloud-rollback.yml` production run in the last 30 days took 10 min or less',
    deferred: [{ section: 'A', what: 'the production deployment and its rollback drill' }, { section: 'D', what: "the GitHub Team plan's reviewed `production` environment" }],
    run: async (ctx) => allOf([await productionReviewed(ctx), await rollbackDrill(ctx, 30, 10)]),
  },
  {
    id: 'G05', title: 'Production images signed, with SBOMs and no fixable critical vulnerability', products: BOTH, from: 'closed-beta', issues: ['OPS-03', 'OPS-05'], kind: 'auto',
    how: 'the latest production deployment\'s release manifest: every image by digest, `cosign verify` on each, an SBOM for each, and the `images` jobs of its Cloud CI run (Trivy) passed',
    deferred: [{ section: 'A', what: 'the production deployment whose images are checked' }],
    run: productionImages,
  },
  {
    id: 'G06', title: 'Security scans required, SECURITY.md and security.txt', products: BOTH, from: 'closed-beta', issues: ['OPS-05'], kind: 'auto',
    how: `branch protection or a ruleset requires the \`security.yml\` jobs (${SECURITY_CHECKS.join(', ')}) on \`main\`; SECURITY.md's scope names Cloud and Specs; \`/.well-known/security.txt\` answers 200 with \`Contact\` and a future \`Expires\``,
    deferred: [{ section: 'D', what: "the GitHub Team plan's required checks" }],
    run: async (ctx) => allOf([await requiredChecks(ctx, SECURITY_CHECKS), securityPolicy(ctx), await securityTxt(ctx)]),
  },
  {
    id: 'G07', title: 'Launch-blocking threat mitigations done', products: BOTH, from: 'closed-beta', issues: ['OPS-05'], kind: 'auto',
    how: '`docs/security/threat-model.md`: the issues owning the mitigation of every row marked `blocking` are closed',
    deferred: [{ section: 'E', what: 'the threat model review' }],
    run: threatModelBlocking,
  },
  {
    id: 'G08', title: 'Pen test: no open critical or high finding, retest letter in date', products: BOTH, from: 'closed-beta', issues: ['OPS-15'], kind: 'auto',
    how: '`docs/security/pentest.md`: "Open after the retest" has 0 critical and 0 high; the retest letter is within 90 days until the closed-beta stage change, and after it the next full test is not overdue',
    deferred: [{ section: 'E', what: 'the pen-test firm and contract' }],
    signoffs: [{ label: 'Pen test retest letter' }],
    run: async (ctx) => pentestRecord(ctx, 'cloud'),
  },
  {
    id: 'G09', title: 'Isolation suites green against staging for 14 nights', products: BOTH, from: 'closed-beta', issues: ['OPS-12', 'PLT-04', 'RUN-09'], kind: 'auto',
    how: 'GitHub: the isolation job against staging of the scheduled isolation workflow (OPS-12 M3) passed on each of the last 14 nights',
    deferred: [{ section: 'A', what: 'staging, where the suites run nightly' }, { section: 'B', what: "OPS-12's test GitHub organisations" }],
    run: (ctx) => nightlyRuns(ctx, ISOLATION, 'the staging isolation suites', 14, [/isolation.*staging/i]),
  },
  {
    id: 'G10', title: 'Limits policy, runner cap, abuse detector and a suspension drill', products: BOTH, from: 'closed-beta', issues: ['OPS-13'], kind: 'auto',
    how: 'Cloud CI\'s `unit` job (with `limits-policy.test.ts`) passed on `main`; the launch status has a runner cap (20 or less in the closed beta) and an abuse detector run within 15 min',
    deferred: [{ section: 'A', what: 'the suspension drill on staging' }],
    signoffs: [{ label: 'Suspension drill on staging', windowDays: 30 }],
    run: async (ctx) => allOf([await latestJobPassed(ctx, 'cloud-ci.yml', /^unit$/, "Cloud CI's unit job (limits-policy.test.ts)"), runnerCap(ctx), ranWithin(ctx, 'abuseDetectorLastRunAt', 'the abuse detector', 15)]),
  },
  {
    id: 'G11', title: 'Cloud SLOs met their beta targets for 14 days', products: BOTH, from: 'closed-beta', issues: ['OPS-04'], kind: 'auto',
    how: 'metrics: every Cloud SLI of `docs/cloud/slo.md` with a metric met its beta target over the last 14 days',
    deferred: [{ section: 'A', what: 'staging and production traffic' }, { section: 'D', what: 'Grafana Cloud, read by the metrics key' }],
    run: (ctx) => slosMet({ ...ctx, product: 'cloud' }, 'beta', 14),
  },
  {
    id: 'G12', title: 'Runbooks, paging, rota and a game day', products: BOTH, from: 'closed-beta', issues: ['OPS-04', 'OPS-05'], kind: 'auto',
    how: 'every paging rule of `infra/observability/alerts` links a runbook that exists; `docs/runbooks/game-days.md` logs a game day within 90 days; `docs/runbooks/security-incident.md` exists',
    deferred: [{ section: 'D', what: 'Grafana Cloud paging' }, { section: 'E', what: 'the on-call rota with phone numbers' }],
    signoffs: [{ label: 'Test page reached on-call within 5 minutes', windowDays: 30 }, { label: 'On-call rota has at least 2 people', windowDays: 90 }],
    run: async (ctx) => allOf([pagingRunbooks(ctx), loggedWithin(ctx, 'docs/runbooks/game-days.md', 'OPS-04 M3', /\d{4}-\d{2}-\d{2}/, 90, 'game day'), fileHolds(ctx, 'docs/runbooks/security-incident.md', 'OPS-05')]),
  },
  {
    id: 'G13', title: 'Status page live and linked from the web app', products: BOTH, from: 'closed-beta', issues: ['OPS-04'], kind: 'auto',
    how: `the latest deployment's release manifest: the web build's \`NEXGILE_WEB_PUBLIC_STATUS_URL\` is set (so the Help menu links it), answers 200 and lists ${STATUS_COMPONENTS.join(', ')}`,
    deferred: [{ section: 'D', what: 'Atlassian Statuspage' }],
    run: deployedStatusPage,
  },
  {
    id: 'G14', title: 'Backups fresh and restore drills within 30 days', products: BOTH, from: 'closed-beta', issues: ['OPS-06'], kind: 'auto',
    how: 'metrics: the last database dump under 26 h old and `backup_volumes_overdue` 0; `docs/runbooks/dr-drill-log.md`: a production database restore and a volume restore within 30 days that met their targets',
    deferred: [{ section: 'A', what: 'production backups and the backup account' }, { section: 'E', what: 'the two people who may read backups' }],
    run: async (ctx) => allOf([await backupsFresh(ctx), drillWithin(ctx, /production database/i, 'production database restore drill', 30), drillWithin(ctx, /volume/i, 'volume restore drill', 30)]),
  },
  {
    id: 'G15', title: 'Deletion and export tested, retention running, logs clean', products: BOTH, from: 'closed-beta', issues: ['OPS-07'], kind: 'auto',
    how: 'Cloud CI\'s `stack` jobs (OPS-07\'s deletion and export integration tests, and the log scan) passed on `main`; the retention job ran within 2 h; `docs/runbooks/data-breach.md` no longer says the deadlines are not yet confirmed',
    deferred: [{ section: 'A', what: 'the staging export' }],
    run: async (ctx) =>
      allOf([
        await latestJobPassed(ctx, 'cloud-ci.yml', STACK_JOB, "Cloud CI's stack jobs (deletion and export tests, log scan)"),
        ranWithin(ctx, 'retentionJobLastRunAt', 'the retention job', 120),
        fileHolds(ctx, 'docs/runbooks/data-breach.md', 'OPS-07', /deadlines not yet confirmed/i, 'the notification deadlines are not yet confirmed by counsel'),
      ]),
  },
  {
    id: 'G16', title: 'Legal pages, acceptance, notices and licences', products: BOTH, from: 'closed-beta', issues: ['OPS-14'], kind: 'auto',
    how: 'the legal texts are published (not drafts); every `/legal/*` page and `/NOTICE.txt` answer 200; the launch status asks for this commit\'s legal versions; Cloud CI\'s `images`, `licenses` and `stack` (acceptance.integration.ts) jobs passed on `main`',
    deferred: [{ section: 'E', what: "counsel's sign-off of the legal texts" }],
    signoffs: [{ label: 'Counsel signed off the legal texts' }, { label: 'Counsel answered on hosted use of the Claude Agent SDK' }],
    run: async (ctx) =>
      allOf([
        legalTextsPublished(ctx, SIGNED_TEXTS),
        await legalPages(ctx),
        legalVersions(ctx),
        await latestJobPassed(ctx, 'cloud-ci.yml', /^images/, 'the image notices (images jobs)'),
        await latestJobPassed(ctx, 'cloud-ci.yml', /^licenses$/, 'licenses:check'),
      ]),
  },
  {
    id: 'G17', title: 'Load scenarios at launch scale, costs accepted, budget alerts', products: BOTH, from: 'closed-beta', issues: ['OPS-08', 'OPS-02'], kind: 'auto',
    how: '`docs/cloud/capacity-and-cost.md`: L1 to L5, L8 and L9 passed at launch scale within 60 days',
    deferred: [{ section: 'A', what: 'the budgets and the load-testing budget' }],
    signoffs: [{ label: 'Aryan accepted the cost figures' }, { label: 'Budget alerts active' }],
    run: async (ctx) => loadResults(ctx, ['L1', 'L2', 'L3', 'L4', 'L5', 'L8', 'L9'], 60),
  },
  {
    id: 'G18', title: 'Kill switches in place and the beta allow-list on', products: BOTH, from: 'closed-beta', issues: ['OPS-16'], kind: 'auto',
    how: "the launch status lists every kill switch of OPS-16's registry, and the beta allow-list is on in the beta stages",
    deferred: [{ section: 'A', what: 'every kill switch toggled on staging' }],
    signoffs: [{ label: 'Every kill switch toggled on staging', windowDays: 30 }],
    run: async (ctx) => killSwitches(ctx),
  },
  {
    id: 'G19', title: 'Beta support mailbox and onboarding guide tried', products: BOTH, from: 'closed-beta', issues: ['OPS-10'], kind: 'manual',
    how: '`docs/launch/beta-onboarding.md` exists; the rest is signed off',
    deferred: [{ section: 'E', what: 'the beta support mailbox and someone outside the team' }],
    signoffs: [{ label: 'Beta support mailbox answered a test message', windowDays: 30 }, { label: 'Onboarding guide followed by someone outside the team' }],
    run: async (ctx) => fileHolds(ctx, 'docs/launch/beta-onboarding.md', 'OPS-10 M3'),
  },
  {
    id: 'G20', title: 'ADRs of D2, D4, D6, D7, D9 and D10 accepted', products: BOTH, from: 'closed-beta', issues: ['FND-01'], kind: 'auto',
    how: `\`docs/adr/\`: the ADR of each of ${GATE_DECISIONS.join(', ')} has \`Status: Accepted\``,
    run: async (ctx) => adrsAccepted(ctx, GATE_DECISIONS),
  },
  {
    id: 'G21', title: 'Object storage checked, tested and restored', products: BOTH, from: 'closed-beta', issues: ['PLT-17', 'OPS-02', 'OPS-06', 'OPS-12'], kind: 'auto',
    how: "the production deployment recorded a passing `storage.ts check`; OPS-12's suites hold object storage cases (G09 runs them nightly); the drill log has an object restore within 30 days",
    deferred: [{ section: 'A', what: 'the production deployment and its restore drill' }],
    run: async (ctx) => allOf([await storageCheck(ctx), objectStorageCases(ctx), drillWithin(ctx, /object/i, 'object restore drill', 30)]),
  },
  {
    id: 'G22', title: 'Real email provider, authenticated mail and delivery alerts', products: BOTH, from: 'closed-beta', issues: ['PLT-12', 'OPS-02', 'OPS-04'], kind: 'auto',
    how: 'the launch status\'s email provider is neither `log` nor `memory`; alert rules read `email_outbox_pending` and `emails_sent_total`',
    deferred: [{ section: 'A', what: "production's email provider and domain" }],
    signoffs: [{ label: 'Production email passes SPF, DKIM and DMARC', windowDays: 30 }],
    run: async (ctx) => allOf([emailProvider(ctx), alertsOn(ctx, [{ label: 'Email outbox', metric: /email_outbox_pending/ }, { label: 'Email failures', metric: /emails_sent_total/ }], 'OPS-04')]),
  },
  {
    id: 'S01', title: 'No open P0 Specs issue of the plan', products: ['specs'], from: 'closed-beta', issues: ['SPC', 'SAG', 'HND'], kind: 'auto',
    how: 'GitHub: no open issue labelled `platform-plan`, `priority: P0` and `product: specs` other than OPS-10',
    run: (ctx) => noOpenIssues(ctx, 'specs', 'P0', ['OPS-10']),
  },
  {
    id: 'S02', title: 'Specs SLOs met their beta targets for 14 days', products: ['specs'], from: 'closed-beta', issues: ['OPS-04', 'SPC-02', 'HND-01'], kind: 'auto',
    how: 'metrics: co-editing availability, edit propagation p95 (500 ms or less) and MCP availability met their beta targets over 14 days',
    deferred: [{ section: 'A', what: 'staging and production traffic' }, { section: 'D', what: 'Grafana Cloud, read by the metrics key' }],
    run: (ctx) => slosMet({ ...ctx, product: 'specs' }, 'beta', 14),
  },
  {
    id: 'S03', title: "OPS-12's Specs suite green against staging for 14 nights", products: ['specs'], from: 'closed-beta', issues: ['OPS-12'], kind: 'auto',
    how: 'GitHub: the scheduled isolation workflow passed its Specs job against staging on each of the last 14 nights',
    deferred: [{ section: 'A', what: 'staging, where the suite runs nightly' }, { section: 'B', what: "OPS-12's test GitHub organisations" }],
    run: (ctx) => nightlyRuns(ctx, ISOLATION, 'the staging Specs suite', 14, [/specs.*staging/i]),
  },
  {
    id: 'S04', title: 'Load scenarios L6 and L7 passed', products: ['specs'], from: 'closed-beta', issues: ['OPS-08'], kind: 'auto',
    how: '`docs/cloud/capacity-and-cost.md`: L6 (co-editing) and L7 (MCP) passed at launch scale within 60 days',
    deferred: [{ section: 'A', what: 'the load-testing budget' }],
    run: async (ctx) => loadResults(ctx, ['L6', 'L7'], 60),
  },
  {
    id: 'S05', title: 'Specs retest letter with no open critical or high finding', products: ['specs'], from: 'closed-beta', issues: ['OPS-15'], kind: 'auto',
    how: '`docs/security/pentest.md`: the Specs retest letter date is set, 0 critical and 0 high open after the retest',
    deferred: [{ section: 'E', what: 'the pen-test firm and contract' }],
    signoffs: [{ label: 'Specs retest letter' }],
    run: async (ctx) => pentestRecord(ctx, 'specs'),
  },
  {
    id: 'S06', title: 'Specs help pages published, specs kill switches toggled', products: ['specs'], from: 'closed-beta', issues: ['OPS-09', 'OPS-16'], kind: 'auto',
    how: 'GitHub: OPS-09 (help pages) is closed',
    deferred: [{ section: 'A', what: 'the specs kill switches toggled on staging' }],
    signoffs: [{ label: 'Every specs kill switch toggled on staging', windowDays: 30 }],
    run: (ctx) => issuesClosed(ctx, ['OPS-09'], 'the help pages'),
  },
  {
    id: 'P01', title: 'Metering and billing live, a test charge and refund', products: BOTH, from: 'paid', issues: ['PLT-11', 'PLT-16'], kind: 'auto',
    how: 'GitHub: PLT-11 and PLT-16 are closed',
    signoffs: [{ label: 'Test charge and refund in test mode' }, { label: 'Test charge and refund in live mode' }],
    run: (ctx) => issuesClosed(ctx, ['PLT-11', 'PLT-16'], 'metering and billing'),
  },
  {
    id: 'P02', title: 'Paid terms and price list signed off by counsel', products: BOTH, from: 'paid', issues: ['OPS-14'], kind: 'manual',
    how: 'signed off only',
    deferred: [{ section: 'E', what: "counsel's sign-off of the paid terms" }],
    signoffs: [{ label: 'Counsel signed off the terms with paid plans and the price list' }],
  },
  {
    id: 'P03', title: 'Invoicing and tax handling confirmed', products: BOTH, from: 'paid', issues: ['Aryan'], kind: 'manual',
    how: 'signed off only',
    signoffs: [{ label: 'Aryan confirmed invoicing and tax handling' }],
  },
  {
    id: 'P04', title: 'Usage and invoices in organisation settings', products: BOTH, from: 'paid', issues: ['WEB-18'], kind: 'auto',
    how: 'GitHub: WEB-18 is closed',
    run: (ctx) => issuesClosed(ctx, ['WEB-18'], 'usage and invoices in settings'),
  },
  {
    id: 'GA01', title: 'SLOs met their GA targets for 30 days', products: BOTH, from: 'ga', issues: ['OPS-04'], kind: 'auto',
    how: "metrics: the product's SLIs met their GA targets over the last 30 days",
    deferred: [{ section: 'A', what: 'production traffic' }, { section: 'D', what: 'Grafana Cloud, read by the metrics key' }],
    run: (ctx) => slosMet(ctx, 'ga', 30),
  },
  {
    id: 'GA02', title: "OPS-08's GA scenario passed at full scale", products: ['cloud'], from: 'ga', issues: ['OPS-08'], kind: 'auto',
    how: '`docs/cloud/capacity-and-cost.md`: the GA scenario passed at launch scale within 60 days',
    deferred: [{ section: 'A', what: 'the load-testing budget' }],
    run: async (ctx) => loadResults(ctx, ['GA'], 60),
  },
  {
    id: 'GA03', title: 'Help pages, docs review and support at GA targets', products: BOTH, from: 'ga', issues: ['OPS-09'], kind: 'auto',
    how: 'GitHub: OPS-09 is closed',
    signoffs: [{ label: 'Docs review in 15 minutes or less' }, { label: 'Support met its GA response targets for 90 percent of tickets over 30 days', windowDays: 30 }],
    run: (ctx) => issuesClosed(ctx, ['OPS-09'], 'help pages and support'),
  },
  {
    id: 'GA04', title: 'P1 issues closed or deferred', products: BOTH, from: 'ga', issues: ['all epics'], kind: 'auto',
    how: "GitHub: every open `priority: P1` issue of the product is labelled `deferred` (Aryan's written deferral)",
    run: p1ClosedOrDeferred,
  },
  {
    id: 'GA05', title: 'A region game day within 90 days', products: BOTH, from: 'ga', issues: ['OPS-06'], kind: 'auto',
    how: '`docs/runbooks/dr-drill-log.md`: a region game day within 90 days that met its target',
    deferred: [{ section: 'A', what: 'the disaster-recovery account' }],
    run: async (ctx) => drillWithin(ctx, /region/i, 'region game day', 90),
  },
  {
    id: 'GA06', title: 'On-call rota of at least 3 people', products: BOTH, from: 'ga', issues: ['OPS-04'], kind: 'manual',
    how: 'signed off only',
    deferred: [{ section: 'E', what: 'the on-call rota' }],
    signoffs: [{ label: 'On-call rota has at least 3 people', windowDays: 90 }],
  },
  {
    id: 'GA07', title: 'Terms without beta clauses signed by counsel', products: BOTH, from: 'ga', issues: ['OPS-14'], kind: 'auto',
    how: '`apps/web/src/legal/terms.md` has no beta section and is not a draft',
    deferred: [{ section: 'E', what: "counsel's sign-off of the terms" }],
    signoffs: [{ label: 'Counsel signed off the terms without beta clauses' }],
    run: async (ctx) => allOf([termsWithoutBeta(ctx), legalTextsPublished(ctx, ['terms'])]),
  },
]

/** Is `check` required for `product` at `stage`? */
export function required(check: GateCheck, product: Product, stage: Stage): boolean {
  return check.products.includes(product) && STAGES.indexOf(check.from) <= STAGES.indexOf(stage)
}

export interface RowResult extends GateResult {
  id: string
  title: string
  issues: string[]
  kind: 'auto' | 'manual'
  required: boolean
  /** A row that does not pass: the parts of it that wait for an item parked on #580 (none on a pass). */
  deferred?: Deferred[]
}

/** One row: its automatic part (an error is "unknown"), then its sign-offs. */
export async function evaluate(check: GateCheck, ctx: GateContext): Promise<RowResult> {
  const parts: GateResult[] = []
  if (check.run) {
    try {
      parts.push(await check.run(ctx))
    } catch (err) {
      parts.push(unknown(`the check failed to run: ${(err as Error).message}`))
    }
  }
  for (const spec of check.signoffs ?? []) parts.push(ctx.signoffs.answer(check.id, spec))
  const result = allOf(parts)
  const deferred = result.outcome !== 'pass' && check.deferred?.length ? { deferred: check.deferred } : {}
  return { id: check.id, title: check.title, issues: check.issues, kind: check.kind, required: required(check, ctx.product, ctx.stage), ...result, ...deferred }
}

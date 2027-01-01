/**
 * MCH-13 (#2338): the commands of a workspace sign in to the organisation's cloud accounts without a saved key, in a real runner container behind its egress
 * gateway. The made-up clouds (`infra/dev/fake-clouds.ts`) hold what the page says, as somebody copied it, and check as strictly as the real ones. Skipped without
 * runner containers.
 *
 * - The switch is off: a command finds nothing. On: the agent's command uploads to a bucket of Amazon, and reads from Google, Azure and a Vault, with nothing but
 *   what the workspace set for it. The person's own terminal has a sign-in of its own.
 * - The token says whose work it is, and is good for 15 minutes. One for another repository, or for an address that nobody allowed, is refused.
 * - The cloud takes the permission away, an administrator deletes the sign-in, the switch goes off: gone for the next command, without a restart.
 */
import type { Page } from '@playwright/test'
import type { CloudSettings, CloudSignIn, IdentityClaims, PlatformClient } from '@nexgile/platform-client'
import type { AwsAccount } from '../../../infra/dev/fake-clouds/aws.ts'
import { typedAws, typedAzure, typedGoogle, typedVault } from '../../../infra/dev/fake-clouds/typed.ts'
import { policyOf, trustOf } from '../src/settings/pages/cloud-sign-in/steps.ts'
import { setFlag } from './support/admin.ts'
import { AgentShell } from './support/agent-shell.ts'
import { expect, test } from './support/fixtures.ts'
import { cloudSignInsOn, consoles, IDENTITY_FLAG, MADE_UP_CLOUDS, OWN, OWN_ROLE } from './support/made-up-clouds.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { en } from './support/session-checks.ts'
import { allowFakeOAuth, FAKE_OAUTH_HOST } from './support/sources.ts'
import { asOwner, createReadyWorkspace, deleteWorkspaces } from './support/workspace.ts'

test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
test.afterEach(async ({ org }) => {
  await deleteWorkspaces(org)
})

/** The clouds as a workspace reaches them: the path begins with the host that a program means. */
const CLOUDS = `http://${FAKE_OAUTH_HOST}:${new URL(MADE_UP_CLOUDS).port}`
/** The names of the variables that a sign-in sets. The sandbox has some of the same clouds for itself, which say that nothing is saved. */
const VARIABLES = `env | cut -d= -f1 | grep -E '^(AWS_(ROLE|WEB)|GOOGLE_|AZURE_(CLIENT|TENANT|FEDERATED)|VAULT_|NEXGILE_IDENTITY)'`
const NOTHING_HERE = 'There is no sign-in to a cloud for this work.'

async function newChat(page: Page): Promise<void> {
  await page.getByTestId('project-threads-button').click()
  await page.getByTestId('threads-panel-new-chat').click()
  await expect(page.getByRole('button', { name: en('shortcuts.sendMessage') })).toBeVisible()
}

/** What `aws s3 cp` does, with the variables that the tools of Amazon read: the token for a key of some minutes, and an upload that is signed with it. */
const UPLOAD = `
answer=$(curl -sS "${CLOUDS}/sts.$AWS_REGION.amazonaws.com/" -d Action=AssumeRoleWithWebIdentity -d Version=2011-06-15 --data-urlencode "RoleArn=$AWS_ROLE_ARN" \\
  --data-urlencode "RoleSessionName=$AWS_ROLE_SESSION_NAME" --data-urlencode "WebIdentityToken@$AWS_WEB_IDENTITY_TOKEN_FILE")
of() { sed -n "s:.*<$1>\\(.*\\)</$1>.*:\\1:p" <<< "$answer" | head -n 1; }
[ -n "$(of SecretAccessKey)" ] || { echo "$(of Code): $(of Message)"; exit 1; }
echo "a report of $AWS_ROLE_SESSION_NAME" > /tmp/report.txt
curl -sS --aws-sigv4 "aws:amz:$AWS_REGION:s3" -u "$(of AccessKeyId):$(of SecretAccessKey)" -H "x-amz-security-token: $(of SessionToken)" -T /tmp/report.txt -w 'upload=%{http_code}\\n' "${CLOUDS}/shop-demo.s3.$AWS_REGION.amazonaws.com/report.txt"`

/** What the libraries of the three do with the files and variables that they read. */
const OTHERS = `import json, os, urllib.error, urllib.parse, urllib.request
def ask(address, form=None, data=None, **headers):
    host = address.removeprefix('https://')
    body = urllib.parse.urlencode(form).encode() if form else json.dumps(data).encode() if data else None
    try:
        with urllib.request.urlopen(urllib.request.Request('${CLOUDS}/' + host, body, {k.replace('_', '-'): v for k, v in headers.items()})) as answer:
            return json.load(answer) if 'json' in answer.headers.get('content-type', '') else answer.read().decode()
    except urllib.error.HTTPError as error:
        raise SystemExit(f'{address}: {error.code} {error.read().decode()}')
google = json.load(open(os.environ['GOOGLE_APPLICATION_CREDENTIALS']))
token = ask(google['token_url'], {'grant_type': 'urn:ietf:params:oauth:grant-type:token-exchange', 'audience': google['audience'], 'scope': 'https://www.googleapis.com/auth/cloud-platform',
    'requested_token_type': 'urn:ietf:params:oauth:token-type:access_token', 'subject_token_type': google['subject_token_type'], 'subject_token': open(google['credential_source']['file']).read()})
token = ask(google['service_account_impersonation_url'], data={'scope': ['https://www.googleapis.com/auth/cloud-platform']}, authorization='Bearer ' + token['access_token'], content_type='application/json')
print('google', ask('https://storage.googleapis.com/storage/v1/b/shop-reports/o', authorization='Bearer ' + token['accessToken']))
of = os.environ
token = ask('https://login.microsoftonline.com/%s/oauth2/v2.0/token' % of['AZURE_TENANT_ID'], {'grant_type': 'client_credentials', 'client_id': of['AZURE_CLIENT_ID'], 'scope': 'https://storage.azure.com/.default',
    'client_assertion_type': 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer', 'client_assertion': open(of['AZURE_FEDERATED_TOKEN_FILE']).read()})
print('azure', token['token_type'], token['expires_in'])
jwt = os.popen('nexgile identity token --name secrets').read().strip()
token = ask(of['VAULT_ADDR'] + '/v1/auth/jwt/login', data={'role': 'nexgile', 'jwt': jwt})['auth']['client_token']
print('vault', ask(of['VAULT_ADDR'] + '/v1/secret/data/shop', x_vault_token=token)['data']['data'])
`
const CLAIMS = `python3 -c "import base64,json,os; t=open(os.environ['AWS_WEB_IDENTITY_TOKEN_FILE']).read(); p=t.split('.')[1]; print('claims='+json.dumps(json.loads(base64.urlsafe_b64decode(p+'='*(-len(p)%4)))))"`
const claimsIn = (text: string): IdentityClaims => JSON.parse(/claims=(\{.*\})/.exec(text)?.[1] ?? '{}') as IdentityClaims

/** What lies in the buckets of this test's account. */
async function uploaded(): Promise<string[]> {
  const { aws } = (await (await fetch(`${MADE_UP_CLOUDS}/_dev`)).json()) as { aws: Array<{ account: string; files: Array<{ name: string }> }> }
  return aws.find(({ account }) => account === OWN.number)!.files.map(({ name }) => name)
}

test('a command and a terminal of a workspace use Amazon, Google, Azure and a Vault without a saved key, as the work that they are, and stop at once', async ({ page, org, fakeGithub, scriptedModel, consoleGuard }) => {
  test.setTimeout(420_000)
  const shell = new AgentShell()
  await shell.start(scriptedModel)
  await allowFakeOAuth(org)
  const { workspace, installed } = await createReadyWorkspace(page, org, { fakeGithub, model: shell.model, guard: consoleGuard }, { others: [{ repository: 'shop-demo', files: { 'notes.md': 'Notes\n' } }] })
  await newChat(page)
  const sh = async (command: string) => (await shell.run(page, command)).text
  const [here, other] = installed.repositories as [(typeof installed.repositories)[number], (typeof installed.repositories)[number]]

  // off: nothing is there, and nothing says that something could be
  const before = await sh(`nexgile identity list; echo "exit $?"; ${VARIABLES}; echo end`)
  expect(before).toContain(`nexgile: ${NOTHING_HERE}`)
  expect(before).toMatch(/exit 1\nend/)

  await cloudSignInsOn(org)
  const add = (client: PlatformClient, name: string, settings: CloudSettings, repositoryIds = [here.id], more: { audience?: string } = {}) =>
    client.call('cloudSignIns.create', { params: { orgId: org.id }, body: { name, settings, repositoryIds, ...more } })
  const made = await asOwner(org, async (client) => {
    const provider = `projects/${OWN.number}/locations/global/workloadIdentityPools/nexgile/providers/nexgile`
    const amazon = await add(client, 'amazon', { cloud: 'aws', role: OWN_ROLE, region: 'eu-central-1' })
    const google = await add(client, 'google', { cloud: 'google', provider, account: 'reader@shop-demo.iam.gserviceaccount.com', project: 'shop-demo' })
    const azure = await add(client, 'azure', { cloud: 'azure', tenant: OWN.tenant, client: OWN.client, subscription: '' })
    const vault = await add(client, 'secrets', { cloud: 'vault', address: `https://${OWN.vault}`, role: 'nexgile', mount: 'jwt', namespace: '' })
    await add(client, 'other-shop', { cloud: 'other' }, [other.id], { audience: 'other.acme.test' })
    const list = await client.call('cloudSignIns.list', { params: { orgId: org.id } })
    const copied = async (one: CloudSignIn) => policyOf(one, await trustOf(one, list, org.id))!.text
    const aws = typedAws(await copied(amazon), { issuer: list.issuer, audience: 'sts.amazonaws.com', role: OWN_ROLE, allow: [{ action: 's3:PutObject', resource: 'arn:aws:s3:::shop-demo/*' }], buckets: ['shop-demo'] })
    await consoles({
      aws,
      google: await typedGoogle(await copied(google), { number: OWN.number, buckets: [{ name: 'shop-reports', members: ['serviceAccount:reader@shop-demo.iam.gserviceaccount.com'] }] }),
      azure: await typedAzure(await copied(azure), { id: OWN.tenant, storage: [] }),
      vault: await typedVault(await copied(vault), { host: OWN.vault, policies: { POLICY: [{ path: 'secret/data/shop', capabilities: ['read'] }] }, secrets: { shop: { color: 'green' } } }),
    })
    return { amazon, aws: aws as AwsAccount, issuer: list.issuer }
  })

  // the workspace hears of it by itself, and a chat that was there before has it with its next command
  const list = () => sh('nexgile identity list; echo "exit $?"')
  await expect.poll(list, { timeout: 90_000, intervals: [2_000] }).toMatch(/amazon\n[\s\S]*azure\n[\s\S]*google\n[\s\S]*secrets\n[\s\S]*exit 0/)
  expect(await sh(UPLOAD)).toContain('upload=200')
  expect(await uploaded()).toEqual(['shop-demo/report.txt'])
  const others = await sh(`cat > others.py <<'END'\n${OTHERS}END\npython3 others.py`)
  expect(others).toContain('google {')
  expect(others).toContain('azure Bearer')
  expect(others).toContain("vault {'color': 'green'}")

  // a token that a command prints is hidden from the model and in the chat
  expect(await sh('cat "$AWS_WEB_IDENTITY_TOKEN_FILE"; echo; echo "of $(nexgile identity token --name secrets)"')).toMatch(/^\[secret cloud sign-in\]\nof \[secret cloud sign-in\]/)

  // whose work it is stands in the token, and that it is good for 15 minutes
  const agents = claimsIn(await sh(CLAIMS))
  expect(agents).toMatchObject({ iss: made.issuer, aud: 'sts.amazonaws.com', organization: org.slug, organization_id: org.id, workspace_id: workspace.id, repository_id: here.id, started_by: 'person', people: [org.owner.userId] })
  const left = agents.exp - Date.now() / 1_000
  expect(left).toBeGreaterThan(600)
  expect(left).toBeLessThanOrEqual(900)
  expect(decodeURIComponent(page.url())).toContain(agents.thread_id!)

  // what is not for this work
  const refused = await sh(`for a in other.acme.test sts.example.test; do nexgile identity token --audience $a; echo "exit $?"; done; nexgile identity token --name other-shop; echo "exit $?"
    echo x > "$AWS_WEB_IDENTITY_TOKEN_FILE"; find / -name '*.jwt' -not -path '/proc/*' 2>/dev/null | sort`)
  expect(refused.match(/exit 1/g)).toHaveLength(3)
  expect(refused).not.toMatch(/eyJ/)
  expect(refused).toContain('Read-only file system')
  expect(new Set(refused.match(/[\w-]+\.jwt/g))).toEqual(new Set(['amazon.jwt', 'azure.jwt', 'google.jwt', 'secrets.jwt']))

  // the person's own terminal: a sign-in of its own, and the same accounts
  await page.getByRole('button', { name: en('terminal.togglePane'), exact: true }).click()
  await expect(page.locator('[data-terminal]').first()).toHaveAttribute('data-terminal-state', 'running', { timeout: 60_000 })
  const screen = async () => (await page.locator('[data-terminal-view] .xterm-rows > div').evaluateAll((rows) => rows.map((row) => row.textContent ?? ''))).join('').replaceAll('\u00a0', ' ')
  await page.locator('[data-terminal-view]').first().click()
  await page.keyboard.type('clear; python3 others.py | cut -c1-20; nexgile identity list | grep -c "in use"')
  await page.keyboard.press('Enter')
  await expect.poll(screen, { timeout: 30_000 }).toMatch(/google \{[\s\S]*azure Bearer[\s\S]*vault \{[\s\S]*4/)
  await page.getByRole('button', { name: en('terminal.togglePane'), exact: true }).click()

  // the cloud takes the permission away: the next command hears the cloud's words
  await consoles({ aws: { ...made.aws, roles: [] } })
  expect(await sh(UPLOAD)).toContain('AccessDenied: Not authorized to perform sts:AssumeRoleWithWebIdentity')
  await consoles({ aws: made.aws })
  expect(await sh(UPLOAD)).toContain('upload=200')

  // an administrator deletes one: its file and its variables go, the others stay
  await asOwner(org, (client) => client.call('cloudSignIns.delete', { params: { orgId: org.id, signInId: made.amazon.id }, query: { expectedVersion: made.amazon.version } }))
  await expect.poll(() => sh(`nexgile identity token --name amazon; echo "exit $?"; ${VARIABLES} | grep -c AWS; find / -name '*.jwt' -not -path '/proc/*' 2>/dev/null | wc -l`), { timeout: 60_000, intervals: [2_000] }).toMatch(/exit 1\n0\n3/)

  // the switch goes off: as if it had never been. The platform reads the switches every 30 seconds, and the workspace asks it as often
  await setFlag(IDENTITY_FLAG, '--enabled', 'false')
  await expect.poll(() => sh(`nexgile identity list; echo "exit $?"; ${VARIABLES} | wc -l; find / -name '*.jwt' -not -path '/proc/*' 2>/dev/null | wc -l`), { timeout: 120_000, intervals: [2_000] }).toMatch(/exit 1\n0\n0/)
  // no token went to the model, whose requests are what an agent reads and what is kept of a chat
  expect(JSON.stringify(shell.model.requests)).not.toMatch(/eyJ[\w-]{20,}\.eyJ/)
})

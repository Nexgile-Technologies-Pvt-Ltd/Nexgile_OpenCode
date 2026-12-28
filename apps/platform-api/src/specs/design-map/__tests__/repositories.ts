/**
 * MAP-1: three made-up systems as their repositories, for "Update from the code", each with the parts that a person who read the
 * files wrote down before the finder ran (`parts`), and the arrows between them. A Node.js monorepo with a compose file; a Java
 * system of Maven modules on Kubernetes; a system in Go, Python and Dart over three repositories, one of which only deploys.
 */
import type { DesignMapKind } from '@nexgile/platform-client'
import type { RepositoryFiles } from '../from-code/manifests.ts'

export interface MadeUp {
  repositories: Array<{ name: string; files: RepositoryFiles }>
  /** What it is called and what kind it is, listed by hand. */
  parts: Array<[name: string, kind: DesignMapKind]>
  /** Which reaches which, listed by hand. */
  arrows: Array<[from: string, to: string]>
}

/** A repository of texts; a file with no text is only there. */
export const repositoryOf = (files: Record<string, string>): RepositoryFiles => ({ paths: new Set(Object.keys(files)), texts: new Map(Object.entries(files).filter(([, t]) => t !== '')) })
const json = (value: unknown) => JSON.stringify(value, null, 2)
const pkg = (name: string, description: string, dependencies: string[], more: Record<string, unknown> = {}) => json({ name, description, dependencies: Object.fromEntries(dependencies.map((d) => [d, d.startsWith('@acme/') ? 'workspace:*' : '1.0.0'])), ...more })

const node = (): MadeUp => ({
  repositories: [
    {
      name: 'acme/shop',
      files: repositoryOf({
        'package.json': json({ name: 'shop', private: true, workspaces: ['apps/*', 'services/*', 'packages/*'], scripts: { dev: 'turbo dev' }, devDependencies: { turbo: '2', eslint: '9' } }),
        'turbo.json': '{}',
        'apps/shop/package.json': pkg('@acme/shop', 'Where customers look for things and buy them.', ['next', 'react', 'react-dom', '@acme/money', '@acme/ui'], { scripts: { dev: 'next dev', start: 'next start' } }),
        'apps/shop/app/page.tsx': '',
        'apps/back-office/package.json': pkg('@acme/back-office', 'Orders, refunds and stock, for the people of the shop.', ['react', 'react-dom', '@acme/money', '@acme/ui'], { scripts: { dev: 'vite', preview: 'vite preview' }, devDependencies: { vite: '7' } }),
        'apps/back-office/index.html': '',
        'services/checkout/package.json': pkg('@acme/checkout', 'Takes a basket and makes an order of it.', ['fastify', 'pg', 'stripe', 'kafkajs', '@acme/money', '@acme/logger'], { main: 'dist/index.js', scripts: { start: 'node dist/index.js' } }),
        'services/checkout/Dockerfile': '',
        'services/stock/package.json': pkg('@acme/stock', 'How many of each thing are left.', ['express', 'pg'], { scripts: { start: 'node index.js' } }),
        'services/stock/index.js': '',
        'services/mailer/package.json': pkg('@acme/mailer', 'Writes to customers.', ['kafkajs', '@sendgrid/mail', '@acme/logger'], { scripts: { start: 'node src/index.js' } }),
        'services/mailer/src/index.js': '',
        'packages/money/package.json': pkg('@acme/money', 'Amounts, currencies and rounding.', [], { main: 'index.js' }),
        'packages/ui/package.json': pkg('@acme/ui', 'Buttons and forms of both applications.', ['react'], { exports: { '.': './index.ts' } }),
        'packages/logger/package.json': pkg('@acme/logger', 'One way to write a log line.', ['pino'], { main: 'index.js' }),
        'packages/eslint-config/package.json': pkg('@acme/eslint-config', 'Rules for the code.', [], { main: 'index.js' }),
        'examples/plugin/package.json': pkg('@acme/example-plugin', 'An example.', ['express'], { scripts: { start: 'node index.js' } }),
        'e2e/package.json': pkg('@acme/e2e', 'Browser tests.', ['express'], { scripts: { start: 'playwright test' } }),
        '.env.example': 'STRIPE_SECRET_KEY=\nALGOLIA_APP_ID=\n',
        'services/checkout/.env.example': 'DATABASE_URL=postgres://shop:shop@localhost:5432/shop\nSTRIPE_SECRET_KEY=\n',
        'docker-compose.yml': `
x-service: &service
  restart: unless-stopped
  environment: &settings
    DATABASE_URL: postgres://shop:shop@orders-db:5432/shop
services:
  shop:
    build: { context: ., dockerfile: apps/shop/Dockerfile }
    ports: ["3000:3000"]
    environment:
      CHECKOUT_URL: http://checkout:4000
      STOCK_URL: http://stock:4100
  back-office:
    build: apps/back-office
    depends_on: [checkout, stock]
  checkout:
    <<: *service
    build: { context: services/checkout }
    depends_on:
      orders-db: { condition: service_healthy }
      kafka: { condition: service_started }
      migrate: { condition: service_completed_successfully }
  stock:
    <<: *service
    build: ./services/stock
  mailer:
    build: ./services/mailer
    environment: ["KAFKA_BROKERS=kafka:9092"]
  migrate:
    build: ./services/checkout
    command: npm run migrate
  orders-db:
    image: postgres:16-alpine
  kafka:
    image: bitnami/kafka:3
  kafka-ui:
    image: provectuslabs/kafka-ui
  mailhog:
    image: mailhog/mailhog
  adminer:
    image: adminer
`,
      }),
    },
  ],
  parts: [
    ['Shop', 'application'], ['Back office', 'application'],
    ['Checkout', 'service'], ['Stock', 'service'], ['Mailer', 'service'],
    ['Orders DB', 'store'], ['Kafka', 'store'],
    ['Stripe', 'outside'], ['SendGrid', 'outside'],
    ['Money', 'piece'], ['UI', 'piece'], ['Logger', 'piece'],
  ],
  arrows: [
    ['Shop', 'Checkout'], ['Shop', 'Stock'], ['Shop', 'Money'], ['Shop', 'UI'],
    ['Back office', 'Checkout'], ['Back office', 'Stock'], ['Back office', 'Money'], ['Back office', 'UI'],
    ['Checkout', 'Orders DB'], ['Checkout', 'Kafka'], ['Checkout', 'Stripe'], ['Checkout', 'Money'], ['Checkout', 'Logger'],
    ['Stock', 'Orders DB'],
    ['Mailer', 'Kafka'], ['Mailer', 'SendGrid'], ['Mailer', 'Logger'],
  ],
})

const pom = (artifact: string, description: string, dependencies: string[], packaging = 'jar') => `<?xml version="1.0"?>
<project>
  <parent><groupId>test.acme</groupId><artifactId>claims-parent</artifactId><version>1</version></parent>
  <artifactId>${artifact}</artifactId>
  <packaging>${packaging}</packaging>
  <description>${description}</description>
  <dependencies>
    ${dependencies.map((d) => `<dependency><groupId>x</groupId><artifactId>${d}</artifactId></dependency>`).join('\n    ')}
    <dependency><groupId>x</groupId><artifactId>testcontainers</artifactId><scope>test</scope></dependency>
  </dependencies>
</project>`
const workload = (kind: string, name: string, image: string, env: Record<string, string> = {}, more = '') => `apiVersion: apps/v1
kind: ${kind}
metadata:
  name: ${name}
spec:
${more}  template:
    spec:
      containers:
        - name: sidecar
          image: envoyproxy/envoy:v1
        - name: ${name}
          image: ${image}
          env:
${Object.entries({ LOG_LEVEL: 'info', ...env }).map(([k, v]) => `            - name: ${k}\n              value: "${v}"`).join('\n')}
`

const java = (): MadeUp => ({
  repositories: [
    {
      name: 'acme/claims',
      files: repositoryOf({
        'pom.xml': '<project><artifactId>claims-parent</artifactId><packaging>pom</packaging><modules><module>claims-api</module></modules></project>',
        'claims-common/pom.xml': pom('claims-common', 'What a claim is, for all.', ['jackson-databind']),
        'claims-common/src/main/java/test/acme/Claim.java': '',
        'claims-api/pom.xml': pom('claims-api', 'Takes in claims and says where they stand.', ['spring-boot-starter-web', 'ojdbc11', 'spring-boot-starter-amqp', 'claims-common']),
        'claims-api/src/main/java/test/acme/ClaimsApplication.java': '',
        'policy-api/pom.xml': pom('policy-api', 'What each customer is insured for.', ['spring-boot-starter-web', 'ojdbc11', 'claims-common']),
        'policy-api/src/main/java/test/acme/PolicyApplication.java': '',
        'payout-batch/pom.xml': pom('payout-batch', 'Pays what was agreed.', ['spring-boot-starter-batch', 'ojdbc11', 'claims-common']),
        'payout-batch/src/main/java/test/acme/PayoutApplication.java': '',
        'letters-worker/build.gradle.kts': 'plugins { id("org.springframework.boot") }\ndependencies {\n  implementation(project(":claims-common"))\n  implementation("org.springframework.boot:spring-boot-starter-amqp:3.4.0")\n  implementation("com.twilio.sdk:twilio:10.1.0")\n  testImplementation("org.springframework.boot:spring-boot-starter-web")\n}\n',
        'letters-worker/src/main/kotlin/test/acme/LettersApplication.kt': '',
        'portal/package.json': pkg('portal', 'Where customers send in a claim.', ['@angular/core', '@angular/router'], { scripts: { start: 'ng serve' } }),
        'portal/src/index.html': '',
        'k8s/claims-api.yaml': workload('Deployment', 'claims-api', 'registry.example.test/claims/claims-api:1.4', { POLICY_URL: 'http://policy-api.claims.svc.cluster.local:8080', SPRING_DATASOURCE_URL: 'jdbc:oracle:thin:@//claims-db:1521/CLAIMS', SPRING_RABBITMQ_ADDRESSES: 'amqp://rabbitmq:5672' }),
        'k8s/policy-api.yaml': `${workload('Deployment', 'policy-api', 'registry.example.test/claims/policy-api:1.4', { DB: 'jdbc:oracle:thin:@//claims-db:1521/CLAIMS' })}---\napiVersion: v1\nkind: Service\nmetadata:\n  name: policy-api\n`,
        'k8s/payout-batch.yaml': `apiVersion: batch/v1
kind: CronJob
metadata:
  name: payout-batch
spec:
  schedule: "30 2 * * *"
  jobTemplate:
    spec:
      template:
        spec:
          containers:
            - name: payout-batch
              image: registry.example.test/claims/payout-batch:1.4
`,
        'k8s/letters-worker.yaml': workload('Deployment', 'letters-worker', 'registry.example.test/claims/letters-worker:1.4', { SPRING_RABBITMQ_ADDRESSES: 'amqp://rabbitmq:5672' }),
        'k8s/portal.yaml': workload('Deployment', 'portal', 'registry.example.test/claims/portal:1.4', { CLAIMS_URL: 'http://claims-api:8080' }),
        'k8s/rabbitmq.yaml': workload('StatefulSet', 'rabbitmq', 'rabbitmq:4-management'),
        'k8s/migrate.yaml': workload('Job', 'claims-migrate', 'registry.example.test/claims/claims-api:1.4'),
        'k8s/ingress.yaml': workload('Deployment', 'ingress-nginx-controller', 'registry.k8s.io/ingress-nginx/controller:v1').replace('metadata:', 'metadata:\n  namespace: ingress-nginx'),
        'helm/claims/templates/api.yaml': 'kind: Deployment\nmetadata:\n  name: {{ .Values.name }}\n',
        'k8s/broken.yaml': 'kind: Deployment\n  metadata: [\n',
      }),
    },
  ],
  parts: [
    ['Portal', 'application'],
    ['Claims API', 'service'], ['Policy API', 'service'],
    ['Payout batch', 'job'], ['Letters worker', 'job'],
    ['Oracle Database', 'store'], ['RabbitMQ', 'store'],
    ['Twilio', 'outside'],
    ['Claims common', 'piece'],
  ],
  arrows: [
    ['Portal', 'Claims API'],
    ['Claims API', 'Policy API'], ['Claims API', 'Oracle Database'], ['Claims API', 'RabbitMQ'], ['Claims API', 'Claims common'],
    ['Policy API', 'Oracle Database'], ['Policy API', 'Claims common'],
    ['Payout batch', 'Oracle Database'], ['Payout batch', 'Claims common'],
    ['Letters worker', 'RabbitMQ'], ['Letters worker', 'Twilio'], ['Letters worker', 'Claims common'],
  ],
})

const mixed = (): MadeUp => ({
  repositories: [
    {
      name: 'acme/visits',
      files: repositoryOf({
        'go.mod': 'module example.test/acme/visits\n\ngo 1.24\n\nrequire (\n\tgithub.com/gin-gonic/gin v1.10.0\n\tgithub.com/redis/go-redis/v9 v9.7.0\n\tgolang.org/x/text v0.20.0 // indirect\n)\n',
        'cmd/dispatcher/main.go': '',
        'cmd/visitsctl/main.go': '',
        'cmd/reminder-worker/main.go': '',
        'internal/visit/visit.go': '',
        'planner/pyproject.toml': '[project]\nname = "planner"\ndescription = "Which engineer goes where, and in which order."\ndependencies = ["fastapi>=0.115", "celery[redis]~=5.4", "pymongo", "ortools"]\n',
        'planner/requirements.txt': '# pinned\nfastapi==0.115.0\n-r base.txt\npymongo==4.10\n',
        'planner/app/main.py': '',
        'compose.yaml': `
services:
  dispatcher:
    build: { context: ., dockerfile: docker/Dockerfile.go }
    command: ["/bin/dispatcher"]
    environment: { PLANNER_URL: "http://planner:8000", REDIS_URL: "redis://cache:6379" }
  planner:
    build: ./planner
    command: uvicorn app.main:app --host 0.0.0.0
    environment: { MONGO_URL: "mongodb://mongo:27017", CELERY_BROKER_URL: "redis://cache:6379" }
  planner-worker:
    build: ./planner
    command: celery -A app.tasks worker
    environment: { MONGO_URL: "mongodb://mongo:27017", CELERY_BROKER_URL: "redis://cache:6379" }
  cache:
    image: redis:7
  mongo:
    image: mongo:8
  prometheus:
    image: prom/prometheus
`,
      }),
    },
    {
      name: 'acme/visits-app',
      files: repositoryOf({
        'pubspec.yaml': 'name: engineer_app\ndescription: What an engineer has to do today.\ndependencies:\n  flutter: { sdk: flutter }\n  firebase_core: ^3.0.0\n',
        'lib/main.dart': '',
      }),
    },
    {
      name: 'acme/visits-deploy',
      files: repositoryOf({
        'overlays/prod/dispatcher.yaml': workload('Deployment', 'dispatcher', 'ghcr.io/acme/dispatcher:2', { PLANNER_URL: 'http://planner' }),
        'overlays/prod/reminder.yaml': workload('Deployment', 'reminder-worker', 'ghcr.io/acme/reminder-worker:2', { TWILIO_ACCOUNT_SID: '', REDIS_URL: 'redis://cache' }),
        'overlays/prod/kustomization.yaml': 'resources: [dispatcher.yaml]\n',
      }),
    },
  ],
  parts: [
    ['Engineer app', 'application'],
    ['Dispatcher', 'service'], ['Planner', 'service'],
    ['Planner worker', 'job'], ['Reminder worker', 'job'],
    ['Redis', 'store'], ['MongoDB', 'store'],
    ['Firebase', 'outside'], ['Twilio', 'outside'],
  ],
  arrows: [
    ['Engineer app', 'Firebase'],
    ['Dispatcher', 'Planner'], ['Dispatcher', 'Redis'],
    ['Planner', 'MongoDB'], ['Planner', 'Redis'],
    ['Planner worker', 'MongoDB'], ['Planner worker', 'Redis'],
    ['Reminder worker', 'Redis'], ['Reminder worker', 'Twilio'],
  ],
})

export const MADE_UP: ReadonlyArray<[string, () => MadeUp]> = [
  ['a Node.js monorepo with a compose file', node],
  ['Maven modules on Kubernetes', java],
  ['Go, Python and Dart in three repositories', mixed],
]

/**
 * MAP-1: what "Update from the code" knows by name: stores by their images, client libraries and addresses, systems of others by
 * the libraries and settings that speak to them, tools that only help while one builds or watches, and the frameworks that make
 * a folder an application, a service or a job. A name that is not here is no guess: the part shows by its start files, or not
 * at all.
 */

export interface KnownSystem {
  /** What it is called on the map. */
  name: string
  kind: 'store' | 'outside'
  /** What it is, for somebody who does not know the name. */
  line: string
  /** The last part of a container image's name, without its tag. */
  image?: RegExp
  /** A package that speaks to it, in any language. */
  library?: RegExp
  /** The scheme of an address, and the beginning of a setting's name. */
  scheme?: RegExp
  setting?: RegExp
}

export const SYSTEMS: readonly KnownSystem[] = [
  { name: 'PostgreSQL', kind: 'store', line: 'Database', image: /^(postgres|postgresql|postgis|timescaledb|pgvector|spilo|cockroach)/, library: /^(pg|postgres|pg-promise|@neondatabase\/serverless|psycopg2?|psycopg2-binary|asyncpg|postgresql|npgsql(\..*)?|npgsql\.entityframeworkcore\.postgresql|github\.com\/(lib\/pq|jackc\/pgx.*)|tokio-postgres|firedac\.phys\.pg|pqconnection)$/i, scheme: /^postgres(ql)?(\+\w+)?:|^jdbc:postgresql:/ },
  { name: 'MySQL', kind: 'store', line: 'Database', image: /^(mysql|mariadb|percona)/, library: /^(mysql2?|mariadb|mysqlclient|pymysql|mysql-connector-(java|j|python)|mariadb-java-client|mysqlconnector|mysql\.data|github\.com\/go-sql-driver\/mysql|firedac\.phys\.mysql|mysql\d+conn)$/i, scheme: /^mysql(\+\w+)?:|^jdbc:(mysql|mariadb):/ },
  { name: 'SQL Server', kind: 'store', line: 'Database', image: /^(mssql|azure-sql-edge|sqlserver)/, library: /^(mssql|tedious|mssql-jdbc|pymssql|pyodbc|microsoft\.data\.sqlclient|system\.data\.sqlclient|microsoft\.entityframeworkcore\.sqlserver|firedac\.phys\.mssql|mssqlconn)$/i, scheme: /^jdbc:sqlserver:|^(mssql|sqlserver)(\+\w+)?:/ },
  { name: 'Oracle Database', kind: 'store', line: 'Database', image: /^oracle-?(xe|free|database)?$/, library: /^(oracledb|cx[-_]oracle|ojdbc\d*|oracle\.manageddataaccess(\.core)?|firedac\.phys\.oracle|oracleconnection)$/i, scheme: /^jdbc:oracle:/ },
  { name: 'Firebird', kind: 'store', line: 'Database', image: /^firebird/, library: /^((ibx\.)?ib(custom)?database|p?fibdatabase|firedac\.phys\.(fb|ib)|uib|ibconnection|firebirdsql\.data\.firebirdclient|jaybird(-.+)?|firebird-driver|fdb|node-firebird)$/i, scheme: /^jdbc:firebird/ },
  { name: 'MongoDB', kind: 'store', line: 'Database of documents', image: /^mongo(db)?/, library: /^(mongodb|mongoose|pymongo|motor|mongoengine|mongodb\.driver|spring-boot-starter-data-mongodb|go\.mongodb\.org\/mongo-driver.*)$/i, scheme: /^mongodb(\+srv)?:/ },
  { name: 'Redis', kind: 'store', line: 'Values in memory: a cache, a queue', image: /^(redis|valkey|keydb|dragonfly)/, library: /^(redis|ioredis|@redis\/client|@upstash\/redis|bull|bullmq|sidekiq|spring-boot-starter-data-redis|jedis|lettuce-core|stackexchange\.redis|github\.com\/(redis\/go-redis|go-redis\/redis|hibiken\/asynq).*)$/i, scheme: /^rediss?:/ },
  { name: 'Memcached', kind: 'store', line: 'Values in memory: a cache', image: /^memcached/, library: /^(memcached|memjs|pymemcache|spymemcached)$/i },
  { name: 'RabbitMQ', kind: 'store', line: 'Messages between parts', image: /^rabbitmq/, library: /^(amqplib|amqp-connection-manager|pika|aio-pika|spring-boot-starter-amqp|rabbitmq\.client|github\.com\/rabbitmq\/amqp091-go)$/i, scheme: /^amqps?:/ },
  { name: 'Kafka', kind: 'store', line: 'Messages between parts', image: /^(kafka|cp-kafka|redpanda)/, library: /^(kafkajs|node-rdkafka|kafka-python|confluent[-_]kafka|aiokafka|spring-kafka|kafka-clients|confluent\.kafka|github\.com\/(segmentio\/kafka-go|ibm\/sarama|shopify\/sarama|confluentinc\/confluent-kafka-go).*)$/i },
  { name: 'NATS', kind: 'store', line: 'Messages between parts', image: /^nats/, library: /^(nats|@nats-io\/.*|nats-py|jnats|github\.com\/nats-io\/nats\.go)$/i, scheme: /^nats:/ },
  { name: 'Elasticsearch', kind: 'store', line: 'Index for searches', image: /^(elasticsearch|opensearch)/, library: /^(@elastic\/elasticsearch|@opensearch-project\/opensearch|elasticsearch|opensearch-py|elasticsearch-java|elasticsearch-rest-high-level-client|spring-boot-starter-data-elasticsearch|nest|elastic\.clients\.elasticsearch)$/i },
  { name: 'ClickHouse', kind: 'store', line: 'Database for reports', image: /^clickhouse/, library: /^(@clickhouse\/client|clickhouse-driver|clickhouse-connect|clickhouse-jdbc)$/i },
  { name: 'Cassandra', kind: 'store', line: 'Database', image: /^(cassandra|scylla)/, library: /^(cassandra-driver|java-driver-core)$/i },
  { name: 'DynamoDB', kind: 'store', line: 'Database', image: /^dynamodb/, library: /^(@aws-sdk\/(client|lib)-dynamodb|awssdk\.dynamodbv2|dynamodb)$/i },
  { name: 'Object storage', kind: 'store', line: 'Files', image: /^(minio|azurite|seaweedfs)/, library: /^(@aws-sdk\/client-s3|minio|@google-cloud\/storage|google-cloud-storage|@azure\/storage-blob|azure-storage-blob|awssdk\.s3|django-storages|github\.com\/minio\/minio-go.*)$/i },

  { name: 'Stripe', kind: 'outside', line: 'Payments', library: /^(stripe|@stripe\/.+|stripe-java|stripe\.net|github\.com\/stripe\/stripe-go.*)$/i, setting: /^STRIPE_/ },
  { name: 'PayPal', kind: 'outside', line: 'Payments', library: /^(@paypal\/.+|paypal-rest-sdk|paypalrestsdk|checkout-sdk)$/i, setting: /^PAYPAL_/ },
  { name: 'Adyen', kind: 'outside', line: 'Payments', library: /^(@adyen\/.+|adyen|adyen-java-api-library)$/i, setting: /^ADYEN_/ },
  { name: 'Mollie', kind: 'outside', line: 'Payments', library: /^(@mollie\/api-client|mollie-api-python|mollie-api-php)$/i, setting: /^MOLLIE_/ },
  { name: 'Braintree', kind: 'outside', line: 'Payments', library: /^(braintree|braintree-java)$/i, setting: /^BRAINTREE_/ },
  { name: 'SendGrid', kind: 'outside', line: 'Sends email', library: /^(@sendgrid\/.+|sendgrid|sendgrid-java)$/i, setting: /^SENDGRID_/ },
  { name: 'Postmark', kind: 'outside', line: 'Sends email', library: /^(postmark|postmarker)$/i, setting: /^POSTMARK_/ },
  { name: 'Mailgun', kind: 'outside', line: 'Sends email', library: /^(mailgun\.js|mailgun-js)$/i, setting: /^MAILGUN_/ },
  { name: 'Resend', kind: 'outside', line: 'Sends email', library: /^resend$/i, setting: /^RESEND_/ },
  { name: 'Twilio', kind: 'outside', line: 'Text messages and calls', library: /^(twilio|twilio-java)$/i, setting: /^TWILIO_/ },
  { name: 'Auth0', kind: 'outside', line: 'Signs people in', library: /^(@auth0\/.+|auth0(-.+)?)$/i, setting: /^AUTH0_/ },
  { name: 'Okta', kind: 'outside', line: 'Signs people in', library: /^(@okta\/.+|okta-.+)$/i, setting: /^OKTA_/ },
  { name: 'Firebase', kind: 'outside', line: 'Services for apps, by Google', library: /^(firebase|firebase-admin|firebase_core|@react-native-firebase\/.+)$/i, setting: /^FIREBASE_/ },
  { name: 'Supabase', kind: 'outside', line: 'Database and sign-in as a service', library: /^(@supabase\/.+|supabase)$/i, setting: /^SUPABASE_/ },
  { name: 'Algolia', kind: 'outside', line: 'Search as a service', library: /^(algoliasearch|algoliasearch-.+)$/i, setting: /^ALGOLIA_/ },
  { name: 'OpenAI', kind: 'outside', line: 'AI models', library: /^(openai|@ai-sdk\/openai)$/i, setting: /^OPENAI_/ },
  { name: 'Anthropic', kind: 'outside', line: 'AI models', library: /^(anthropic|@anthropic-ai\/sdk|@ai-sdk\/anthropic)$/i, setting: /^ANTHROPIC_/ },
  { name: 'Salesforce', kind: 'outside', line: 'Customers and sales', library: /^(jsforce|simple-salesforce)$/i, setting: /^(SALESFORCE|SFDC)_/ },
  { name: 'HubSpot', kind: 'outside', line: 'Customers and marketing', library: /^(@hubspot\/api-client|hubspot-api-client)$/i, setting: /^HUBSPOT_/ },
  { name: 'Shopify', kind: 'outside', line: 'Online shop', library: /^(@shopify\/shopify-api|shopifyapi)$/i, setting: /^SHOPIFY_/ },
  { name: 'Slack', kind: 'outside', line: 'Messages to a team', library: /^(@slack\/(web-api|bolt)|slack[-_]sdk|slack-bolt)$/i, setting: /^SLACK_/ },
  { name: 'Contentful', kind: 'outside', line: 'Texts and pictures for pages', library: /^contentful$/i, setting: /^CONTENTFUL_/ },
  { name: 'Plaid', kind: 'outside', line: 'Bank accounts of customers', library: /^(plaid|plaid-python)$/i, setting: /^PLAID_/ },
]

/** Images that help while one builds, watches or routes: no part of the product. */
export const TOOL_IMAGES = /^(adminer|pgadmin4?|phpmyadmin|mongo-express|redis-?(commander|insight)|kafka-ui|akhq|mailhog|mailpit|maildev|smtp4dev|prometheus|alertmanager|grafana|loki|promtail|tempo|jaeger|all-in-one|zipkin|opentelemetry-collector.*|otel.*|datadog-agent|agent|node-exporter|cadvisor|nginx|nginx-.+|traefik|caddy|haproxy|envoy|cp-zookeeper|zookeeper|cp-schema-registry|localstack|wait-for.*|busybox|alpine|bash|curl|portainer.*|watchtower|sonarqube|coredns|calico.*|typha|kube-.*|metrics-server|external-dns|external-secrets|cert-manager.*|cluster-autoscaler|ingress-.*|fluent-?(bit|d)|filebeat|vector|selenium.*|standalone-.+|chrome|browserless|playwright|wiremock|mockserver|pause|git-sync|cloudflared|ngrok)$/

/** Of these, what says nothing alone: a word that a part of a system can have as its name, and an image that runs whatever it is given. */
const SAYS_NOTHING = /^(agent|all-in-one|tempo|envoy|vector|pause|nginx|nginx-.+|caddy|busybox|alpine|bash|curl)$/
const isToolImage = (image: string) => TOOL_IMAGES.test(image) && !SAYS_NOTHING.test(image)
/** Whether a part is one of them: somebody calls it so ("Mailpit"), or a line that shows it starts one. */
export const isTool = (name: string, lines: readonly string[] = []): boolean =>
  isToolImage(name.trim().toLowerCase().replace(/\s+/g, '-')) || lines.some((line) => isToolImage(/^\s*image:\s*["']?(?:[\w.:-]+\/)*([\w.-]+)/i.exec(line)?.[1]?.toLowerCase() ?? ''))

/** Containers that do one thing at the start and end. */
export const ONE_SHOT = /(^|[-_.])(migrat\w*|db-init|init|prepare|seed|seeder|setup|bootstrap|create-\w+|fixtures?|wait)([-_.]|$)/i
/** Stand-ins for a test. */
export const STAND_IN = /(^|[-_.\s])(fakes?|mocks?|stubs?|dummy|tests?|smoke|e2e)([-_.\s]|$)/i
export const ONE_SHOT_COMMAND = /\b(migrate|db:migrate|migrate:deploy|db:seed|alembic upgrade|flyway|liquibase)\b/i

export const JOB_NAME = /(^|[-_.\s])(workers?|jobs?|cron|scheduler|consumers?|processors?|batch|beat|clock|queue|nightly)([-_.\s]|$)/i
export const JOB_COMMAND = /\b(celery\b.*\b(worker|beat)|sidekiq|rq worker|dramatiq|resque|queue:work|schedule:(run|work)|horizon)\b|\bworkers?\b/i

/** Whole frameworks of pages, which need no page file of their own. */
export const PAGE_FRAMEWORKS = /^(next|nuxt|@remix-run\/(node|react|serve)|@react-router\/dev|@sveltejs\/kit|astro|gatsby|@angular\/core|expo|react-native|electron|electron-(updater|log|builder)|@ionic\/.+|streamlit|gradio|dash|flutter|blazor)$/i
/** Libraries that draw pages: an application when the folder has a page file. */
export const PAGE_LIBRARIES = /^(react-dom|vue|svelte|solid-js|preact|lit|@builder\.io\/qwik|ember-source|jquery)$/i
export const SERVICE_FRAMEWORKS =
  /^(express|fastify|koa|hono|@hono\/node-server|@nestjs\/core|@hapi\/hapi|restify|polka|elysia|apollo-server(-.+)?|@apollo\/server|graphql-yoga|socket\.io|ws|@grpc\/grpc-js|@trpc\/server|django|djangorestframework|flask|fastapi|starlette|litestar|sanic|tornado|aiohttp|falcon|bottle|pyramid|grpcio|rails|sinatra|grape|laravel\/framework|laravel\/lumen-framework|symfony\/(framework-bundle|http-kernel)|slim\/slim|spring-boot-starter-(web|webflux|graphql|jersey)|quarkus-(rest|resteasy.*)|micronaut-http-server.*|ktor-server-.+|javalin|dropwizard-core|axum|actix-web|rocket|warp|tonic|github\.com\/(gin-gonic\/gin|labstack\/echo.*|gofiber\/fiber.*|go-chi\/chi.*|gorilla\/mux)|google\.golang\.org\/grpc)$/i
export const JOB_FRAMEWORKS = /^(bullmq|bull|agenda|node-cron|cron|croner|pg-boss|bree|graphile-worker|celery|rq|dramatiq|apscheduler|airflow|apache-airflow|sidekiq|whenever|spring-boot-starter-batch|spring-boot-starter-quartz|quartz|hangfire.*|github\.com\/(robfig\/cron.*|hibiken\/asynq))$/i

#!/usr/bin/env bun
/**
 * MCH-6's end-to-end check of the databases beside a workspace against the runner image in `platform` mode:
 *
 *   bun run runner:image
 *   bun infra/runner/databases-smoke.ts [--kills <number>] [--json <file>] [--keep] [--small-disk: only part 9] [--copy: only part 10]
 *
 * It starts RUN-01's fake platform and the image (`RUNNER_IMAGE`, default nexgile/cloud-runner:dev) with RUN-09's security profile on
 * the host network, which has no way to the internet here. Then, over the runner's WebSocket RPC, as a terminal and the settings do it:
 *
 * 1. Without the switch there is no `psql`, no variable and nothing to turn on.
 * 2. An editor turns on PostgreSQL, MySQL and Redis, each with a file that fills it; a viewer reads and changes nothing. What they take while nobody uses them.
 * 3. A made-up project for each of the three: its integration tests, in a terminal, with the variables that every command has.
 * 4. Two threads run migrations at the same moment, each in a database of its own; the main one keeps what it had.
 * 5. From outside: this host, another workspace, the runner's own network, the files, the internet.
 * 6. Stop and start; a server is killed under a test; the runner is killed (`--kills`, usually 3 times) while it writes, or while a database is filled.
 * 7. Version 18 with the data of 16, a file that fails in line 300, a port that a program of the person has, "empty", off, and the platform's switch.
 * 8. Nobody uses them for a while: they sleep, take no memory, and the next connection starts them. The platform is away: nobody notices.
 * 9. In a workspace with a small disk a table grows until nothing is left: the sentence says it, and what is deleted makes room.
 * 10. The disk is copied for the machine of a thread while all three are written to. There, each has everything that was answered, with new passwords and without the other threads' databases.
 *
 * One PASS or FAIL line per check; exit 1 on any FAIL.
 */
import { readFileSync } from 'node:fs'
import { connect as connectTo } from 'node:net'
import { THREAD_COPY_KEEPS, THREAD_COPY_LEAVES } from '../../packages/platform-client/src/internal/thread-copy.ts'
import { SIDE_SERVICE_KINDS, SIDE_SERVICE_NAMES, SIDE_SERVICE_VERSIONS, usualChoice, type SideServiceChoice, type SideServiceKind, type SideServiceState, type SideServicesState } from '../../packages/protocol/src/side-services.ts'
import { Checks, docker, haveImages, IMAGE, now, option, sleep, startWorkspace, waitFor, type Member, type Workspace } from './workspace-container.ts'

const PORTS = { rpc: 9160, health: 9161 }
const FEATURE = 'cloud.side_services'
const COPY_PROGRAM = new URL('../../apps/platform-api/src/modules/runners/providers/docker-copy-program.ts', import.meta.url)
const kills = Number(option('--kills') ?? 3)
/** What this host needs besides for a workspace, such as its AppArmor profile. */
const hostArgs = process.env.DATABASES_SMOKE_DOCKER_ARGS?.split(' ').filter(Boolean) ?? []
const keep = process.argv.includes('--keep')

const TABLES = Array.from({ length: 40 }, (_, i) => `t${String(i + 1).padStart(2, '0')}`)
/** 40 tables with 25 rows each. A file of it is filled twice when a table has more. */
const seed = (more = '') => `${TABLES.map(name => `CREATE TABLE ${name} (id INT PRIMARY KEY, word VARCHAR(50) NOT NULL);\nINSERT INTO ${name} VALUES ${Array.from({ length: 25 }, (_, i) => `(${i + 1}, 'Lämpchen ${i + 1}')`).join(', ')};`).join('\n')}\n${more}`

const PROJECTS: Record<string, string> = {
  // A shop on PostgreSQL
  'shop/db/seed.sql': seed(`CREATE EXTENSION pg_trgm;
CREATE TABLE lamps (id serial PRIMARY KEY, name text NOT NULL UNIQUE, stock int NOT NULL CHECK (stock >= 0), about jsonb NOT NULL DEFAULT '{}');
CREATE FUNCTION sell(lamp int, number int) RETURNS int LANGUAGE plpgsql AS $$ BEGIN
  UPDATE lamps SET stock = stock - number WHERE id = lamp;
  RETURN (SELECT stock FROM lamps WHERE id = lamp);
END $$;
COPY lamps (name, stock, about) FROM stdin;
Moon	5	{"watts": 9}
Büro "Süd"	3	{"watts": 12}
\\.
`),
  'shop/lamps.test.ts': `import { SQL } from 'bun'
import { afterAll, expect, test } from 'bun:test'
const db = new SQL(process.env.DATABASE_URL!)
afterAll(() => db.close())
test('selling takes lamps out of the stock', async () => {
  const [{ left }] = await db\`select sell(1, 2) as left\`
  expect(left).toBe(3)
})
test('nobody sells what is not there, and nothing of it stays', async () => {
  await expect(db.begin(async tx => { await tx\`update lamps set stock = 100 where id = 1\`; await tx\`select sell(2, 4)\` })).rejects.toThrow(/check constraint/)
  expect((await db\`select stock from lamps order by id\`).map(one => one.stock)).toEqual([3, 3])
})
test('two buy the last ones at the same moment', async () => {
  const sales = await Promise.allSettled(Array.from({ length: 5 }, () => db\`select sell(2, 1)\`))
  expect(sales.filter(one => one.status === 'fulfilled')).toHaveLength(3)
})
test('a word with a mistake in it finds the lamp, and the watts are numbers', async () => {
  const [one] = await db\`select name, (about->>'watts')::int as watts from lamps where similarity(name, 'buro sud') > 0.2\`
  expect(one).toEqual({ name: 'Büro "Süd"', watts: 12 })
})
`,
  // Bookings on MySQL
  'bookings/db/seed.sql': seed(`CREATE TABLE rooms (id INT AUTO_INCREMENT PRIMARY KEY, name VARCHAR(100) NOT NULL) ENGINE=InnoDB;
CREATE TABLE bookings (id INT AUTO_INCREMENT PRIMARY KEY, room INT NOT NULL, day DATE NOT NULL, guest VARCHAR(200) CHARACTER SET utf8mb4 NOT NULL, UNIQUE (room, day), FOREIGN KEY (room) REFERENCES rooms(id));
DELIMITER //
CREATE TRIGGER no_empty_guest BEFORE INSERT ON bookings FOR EACH ROW BEGIN
  IF NEW.guest = '' THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'a guest has a name'; END IF;
END//
DELIMITER ;
INSERT INTO rooms (name) VALUES ('Garden'), ('Tower');
`),
  'bookings/rooms.test.ts': `import { SQL } from 'bun'
import { afterAll, expect, test } from 'bun:test'
const db = new SQL(process.env.MYSQL_URL!)
afterAll(() => db.close())
test('a room is booked once a day', async () => {
  await db\`insert into bookings (room, day, guest) values (1, '2027-02-01', ${'${'}'Zoë 🌙'})\`
  await expect((async () => { await db\`insert into bookings (room, day, guest) values (1, '2027-02-01', 'Bo')\` })()).rejects.toThrow(/Duplicate entry/)
  expect((await db\`select guest from bookings\`)[0].guest).toBe('Zoë 🌙')
})
test('the rules of the database hold', async () => {
  await expect((async () => { await db\`insert into bookings (room, day, guest) values (2, '2027-02-01', '')\` })()).rejects.toThrow(/a guest has a name/)
  await expect((async () => { await db\`insert into bookings (room, day, guest) values (9, '2027-02-01', 'Bo')\` })()).rejects.toThrow(/foreign key/)
})
`,
  // Visitors on Redis
  'visitors/seed.redis': `SET greeting "Good \\"evening\\" 🌙"\nRPUSH pages /start /lamps\nHSET lamp:1 name Moon stock 5\n`,
  'visitors/visitors.test.ts': `import { RedisClient } from 'bun'
import { afterAll, expect, test } from 'bun:test'
const redis = new RedisClient(process.env.REDIS_URL!)
afterAll(() => redis.close())
test('what was filled is there', async () => {
  expect(await redis.get('greeting')).toBe('Good "evening" 🌙')
  expect(await redis.send('LRANGE', ['pages', '0', '-1'])).toEqual(['/start', '/lamps'])
})
test('a hundred visitors at the same moment are counted', async () => {
  await Promise.all(Array.from({ length: 100 }, () => redis.incr('visitors')))
  expect(await redis.get('visitors')).toBe('100')
})
test('a sign-in ends after its time', async () => {
  await redis.send('SET', ['session:1', 'x', 'PX', '60'])
  await Bun.sleep(120)
  expect(await redis.get('session:1')).toBeNull()
})
`,
}

/** One more row, whose number was not there before, and how many there are. */
const WRITES: Record<SideServiceKind, (n: string) => string> = {
  postgres: n => `psql -qAtc "insert into kept values (${n})"`,
  mysql: n => `mysql app -BNe "insert into kept values (${n})"`,
  redis: n => `redis-cli --raw SADD kept ${n} | grep -qx 1`,
}
const COUNTS: Record<SideServiceKind, string> = {
  postgres: 'psql -Atc "select count(*) from kept"',
  mysql: 'mysql app -BNe "select count(*) from kept"',
  redis: 'redis-cli --raw SCARD kept',
}

async function main(): Promise<number> {
  if (!haveImages([IMAGE, 'bun run runner:image'])) return 1
  const checks = new Checks()
  const { check, measured } = checks
  let workspace: Workspace | null = null
  try {
    workspace = await startWorkspace({ name: 'databases-smoke', ports: PORTS, offer: null, dockerArgs: hostArgs })
    const { container, connect, log, ready, platform } = workspace
    workspace.run()
    await ready()
    let me = await connect('editor')
    let one = await me.terminal('one')
    let terminals = 0
    const fresh = async () => {
      const terminal = await me.terminal(`t${++terminals}`)
      // A line that is typed before the shell reads is cut after 4,096 letters
      await me.run(terminal, 'true')
      return terminal
    }
    const state = async (kind: SideServiceKind): Promise<SideServiceState> => (await me.call<SideServicesState>('side-services:state')).services.find(service => service.kind === kind)!
    const settled = (kind: SideServiceKind, ms = 60_000) => waitFor(`${SIDE_SERVICE_NAMES[kind]} to be ready`, async () => { const now = await state(kind); return !['starting', 'filling'].includes(now.status) && now }, ms, 20)
    const choose = async (kind: SideServiceKind, change: Partial<SideServiceChoice>) => {
      const { isOn, version, port, fill, variables } = await state(kind) ?? usualChoice(kind)
      await me.call('side-services:set', kind, { isOn, version, port, fill, variables, ...change })
      return settled(kind)
    }
    const inside = (script: string) => docker('exec', container, 'sh', '-c', script).out.trim()
    /** A server writes what it has before it ends: MySQL needs up to four seconds. */
    const gone = (names: RegExp) => waitFor(`the end of ${names.source}`, async () => !names.test(inside('cat /proc/[0-9]*/comm')), 15_000, 250).then(() => true, () => false)

    console.log('1. the switch')
    const none = await me.run(one, 'env | grep -cE "DATABASE_URL|PGHOST|REDIS_URL|MYSQL_"; for name in psql mysql redis-cli; do command -v $name; done; echo end')
    check(none.text === '0\nend', 'without the switch no command has a database, a variable or a program for it', none.text)
    check((await me.call<SideServicesState>('side-services:state')).isOffered === false, 'and nothing is offered')
    check(await me.refusal('side-services:set', 'postgres', { ...usualChoice('postgres'), isOn: true }) !== 'was allowed', 'nobody can turn one on')
    platform.setHeartbeatAnswer({ enabledFeatures: [FEATURE] })
    await waitFor('the switch', async () => (await me.call<SideServicesState>('side-services:state')).isOffered, 20_000)
    const off = inside('cat /proc/[0-9]*/comm')
    check(!/postgres|mysqld|valkey/.test(off), 'when it is on, nothing runs before somebody chooses it')

    console.log('2. three databases')
    for (const [path, text] of Object.entries(PROJECTS)) await write(me, one, path, text)
    const viewer = await connect('viewer')
    check((await viewer.call<SideServicesState>('side-services:state')).services.length === 3, 'a viewer sees them')
    for (const [channel, ...args] of [['side-services:set', 'redis', { ...usualChoice('redis'), isOn: true }], ['side-services:empty', 'redis'], ['side-services:log', 'redis']] as const) {
      const said = await viewer.refusal(channel, ...args)
      if (channel !== 'side-services:log') check(said !== 'was allowed', `and may not use ${channel}`, said)
    }
    viewer.client.destroy()
    const FILLS: Record<SideServiceKind, string> = { postgres: 'shop/db/seed.sql', mysql: 'bookings/db/seed.sql', redis: 'visitors/seed.redis' }
    const first: Record<string, number> = {}
    for (const kind of SIDE_SERVICE_KINDS) {
      const at = now()
      const got = await choose(kind, { isOn: true, fill: FILLS[kind], ...(kind === 'postgres' ? { variables: ['SHOP_DATABASE_URL'] } : {}) })
      first[kind] = Math.round(now() - at)
      check(got.status === 'ready' && got.filled?.path === FILLS[kind] && !got.filled.error, `${SIDE_SERVICE_NAMES[kind]} ${got.version} is made and filled`, `${first[kind]} ms ${got.reason ?? ''}${got.filled?.error ?? ''}`)
    }
    measured.madeAndFilledMs = first
    check(await me.refusal('side-services:set', 'mysql', { ...usualChoice('mysql'), isOn: true, port: 5432 }) === 'Another database has this port.', 'two cannot have the same port')
    const seen = await state('redis')
    const stale = await me.refusal('side-services:set', 'redis', { ...choiceOf(seen), port: 6380 }, { ...choiceOf(seen), port: 7000 })
    check(/Somebody else changed Redis meanwhile/.test(stale), 'who chose from an old state is told, and nothing is overwritten', stale)
    // The runner's own connections have ended by then
    await sleep(24_000)
    const memory = Number(inside(`for d in /proc/[0-9]*; do case $(cat $d/comm 2>/dev/null) in postgres*|mysqld*|valkey-server*) sed -n 's/^Pss: *//p' $d/smaps_rollup;; esac; done | awk '{ sum += $1 } END { print sum }'`)) / 1024
    measured.idleMb = Math.round(memory)
    check(memory > 5 && memory < 150, 'what all three together take right after their use; five minutes later they sleep', `${Math.round(memory)} MB`)

    console.log('3. three projects')
    one = await fresh()
    for (const [folder, count] of [['shop', 4], ['bookings', 2], ['visitors', 3]] as const) {
      const got = await me.run(one, `cd /data/workspace/${folder} && bun test 2>&1`)
      check(got.text.includes(`${count} pass`) && got.text.includes('0 fail'), `the integration tests of ${folder}`, `${got.ms} ms ${got.text.split('\n').filter(line => /pass$|fail$|error/.test(line)).join(' ')}`)
    }
    const tools = await me.run(one, 'cd /data/workspace; psql -Atc "select count(*) from t40"; mysql -BNe "select count(*) from t40" app; redis-cli --raw HGET lamp:1 name; psql "$SHOP_DATABASE_URL" -Atc "select current_user, current_database()"; pg_dump --schema-only | grep -c "CREATE TABLE"; mysqldump app 2>&1 | grep -c "CREATE TABLE"')
    check(tools.text.split('\n').join(' ') === '25 25 Moon app|app 41 42', 'psql, mysql, redis-cli, pg_dump and mysqldump need no address and no password', tools.text)
    const again = await me.run(one, 'dropdb --force "$PGDATABASE" && createdb "$PGDATABASE" && psql -Atc "select count(*) from pg_tables where schemaname = \'public\'"; mysql -e "drop database $MYSQL_DATABASE; create database $MYSQL_DATABASE" && mysql -BNe "select count(*) from information_schema.tables where table_schema = \'app\'"; redis-cli --raw FLUSHALL; redis-cli --raw DBSIZE')
    check(again.text.split('\n').join(' ') === '0 0 OK 0', 'a command can empty each as the agent is told', again.text)
    for (const kind of SIDE_SERVICE_KINDS) {
      await me.call('side-services:empty', kind)
      await settled(kind)
    }
    const refilled = await me.run(one, 'psql -Atc "select count(*) from t40"; mysql -BNe "select count(*) from t40" app; redis-cli --raw DBSIZE')
    check(refilled.text === '25\n25\n3', '"empty" makes each anew and fills it again', refilled.text)

    console.log('4. two threads')
    inside(`cd /data/workspace && git init -q -b main tea 2>/dev/null; cd tea && git -c user.name=A -c user.email=a@acme.test commit -q --allow-empty -m first; for name in tea-green tea-black; do git worktree add -q -b $name /data/config/worktrees/$name; done`)
    const thread = async (name: string) => {
      const { id } = await me.call<{ id: string }>('sessions:create', me.workspaceId, { name, permissionMode: 'allow-all', workingDirectory: `/data/config/worktrees/${name}` })
      await me.call('terminal:open', id, { cols: 400, rows: 48 })
      return id
    }
    const threads = [await thread('tea-green'), await thread('tea-black')] as const
    // The same names in both, other columns, at the same moment, with each of the forty tables changed
    const migrate = (column: string) => `for i in 1 2 3; do ${TABLES.length > 0 ? `{ echo 'begin;'; for t in ${TABLES.join(' ')}; do echo "alter table $t add ${column}_$i int default $i;"; done; echo 'commit;'; } | psql -qv ON_ERROR_STOP=1 && { for t in ${TABLES.slice(0, 10).join(' ')}; do echo "alter table $t add ${column}_$i int default $i;"; done; } | mysql $MYSQL_DATABASE && redis-cli --raw RPUSH pages /${column}/$i > /dev/null` : ''}; done; echo "$? $PGDATABASE $MYSQL_DATABASE"; psql -Atc "select string_agg(column_name, ',' order by ordinal_position) from information_schema.columns where table_name = 't07'"; mysql -BNe "select count(*) from information_schema.columns where table_schema = database() and table_name = 't07'" $MYSQL_DATABASE; redis-cli --raw LRANGE pages 0 -1 | tr '\\n' ' '`
    const [green, black] = await Promise.all([me.run(threads[0], migrate('green')), me.run(threads[1], migrate('black'))])
    check(/^0 app_tea_green_\w+ app_tea_green_\w+\nid,word,green_1,green_2,green_3\n5\n\/start \/lamps \/green\/1 \/green\/2 \/green\/3$/.test(green.text), 'one runs its migrations in a database of its own', `${green.ms} ms ${green.text}`)
    check(/^0 app_tea_black_\w+ app_tea_black_\w+\nid,word,black_1,black_2,black_3\n5\n\/start \/lamps \/black\/1 \/black\/2 \/black\/3$/.test(black.text), 'and so does the other, at the same moment', `${black.ms} ms ${black.text}`)
    const main = await me.run(one, `psql -Atc "select count(*) from information_schema.columns where table_name = 't07'"; mysql -BNe "select count(*) from information_schema.columns where table_schema = 'app' and table_name = 't07'"; redis-cli --raw LLEN pages`)
    check(main.text === '2\n2\n2', 'the main ones have none of it', main.text)
    check((await state('postgres')).threads === 2, 'their number is told')

    console.log('5. from outside')
    for (const kind of SIDE_SERVICE_KINDS) {
      const { port } = SIDE_SERVICE_VERSIONS[kind]
      const answered = await new Promise<boolean>((done) => { const socket = connectTo(port, '127.0.0.1').on('connect', () => { socket.destroy(); done(true) }).on('error', () => done(false)) })
      check(!answered, `the network of the workspace's machine has no ${SIDE_SERVICE_NAMES[kind]}`)
    }
    const listens = inside('cat /proc/net/tcp /proc/net/tcp6 | awk \'$4 == "0A" { print $2 }\' | cut -d: -f2 | sort -u')
    check(!['1538', '0CEA', '18EB'].some(port => listens.split('\n').includes(port)), 'nor does it listen there')
    const paths = await me.run(one, 'ls /data/side-services /tmp/.nexgile-services/own 2>&1 | grep -vE "cannot access|cannot open"; find /tmp/.nexgile-services -name "*.sock" -o -name "*.s.PGSQL*" 2>/dev/null | wc -l; touch /tmp/.nexgile-services/shared/ports/9999 2>&1')
    check(!/PG_VERSION|settings|password/.test(paths.text) && /Read-only|denied|cannot touch/.test(paths.text), 'no command sees their files, and none opens a port of its own there', paths.text)
    const servers = inside('for d in /proc/[0-9]*; do case $(cat $d/comm 2>/dev/null) in postgres|mysqld|valkey-server) readlink $d/ns/net; tr "\\0" "\\n" < $d/environ | grep -cE "TOKEN|SECRET|CREDENTIAL";; esac; done; readlink /proc/1/ns/net').split('\n')
    check(servers.length > 6 && servers.slice(0, -1).every((line, i) => (i % 2 ? line === '0' : line !== servers.at(-1))), 'each server is in a network of its own, without a way out, and has nothing secret in its environment', [...new Set(servers)].join(' '))
    // `app` may do everything on its server, as tests expect it. What runs through the server is in the server's sandbox, which has less than a command's
    const look = `find /run /data/config /data/side-services /data/secrets /tmp/.nexgile-services -type f -readable -size +0c 2> /dev/null; env | cut -d= -f1 | grep -E "TOKEN|SECRET|CREDENTIAL"; for port in ${PORTS.rpc} ${PORTS.health} ${platform.url.split(':').at(-1)}; do (echo > /dev/tcp/127.0.0.1/$port) 2> /dev/null && echo open $port; done; touch /data/workspace/made-by-a-server 2> /dev/null && echo wrote; echo looked`
    await write(me, one, 'look.sh', look)
    const reach = await me.run(one, `cd /data/workspace; bash look.sh > command.txt; rm -f made-by-a-server; psql -qAt -c "create temp table said(line text)" -c "copy said from program 'bash /data/workspace/look.sh'" -c "select * from said" > server.txt 2>&1; grep -cx looked server.txt; grep -cx wrote command.txt server.txt; grep -vxFf command.txt server.txt | grep -v "^/data/side-services/data/postgres/"; echo over`)
    check(reach.text === '1\ncommand.txt:1\nserver.txt:0\nover', 'whoever runs a program through a server finds no more than a command does, and writes nothing', reach.text)
    const files = await me.run(one, `mysql -BNe "select load_file('/data/workspace/look.sh')" 2>&1; redis-cli --raw CONFIG SET dir /data/workspace 2>&1`)
    check(/^NULL\nERR/.test(files.text), 'MySQL and Redis read and write no files of the workspace', files.text)

    console.log('6. it stops, and it dies')
    const back = async () => {
      await ready()
      me.client.destroy()
      me = await connect('editor')
      one = await fresh()
    }
    await me.run(one, 'psql -qc "create table kept(n int primary key)"; mysql app -e "create table kept(n int primary key)"')
    for (const kind of SIDE_SERVICE_KINDS) await me.run(one, WRITES[kind]('0'))
    const stopping = now()
    docker('restart', '-t', '30', container)
    measured.restartMs = Math.round(now() - stopping)
    check(measured.restartMs as number < 15_000 && /side_services\.stopped/.test(log()), 'the runner ends them with everything written when it stops', `${measured.restartMs} ms`)
    await ready()
    const woken: Record<string, number> = {}
    const wokenAt = now()
    await back()
    const all = await Promise.all(SIDE_SERVICE_KINDS.map(async (kind) => {
      const terminal = await fresh()
      const got = await me.run(terminal, COUNTS[kind])
      woken[kind] = Math.round(now() - wokenAt)
      return got.text
    }))
    measured.readyAfterStartMs = woken
    check(all.join() === '1,1,1', 'what was written is there after stop and start', all.join())
    check(Math.max(...Object.values(woken)) < 5_000, 'and each answers less than 5 seconds after the workspace is ready', JSON.stringify(woken))
    const greens = await thread('tea-green')
    check((await me.run(greens, `psql -Atc "select count(*) from information_schema.columns where table_name = 't07'"`)).text === '5', 'a thread finds its own database again')
    for (const [kind, name] of [['postgres', 'postgres'], ['mysql', 'mysqld'], ['redis', 'valkey-server']] as const) {
      const works = me.run(greens, 'sleep 1.5; echo over')
      inside(`for d in /proc/[0-9]*; do [ "$(cat $d/comm 2>/dev/null)" = ${name} ] && kill -9 \${d#/proc/}; done`)
      await works
      const got = await waitFor(`${kind} again`, async () => { const answer = await me.run(one, `${COUNTS[kind]} 2>&1`); return answer.text === '1' && answer }, 30_000, 500).catch(() => null)
      const lines = (await me.call<{ lines: string[] }>('side-services:log', kind)).lines
      check(got !== null && lines.some(line => /it starts again|ended by itself/.test(line)), `${SIDE_SERVICE_NAMES[kind]} is killed: it starts again, nothing is lost, and its log says why`, lines.filter(line => line.includes('Nexgile:')).slice(-3).join(' | '))
    }
    const lost: string[] = []
    const last: Record<SideServiceKind, number> = { postgres: 0, mysql: 0, redis: 0 }
    for (let i = 1; i <= kills; i++) {
      const isFilling = i % 3 === 0
      const work = await fresh()
      if (isFilling) for (const kind of ['postgres', 'mysql'] as const) void me.call('side-services:empty', kind).catch(() => undefined)
      // The number of the last row whose write was answered stands in a file
      else for (const kind of SIDE_SERVICE_KINDS) void me.run(kind === 'postgres' ? work : await fresh(), `for i in $(seq ${last[kind] + 1} ${last[kind] + 4000}); do ${WRITES[kind]('$i')} && echo $i > /data/workspace/last-${kind}.new && mv /data/workspace/last-${kind}.new /data/workspace/last-${kind}; done`).catch(() => undefined)
      await sleep(200 + Math.random() * 2_000)
      docker('kill', container)
      docker('start', container)
      await back()
      const ends = await Promise.all((['postgres', 'mysql', 'redis'] as const).map(kind => settled(kind)))
      const rows = await me.run(one, `${isFilling ? 'psql -qc "create table if not exists kept(n int primary key)"; mysql app -e "create table if not exists kept(n int primary key)"; rm -f /data/workspace/last-postgres /data/workspace/last-mysql; ' : ''}${SIDE_SERVICE_KINDS.map(kind => `${COUNTS[kind]}; cat /data/workspace/last-${kind} 2>/dev/null || echo 0`).join('; ')}; psql -Atc "select sum(n) from (${TABLES.map(name => `select count(*) n from ${name}`).join(' union all ')}) x"; mysql app -BNe "select sum(n) from (${TABLES.map(name => `select count(*) n from ${name}`).join(' union all ')}) x"`)
      const numbers = rows.text.split('\n').map(Number)
      const problems = SIDE_SERVICE_KINDS.flatMap((kind, at) => {
        const [there, answered] = [numbers[at * 2]!, numbers[at * 2 + 1]!]
        last[kind] = there
        return there >= answered && !Number.isNaN(there) && ends[at]!.status !== 'failed' ? [] : [`${kind}: ${there} rows, ${answered} answered, ${ends[at]!.status} ${ends[at]!.reason ?? ''}`]
      })
      // Neither half filled nor filled twice
      if (numbers[6] !== 1000 || numbers[7] !== 1000) problems.push(`filled with ${numbers[6]} and ${numbers[7]} rows`)
      if (problems.length > 0) lost.push(`kill ${i}: ${problems.join('; ')} ${numbers.some(Number.isNaN) ? rows.text.slice(0, 300) : ''}`)
      if (kills > 3) console.log(`  kill ${i}${isFilling ? ' while it is filled' : ''}: ${numbers.join(' ')}`)
    }
    measured.kills = { kills, lost: lost.length }
    check(lost.length === 0, `the runner is killed ${kills} times: every row that was answered is there, and nothing is filled twice`, lost.join(' | '))

    console.log('7. changes')
    await me.run(one, 'psql -qc "create table if not exists kept(n int primary key); delete from kept; insert into kept values (42)"')
    const tea = await thread('tea-black')
    await me.run(tea, 'psql -qc "drop table if exists steeped; create table steeped as select 7 as n"')
    const newer = await choose('postgres', { version: '18' })
    const after = await me.run(one, 'psql -Atc "show server_version_num; select n from kept; select count(*) from t40; select similarity(\'moon\', \'mon\') > 0"')
    check(newer.status === 'ready' && /^18\d{4}\n42\n25\nt$/.test(after.text), 'PostgreSQL 18 has the data of 16', `${newer.reason ?? ''} ${after.text}`)
    const inThread = await me.run(tea, 'psql -Atc "select n from steeped; select count(*) from t40"')
    check(/^7\n25$/.test(inThread.text), 'and that of the threads', inThread.text)
    await me.run(one, 'pg_dump > /data/workspace/shop/db/dump18.sql')
    const back16 = await choose('postgres', { version: '16' })
    check(back16.version === '16' && (await me.run(one, 'psql -Atc "select n from kept"')).text === '42', 'and it goes back', back16.reason ?? '')
    await choose('postgres', { fill: 'shop/db/dump18.sql' })
    await me.call('side-services:empty', 'postgres')
    const dumped = await settled('postgres')
    const roundTrip = await me.run(one, 'pg_dump --version; psql -Atc "select n from kept; select count(*) from t40"; set -e; pg_dump -Fc -f /tmp/d; createdb again; pg_restore --exit-on-error -d again /tmp/d; psql again -Atc "select count(*) from t40"; dropdb again; set +e')
    check(dumped.filled?.path === 'shop/db/dump18.sql' && !dumped.filled.error && /PostgreSQL\) 16[^\n]*\n42\n25\n25$/.test(roundTrip.text), 'a dump that PostgreSQL 18 wrote fills 16, and one of its own goes in and out', `${dumped.filled?.error ?? ''} ${roundTrip.text}`)
    await write(me, one, 'shop/db/broken.sql', `${Array.from({ length: 299 }, (_, i) => `insert into numbers values (${i});`).join('\n').replace('insert into numbers values (0);', 'create table numbers(n int);')}\ninsert into nubmers values (300);\nselect 1;\n`)
    await choose('postgres', { fill: 'shop/db/broken.sql' })
    await me.call('side-services:empty', 'postgres')
    const broken = await settled('postgres')
    check(broken.status === 'ready' && /300/.test(broken.filled?.error ?? '') && /nubmers/.test(broken.filled?.error ?? ''), 'a file that fails in line 300: the state names the line and why', broken.filled?.error)
    check((await me.run(one, `psql -Atc "select count(*) from pg_tables where schemaname = 'public'"`)).text === '0', 'and nothing of it stays')
    const web = await fresh()
    await me.run(web, '(python3 -m http.server 6399 --bind 127.0.0.1 > /dev/null 2>&1 &); for i in $(seq 1 50); do curl -s -o /dev/null http://127.0.0.1:6399/ && break; sleep 0.1; done')
    await choose('redis', { port: 6399 })
    const theirs = await me.run(web, 'curl -s -o /dev/null -w "%{http_code}" http://127.0.0.1:6399/')
    const elsewhere = await me.run(await fresh(), 'echo $REDIS_PORT; redis-cli --raw PING; redis-cli --raw SCARD kept')
    check(theirs.text === '200' && /^6399\nPONG\n\d+$/.test(elsewhere.text), 'a port that a program of the person has stays its own where it runs; every other command reaches the database', `${theirs.text} ${elsewhere.text}`)
    await choose('redis', { port: 6379, isOn: false })
    check(await gone(/valkey/) && (await me.run(await fresh(), 'echo "${REDIS_URL:-none}"; command -v redis-cli; echo end')).text === 'none\nend', 'turned off, it ends, and no command knows it')
    const on = await choose('redis', { isOn: true })
    check(on.status === 'ready' && Number((await me.run(await fresh(), 'redis-cli --raw SCARD kept')).text) === last.redis, 'turned on again, its data is there')
    platform.setHeartbeatAnswer({ enabledFeatures: [] })
    await waitFor('the switch', async () => !(await me.call<SideServicesState>('side-services:state')).isOffered, 20_000)
    check(await gone(/postgres|mysqld|valkey/), 'when the platform turns them off, all of them end')
    check((await me.run(await fresh(), 'echo "${DATABASE_URL:-none}"; command -v psql; echo end')).text === 'none\nend', 'and commands are as before')
    platform.setHeartbeatAnswer({ enabledFeatures: [FEATURE] })
    await waitFor('the switch', async () => (await me.call<SideServicesState>('side-services:state')).isOffered, 20_000)
    check(Number((await me.run(await fresh(), 'redis-cli --raw SCARD kept')).text) === last.redis, 'and when they come back, so does the data')
    const stop = docker('stop', '-t', '30', container)
    check(stop.code === 0 && docker('inspect', '-f', '{{.State.ExitCode}}', container).out.trim() === '0', 'the runner stops with exit code 0')
    const password = /:([^:@/]+)@/.exec((await envOf(container)) ?? '')?.[1]
    check(!/Lämpchen|DATABASE_URL=|SHOP_DATABASE_URL|nubmers/.test(log()) && (!password || !log().includes(password)), 'its log has no row, no variable and no password')

    console.log('8. nobody uses them, and the platform is away')
    // Five minutes are fifteen seconds here
    workspace.run(IMAGE, { NEXGILE_RUNNER_TEST_TIME_SCALE: '0.05' })
    await ready()
    me.client.destroy()
    me = await connect('editor')
    const statuses = async () => (await me.call<SideServicesState>('side-services:state')).services.map(service => service.status).join()
    const two = await fresh()
    await me.run(two, 'psql -qc "create table if not exists small(n int); delete from small; insert into small values (1)"; mysql app -e "create table if not exists small(n int); delete from small; insert into small values (2)"')
    await waitFor('their sleep', async () => await statuses() === 'asleep,asleep,asleep', 60_000, 500)
    check(await gone(/postgres|mysqld|valkey/), 'nobody was connected for a while: no server runs, and nothing takes memory')
    const awake = await me.run(two, 'time psql -Atc "select n from small"; time mysql app -BNe "select n from small"')
    check(/^1\n[^]*\n2\n/.test(awake.text), 'the next connection starts it', `${awake.ms} ms`)
    await platform.stop()
    const away = now()
    let answers = 0
    let refused = ''
    for (; now() - away < (kills > 3 ? 60_000 : 15_000); await sleep(2_000)) {
      const { text } = await me.run(two, 'psql -Atc "insert into small values (2) returning n" | head -n 1; mysql app -BNe "insert into small values (3); select max(n) from small"')
      if (text === '2\n3') answers++
      else refused = text
    }
    check(answers > 4 && refused === '', `the platform is away for ${Math.round((now() - away) / 1000)} seconds: nobody notices`, refused)
  } catch (error) {
    check(false, 'databases-smoke', (error as Error).message)
    if (workspace) console.log(workspace.tail(/side_services\./))
  } finally {
    await workspace?.close(keep)
  }
  await smallDisk(checks)
  await copied(checks)
  return checks.end('databases-smoke', option('--json'))
}

const choiceOf = ({ isOn, version, port, fill, variables }: SideServiceChoice): SideServiceChoice => ({ isOn, version, port, fill, variables })

/** The settings of the stopped container, where the password is. */
async function envOf(container: string): Promise<string | null> {
  const got = docker('run', '--rm', '--network', 'none', '-v', `${container}-data:/data:ro`, '--entrypoint', 'cat', IMAGE, '/data/side-services/settings')
  const password = /"password":\s*"([^"]+)"/.exec(got.out)?.[1]
  return password ? `:${password}@` : null
}

async function write(me: Member, terminal: string, path: string, text: string): Promise<void> {
  const base = Buffer.from(text).toString('base64')
  await me.run(terminal, `mkdir -p "$(dirname /data/workspace/${path})"; echo ${base} | base64 -d > /data/workspace/${path}`)
}

/** The disk has 1.2 GB in all. */
async function smallDisk({ check }: Checks): Promise<void> {
  console.log('9. a small disk')
  const small = await startWorkspace({ name: 'databases-smoke-disk', ports: PORTS, offer: null, disk: '1200m', dockerArgs: hostArgs })
  try {
    small.platform.setHeartbeatAnswer({ enabledFeatures: [FEATURE] })
    small.run()
    await small.ready()
    const me = await small.connect('editor')
    await waitFor('the switch', async () => (await me.call<SideServicesState>('side-services:state')).isOffered, 20_000)
    const states = async () => (await me.call<SideServicesState>('side-services:state')).services
    for (const kind of ['postgres', 'mysql'] as const) await me.call('side-services:set', kind, { ...usualChoice(kind), isOn: true })
    await waitFor('both', async () => (await states()).filter(service => service.status === 'ready').length === 2, 60_000)
    const one = await me.terminal('one')
    const full = await me.run(one, `psql -qc "create table big as select g, repeat(md5(g::text), 200) t from generate_series(1, 5) g; alter table big alter t set storage external"; for i in $(seq 1 200); do psql -qc "insert into big select g, repeat(md5(random()::text), 300) from generate_series(1, 2000) g" 2>&1 | grep -v "^$" && break; done; psql -Atc "select count(*) > 0 from big" 2>&1 | tail -n 1`, 110_000)
    check(/No space left on device|disk is (?:almost )?full/i.test(full.text) && full.text.endsWith('t'), 'a table grows until the disk is full: the command says it, and what was there can be read', full.text)
    const beside = await me.run(one, 'mysql app -e "create table t(n int); insert into t values (1)" 2>&1; psql -qc "drop table big" 2>&1; psql -qc "checkpoint" 2>&1 | head -1; mysql app -BNe "drop table if exists t; create table t(n int); insert into t values (2); select n from t" 2>&1; psql -Atc "create table small(n int); insert into small values (1) returning n" 2>&1 | head -2', 60_000)
    check(/^2$/m.test(beside.text) && /^1$/m.test(beside.text), 'what is deleted makes room for both', beside.text)
  } catch (error) {
    check(false, 'a small disk', (error as Error).message)
    console.log(small.tail(/side_services\./))
  } finally {
    await small.close(keep)
  }
}

/** As `DockerVolumeCopies` copies a workspace's disk, and the workspace stands still as in `machine:hold`. Answers for how long. */
async function copyDisk(from: string, to: string): Promise<number> {
  const order = { source: '/from', target: '/to', keeps: THREAD_COPY_KEEPS, leaves: THREAD_COPY_LEAVES }
  const copying = Bun.spawn(['docker', 'run', '--rm', '-i', '--network', 'none', '--user', '0:0', '-v', `${from}-data:/from:ro`, '-v', `${to}-data:/to`, '-e', `NEXGILE_COPY=${JSON.stringify(order)}`, '--entrypoint', 'bun', IMAGE, '-e', readFileSync(COPY_PROGRAM, 'utf8')], { stdin: 'pipe', stdout: 'pipe', stderr: 'inherit' })
  const said = copying.stdout.getReader()
  const hear = async (event: string) => {
    const { value } = await said.read()
    const line = Buffer.from(value ?? []).toString()
    if (!line.includes(`"event":"${event}"`)) throw new Error(`the copy said ${line}`)
  }
  await hear('ready')
  const at = now()
  docker('pause', from)
  copying.stdin.write('cut\n')
  await copying.stdin.flush()
  await hear('cut').finally(() => docker('unpause', from))
  return Math.round(now() - at)
}

async function copied({ check, measured }: Checks): Promise<void> {
  console.log('10. a copy of the disk')
  const first = await startWorkspace({ name: 'databases-smoke-home', ports: PORTS, offer: null })
  const second = await startWorkspace({ name: 'databases-smoke-copy', ports: PORTS, offer: null })
  const offered = async (workspace: Workspace) => {
    workspace.platform.setHeartbeatAnswer({ enabledFeatures: [FEATURE] })
    await workspace.ready()
    const me = await workspace.connect('editor')
    await waitFor('the switch', async () => (await me.call<SideServicesState>('side-services:state')).isOffered, 20_000)
    return me
  }
  const states = async (me: Member) => (await me.call<SideServicesState>('side-services:state')).services
  try {
    first.run()
    const me = await offered(first)
    const early = await me.terminal('early')
    await me.run(early, 'true')
    for (const [path, text] of Object.entries(PROJECTS)) await write(me, early, path, text)
    for (const [kind, fill] of [['postgres', 'shop/db/seed.sql'], ['mysql', 'bookings/db/seed.sql'], ['redis', 'visitors/seed.redis']] as const) await me.call('side-services:set', kind, { ...usualChoice(kind), isOn: true, fill })
    await waitFor('all three', async () => (await states(me)).every(service => service.status === 'ready' && service.filled), 90_000)
    // A terminal has the variables from its beginning
    const one = await me.terminal('one')
    await me.run(one, 'psql -qc "create table kept(n int primary key)"; mysql app -e "create table kept(n int primary key) engine=innodb"; psql -qc "create role clerk login password \'x\'"; mysql -e "create user clerk identified by \'x\'"')
    // Another thread has its own of each, which is not for a copy
    docker('exec', first.container, 'sh', '-c', 'cd /data/workspace && git init -q -b main tea && cd tea && git -c user.name=A -c user.email=a@acme.test commit -q --allow-empty -m first && git worktree add -q -b green /data/config/worktrees/green')
    const { id } = await me.call<{ id: string }>('sessions:create', me.workspaceId, { name: 'green', permissionMode: 'allow-all', workingDirectory: '/data/config/worktrees/green' })
    await me.call('terminal:open', id, { cols: 400, rows: 48 })
    await me.run(id, 'psql -qc "create table of_green(n int)"; mysql app -e "create table of_green(n int)"; redis-cli set of_green 1')
    check((await states(me)).every(service => service.threads === 1), 'a thread has a database of its own in each')
    // Each number is noted once the database has answered
    for (const kind of SIDE_SERVICE_KINDS) await me.run(one, `(n=0; while true; do n=$((n+1)); ${WRITES[kind]('$n')} && echo $n >> /data/workspace/noted-${kind}; done) > /dev/null 2>&1 &`)
    await sleep(3_000)
    measured.copyHeldMs = await copyDisk(first.container, second.container)
    const passwords = (workspace: Workspace) => docker('exec', workspace.container, 'cat', '/data/side-services/settings/services.json').out
    const before = passwords(first)
    docker('rm', '-f', first.container)

    second.run(IMAGE, { NEXGILE_RUNNER_COPY_OF: first.platform.workspaceId })
    const there = await offered(second)
    const other = await there.terminal('other')
    await there.run(other, 'true')
    for (const kind of SIDE_SERVICE_KINDS) {
      const { text, ms } = await there.run(other, `wc -l < /data/workspace/noted-${kind}; ${COUNTS[kind]}`, 90_000)
      const [noted, kept] = text.split('\n').map(Number)
      check(noted! > 5 && (kept === noted || kept === noted! + 1), `${SIDE_SERVICE_NAMES[kind]}: what was answered before the copy is there`, `${noted} noted, ${text.split('\n').at(-1)} kept, after ${ms} ms`)
    }
    const filled = await there.run(other, 'psql -Atc "select count(*) from lamps"; mysql app -BNe "select count(*) from rooms"; redis-cli --raw LLEN pages; psql -Atc "select count(*) from pg_roles where rolname = \'clerk\'"; mysql -BNe "select count(*) from mysql.user where user = \'clerk\'"')
    check(filled.text === '2\n2\n2\n1\n1', 'with what filled them, and the people that somebody made', filled.text)
    const left = await there.run(other, 'psql -Atc "select string_agg(datname, \',\' order by datname) from pg_database where not datistemplate"; mysql -BNe "show databases" | grep -vE "^(mysql|information_schema|performance_schema|sys)$"')
    check(left.text === 'app,postgres\napp' && (await states(there)).every(service => service.threads === 0), 'and without the databases of the other thread', left.text)
    const [old] = /"app":\s*"([^"]+)"/.exec(before)?.slice(1) ?? []
    check(!!old && !passwords(second).includes(old), 'the passwords are others')
  } catch (error) {
    check(false, 'a copy of the disk', (error as Error).message)
    console.log(second.tail(/side_services\./))
  } finally {
    await first.close(keep)
    await second.close(keep)
  }
}

if (import.meta.main) {
  for (const [flag, part] of [['--small-disk', smallDisk], ['--copy', copied]] as const) {
    if (!process.argv.includes(flag)) continue
    const checks = new Checks()
    await part(checks)
    process.exit(checks.end('databases-smoke', option('--json')))
  }
  process.exit(await main())
}

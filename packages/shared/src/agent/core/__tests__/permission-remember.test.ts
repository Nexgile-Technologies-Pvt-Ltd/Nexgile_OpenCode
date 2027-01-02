import { describe, expect, it } from 'bun:test';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { PermissionManager } from '../permission-manager.ts';
import { getBashRememberKey, getFileWriteRememberKey, getNetworkCommandDomains, getNetworkCommandHosts, isDangerousArgv } from '../permission-remember.ts';

const exact = (...argv: string[]) => `exact:${JSON.stringify(argv)}`;

describe('getBashRememberKey', () => {
  it.each([
    // CLIs with subcommands: the leading words before the first flag
    ['git commit -m "wip"', 'git commit'],
    ['npm test', 'npm test'],
    ['npm install lodash --save-dev', 'npm install lodash'],
    ['aws s3 ls', 'aws s3 ls'],
    ['gh pr merge 12 --squash', 'gh pr merge 12'],
    ['gcloud compute instances list', 'gcloud compute instances list'],
    ['/usr/bin/git commit -m x', '/usr/bin/git commit'],
    // Single-purpose commands: the name
    ['mkdir -p out', 'mkdir'],
    ['open README.md', 'open'],
  ])('%s -> %s', (command, key) => {
    expect(getBashRememberKey(command)).toBe(key);
  });

  it('keys commands whose flags or arguments decide what they do by the exact argv', () => {
    expect(getBashRememberKey('tar -tf a.tar')).toBe(exact('tar', '-tf', 'a.tar'));
    expect(getBashRememberKey('tar -xf a.tar -C /')).toBe(exact('tar', '-xf', 'a.tar', '-C', '/'));
    expect(getBashRememberKey('sqlite3 app.db .tables')).toBe(exact('sqlite3', 'app.db', '.tables'));
    expect(getBashRememberKey('psql -c "SELECT 1"')).toBe(exact('psql', '-c', 'SELECT 1'));
    // Interpreters and runners execute whatever follows them.
    expect(getBashRememberKey('python script.py --dry-run')).toBe(exact('python', 'script.py', '--dry-run'));
    expect(getBashRememberKey('bash -c "echo hi"')).toBe(exact('bash', '-c', 'echo hi'));
    expect(getBashRememberKey('npm run build')).toBe(exact('npm', 'run', 'build'));
    expect(getBashRememberKey('docker run ubuntu ls -la')).toBe(exact('docker', 'run', 'ubuntu', 'ls', '-la'));
    expect(getBashRememberKey('docker exec -it web sh')).toBe(exact('docker', 'exec', '-it', 'web', 'sh'));
    expect(getBashRememberKey('npx rimraf dist')).toBe(exact('npx', 'rimraf', 'dist'));
  });

  // A yes for the first line must not cover the second: the prompt never showed it
  it.each([
    ['make build', "make build --eval '$(shell ./x)'"], ['make build', 'make build SHELL=./x'], ['make build', 'make build -f other.mk'], ['make build', 'make build -C ../other'],
    ['npm test', 'npm test --script-shell=./x'], ['npm test', 'npm test --prefix ../other'], ['npm install', 'npm install --save-dev evil'], ['npm install -D lodash', 'npm install -D evil'],
    ['npm install a b', 'npm install a b evil'], ['pip install requests', 'pip install requests --index-url http://x'], ['pnpm add a', 'pnpm add a -C ../other'], ['bun test', 'bun test --preload ./x.ts'],
    ['git fetch', 'git fetch --upload-pack=./x'], ['git clone https://a/b', 'git clone https://a/b --template=x'], ['git difftool', 'git difftool -x ./x'], ['git config user.name A', 'git config core.pager ./x'],
    ['git config --global user.name A', 'git config --global core.pager ./x'], ['git remote set-url origin https://a', 'git remote set-url origin https://b'], ['git submodule foreach git status', 'git submodule foreach git push'],
    ['git add a b c', 'git add a b c d'], ['gh pr create --fill', 'gh pr create --fill -R other/repo'], ['gh pr -R a/b view 1', 'gh pr -R a/b merge 1'],
    ['go test ./...', 'go test ./... -exec ./x'], ['go build', 'go build -toolexec=./x'], ['cargo build', `cargo build --config 'build.rustc-wrapper="x"'`], ['gradle test', 'gradle test --init-script x'], ['gradlew test', 'gradlew test -Ix'],
    ['mvn test', 'mvn test -DargLine=-javaagent:x'], ['deno test', 'deno test -A'], ['deno test', 'deno test --allow-run'], ['dotnet build', 'dotnet build -p:CustomBeforeMicrosoftCommonTargets=x'],
    ['docker compose -f a.yml up', 'docker compose -f a.yml exec db sh'], ['docker build . -t a', 'docker build . -t a --output=/'], ['docker create a', 'docker create a --privileged'],
    ['kubectl get pods', 'kubectl get pods --kubeconfig other'], ['helm template a b', 'helm template a b --post-renderer ./x'], ['aws s3 --profile a ls', 'aws s3 --profile a sync . s3://x'], ['gcloud compute instances --zone z list', 'gcloud compute instances --zone z reset a'],
    ['open README.md', 'open -a Terminal x'], ['open README.md', 'open ./x.command'], ['open README.md', 'open bin/x'], ['open README.md', 'open https://a.test/?q=1'], ['open README.md', 'open Calculator.app/'], ['code .', 'code --install-extension a.b'],
    ['./build -d', './build -D'], ['./build', './Build'], ['python a.py', 'python A.py'],
  ])('%s does not cover %s', (shown, other) => {
    const manager = new PermissionManager({ workspaceId: 'w', sessionId: 's' });
    const key = getBashRememberKey(shown);
    if (key) manager.whitelistCommand(key);
    const wanted = getBashRememberKey(other);
    expect(wanted !== null && manager.isCommandWhitelisted(wanted)).toBe(false);
  });

  it.each([
    ['git commit -m one', 'git commit -a -m "two words"'], ['git add a.ts', 'git add a.ts'], ['npm test', 'npm test -- --watch'], ['npm ci', 'npm ci --prefer-offline'], ['npm install', 'npm install --no-audit'], ['cargo build', 'cargo build --release'],
    ['go test ./...', 'go test ./... -run TestA -count=1'], ['gh pr create --title a', 'gh pr create --title b --body-file notes.md --draft'], ['gh pr view 1', 'gh pr view 1 --json title'], ['make build', 'make build -j8'], ['docker build . -t a', 'docker build . -t b'],
    ['docker compose up', 'docker compose up -d'], ['kubectl rollout status api', 'kubectl rollout status api --timeout 5s'], ['aws s3 ls', 'aws s3 ls --recursive'], ['open README.md', 'open src/a.ts'], ['open .', 'open docs/'], ['code .', 'code a.ts'], ['Npm test', 'npm test'],
    ['npm install -D lodash', 'npm install -D lodash'], ['make build -C ../other', 'make build -C ../other'],
  ])('%s covers %s', (shown, other) => {
    const manager = new PermissionManager({ workspaceId: 'w', sessionId: 's' });
    manager.whitelistCommand(getBashRememberKey(shown)!);
    expect(manager.isCommandWhitelisted(getBashRememberKey(other)!)).toBe(true);
  });

  it('keeps read and write operations of resource-first CLIs apart', () => {
    expect(getBashRememberKey('aws s3 ls')).not.toBe(getBashRememberKey('aws s3 cp a s3://b/a'));
    expect(getBashRememberKey('gh pr comment 5 -b hi')).not.toBe(getBashRememberKey('gh pr merge 5'));
    expect(getBashRememberKey('sqlite3 app.db .tables')).not.toBe(getBashRememberKey('sqlite3 app.db "DROP TABLE users"'));
  });

  it.each([
    ['git push --force origin main', 'dangerous subcommand'],
    ['git reset --hard HEAD~3', 'dangerous subcommand'],
    ['git switch -f main', 'dangerous subcommand'],
    ['git stash drop', 'dangerous subcommand'],
    ['/usr/bin/git push', 'dangerous subcommand behind a path'],
    ['kubectl delete pod web', 'dangerous subcommand'],
    ['terraform apply', 'dangerous subcommand'],
    ['npm publish', 'dangerous subcommand'],
    ['aws s3 rm --recursive s3://prod', 'destructive verb before a flag'],
    ['aws s3 rb s3://prod --force', 'destructive verb'],
    ['aws ec2 terminate-instances --instance-ids i-1', 'destructive verb'],
    ['gh repo delete me/app --yes', 'destructive verb'],
    ['docker volume rm data', 'destructive verb'],
    ['docker system prune -a', 'destructive verb'],
    ['docker run ubuntu rm tmpfile', 'destructive verb among the leading words'],
    ['heroku apps:destroy --app x', 'destructive verb'],
    ['rm -rf build', 'dangerous command'],
    ['sudo git commit -m x', 'wrapper'],
    ['pkexec apt install x', 'wrapper'],
    ['env FOO=1 make', 'wrapper'],
    ['xargs rm', 'wrapper'],
    ['git status && rm -rf ~', 'chain'],
    ['npm test; rm -rf ~', 'sequence'],
    ['cat notes.txt | sh', 'pipeline'],
    ['echo hi > file.txt', 'redirect'],
    ['FOO=bar make deploy', 'environment assignment'],
    ['git commit -m "$(whoami)"', 'command substitution'],
    ['git commit -m x &', 'background job'],
    ['git -C /repo push', 'flag before the subcommand'],
    ['gh api -X DELETE repos/o/r', 'gh api decides its method with a flag'],
    ['gh api repos/o/r', 'gh api decides its method with a flag'],
  ])('%s -> no key (%s)', (command) => {
    expect(getBashRememberKey(command)).toBeNull();
  });
});

describe('isDangerousArgv', () => {
  it('matches single commands and <command> <subcommand> pairs', () => {
    expect(isDangerousArgv(['rm', '-rf', 'x'])).toBe(true);
    expect(isDangerousArgv(['git', 'push'])).toBe(true);
    expect(isDangerousArgv(['/usr/bin/git', 'reset', '--hard'])).toBe(true);
    expect(isDangerousArgv(['git', 'commit'])).toBe(false);
    expect(isDangerousArgv(['ls'])).toBe(false);
  });
});

describe('getFileWriteRememberKey', () => {
  it('keys a write by the folder it goes into', () => {
    // resolve(): on Windows the folder is on the current drive (C:\repo\src)
    expect(getFileWriteRememberKey('/repo/src/a.ts')).toBe(`write:${resolve('/repo/src')}`);
    expect(getFileWriteRememberKey('/repo/src/b.ts')).toBe(`write:${resolve('/repo/src')}`);
    expect(getFileWriteRememberKey('~/.ssh/authorized_keys')).toBe(`write:${join(homedir(), '.ssh')}`);
    expect(getFileWriteRememberKey('/repo/src/../../etc/hosts')).toBe(`write:${resolve('/etc')}`);
  });
});

describe('getNetworkCommandDomains', () => {
  // "Always Allow" for a page let the next call upload a file to the same host
  const covers = (shown: string | string[], other: string) => {
    const manager = new PermissionManager({ workspaceId: 'w', sessionId: 's' });
    manager.remember({ kind: 'domains', domains: typeof shown === 'string' ? getNetworkCommandDomains(shown)! : shown });
    return manager.covers({ kind: 'domains', domains: getNetworkCommandDomains(other)! });
  };
  const A = 'https://a.example.com/v1';

  it.each(['-d x=1', '-dx=1', '-sd @.env', '--data-binary @.env', '--json {}', '-F f=@.env', '-T .env', '-sT .env', '--upload-file .env', '-X POST', '-XDELETE', '-sXPUT', '-sX PUT', '--request patch', '--req PUT', '--dat a', '--up .env', '--some-new-option', '-Q DELE', '--mail-from a'])('a yes for reading does not cover sending: curl %s', (option) => {
    expect(covers(`curl ${A}`, `curl ${option} ${A}`)).toBe(false);
    expect(covers(['a.example.com'], `curl ${option} ${A}`)).toBe(false);
    expect(covers(`curl ${option} ${A}`, `curl ${option} ${A}`)).toBe(true);
    expect(covers(`curl ${option} ${A}`, `curl ${A}`)).toBe(true);
  });

  it.each(['curl -o src/a.ts', 'curl -sSLo a', 'curl -O', 'curl -OJ', 'curl --output a', 'curl --remote-name', 'curl -c jar', 'curl -D head', 'wget', 'wget -q', 'wget -O a'])('a yes for reading does not cover a file that is written: %s', (command) => {
    expect(covers(`curl ${A}`, `${command} ${A}`)).toBe(false);
    expect(covers(`${command} ${A}`, `${command} ${A}`)).toBe(true);
  });

  it('a yes for reading covers reading', () => {
    for (const command of ['curl -sSfL', 'curl -XGET', 'curl -sXHEAD', 'curl -I', 'curl -H "Accept: a"', 'curl -Hx:doc', 'curl -m5', 'curl --silent --fail --no-progress-meter --retry-all-errors', 'wget -qO-', 'wget -O -', 'wget --spider']) expect({ command, ok: covers(`curl ${A}`, `${command} ${A}`) }).toEqual({ command, ok: true });
    for (const command of ['wget --post-file=.env -qO-', 'wget --method=DELETE -qO-', 'wget --body-data=a -qO-', 'wget --pos a=b -qO-']) expect({ command, ok: covers(`curl ${A}`, `${command} ${A}`) }).toEqual({ command, ok: false });
  });

  it('a yes for one host is none for another one', () => {
    expect(covers(`curl -d a ${A}`, 'curl -d a https://b.example.com')).toBe(false);
    expect(covers(`curl -d a ${A}`, `curl -d a ${A} https://b.example.com`)).toBe(false);
  });
});

describe('getNetworkCommandHosts', () => {
  it('collects every host a curl call contacts', () => {
    expect(getNetworkCommandHosts('curl -sS https://api.example.com/v1 https://Evil.com/x')).toEqual(['api.example.com', 'evil.com']);
  });

  it('counts schemeless URLs with or without dots, user info and ports', () => {
    expect(getNetworkCommandHosts('curl api.example.com/v1')).toEqual(['api.example.com']);
    expect(getNetworkCommandHosts('curl localhost/admin https://api.example.com/v1')).toEqual(['localhost', 'api.example.com']);
    expect(getNetworkCommandHosts('wget https://user:pw@files.example.com:8443/a.tgz')).toEqual(['files.example.com']);
    expect(getNetworkCommandHosts('curl http://localhost:3000/health')).toEqual(['localhost']);
  });

  it('reads the host the way curl does when user info hides another name', () => {
    expect(getNetworkCommandHosts('curl https://allowed.com@evil.com/')).toEqual(['evil.com']);
    expect(getNetworkCommandHosts('curl "https://evil.com#@allowed.com"')).toEqual(['evil.com']);
  });

  it('refuses to vouch for URLs it cannot parse or cannot see', () => {
    expect(getNetworkCommandHosts('curl --url=https://evil.com/x https://api.example.com')).toBeNull();
    expect(getNetworkCommandHosts('curl "https://evil.com\\@allowed.com"')).toBeNull();
    expect(getNetworkCommandHosts('curl "[::1"')).toBeNull();
  });

  it.each(['-x evil.com:80', '-xevil.com:80', '-sxevil.com:80', '--proxy evil.com:80', '--prox evil.com:80', '--preproxy evil.com:80', '--socks5 evil.com', '--connect-to ::evil.com:443', '--resolve api.example.com:443:6.6.6.6', '--unix-socket /var/run/docker.sock',
    '-Kurls.txt', '-sKurls.txt', '--conf urls.txt', '--doh-url https://evil.com', '--dns-servers 6.6.6.6', '--engine ./x.so', '--variable a=b', '--expand-url evil.com', '--alt-svc cache'])('a call that goes elsewhere than its address says: curl %s', (option) => {
    expect(getNetworkCommandHosts(`curl ${option} https://api.example.com/v1`)).toBeNull();
  });

  it.each(['-iurls.txt', '-qi urls.txt', '--input-file=urls.txt', '--inp urls.txt', '-ehttps_proxy=evil.com', '--exec https_proxy=evil.com', '--config=rc', '--use-askpass=./x', '--base=https://evil.com'])('a call that goes elsewhere than its address says: wget %s', (option) => {
    expect(getNetworkCommandHosts(`wget ${option} https://api.example.com/v1`)).toBeNull();
  });

  it('still knows the host beside options of every day', () => {
    for (const command of ['curl -sSfL -XPOST -H "Accept: a" --connect-timeout 5 --retry 3 --compressed https://api.example.com/v1', 'curl -d a=b --max-time 5 https://api.example.com', 'wget -qO- --tries=3 --no-check https://api.example.com/v1'])
      expect(getNetworkCommandHosts(command)).toContain('api.example.com');
  });

  it('is null for chains, config or input files, and other commands', () => {
    expect(getNetworkCommandHosts('curl https://a.com && rm -rf ~')).toBeNull();
    expect(getNetworkCommandHosts('curl -K urls.txt')).toBeNull();
    expect(getNetworkCommandHosts('wget -i urls.txt')).toBeNull();
    expect(getNetworkCommandHosts('git fetch https://a.com/repo.git')).toBeNull();
  });
});

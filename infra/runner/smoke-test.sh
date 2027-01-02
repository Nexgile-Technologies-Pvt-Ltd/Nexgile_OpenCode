#!/usr/bin/env bash
# The runner image's smoke test (RUN-02 step 7): `bun run runner:smoke`.
#
#   bun run runner:smoke                                   # builds nexgile/cloud-runner:dev first
#   RUNNER_IMAGE=nexgile/cloud-runner:dev bun run runner:smoke   # an image that is already built
#   ANTHROPIC_API_KEY=... bun run runner:smoke             # adds the full --validate-server run (Claude)
#   DEEPSEEK_API_KEY=...  bun run runner:smoke             # the same run on DeepSeek when there is no Anthropic key
#
# It starts the image as a cloud workspace would (read-only root, uid 10001, a volume on /data, tmpfs on /tmp
# and /run/nexgile, ports on 127.0.0.1 only) in dev mode with a throwaway token, checks the container from the
# inside, talks to it over RPC, stops it, and makes the starts the runner must refuse. One PASS, FAIL or SKIP
# line per check; exit 1 on any FAIL. It never prints a token or a key.
#
# Optional environment:
#   RUNNER_IMAGE                image to test (default: build nexgile/cloud-runner:dev with build-image.sh)
#   RUNNER_EXPECT_REVISION      commit the revision label must name (default: HEAD when this script built it)
#   RUNNER_SMOKE_RPC_PORT, RUNNER_SMOKE_HEALTH_PORT   host ports (default 9100, 9101)
#   RUNNER_SMOKE_DOCKER_ARGS    more `docker run` arguments for the main container (for example a proxy and its CA)
#   RUNNER_SMOKE_USERNS         `require` (default) or `skip`: whether bubblewrap must start a user namespace
#
# On a host with AppArmor, load RUN-09's profile first: sudo infra/runner/security/load-apparmor.sh
set -uo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$root"

passes=0
failures=0
pass() { echo "PASS $*"; passes=$((passes + 1)); }
fail() { echo "FAIL $*"; failures=$((failures + 1)); }
skip() { echo "SKIP $*"; }
now_ms() { bun -e 'process.stdout.write(String(Date.now()))'; }
sha256() { if command -v sha256sum > /dev/null; then sha256sum "$1" | cut -d' ' -f1; else shasum -a 256 "$1" | cut -d' ' -f1; fi; }

# 1. The image.
expect_revision="${RUNNER_EXPECT_REVISION:-}"
if [ -n "${RUNNER_IMAGE:-}" ]; then
  image="$RUNNER_IMAGE"
  if ! docker image inspect "$image" > /dev/null 2>&1; then
    echo "FAIL image $image is not in the local image store (build it with bun run runner:image)"
    exit 1
  fi
else
  image="nexgile/cloud-runner:dev"
  if ! RUNNER_IMAGE="$image" bash infra/runner/build-image.sh; then
    echo "FAIL the image did not build"
    exit 1
  fi
  [ -n "$expect_revision" ] || expect_revision="$(git rev-parse HEAD 2>/dev/null || true)"
fi
image_platform="$(docker image inspect -f '{{.Os}}/{{.Architecture}}' "$image")"
echo "testing $image ($(docker image inspect -f '{{.Id}}' "$image" | cut -c1-19), $image_platform)"

# 2. A throwaway dev token (mode 0644 so uid 10001 can read it; a development token only), a volume and a folder.
run_id="nexgile-smoke-$$"
work="/tmp/nexgile-smoke-$$"
mkdir -p "$work"
chmod 0755 "$work"
token_file="$work/token"
openssl rand -hex 24 > "$token_file"
chmod 0644 "$token_file"
token="$(cat "$token_file")"
volume="$run_id-data"
rpc_port="${RUNNER_SMOKE_RPC_PORT:-9100}"
health_port="${RUNNER_SMOKE_HEALTH_PORT:-9101}"
# shellcheck disable=SC2206 # word splitting is the point: a list of docker run arguments
extra_args=(${RUNNER_SMOKE_DOCKER_ARGS:-})
key_names=(ANTHROPIC_API_KEY DEEPSEEK_API_KEY CRAFT_ANTHROPIC_API_KEY GITHUB_TOKEN)

containers=("$run_id" "$run_id-offline" "$run_id-userns" "$run_id-no-volume" "$run_id-root" "$run_id-dev-production")
cleanup() {
  for c in "${containers[@]}"; do docker rm -f "$c" > /dev/null 2>&1 || true; done
  docker volume rm -f "$volume" "$run_id-offline-data" > /dev/null 2>&1 || true
  if [ -d "$work/ws" ]; then
    docker run --rm --user 10001:10001 --entrypoint sh -v "$work/ws:/w" "$image" -c 'rm -rf /w/* /w/.[!.]* 2> /dev/null' > /dev/null 2>&1 || true
  fi
  rm -rf "$work"
}
trap cleanup EXIT

# Redacts the token and every key the environment holds from a stream (pure bash: no value on a command line).
redact() {
  local line name value
  while IFS= read -r line || [ -n "$line" ]; do
    line="${line//"$token"/[redacted]}"
    for name in "${key_names[@]}"; do
      value="${!name:-}"
      if [ -n "$value" ]; then line="${line//"$value"/[redacted]}"; fi
    done
    printf '%s\n' "$line"
  done
}

# The two mounts as the product makes them (docker-security.ts): programs built in /tmp run, which Docker's default for a
# tmpfs refuses.
common=(--read-only --tmpfs /tmp:rw,exec,nosuid,nodev,size=1g --tmpfs /run/nexgile:rw,noexec,nosuid,nodev,size=1m,uid=10001,gid=10001
  -v "$token_file:/run/nexgile-dev/token:ro"
  -e NEXGILE_RUNNER_MODE=dev -e NEXGILE_ENV=development -e NEXGILE_RUNNER_DEV_TOKEN_FILE=/run/nexgile-dev/token)
# RUN-16: the image sets NEXGILE_SANDBOX_REQUIRED=1, so the runner is ready only once bubblewrap works: RUN-09's seccomp
# profile and an unmasked /proc, as dockerRunArgs() gives them, and AppArmor's nexgile-runner where the host has
# AppArmor (Docker's default profile refuses bubblewrap's mounts: "Failed to make / slave: Permission denied"). Only
# root may read AppArmor's list of profiles, so the module's flag says whether it is on, and a container started
# with the profile says whether it is loaded.
common+=(--security-opt "seccomp=$root/infra/runner/security/seccomp-runner.json" --security-opt systempaths=unconfined)
if [ "$(cat /sys/module/apparmor/parameters/enabled 2> /dev/null)" = Y ]; then
  if ! docker run --rm --security-opt apparmor=nexgile-runner --entrypoint true "$image" > /dev/null 2>&1; then
    echo "FAIL AppArmor is on but the nexgile-runner profile is not loaded: sudo infra/runner/security/load-apparmor.sh"
    exit 1
  fi
  common+=(--security-opt apparmor=nexgile-runner)
  echo "AppArmor: nexgile-runner"
fi

model_key=""
model_provider=""
if [ -n "${ANTHROPIC_API_KEY:-}" ]; then model_key=ANTHROPIC_API_KEY; model_provider=anthropic
elif [ -n "${DEEPSEEK_API_KEY:-}" ]; then model_key=DEEPSEEK_API_KEY; model_provider=deepseek
fi
ws_mount=()
if [ -n "$model_key" ]; then
  # The CLI validation reads some files of its workspace itself, so the folder has the same path on both sides.
  # It is the runner's NEXGILE_WORKSPACE_ROOT: the runner makes its engine workspace there at start, since a
  # client cannot create one in the cloud (RUN-10), and the CLI uses it.
  mkdir -p "$work/ws"
  chmod 0777 "$work/ws"
  ws_mount=(-v "$work/ws:$work/ws" -e "NEXGILE_WORKSPACE_ROOT=$work/ws")
fi

docker volume create "$volume" > /dev/null
started_ms="$(now_ms)"
if ! docker run -d --name "$run_id" "${common[@]}" -v "$volume:/data" \
  -p "127.0.0.1:$rpc_port:9100" -p "127.0.0.1:$health_port:9101" \
  ${ws_mount[@]+"${ws_mount[@]}"} ${extra_args[@]+"${extra_args[@]}"} "$image" > /dev/null; then
  echo "FAIL the container did not start"
  exit 1
fi

# 3. /ready within 90 s.
ready=0
for _ in $(seq 1 180); do
  if curl -fsS --noproxy '*' --max-time 2 "http://127.0.0.1:$health_port/ready" > /dev/null 2>&1; then ready=1; break; fi
  if [ "$(docker inspect -f '{{.State.Running}}' "$run_id" 2> /dev/null)" != true ]; then break; fi
  sleep 0.5
done
ready_ms=$(( $(now_ms) - started_ms ))
if [ "$ready" = 1 ]; then
  pass "GET /ready answered 200 $((ready_ms / 1000)).$(( (ready_ms % 1000) / 100 )) s after docker run"
else
  fail "GET /ready did not answer 200 within 90 s; the container's log:"
  docker logs "$run_id" 2>&1 | tail -n 40 | redact
  exit 1
fi
# RUN-16: every command runs in bubblewrap, so the runner's probe found it
sandbox_line="$(docker logs "$run_id" 2>&1 | grep '"runner.sandbox"' || true)"
if [[ "$sandbox_line" == *'"backend":"bwrap"'* ]]; then
  pass "the runner's commands run in bubblewrap (runner.sandbox backend bwrap)"
else
  fail "the runner did not log runner.sandbox with backend bwrap"
fi

ex() { docker exec "$run_id" "$@"; }
exsh() { docker exec "$run_id" sh -c "$1"; }

# 4. Inside the container.
uid="$(ex id -u)"
if [ "$uid" = 10001 ]; then pass "runs as uid 10001"; else fail "runs as uid $uid, not 10001"; fi

written=""
for dir in / /app /usr /opt /etc /var /home; do
  if exsh "touch '$dir/.nexgile-smoke' 2> /dev/null"; then written="$written $dir"; exsh "rm -f '$dir/.nexgile-smoke'"; fi
done
if [ -z "$written" ]; then pass "cannot write under / /app /usr /opt /etc /var /home"; else fail "could write under:$written"; fi

writable_ok=1
for dir in /data /tmp /run/nexgile; do
  exsh "touch '$dir/.nexgile-smoke' && rm '$dir/.nexgile-smoke'" || writable_ok=0
done
if [ "$writable_ok" = 1 ]; then pass "can write /data /tmp /run/nexgile"; else fail "cannot write one of /data /tmp /run/nexgile"; fi

# Every read-write mount the runner's user can write to, outside the kernel's own (/proc, /sys, /dev).
writable_mounts="$(exsh "awk '\$4 ~ /(^|,)rw(,|\$)/ { print \$2 }' /proc/mounts | grep -Ev '^/(proc|sys|dev)(/|\$)' | while read -r m; do [ -w \"\$m\" ] && echo \"\$m\"; done" | grep -v "^$work/ws\$" | sort | tr '\n' ' ' | sed 's/ $//')"
if [ "$writable_mounts" = "/data /run/nexgile /tmp" ]; then pass "the only writable mounts are /data /run/nexgile /tmp"; else fail "writable mounts: $writable_mounts"; fi
if exsh "awk '\$2 == \"/\" { print \$4 }' /proc/mounts | grep -Eq '(^|,)ro(,|\$)'"; then pass "the root file system is mounted read-only"; else fail "the root file system is not read-only"; fi

tool_ok() { # name, command, expected text in the first line (optional)
  local out
  # the whole answer first: a program that is cut off after its first line ends with an error (rsync says a page)
  if ! out="$(exsh "$2" 2>&1)"; then fail "$1: $2 failed"; return; fi
  out="${out%%$'\n'*}"
  if [ -n "${3:-}" ] && [[ "$out" != *"$3"* ]]; then fail "$1: '$out' does not name $3"; return; fi
  pass "$1: $out"
}
tool_ok git "git --version"
tool_ok git-lfs "git lfs version"
tool_ok gh "gh --version" "2.106.0"

# RUN-03: the gh wrapper first on PATH, the Git credential helper, and an /etc/gitconfig that names no host.
gh_path="$(exsh 'command -v gh')"
if [ "$gh_path" = /opt/nexgile/bin/gh ]; then pass "gh on PATH is the wrapper /opt/nexgile/bin/gh (the real one: /usr/bin/gh)"; else fail "gh on PATH is $gh_path, not /opt/nexgile/bin/gh"; fi
helper_modes="$(exsh 'stat -c "%U %a" /opt/nexgile/bin/git-credential-nexgile /opt/nexgile/bin/git-sign-nexgile /opt/nexgile/bin/nexgile-sign-commit /opt/nexgile/bin/gh /etc/gitconfig' | tr '\n' ' ')"
if [ "$helper_modes" = "root 755 root 755 root 755 root 755 root 644 " ]; then pass "git-credential-nexgile, git-sign-nexgile, nexgile-sign-commit and gh are root 0755, /etc/gitconfig root 0644"; else fail "helper owners and modes: $helper_modes"; fi
if exsh "! grep -qi 'github\\.com' /etc/gitconfig" \
  && [ "$(exsh 'git config --system --get protocol.allow')" = never ] \
  && [ "$(exsh 'git config --system --get-all credential.helper | tail -n 1')" = /opt/nexgile/bin/git-credential-nexgile ]; then
  pass "/etc/gitconfig names no host, allows only https, and asks git-credential-nexgile"
else
  fail "/etc/gitconfig: $(exsh 'git config --system --list' | tr '\n' ' ')"
fi
# Dev mode has no platform, so no credential socket: the helper says so and stops Git from prompting.
helper_out="$(exsh "printf 'protocol=https\nhost=github.com\npath=acme/app.git\n\n' | /opt/nexgile/bin/git-credential-nexgile get 2>&1")"
if [[ "$helper_out" == *"quit=1"* && "$helper_out" == *"credential socket is not running"* ]]; then
  pass "without a credential socket git-credential-nexgile answers quit=1 with the reason"
else
  fail "git-credential-nexgile without a socket: $helper_out"
fi
# PRQ-7: a commit that has to be signed is not made when the runner does not answer; ssh-keygen checks signatures.
sign_out="$(exsh "cd /tmp && rm -rf sign && /usr/bin/git init -q sign && cd sign && /usr/bin/git -c gpg.format=ssh -c gpg.ssh.program=/opt/nexgile/bin/git-sign-nexgile -c 'user.signingKey=key::ssh-ed25519 AAAA nexgile:0193a000-0000-7000-8000-0000000000a1:/tmp/sign/none.sock' -c user.name=x -c user.email=x@acme.test commit -qS --allow-empty -m x 2>&1; /usr/bin/git rev-parse --verify -q HEAD || echo none; /opt/nexgile/bin/git-sign-nexgile -Y nothing 2>&1; rm -rf /tmp/sign")"
if [[ "$sign_out" == *"Commits are signed here, and the program that does it does not answer"* && "$sign_out" == *"none"* && "$sign_out" == *"Unsupported operation for -Y"* ]]; then
  pass "without the runner's socket git-sign-nexgile signs nothing, and Git makes no commit"
else
  fail "git-sign-nexgile without a socket: $sign_out"
fi
tool_ok ripgrep "rg --version"
# Pi's Find tool (its getToolPath takes fd or fdfind from PATH, and downloads fd where neither is)
tool_ok fd "fdfind --version"
tool_ok bubblewrap "bwrap --version"
tool_ok socat "socat -V | grep -m1 'socat version'"
tool_ok uv "uv --version" "uv 0.10.6"
tool_ok micromamba "micromamba --version" "2.10.0"
tool_ok tini "tini --version"
tool_ok vim "vim --version"
# CLI-4: a person's own computer reaches the workspace with SSH. No key of a machine is in the image: every workspace would have the same one.
tool_ok "the SSH server" "/usr/sbin/sshd -V" "OpenSSH"
tool_ok tmux "tmux -V"
tool_ok rsync "rsync --version"
if exsh '! ls /etc/ssh/ssh_host_* 2> /dev/null'; then pass "the image has no SSH key of a machine"; else fail "the image has an SSH key of a machine"; fi
# A download's name with letters outside ASCII, and Java sources, need a UTF-8 locale
tool_ok "UTF-8 locale" "locale charmap" "UTF-8"
tool_ok bun "bun --version" "1.4.4"
# What building a project needs: Python under its usual name, a C and a C++ compiler, npm (fetched by Bun at its first
# use), and the PATH a command's bash gets, whose file the runner's user must be able to read
tool_ok python3 "python3 --version" "Python 3.12"
tool_ok pip "pip --version" "(python 3.12)"
quiet_node="$(exsh 'HOME=/data/home NODE_USE_ENV_PROXY=1 BASH_ENV=/opt/nexgile/etc/commands.sh bash -c "node -p 40+2"' 2>&1)"
if [ "$quiet_node" = 42 ]; then pass "a command's Node.js starts without a warning"; else fail "a command's node -p 40+2 answered: $quiet_node"; fi
if [ "$(exsh 'cd /tmp && echo "int main(){return 0;}" > smoke.c && cp smoke.c smoke.cc && gcc -o smoke-c smoke.c && g++ -o smoke-cc smoke.cc && ./smoke-c && ./smoke-cc && echo built' 2>&1)" = built ]; then pass "gcc and g++ build a program that runs"; else fail "gcc or g++ could not build a program"; fi
if [ "$(exsh 'ldconfig -p | grep -c "libicuuc\.so\.[0-9]"' 2>&1)" -ge 1 ] 2> /dev/null; then pass "ICU is there for .NET programs"; else fail "no ICU library: every .NET program ends at its start"; fi
tool_ok npm "HOME=/tmp npm --version" "11."
build_path="$(exsh 'HOME=/data/home BASH_ENV=/opt/nexgile/etc/commands.sh bash -c "command -v gh; echo \"\$PATH\"" 2>&1' | tr '\n' ' ')"
if [[ "$build_path" == "/opt/nexgile/bin/gh "*":/data/home/.cargo/bin"* ]]; then pass "a command's bash has the workspace's helpers first and the home folder's tools last"; else fail "PATH of a command's bash: $build_path"; fi
# RUN-09: limit-run runs a command at nice 10, OOM score 1000 and the given process cap (a high one: the kernel counts the
# processes of uid 10001 in every container of this machine); the runner applies it
limited="$(exsh '/opt/nexgile/bin/limit-run --nproc=4000 sh -c "echo \$(nice) \$(cat /proc/self/oom_score_adj) \$(grep \"^Max processes\" /proc/self/limits | tr -s \" \" | cut -d \" \" -f 3,4)"' 2>&1)"
if [ "$limited" = "10 1000 4000 4000" ]; then pass "limit-run: nice 10, oom_score_adj 1000, 4000 processes"; else fail "limit-run gave '$limited', not '10 1000 4000 4000'"; fi
if docker logs "$run_id" 2>&1 | grep '"event":"runner.process_limits"' | grep -q '"applied":"limit-run"'; then pass "the runner puts limit-run in front of what it starts (runner.process_limits)"; else fail "runner.process_limits does not say applied limit-run"; fi

setuid="$(exsh 'find / -xdev -perm /6000 -type f 2> /dev/null')"
if [ -z "$setuid" ]; then pass "no setuid or setgid file (find / -xdev -perm /6000 -type f)"; else fail "setuid or setgid files: $(echo "$setuid" | tr '\n' ' ')"; fi

if exsh 'test ! -e /etc/nexgile/managed-settings.json'; then pass "no /etc/nexgile/managed-settings.json"; else fail "/etc/nexgile/managed-settings.json exists"; fi

# Files that could hold a secret. A .pem holding only certificates (a public CA bundle, such as certifi's) is no secret.
suspects="$(exsh "find /app /opt /usr/share/doc/nexgile \\( -name '.env*' -o -name '*.pem' -o -name 'id_rsa*' -o -name '*.key' \\) -type f 2> /dev/null | while read -r f; do case \"\$f\" in *.pem) if grep -q 'PRIVATE KEY' \"\$f\" || ! grep -q 'BEGIN CERTIFICATE' \"\$f\"; then echo \"\$f\"; fi ;; *) echo \"\$f\" ;; esac; done")"
bundles="$(exsh "find /app /opt -name '*.pem' -type f 2> /dev/null | wc -l" | tr -d ' ')"
if [ -z "$suspects" ]; then pass "no .env, private key, id_rsa or .key file in /app /opt /usr/share/doc/nexgile ($bundles certificate-only .pem bundles)"; else fail "files that may hold a secret: $(echo "$suspects" | tr '\n' ' ')"; fi
if exsh 'test ! -e /app/.git'; then pass "no /app/.git"; else fail "/app/.git exists"; fi

licences_ok=1
for f in LICENSE NOTICE TRADEMARK.md; do
  want="$(sha256 "$f")"
  for dir in /app /usr/share/doc/nexgile; do
    got="$(exsh "sha256sum '$dir/$f' 2> /dev/null | cut -d' ' -f1")"
    if [ "$got" != "$want" ]; then licences_ok=0; echo "  $dir/$f differs from the repository's $f"; fi
  done
done
if [ "$licences_ok" = 1 ]; then pass "LICENSE, NOTICE and TRADEMARK.md in /app and /usr/share/doc/nexgile equal the repository's"; else fail "licence files missing or different"; fi
# OPS-14: the third-party list names the Claude Agent SDK (its licence text with it) and ends with the Debian packages
if exsh "grep -qx 'Package: @anthropic-ai/claude-agent-sdk' /usr/share/doc/nexgile/THIRD_PARTY_LICENSES.txt && grep -q '^Debian packages: [1-9]' /usr/share/doc/nexgile/THIRD_PARTY_LICENSES.txt"; then
  pass "/usr/share/doc/nexgile/THIRD_PARTY_LICENSES.txt lists the Claude Agent SDK and the Debian packages"
else
  fail "/usr/share/doc/nexgile/THIRD_PARTY_LICENSES.txt is missing, or does not list the Claude Agent SDK and the Debian packages"
fi

if exsh 'test -s /app/apps/electron/dist/resources/artifact-kit/app/react.mjs'; then pass "artifact kit app module dist/resources/artifact-kit/app/react.mjs"; else fail "artifact kit app module missing"; fi

chromium="$(exsh 'cat /opt/ms-playwright/chromium-executable' 2> /dev/null)"
if [ -n "$chromium" ] && exsh "test -x '$chromium'"; then
  if dom="$(exsh "'$chromium' --headless --no-sandbox --disable-gpu --dump-dom about:blank 2> /dev/null")" && [[ "$dom" == *"<html"* ]]; then
    pass "Chromium (the executable Playwright 1.63.0 resolved: $chromium) renders about:blank headless"
  else
    fail "Chromium at $chromium did not render about:blank"
  fi
else
  fail "no Chromium executable recorded in /opt/ms-playwright/chromium-executable"
fi

playwright_test="$(exsh 'node "$NEXGILE_PLAYWRIGHT_DIR/node_modules/@playwright/test/cli.js" --version' 2>&1)"
if [ "$playwright_test" = "Version 1.63.0" ]; then pass "Playwright Test for recorded tests ($playwright_test)"; else fail "Playwright Test in \$NEXGILE_PLAYWRIGHT_DIR answered: $playwright_test"; fi
browsers="$(exsh 'HOME=/data/home BASH_ENV=/opt/nexgile/etc/commands.sh bash -c "echo \$PLAYWRIGHT_BROWSERS_PATH; ls \$PLAYWRIGHT_BROWSERS_PATH"' 2>&1 | tr '\n' ' ')"
if [[ "$browsers" == "/data/home/.cache/ms-playwright "*chromium-* ]]; then pass "a command's Playwright has a folder it can write, with the image's Chromium in it"; else fail "a command's Playwright browsers: $browsers"; fi
pythons="$(exsh 'HOME=/data/home BASH_ENV=/opt/nexgile/etc/commands.sh bash -c "echo \$UV_PYTHON_INSTALL_DIR; ls \$UV_PYTHON_INSTALL_DIR"' 2>&1 | tr '\n' ' ')"
if [[ "$pythons" == "/data/home/.local/share/uv/python "*cpython-3.12-* ]]; then pass "a command's uv has a folder it can write, with the image's Python in it"; else fail "a command's uv Pythons: $pythons"; fi

# RUN-15: the generic families resolve to Liberation (infra/runner/fonts/52-nexgile-generic.conf), not to WenQuanYi
# Zen Hei. fc-match reads a bare '-' as the start of a size, hence system\-ui.
# shellcheck disable=SC2016 # $f expands in the container's shell
fonts="$(exsh 'for f in sans-serif serif monospace "system\-ui"; do fc-match -f "%{family[0]}|" "$f"; done' 2> /dev/null)"
if [ "$fonts" = "Liberation Sans|Liberation Serif|Liberation Mono|Liberation Sans|" ]; then
  pass "sans-serif, serif, monospace and system-ui draw in Liberation Sans, Serif and Mono"
else
  fail "the generic families resolve to: $fonts"
fi

arch="$(exsh 'dpkg --print-architecture')"
case "$arch" in amd64) sdk=x64 ;; arm64) sdk=arm64 ;; *) sdk="$arch" ;; esac
tool_ok "Claude Code native binary" "/app/node_modules/@anthropic-ai/claude-agent-sdk-linux-$sdk/claude --version"
if exsh "cd /app/packages/server-core && bun -e \"const sharp = require('sharp'); await sharp({ create: { width: 2, height: 2, channels: 3, background: '#ffffff' } }).png().toBuffer()\"" > /dev/null 2>&1; then
  pass "sharp loads and encodes a PNG"
else
  fail "sharp does not load"
fi
# RUN-07: the terminal's PTY host under the image's Node.js, as the runner's user (the build ran it as root)
if [ "$(exsh 'command -v node')" = /usr/local/bin/node ] && pty_line="$(ex node /app/apps/cloud-runner/scripts/pty-check.mjs 2>&1)"; then
  pass "$pty_line"
else
  fail "the terminal's PTY host: ${pty_line:-node on PATH is $(exsh 'command -v node')}"
fi
# RUN-13: the editor's language servers: Node.js 24, typescript-language-server and TypeScript in the production
# install, and Pyright's language server on PATH
node_version="$(exsh 'node --version')"
if [[ "$node_version" == v24.* ]]; then pass "Node.js $node_version"; else fail "node --version is '$node_version', not v24"; fi
tool_ok typescript-language-server "node /app/node_modules/typescript-language-server/lib/cli.mjs --version"
tool_ok TypeScript "node -p \"'TypeScript ' + require('/app/node_modules/typescript/package.json').version\"" "TypeScript 5."
if [ "$(exsh 'command -v pyright-langserver')" = /usr/local/bin/pyright-langserver ]; then
  tool_ok "pyright-langserver on PATH" "node /app/node_modules/pyright/index.js --version" "pyright 1."
else
  fail "pyright-langserver is not on PATH at /usr/local/bin"
fi

workdir="$(docker inspect -f '{{.Config.WorkingDir}}' "$run_id")"
# The log is read into a variable first: `docker logs | grep -q` fails under pipefail when grep stops early.
runner_log="$(docker logs "$run_id" 2>&1)"
if [ "$workdir" = /app/apps/cloud-runner ] && grep -q '"workingFolder":"/app/apps/cloud-runner"' <<< "$runner_log"; then
  pass "working folder /app/apps/cloud-runner (image config and the runner.start log)"
else
  fail "working folder: image says $workdir; the start log: $(grep -m1 runner.start <<< "$runner_log" | redact)"
fi

if grep 'runner.uv_cache' <<< "$runner_log" | grep -q '"seeded":true'; then
  pass "the document tools' Python cache was copied to the volume on first start ($(grep 'runner.uv_cache' <<< "$runner_log" | grep -o '"ms":[0-9]*' | head -n 1))"
else
  fail "the uv cache was not seeded: $(grep 'runner.uv_cache' <<< "$runner_log" | redact)"
fi

labels_ok=1
for key in source revision version licenses title; do
  value="$(docker image inspect -f "{{ index .Config.Labels \"org.opencontainers.image.$key\" }}" "$image")"
  if [ -z "$value" ] || [ "$value" = "<no value>" ]; then labels_ok=0; echo "  label org.opencontainers.image.$key is missing"; fi
done
revision="$(docker image inspect -f '{{ index .Config.Labels "org.opencontainers.image.revision" }}' "$image")"
if [ -n "$expect_revision" ] && [ "$revision" != "$expect_revision" ]; then labels_ok=0; echo "  the revision label is $revision, not $expect_revision"; fi
if [ "$labels_ok" = 1 ]; then pass "the five OCI labels (revision $revision)"; else fail "OCI labels"; fi

history="$(docker history --no-trunc --format '{{.CreatedBy}}' "$image"; docker image inspect -f '{{json .Config.Env}} {{json .Config.Labels}}' "$image")"
leaks=""
[[ "$history" == *"$token"* ]] && leaks="$leaks the-dev-token"
for name in "${key_names[@]}"; do
  value="${!name:-}"
  if [ -n "$value" ] && [[ "$history" == *"$value"* ]]; then leaks="$leaks $name"; fi
done
if grep -Eq 'sk-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|BEGIN [A-Z ]*PRIVATE KEY|AKIA[0-9A-Z]{16}' <<< "$history"; then leaks="$leaks a-key-shaped-value"; fi
if docker image inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$image" | cut -d= -f1 | grep -Eiq 'TOKEN|KEY|SECRET|PASSWORD'; then leaks="$leaks a-secret-named-variable"; fi
if [ -z "$leaks" ]; then pass "no token or key value in docker history, the image's environment or its labels"; else fail "found in the image's history or config:$leaks"; fi

health=""
for _ in $(seq 1 30); do
  health="$(docker inspect -f '{{.State.Health.Status}}' "$run_id")"
  [ "$health" = healthy ] && break
  sleep 2
done
if [ "$health" = healthy ]; then pass "HEALTHCHECK reports healthy"; else fail "HEALTHCHECK reports $health"; fi

# bubblewrap without setuid: it must start a user namespace (RUN-09 depends on it), with the same --proc /proc
# the engine's sandbox probe uses (packages/shared/src/sandbox/backends.ts). Docker's default seccomp and
# AppArmor profiles forbid creating namespaces, and its masked /proc paths forbid mounting a new /proc in one,
# so this container runs without the three; RUN-09 writes the real profile (README, "Sandbox").
userns_out="$(docker run --rm --name "$run_id-userns" --read-only --tmpfs /tmp \
  --security-opt seccomp=unconfined --security-opt apparmor=unconfined --security-opt systempaths=unconfined \
  --entrypoint bwrap "$image" --unshare-all --ro-bind / / --proc /proc --dev /dev --tmpfs /tmp --die-with-parent -- sh -c 'id -u; echo sandboxed' 2>&1)"
if [[ "$userns_out" == *sandboxed* ]]; then
  pass "bubblewrap starts an unprivileged user namespace as uid 10001 (no setuid bit)"
elif [ "${RUNNER_SMOKE_USERNS:-require}" = skip ]; then
  skip "bubblewrap could not start a user namespace on this host ($userns_out); RUNNER_SMOKE_USERNS=skip"
else
  fail "bubblewrap could not start a user namespace: $userns_out (on Ubuntu 23.10 and later see kernel.apparmor_restrict_unprivileged_userns; RUNNER_SMOKE_USERNS=skip skips this)"
fi

# The document tools with no network at all: their Python packages come from the image.
docker volume create "$run_id-offline-data" > /dev/null
docker run -d --name "$run_id-offline" --network none "${common[@]}" -v "$run_id-offline-data:/data" "$image" > /dev/null
offline_ready=0
for _ in $(seq 1 120); do
  if docker exec "$run_id-offline" curl -fsS --max-time 2 http://127.0.0.1:9101/ready > /dev/null 2>&1; then offline_ready=1; break; fi
  sleep 0.5
done
if [ "$offline_ready" = 1 ]; then
  if docker exec "$run_id-offline" sh -c 'curl -fsS --max-time 5 https://pypi.org/simple/ > /dev/null 2>&1'; then
    fail "the --network none container reached pypi.org"
  fi
  for tool in pdf-tool docx-tool xlsx-tool; do
    if docker exec "$run_id-offline" sh -c "$tool --help > /dev/null 2>&1"; then pass "$tool --help with --network none"; else fail "$tool --help with --network none: $(docker exec "$run_id-offline" sh -c "$tool --help 2>&1 | tail -n 2" | tr '\n' ' ')"; fi
  done
else
  fail "the --network none container did not become ready: $(docker logs "$run_id-offline" 2>&1 | tail -n 5 | redact | tr '\n' ' ')"
fi
docker rm -f "$run_id-offline" > /dev/null 2>&1

# 5. Over RPC: the engine's own client, then the full CLI validation when a model key is set.
if bun infra/runner/smoke-no-key.ts --url "ws://127.0.0.1:$rpc_port" --token-file "$token_file" | redact | sed 's/^/  /'; then
  pass "RPC checks without a model key (infra/runner/smoke-no-key.ts)"
else
  fail "RPC checks without a model key (infra/runner/smoke-no-key.ts)"
fi
if [ -n "$model_key" ]; then
  provider_args=()
  [ "$model_provider" = deepseek ] && provider_args=(--provider deepseek)
  echo "  running apps/test-client --validate-server against the container ($model_provider, key from $model_key)"
  # The token goes in the environment, not on a command line that `ps` shows. umask 000: the CLI writes some
  # workspace files itself (automations.json, for one) and the runner, uid 10001, must be able to rewrite them.
  if (umask 000; NEXGILE_SERVER_TOKEN="$token" exec bun run apps/test-client/src/index.ts --validate-server --no-spinner --timeout 180000 --url "ws://127.0.0.1:$rpc_port" \
    ${provider_args[@]+"${provider_args[@]}"}) 2>&1 | redact | sed 's/^/  /'; then
    pass "apps/test-client --validate-server against the container ($model_provider)"
  else
    fail "apps/test-client --validate-server against the container ($model_provider)"
  fi
else
  skip "apps/test-client --validate-server: neither ANTHROPIC_API_KEY nor DEEPSEEK_API_KEY is set"
fi

# 6. docker stop (SIGTERM): exit code 0 within 30 s.
stop_start="$(now_ms)"
docker stop -t 30 "$run_id" > /dev/null
stop_ms=$(( $(now_ms) - stop_start ))
code="$(docker inspect -f '{{.State.ExitCode}}' "$run_id")"
stop_log="$(docker logs "$run_id" 2>&1)"
if [ "$code" = 0 ] && [ "$stop_ms" -lt 30000 ] && grep -q 'Shutting down (SIGTERM)' <<< "$stop_log"; then
  pass "docker stop: exit code 0 after $((stop_ms / 1000)).$(( (stop_ms % 1000) / 100 )) s, the log says Shutting down (SIGTERM)..."
else
  fail "docker stop: exit code $code after $stop_ms ms"
  docker logs "$run_id" 2>&1 | tail -n 15 | redact
fi
docker rm -f "$run_id" > /dev/null 2>&1
docker volume rm -f "$volume" > /dev/null 2>&1

# 7. Starts the runner must refuse, each exiting by itself with code 78 and the line that says why.
refused() { # name, expected text, docker run arguments...
  local name="$1" expect="$2" container="$run_id-$1" start code elapsed logs
  shift 2
  start="$(now_ms)"
  if ! docker run -d --name "$container" "$@" "$image" > /dev/null 2>&1; then fail "$name: the container did not start"; return; fi
  for _ in $(seq 1 60); do
    [ "$(docker inspect -f '{{.State.Running}}' "$container")" = false ] && break
    sleep 0.5
  done
  elapsed=$(( $(now_ms) - start ))
  if [ "$(docker inspect -f '{{.State.Running}}' "$container")" != false ]; then fail "$name: still running after 30 s"; docker rm -f "$container" > /dev/null 2>&1; return; fi
  code="$(docker inspect -f '{{.State.ExitCode}}' "$container")"
  logs="$(docker logs "$container" 2>&1 | redact)"
  if [ "$code" = 78 ] && [[ "$logs" == *"$expect"* ]]; then
    REFUSED_MS=$elapsed
    pass "$name: exit code 78 after $((elapsed / 1000)).$(( (elapsed % 1000) / 100 )) s, \"$(grep -F -m1 "$expect" <<< "$logs" | sed 's/^ *//')\""
  else
    fail "$name: exit code $code, log: $(tail -n 3 <<< "$logs" | tr '\n' ' ')"
  fi
}

refused no-volume "NEXGILE_CONFIG_DIR" --read-only -v "$token_file:/run/nexgile-dev/token:ro" \
  -e NEXGILE_RUNNER_MODE=dev -e NEXGILE_ENV=development -e NEXGILE_RUNNER_DEV_TOKEN_FILE=/run/nexgile-dev/token
if [ "${REFUSED_MS:-99999}" -gt 5000 ]; then fail "no-volume: took more than 5 s to exit"; fi
# Docker itself adds the token's bind-mount target (and so changes /run); anything else was written by the runner.
changes="$(docker diff "$run_id-no-volume" 2> /dev/null | grep -v -x -e 'C /run' -e 'A /run/nexgile-dev' -e 'A /run/nexgile-dev/token' || true)"
if [ -z "$changes" ]; then pass "no-volume: wrote nothing (docker diff is empty)"; else fail "no-volume: wrote $(echo "$changes" | tr '\n' ' ')"; fi
docker rm -f "$run_id-no-volume" > /dev/null 2>&1

refused root "the runner must not run as root" --read-only --user 0 --tmpfs /tmp --tmpfs /run/nexgile \
  -e NEXGILE_RUNNER_MODE=platform -e NEXGILE_ENV=development \
  -e NEXGILE_WORKSPACE_ID=00000000-0000-4000-8000-000000000001 -e NEXGILE_RUNNER_ID=00000000-0000-4000-8000-000000000002 \
  -e NEXGILE_PLATFORM_URL=http://127.0.0.1:9 -e NEXGILE_RUNNER_TOKEN_ISSUER=http://127.0.0.1:9
docker rm -f "$run_id-root" > /dev/null 2>&1

refused dev-production "NEXGILE_RUNNER_MODE=dev is refused when NEXGILE_ENV is production" --read-only --tmpfs /tmp \
  -v "$token_file:/run/nexgile-dev/token:ro" -e NEXGILE_RUNNER_MODE=dev -e NEXGILE_ENV=production -e NEXGILE_RUNNER_DEV_TOKEN_FILE=/run/nexgile-dev/token
docker rm -f "$run_id-dev-production" > /dev/null 2>&1

# Uncompressed: the layers' sum, as check-image-size.ts measures it (the containerd store's image size also
# counts the compressed blobs; --platform for an image of another platform, where Docker 28 and later have it).
size="$({ docker history --platform "$image_platform" --human=false --format '{{.Size}}' "$image" 2> /dev/null ||
  docker history --human=false --format '{{.Size}}' "$image"; } | awk '{ s += $1 } END { printf "%d", s }')"
echo "image size: $size bytes uncompressed ($(( size / 1000000 )) MB), /ready after ${ready_ms} ms"
echo "smoke test: $passes passed, $failures failed"
[ "$failures" = 0 ]

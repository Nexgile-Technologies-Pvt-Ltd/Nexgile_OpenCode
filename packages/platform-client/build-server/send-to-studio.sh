#!/bin/sh
# Sends a package to Studio, waits for the report of its tests, and asks for its release (docs/agents/build-server.md).
# It needs curl 7.71 or later, jq and tar. Call it in the folder of your repository:
#
#   send-to-studio.sh <folder with agent-package.yaml> <number of the build> [what is new]
#
# STUDIO_URL      https://<your Studio>/api/v1/orgs/<id of the organisation>/studio
# STUDIO_TOKEN    a token with studio:read, studio:write and studio:release
# STUDIO_PROJECT  the id of the project. Empty: a project is made, and its id is said
# STUDIO_UNTIL    check: only look for mistakes, and keep nothing. tests: stop after the report. release (when it is empty): ask for the release too
# STUDIO_BASE     the version from which the package was made, or newest. Needed after somebody changed the project in Studio
# STUDIO_RUNTIME  the name of the Runtime that runs the tests, and
# STUDIO_AREA     its area: needed when there is a choice
# STUDIO_MINUTES  how long to wait for the report (30)
#
# It ends with 0 when all went well, 1 when Studio said no (a mistake, tests that failed, something that is missing for the release), 2 when it
# was called in a wrong way, and 3 when Studio could not be reached. Calling it again with the same number does nothing twice.
set -eu

fail() { printf '%s\n' "$2" >&2; exit "$1"; }

[ $# -ge 2 ] || fail 2 "Call it with the folder of the package and the number of the build: send-to-studio.sh agents/refunds 4711"
folder=$1 build=$2 until=${STUDIO_UNTIL:-release} project=${STUDIO_PROJECT:-}
for name in curl jq tar; do command -v "$name" > /dev/null || fail 2 "The program $name is missing here."; done
[ -n "${STUDIO_URL:-}" ] || fail 2 "STUDIO_URL is empty."
[ -n "${STUDIO_TOKEN:-}" ] || fail 2 "STUDIO_TOKEN is empty. A build of a fork does not get the secrets of the repository."
[ -f "$folder/agent-package.yaml" ] || fail 2 "There is no agent-package.yaml in $folder."
case $until in check | tests | release) ;; *) fail 2 "STUDIO_UNTIL is check, tests or release, and not $until." ;; esac

umask 077
here=$(mktemp -d)
trap 'rm -rf "$here"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
# not in the command line, which everybody on the machine can read
printf 'Authorization: Bearer %s\n' "$STUDIO_TOKEN" > "$here/token"
# the first line of what is new, as the title of a commit
message=$(jq -rn --arg text "${3:-Build $build}" '$text | split("\n")[0] | gsub("[[:cntrl:]]"; " ") | .[0:200]')

# ask <method> <path> [arguments of curl]: the answer stands in $here/answer, and its number in $status. A line that broke is no reason to
# stop: the same request goes out again, and its key says that it is the same.
ask() {
  method=$1 path=$2
  shift 2
  status=$(curl --silent --show-error --retry 5 --retry-all-errors --max-time 120 --request "$method" --header "@$here/token" \
    --output "$here/answer" --write-out '%{http_code}' "$@" "$STUDIO_URL$path") || fail 3 "Studio cannot be reached."
}
of() { jq -r "$1" "$here/answer"; }
send_json() { ask POST "$1" --header 'Content-Type: application/json' --header "Idempotency-Key: $2" --data-binary "$3"; }

# Says what Studio answered, with each mistake as file:line, and ends.
refuse() {
  echo "$1" >&2
  jq -r --arg folder "${folder%/}" '
    (.error.message // "Studio gave no reason."),
    (.error.details | objects | (.mistakes // [])[] | "\($folder)/\(.file)\(if .line then ":\(.line)" else "" end): \(.message) \(.fix)"),
    (.error.details | objects | (.needs // [])[] | select(.ok | not) | "missing: \(.message)")
  ' "$here/answer" >&2 2> /dev/null || echo "The answer was $status, and it is no answer of Studio. Is STUDIO_URL right?" >&2
  exit 1
}

if [ -z "$project" ]; then
  [ "$until" != check ] || fail 2 "STUDIO_PROJECT is empty."
  send_json /projects "$build-project" "$(jq -n --arg title "$(basename "$(cd "$folder" && pwd)")" '{ title: $title }')"
  [ "$status" = 201 ] || refuse "The project was not made."
  project=$(of .id)
  echo "project: $project"
fi

tar -czf "$here/package.tar.gz" -C "$folder" .

if [ "$until" = check ]; then
  ask POST "/projects/$project/package/check" --form "package=@$here/package.tar.gz"
  [ "$status" = 200 ] || refuse "The package was refused."
  of '"no mistakes in \(.files) files, \(.check.warnings) warnings", (.check.findings[] | "\(.file): \(.message)")'
  exit 0
fi

# send <key>: sends the package. The same package twice makes one version.
send() {
  set -- --header "Idempotency-Key: $1" --form "package=@$here/package.tar.gz" --form-string "message=$message"
  [ -z "${STUDIO_BASE:-}" ] || set -- "$@" --form-string "base=$STUDIO_BASE"
  [ -z "${STUDIO_RUNTIME:-}" ] || set -- "$@" --form-string "runtime=$STUDIO_RUNTIME"
  [ -z "${STUDIO_AREA:-}" ] || set -- "$@" --form-string "area=$STUDIO_AREA"
  ask POST "/projects/$project/package" "$@"
  [ "$status" = 201 ] || refuse "The package was refused."
}

# wait_for <run>: until it is over. The last answer stays in $here/answer.
end=$(($(date +%s) + ${STUDIO_MINUTES:-30} * 60))
wait_for() {
  while :; do
    ask GET "/projects/$project/test-runs/$1?wait=45"
    [ "$status" = 200 ] || refuse "The tests cannot be followed."
    [ "$(of .isOver)" = false ] || return 0
    [ "$(date +%s)" -lt "$end" ] || fail 1 "The tests are not over after ${STUDIO_MINUTES:-30} minutes. They go on, and Studio keeps their report."
  done
}

send "$build"
version=$(of .version)
echo "version: $version"
of '"checked: \(.check.warnings) warnings", (.check.findings[] | "  \(.file): \(.message)"), (.map | select(.notApproved > 0) | "\(.notApproved) entries of the business map wait for a person in Studio")'

# a project has one run of its tests at a time
turn=1
while [ "$(of .tests.why)" = others_run ]; do
  echo "waiting for the tests of another version"
  wait_for "$(of .tests.run.id)"
  send "$build-$turn"
  turn=$((turn + 1))
done
[ "$(of .tests.state)" = started ] || fail 1 "No tests began: $(of .tests.message)"
run=$(of .tests.run.id)
echo "tests: $run"
wait_for "$run"
[ "$(of .run.state)" = done ] || fail 1 "The tests ended without a report: $(of '.run.message // .run.state')"
# why a test failed may quote an answer of the model: it stays on one line that begins with our word, and gives the build server no command ("::", "##")
of '"report: \(.report.result)", (.report.reasons[]? | "  \(.message)"), (.report.notPassed[]? | "  \(.title // .id): \(.passed) of \(.runs) runs passed", (.why // empty | "    why: \(gsub("[[:cntrl:]]+"; " ") | gsub("##+"; "#") | .[0:500])"))'
[ "$(of '.report.result != "failed" and (.report.reasons | length) == 0')" = true ] || fail 1 "The tests do not allow a release."
[ "$until" = release ] || exit 0

send_json "/projects/$project/releases" "$build-release" "$(jq -n --argjson version "$version" --arg words "$message" '{ version: $version, words: $words }')"
[ "$status" = 201 ] || refuse "The release cannot be asked for."
echo "release: $(of .id)"
echo "Somebody approves and signs it in Studio now."

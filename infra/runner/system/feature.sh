#!/bin/bash
# Fetches a feature of the open format of Dev Containers (https://containers.dev/implementors/features/, read on
# 31 December 2026) for the build of an environment (MCH-5, #2330; docs/cloud/environments.md, "Features"):
#
#   feature <address> <folder> [<from>]
#
# <address>  <registry>/<name>[:<version>][@sha256:<digest>], https://…/<file>.tgz, or ./ for a folder of the repository
# <folder>   a new folder for its files
# <from>     with ./: where it is
#
# It prints one line of JSON: {"digest": "sha256:…", "feature": <its devcontainer-feature.json>}. What goes wrong is
# said on standard error. It runs as every command does, with the network that the workspace has; nothing of the feature runs.
# A registry that wants a sign-in gets it from DOCKER_AUTH_CONFIG, as Docker does. system.sh installs what is fetched here.
set -uo pipefail
address=${1:?} folder=${2:?}
most=52428800
work=$(mktemp -d) || exit 1
trap 'rm -rf "${work:?}"' EXIT
export LC_ALL=C.UTF-8

fail() { printf '%s\n' "$address: $1" >&2; exit "${2:-1}"; }
say_host() { case "$1" in ghcr.io | *.githubusercontent.com) echo ' ("GitHub Container Registry")' ;; esac; }

# request <url> [an Authorization]: into $work/body and $work/heads, its number into $status. Follows to other hosts, which
# get no authorization (curl)
request() {
  local answer connect to
  answer=$(curl -sSL --proto =https --proto-redir =https --connect-timeout 20 -m 300 --retry 2 --max-filesize "$most" -o "$work/body" -D "$work/heads" \
    -w '%{http_code} %{http_connect} %{url_effective}' -H 'Accept: application/vnd.oci.image.manifest.v1+json, application/octet-stream;q=0.9, */*;q=0.1' \
    ${2:+-H @<(printf 'Authorization: %s\n' "$2")} -- "$1" 2> "$work/problem")
  read -r status connect to <<< "$answer"
  if [ "$connect" = 403 ]; then
    to=${to#https://}
    to=${to%%/*}
    fail "this workspace does not reach $to. Whoever may change it opens it under Settings, Network access$(say_host "$to")."
  fi
  # 3: another try later may help
  [ "$status" != 000 ] || fail "$(tail -n 1 "$work/problem")" 3
  [[ $status != 5?? && $status != 429 ]] || fail "the address answered $status." 3
}

digest() { echo "sha256:$(sha256sum < "$1" | cut -d' ' -f1)"; }

from_registry() {
  local registry=${address%%/*} name=${address#*/} version=latest wanted='' asks auth='' sign word manifest layer
  case "$name" in *@sha256:*) wanted=${name##*@} name=${name%@*} ;; esac
  case "$name" in *:*) version=${name##*:} name=${name%:*} ;; esac
  name=${name,,}
  request "https://$registry/v2/$name/manifests/${wanted:-$version}"
  if [ "$status" = 401 ]; then
    asks=$(tr -d '\r' < "$work/heads" | sed -n 's/^www-authenticate: *//Ip' | tail -n 1)
    sign=$(jq -r --arg registry "$registry" '.auths[$registry].auth // empty' <<< "${DOCKER_AUTH_CONFIG:-{\}}" 2> /dev/null)
    word() { sed -nE "s/.*[ ,]$1=\"([^\"]*)\".*/\\1/Ip" <<< "$asks"; }
    case "${asks,,}" in
      bearer*)
        request "$(word realm)?service=$(jq -rn --arg v "$(word service)" '$v | @uri')&scope=repository:$name:pull" ${sign:+"Basic $sign"}
        auth=$(jq -r '.token // .access_token // empty' "$work/body" 2> /dev/null)
        [ -z "$auth" ] || auth="Bearer $auth"
        ;;
      basic*) [ -z "$sign" ] || auth="Basic $sign" ;;
    esac
    [ -n "$auth" ] || fail 'its registry wants a sign-in, or there is no such feature. A sign-in is given as the secret DOCKER_AUTH_CONFIG, marked "also for builds" and named under "secrets" in .nexgile/environment.yaml.'
    request "https://$registry/v2/$name/manifests/${wanted:-$version}" "$auth"
  fi
  case "$status" in
    200) ;;
    401 | 403) fail 'its registry refused the sign-in, or there is no such feature.' ;;
    404) fail "there is no version \"${wanted:-$version}\" of it, or no such feature." ;;
    *) fail "its registry answered $status." ;;
  esac
  manifest=$(digest "$work/body")
  [ -z "$wanted" ] || [ "$manifest" = "$wanted" ] || fail 'its registry sent something else than what the digest names.'
  layer=$(jq -r '[.layers[]? | select(.mediaType | startswith("application/vnd.devcontainers.layer"))][0].digest // empty' "$work/body" 2> /dev/null)
  [[ $layer =~ ^sha256:[0-9a-f]{64}$ ]] || fail 'this is not a feature of Dev Containers.'
  request "https://$registry/v2/$name/blobs/$layer" "$auth"
  [ "$status" = 200 ] || fail "its files could not be fetched: the registry answered $status."
  [ "$(digest "$work/body")" = "$layer" ] || fail 'its files are not what the registry says they are.'
  digest=$manifest
}

rm -rf "${folder:?}"
mkdir -p "$folder" || exit 1
case "$address" in
  ./*)
    [ -d "${3:-}" ] || fail 'the repository has no such folder.'
    cp -r -- "$3/." "$folder/" || exit 1
    digest=$(printf '%s' "$3" | sha256sum | cut -d' ' -f1) digest=sha256:$digest
    ;;
  https://*)
    request "$address"
    [ "$status" = 200 ] || fail "the address answered $status."
    digest=$(digest "$work/body")
    ;;
  */*) from_registry ;;
  *) fail 'this is not the address of a feature.' ;;
esac
[[ $address = ./* ]] || tar --no-same-owner -xf "$work/body" -C "$folder" 2> "$work/problem" || fail 'its files could not be unpacked.'
[ -f "$folder/install.sh" ] || fail 'it has no install.sh.'
jq -c --arg digest "$digest" '{digest: $digest, feature: .}' "$folder/devcontainer-feature.json" 2> /dev/null || fail 'its devcontainer-feature.json cannot be read.'

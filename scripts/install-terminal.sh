#!/bin/sh
#
# Installs nexgile, the program for the terminal (macOS, Linux; docs/terminal/README.md).
#
#   curl -fsSL https://code.nexgile.com/install-terminal.sh | sh                 # the newest version
#   curl -fsSL https://code.nexgile.com/install-terminal.sh | sh -s -- 0.16.0    # this version
#
# NEXGILE_VERSION=<version>      also names a version
# NEXGILE_INSTALL_DIR=<folder>   where the versions lie (~/.local/share/nexgile)
# NEXGILE_BIN_DIR=<folder>       where the command `nexgile` goes (~/.local/bin)
# NEXGILE_NO_PATH=1              makes no command there, and says nothing about the PATH
# NEXGILE_RELEASES_URL=<address> takes them from somewhere else than https://code.nexgile.com/releases
# NEXGILE_SHA256=<checksum>      the checksum of the file, from whoever calls this, in place of the published list
#
# It needs no rights of an administrator, changes no file of your shell, and checks what it fetched before it unpacks it. The program itself does
# the last step (apps/terminal/src/update/place.ts), as with `nexgile update`.

set -eu

say() { printf '%s\n' "$*" >&2; }
fail() { say "$*"; exit 1; }
has() { command -v "$1" >/dev/null 2>&1; }

# get <address> <file> [shown]
get() {
    if has curl; then
        if [ "${3:-}" = shown ] && [ -t 2 ]; then curl -fL --progress-bar -o "$2" "$1"; else curl -fsSL -o "$2" "$1"; fi
    else
        wget -q -O "$2" "$1"
    fi
}

sha256() {
    if has sha256sum; then sha256sum "$1" | cut -d' ' -f1
    elif has shasum; then shasum -a 256 "$1" | cut -d' ' -f1
    else openssl dgst -sha256 "$1" | sed 's/^.* //'
    fi
}

# In a function, so that nothing runs when only a part of this file arrived
main() {
    wanted="${1:-${NEXGILE_VERSION:-latest}}"
    wanted="${wanted#v}"
    releases="${NEXGILE_RELEASES_URL:-https://code.nexgile.com/releases}"
    releases="${releases%/}"
    [ -n "${HOME:-}" ] || [ -n "${NEXGILE_INSTALL_DIR:-}" ] || fail 'There is no home folder here: name a folder with NEXGILE_INSTALL_DIR, and one with NEXGILE_BIN_DIR.'
    root="${NEXGILE_INSTALL_DIR:-${XDG_DATA_HOME:-${HOME:-}/.local/share}/nexgile}"
    bin="${NEXGILE_BIN_DIR:-${HOME:-$root}/.local/bin}"

    case "$(uname -m)" in
        x86_64 | amd64) arch=x64 ;;
        arm64 | aarch64) arch=arm64 ;;
        *) fail "nexgile runs on 64-bit processors, x64 and arm64. This one is $(uname -m)." ;;
    esac
    case "$(uname -s)" in
        Linux)
            platform=linux
            for one in /lib/ld-musl-*; do
                [ -e "$one" ] && [ ! -e /lib64/ld-linux-x86-64.so.2 ] && [ ! -e /lib/ld-linux-aarch64.so.1 ] && fail 'This Linux uses musl (Alpine and others). nexgile needs glibc: use an image with Debian, Ubuntu or Fedora.'
            done
            ;;
        Darwin)
            platform=darwin
            # A shell that runs translated on Apple silicon says x86_64
            [ "$(sysctl -n sysctl.proc_translated 2>/dev/null || echo 0)" = 1 ] && arch=arm64
            ;;
        *) fail "This script is for macOS and Linux. On Windows, in PowerShell: irm https://code.nexgile.com/install-terminal.ps1 | iex" ;;
    esac
    has curl || has wget || fail 'curl or wget is needed to fetch the program.'
    has tar || fail 'tar is needed to unpack the program.'
    has gzip || fail 'gzip is needed to unpack the program.'
    has sha256sum || has shasum || has openssl || fail 'sha256sum, shasum or openssl is needed to check the program.'
    file="nexgile-$platform-$arch.tar.gz"

    mkdir -p "$root/versions" 2>/dev/null || fail "$root cannot be written. Name another folder with NEXGILE_INSTALL_DIR."
    fresh="$root/versions/.new-$$"
    trap 'rm -rf "$fresh"' EXIT
    trap 'exit 130' INT
    trap 'exit 143' TERM HUP
    rm -rf "$fresh"
    mkdir "$fresh"

    # The folder `latest` can change while it is read, the one of a version never does
    get "$releases/$wanted/manifest.json" "$fresh/manifest.json" 2>/dev/null || {
        if [ "$wanted" = latest ]; then fail "$releases gave no newest version. Is there a connection, and is one published yet?"; fi
        fail "There is no version $wanted at $releases."
    }
    version="$(sed -n 's/^.*"version"[[:space:]]*:[[:space:]]*"\([0-9][0-9A-Za-z.-]*\)".*$/\1/p' "$fresh/manifest.json" | head -n 1)"
    [ -n "$version" ] || fail "$releases gave a list that this script cannot read."
    expected="${NEXGILE_SHA256:-}"
    if [ -z "$expected" ]; then
        get "$releases/$version/SHA256SUMS" "$fresh/SHA256SUMS" || fail "The checksums of version $version could not be fetched."
        expected="$(sed -n "s/^\([0-9a-f]\{64\}\) [ *]$file\$/\1/p" "$fresh/SHA256SUMS" | head -n 1)"
    fi
    [ -n "$expected" ] || fail "Version $version has no program for the terminal on $platform-$arch."

    say "Fetching nexgile $version for $platform-$arch"
    get "$releases/$version/$file" "$fresh/$file" shown || fail 'The program could not be fetched. Nothing was installed; try it again.'
    actual="$(sha256 "$fresh/$file")"
    [ "$actual" = "$expected" ] || fail "The file that came does not have the checksum that it should have. Nothing was installed.
  expected $expected
  got      $actual"

    say 'Unpacking'
    tar -xzf "$fresh/$file" -C "$fresh" || fail 'The program could not be unpacked. Is there room on the disk? It needs 1.5 GB.'
    started="$("$fresh/nexgile/bin/nexgile" --version 2>&1)" || fail "The program does not start on this computer: $started"
    [ "$started" = "$version" ] || fail "The program says that it is version $started, and not $version. Nothing was installed."

    if [ -e "$root/versions/$version" ]; then mv "$root/versions/$version" "$fresh/before"; fi
    mv "$fresh/nexgile" "$root/versions/$version"
    if [ "${NEXGILE_NO_PATH:-}" = 1 ]; then "$root/versions/$version/bin/nexgile" __install
    else "$root/versions/$version/bin/nexgile" __install "$bin"; fi
}

main "$@"

#!/usr/bin/env bash
# One cell of .github/workflows/linux-packages.yml (DSK-03): in this distribution's
# container, install one Nexgile Code package with the distribution's own package
# manager, check the version it reports, run the installed-package e2e test (which
# also updates the app to build B through the same package manager), uninstall, and
# check what is left. Writes a Markdown summary.
#
#   bash scripts/ci/linux-package-cell.sh <deb|rpm|pacman> <folder of build A> <folder of build B>
#
# Each folder holds Nexgile-Code-<arch>.<format> and a VERSION file; B also holds its
# latest-linux*.yml, and SHA256SUMS and SHA256SUMS.sig (DSK-15: signed with the run's
# throwaway update key, which build A trusts unless it is the Release run's build). A
# folder may hold signing-key.asc, the public key of the key that signed the .rpm: it is
# imported and `rpm -K` must pass.
#
# Runs as root, with the repository (and its node_modules, installed on the same
# architecture) as the current folder, `bun` on PATH and Node 22 in /opt/node/bin
# (the workflow mounts both from the runner).
#   CELL_E2E=auto|yes|no   auto (default): run the e2e test unless this
#                          distribution has no Xvfb package, and say so
#   CELL_SUMMARY           where to write the summary (default ./cell-summary.md)
#   CELL_START_REPORT      where the e2e test writes packaged-start.json, the installed
#                          app's cold start time (DSK-10; default: not written)
#   CELL_UPDATE_EXPECT     empty (default): A updates itself to B; refused-signature: A
#                          is the Release run's build, which holds only the release's
#                          update keys, so it must refuse B (signed with a throwaway key)
#                          and stay A; refused-hash: B's package was changed after its
#                          SHA256SUMS was signed (and its feed with it), so A must refuse
#                          it and stay A; refused-copied-list: the folder serves another
#                          release's package with that release's own signed SHA256SUMS as
#                          B, so A must refuse it and stay A (DSK-15; the job update-refusals
#                          makes both folders with scripts/ci/update-variants.ts)
#
# docs/release.md "Linux packages" shows how to run one cell locally with Docker.
set -euo pipefail

format="${1:?format: deb, rpm or pacman}"
dir_a="${2:?folder of build A}"
dir_b="${3:?folder of build B}"
summary="${CELL_SUMMARY:-cell-summary.md}"
want_e2e="${CELL_E2E:-auto}"
update_expect="${CELL_UPDATE_EXPECT:-}"
case "$update_expect" in ''|refused-signature|refused-hash|refused-copied-list) ;; *) echo "Unknown CELL_UPDATE_EXPECT $update_expect" >&2; exit 2 ;; esac
export PATH="/opt/node/bin:$PATH"

arch_name() { case "$(uname -m)" in x86_64) echo x64 ;; aarch64) echo arm64 ;; *) uname -m ;; esac; }
arch="$(arch_name)"
pkg_a="$dir_a/Nexgile-Code-$arch.$format"
version_a="$(cat "$dir_a/VERSION")"
version_b="$(cat "$dir_b/VERSION")"
image="$(. /etc/os-release && echo "${PRETTY_NAME:-$ID}")"
problems=()
notes=()

say() { printf '\n== %s\n' "$*"; }
fail() { problems+=("$*"); printf 'FAIL: %s\n' "$*" >&2; }

[ -f "$pkg_a" ] || { echo "No $pkg_a" >&2; exit 2; }

# Which package manager this image has, for the format's family
manager=""
case "$format" in
  deb) manager=apt ;;
  rpm) if command -v zypper >/dev/null; then manager=zypper; elif command -v dnf >/dev/null; then manager=dnf; else manager=yum; fi ;;
  pacman) manager=pacman ;;
  *) echo "Unknown format $format" >&2; exit 2 ;;
esac

# Refresh the package lists, three tries. apt-get update exits 0 when a mirror fails,
# so its output is checked too: a cell must not report a package problem when the
# distribution's mirrors were down.
refresh() {
  local attempt out ok
  for attempt in 1 2 3; do
    ok=no
    case "$manager" in
      apt) export DEBIAN_FRONTEND=noninteractive
           out="$(apt-get update -qq 2>&1)" && ! grep -qE '^E: |Failed to fetch' <<<"$out" && ok=yes ;;
      zypper) out="$(zypper --non-interactive --quiet refresh 2>&1)" && ok=yes ;;
      dnf|yum) out="$("$manager" makecache -q 2>&1)" && ok=yes ;;
      pacman) out="$(pacman -Sy --noconfirm 2>&1)" && ok=yes ;;
    esac
    [ "$ok" = yes ] && return 0
    printf '%s\nThe package lists could not be refreshed (try %d of 3)\n' "$out" "$attempt" >&2
    [ "$attempt" -lt 3 ] && sleep $((attempt * 15))
  done
  return 1
}

# Install packages by name; returns non-zero if none of the alternatives exist.
install_tools() {
  case "$manager" in
    apt) apt-get install -y -qq --no-install-recommends "$@" >/dev/null ;;
    zypper) zypper --non-interactive --quiet install --no-recommends "$@" >/dev/null ;;
    dnf|yum) "$manager" install -y -q "$@" >/dev/null ;;
    pacman) pacman -S --noconfirm --needed "$@" >/dev/null ;;
  esac
}

install_package() {
  local file="$1"
  case "$manager" in
    apt) apt-get install -y -qq "$file" ;;
    zypper)
      if [ -f "$(dirname "$file")/signing-key.asc" ]; then zypper --non-interactive install "$file"
      else zypper --non-interactive install --allow-unsigned-rpm "$file"; fi ;;
    dnf|yum) "$manager" install -y "$file" ;;
    pacman) pacman -U --noconfirm "$file" ;;
  esac
}

remove_package() {
  case "$manager" in
    apt) apt-get remove -y -qq nexgile-code ;;
    zypper) zypper --non-interactive remove nexgile-code ;;
    dnf|yum) "$manager" remove -y nexgile-code ;;
    pacman) pacman -R --noconfirm nexgile-code ;;
  esac
}

installed_version() {
  case "$format" in
    deb) dpkg-query -W -f='${Version}' nexgile-code ;;
    rpm) rpm -q --qf '%{VERSION}' nexgile-code ;;
    pacman) pacman -Q nexgile-code | awk '{print $2}' | sed -E 's/-[0-9]+$//' ;;
  esac
}

# A version as the package manager shows it: electron-builder writes a prerelease dash
# as ~ into a .deb or .rpm and as _ into a .pacman (0.15.12-test.7 → 0.15.12~test.7)
pm_version() { if [ "$format" = pacman ]; then echo "${1//-/_}"; else echo "${1//-/\~}"; fi; }

# The mirrors failed, not the package: the summary says the cell was not tested, and it exits 3
not_tested() {
  {
    echo "### $format on $image ($(uname -m))"
    echo
    echo "**Not tested:** $1 (not a problem with the package; re-run the job)."
    echo
  } >> "$summary"
  echo "Not tested: $1" >&2
  exit 3
}

# What apt, dnf and zypper print when a mirror fails while they download packages
MIRROR_ERRORS='Failed to fetch|Unable to connect to|Temporary failure resolving|Could not resolve host|Curl error|Cannot download|Download \(curl\) error|Status code: 5[0-9][0-9]'

# Install a package file with its dependencies. A mirror failing during the download is
# retried twice (the lists refreshed between tries); returns 3 when it still fails.
install_with_retry() {
  local file="$1" attempt out
  for attempt in 1 2 3; do
    if out="$(install_package "$file" 2>&1)"; then printf '%s\n' "$out"; return 0; fi
    printf '%s\n' "$out"
    grep -qE "$MIRROR_ERRORS" <<<"$out" || return 1
    echo "A mirror failed while the dependencies downloaded (try $attempt of 3)" >&2
    if [ "$attempt" -lt 3 ]; then sleep $((attempt * 15)); refresh || true; fi
  done
  return 3
}

say "$image ($(uname -m)): $format with $manager, A=$version_a, B=$version_b"
refresh || not_tested "the distribution's package mirrors could not be reached, so nothing was installed"

# UBI holds only part of RHEL's repositories: libnotify and xdg-utils, which the package needs
# and every RHEL desktop has, are missing, and so is Xvfb. They come from AlmaLinux's BaseOS and
# AppStream for the same RHEL release (rebuilt from RHEL's sources), ranked below UBI's own
# repositories (a higher priority number), so a package UBI has still comes from UBI.
if [ "$manager" = dnf ] && [ -f /etc/yum.repos.d/ubi.repo ]; then
  rhel="$(. /etc/os-release && echo "${VERSION_ID%%.*}")"
  say "UBI $rhel: AlmaLinux $rhel for the RHEL packages UBI leaves out"
  for repo in BaseOS AppStream; do
    cat <<REPO
[almalinux-$repo]
name=AlmaLinux $rhel $repo (RHEL $rhel packages that UBI leaves out)
baseurl=https://repo.almalinux.org/almalinux/$rhel/$repo/\$basearch/os/
gpgcheck=1
gpgkey=https://repo.almalinux.org/almalinux/RPM-GPG-KEY-AlmaLinux-$rhel
priority=100

REPO
  done > /etc/yum.repos.d/almalinux.repo
  refresh || not_tested "AlmaLinux's repositories, which supply the RHEL packages UBI leaves out, could not be reached"
  notes+=("UBI $rhel lacks libnotify, xdg-utils and Xvfb, which RHEL $rhel has: AlmaLinux $rhel supplied them")
fi

# The .rpm signature, checked the way a user installing by hand would
if [ "$format" = rpm ] && [ -f "$dir_a/signing-key.asc" ]; then
  say "rpm --import and rpm -K"
  rpm --import "$dir_a/signing-key.asc"
  [ -f "$dir_b/signing-key.asc" ] && rpm --import "$dir_b/signing-key.asc"
  # "digests OK" alone means this rpm sees no signature at all (rpm 4 and a package signed only in rpm 6's
  # OPENPGP tag): an install by hand would not check it, and zypper refuses it
  if out="$(rpm -K "$pkg_a" 2>&1)" && ! grep -q "NOT OK" <<<"$out" && grep -q "signatures OK" <<<"$out"; then echo "$out"; notes+=("\`rpm -K\`: $out")
  else fail "rpm -K does not find a good signature on this distribution: $out"; fi
fi

say "Install $(basename "$pkg_a")"
install_rc=0
install_with_retry "$pkg_a" || install_rc=$?
[ "$install_rc" -ne 3 ] || not_tested "a mirror failed three times while the package's dependencies downloaded"
[ "$install_rc" -eq 0 ] || fail "the package manager could not install $(basename "$pkg_a")"
got="$(installed_version 2>/dev/null || true)"
got_a="${got:-none}"
[ "$got" = "$(pm_version "$version_a")" ] || fail "the package manager reports version '$got', expected '$(pm_version "$version_a")'"
for path in /opt/nexgile-code/nexgile-code /usr/share/applications/nexgile-code.desktop; do
  [ -e "$path" ] || fail "$path is missing after the install"
done
installed_size="$(du -sh /opt/nexgile-code 2>/dev/null | cut -f1 || echo '?')"
# electron-builder's after-install script adds the AppArmor profile only where AppArmor
# runs (not in a container), so its removal is checked only when it was there
if [ -e /etc/apparmor.d/nexgile-code ]; then apparmor="installed"; else apparmor="not installed (AppArmor is not running here)"; fi
if [ -e /usr/bin/nexgile-code ]; then has_command=yes; else has_command=no; notes+=("no /usr/bin/nexgile-code command after the install"); fi

# The e2e test needs Xvfb and the checkout's node_modules
run_e2e=no
if [ "$want_e2e" != no ]; then
  say "Xvfb for the e2e test"
  case "$manager" in
    apt) install_tools xvfb xauth && run_e2e=yes ;;
    zypper) install_tools xorg-x11-server-Xvfb && run_e2e=yes ;;
    dnf|yum) install_tools xorg-x11-server-Xvfb && run_e2e=yes ;;
    pacman) install_tools xorg-server-xvfb && run_e2e=yes ;;
  esac
  if [ "$run_e2e" = no ]; then
    if [ "$want_e2e" = yes ]; then fail "no Xvfb package on $image, so the e2e test cannot run"
    else notes+=("no Xvfb package on $image: e2e test not run, only install, version and uninstall checks"); fi
  fi
fi

# Chromium aborts at its first text ("SkFontMgr_FontConfigInterface ... Not implemented") when
# fontconfig finds no font. A desktop always has fonts; a minimal image may have none (openSUSE
# Leap's GTK pulls in no font), so the cell installs one there, as a desktop would have it.
if [ "$run_e2e" = yes ] && command -v fc-list >/dev/null && [ -z "$(fc-list 2>/dev/null | head -n 1)" ]; then
  say "A font for the e2e test (this image has none)"
  font=""
  case "$manager" in
    apt) candidates="fonts-dejavu-core" ;;
    zypper) candidates="dejavu-fonts noto-sans-fonts liberation-fonts" ;;
    dnf|yum) candidates="dejavu-sans-fonts google-noto-sans-fonts liberation-sans-fonts" ;;
    pacman) candidates="ttf-dejavu" ;;
  esac
  for candidate in $candidates; do
    if install_tools "$candidate"; then font="$candidate"; break; fi
  done
  if [ -n "$font" ]; then notes+=("$image has no font: the cell installed $font before the e2e test, as a desktop has fonts")
  else fail "$image has no font and none of $candidates could be installed, so the app cannot start"; fi
fi

e2e_result="not run"
if [ "$run_e2e" = yes ]; then
  say "installed-package e2e test (with the update to $version_b)"
  Xvfb :99 -screen 0 1920x1080x24 -nolisten tcp >/tmp/xvfb.log 2>&1 &
  xvfb_pid=$!
  if DISPLAY=:99 \
     NEXGILE_E2E_APP_EXECUTABLE=/opt/nexgile-code/nexgile-code \
     NEXGILE_E2E_PACKAGE_TYPE="$format" \
     NEXGILE_E2E_UPDATE_DIR="$dir_b" \
     NEXGILE_E2E_UPDATE_VERSION="$version_b" \
     NEXGILE_E2E_UPDATE_EXPECT="$update_expect" \
     NEXGILE_PACKAGED_START_REPORT="${CELL_START_REPORT:-}" \
     bun run test:e2e installed-package --retries=0; then
    got="$(installed_version 2>/dev/null || true)"
    if [ -n "$update_expect" ]; then
      e2e_result="passed: the update was refused ($update_expect), the package manager still reports ${got:-no version}"
      [ "$got" = "$(pm_version "$version_a")" ] || fail "after the refused update the package manager reports '$got', expected '$(pm_version "$version_a")'"
    else
      e2e_result="passed, the package manager reports ${got:-no version} after the update"
      [ "$got" = "$(pm_version "$version_b")" ] || fail "after the update the package manager reports '$got', expected '$(pm_version "$version_b")'"
    fi
  else
    e2e_result="failed"
    fail "the installed-package e2e test failed"
  fi
  # rpm runs the old version's after-remove script after the new version's after-install
  if [ "$has_command" = yes ] && [ ! -e /usr/bin/nexgile-code ]; then fail "/usr/bin/nexgile-code is gone after the update"; fi
  kill "$xvfb_pid" 2>/dev/null || true
fi

# The user's data folder must survive an uninstall; the package's files must not
mkdir -p "$HOME/.nexgile-opencode" && touch "$HOME/.nexgile-opencode/cell-marker"
say "Uninstall"
remove_package || fail "the package manager could not remove nexgile-code"
left=()
for path in /opt/nexgile-code /usr/share/applications/nexgile-code.desktop /etc/apparmor.d/nexgile-code /usr/bin/nexgile-code; do
  if [ -e "$path" ] || [ -L "$path" ]; then left+=("$path"); fi
done
[ "${#left[@]}" -eq 0 ] || fail "left after the uninstall: ${left[*]}"
[ -f "$HOME/.nexgile-opencode/cell-marker" ] || fail "the uninstall removed the user's ~/.nexgile-opencode"

{
  echo "### $format on $image ($(uname -m))"
  echo
  echo "| Check | Result |"
  echo "|---|---|"
  echo "| Package | \`$(basename "$pkg_a")\`, $(du -h "$pkg_a" | cut -f1) |"
  echo "| Installed size (\`/opt/nexgile-code\`) | $installed_size |"
  echo "| AppArmor profile \`/etc/apparmor.d/nexgile-code\` | $apparmor |"
  echo "| Version the package manager reports after the install | $got_a (build A is $version_a) |"
  echo "| installed-package e2e (update to $version_b) | $e2e_result |"
  echo "| Left after uninstall | ${left[*]:-nothing (\`~/.nexgile-opencode\` kept, as intended)} |"
  for note in "${notes[@]}"; do echo "| Note | $note |"; done
  for problem in "${problems[@]}"; do echo "| **Problem** | $problem |"; done
  echo
} >> "$summary"

if [ "${#problems[@]}" -gt 0 ]; then
  printf '\n%d problem(s):\n' "${#problems[@]}" >&2
  printf '  - %s\n' "${problems[@]}" >&2
  exit 1
fi
echo "Cell passed"

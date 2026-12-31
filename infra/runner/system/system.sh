#!/bin/bash
# System packages in a workspace (MCH-5, #2330; docs/cloud/docker-in-a-workspace.md, "System packages").
#
# The image is read-only, and nothing in a runner is root. So a workspace has system folders of its own on its disk:
#
#   <disk>/system/usr, etc, var, opt   what the workspace's commands see at /usr, /etc, /var and /opt
#   <disk>/system/bin                  the names below, as links to this file
#   /opt/nexgile/image/usr, etc, var   the image's own folders, in the same commands
#
# At first they hold links to the image's folders, which costs nothing. The first command that changes the system copies
# the image's folders (about 700 MB, two seconds) and puts them in place of the links, so what is installed appears in
# every terminal that is open. The runner itself, and its own Git, keep the image's folders.
#
# This file is, by the name it is called with:
#
#   apt-get, apt, dpkg   the program of that name, with the rights that it needs
#   sudo                 any command with those rights
#   system               start    at each start of the runner: makes the folders, or brings them up to the image
#                        again    installs the packages again, after the image's own Debian packages changed
#                        reset    the image's folders again, without what was installed
#
# "With those rights" means: bubblewrap inside the command's own sandbox, as user 0 of a user namespace, with the
# workspace's system folders writable. The command's network, its folders and everything that is hidden from it stay as
# they are, and outside nothing is user 0. sandbox/system-tree.ts makes the mounts that this file expects.
set -u
tree=${NEXGILE_SYSTEM:-/data/system}
image=/opt/nexgile/image
own=$tree/var/.nexgile
# Where the image is while "system" runs: /, or a made-up one in a test
from=${NEXGILE_SYSTEM_IMAGE:-}
name=${0##*/}
LC_ALL=C.UTF-8
shopt -s nullglob

say() { printf '%s\n' "$*" >&2; }
fail() { say "$1"; exit "${2:-1}"; }

# --- the folders ---------------------------------------------------------------------------------------------------

# In the image's /usr: libraries that the copy leaves where they are and links, since no program looks beside them
large() { find . -xdev -type f -size +4M \( -name '*.so' -o -name '*.so.*' -o -name '*.a' -o -path './local/bin/*' \) -printf '%P\n'; }

# The files of /etc and /usr/local, one line for each: what those of a newer image are compared with
listed() { (cd "$1" && find etc usr/local -xdev ! -type d -printf '%p\t%y\t%s\t%T@\t%l\n' 2> /dev/null | sort); }

# Which Debian packages an image has
packages() { sha256sum < "$1/var/lib/dpkg/status"; }

# The image's /etc, without the files that no command may read, and with what "useradd" of a package needs in their place
etc() {
  cp -a "$1/etc/." "$tree/etc/" 2> /dev/null
  sed 's/:.*/:*:20000:0:99999:7:::/' "$1/etc/passwd" > "$tree/etc/shadow"
  sed 's/:.*/:*::/' "$1/etc/group" > "$tree/etc/gshadow"
  # A workspace's way out carries what is encrypted; some let nothing else through
  sed -i 's#http://deb\.debian\.org#https://deb.debian.org#' "$tree"/etc/apt/sources.list.d/*.sources
  # Two commands that install at the same time: the second one waits
  printf 'APT::Sandbox::User "root";\nDPkg::Lock::Timeout "600";\n' > "$tree/etc/apt/apt.conf.d/99nexgile"
}

# The workspace's folders without anything in them. The folders stay the same ones: commands that run have them mounted, and
# what the image has in /opt is mounted on folders in there
nothing() {
  local folder entry
  for folder in usr etc var opt; do
    mkdir -p "$tree/$folder"
    for entry in "$tree/$folder"/* "$tree/$folder"/.[!.]*; do
      [ "$folder" = opt ] && [ -d "$from/opt/${entry##*/}" ] || rm -rf "${entry:?}"
    done
  done
}

# Only links to the image's folders, and a copy of its small /etc. Runs where / is the image
links() {
  local folder entry
  mkdir -p "$own"
  for folder in usr var; do
    for entry in "$from/$folder"/* "$from/$folder"/.[!.]*; do ln -sfnT "$image/$folder/${entry##*/}" "$tree/$folder/${entry##*/}"; done
  done
  etc "$from"
  packages "$from" > "$own/packages"
  listed "$from/" > "$own/files"
}

# What the names of an installation need, whatever stands in the folders
places() {
  local entry
  mkdir -p "$tree/bin"
  for entry in apt-get apt dpkg sudo; do ln -sfnT /opt/nexgile/libexec/system "$tree/bin/$entry"; done
  # Mount points: the image's own folders in /opt, and the files of the container in /etc. Somebody may have put anything there
  for entry in "$from"/opt/*; do
    entry=$tree/opt/${entry##*/}
    if [ -L "$entry" ] || [ ! -d "$entry" ]; then rm -f "${entry:?}"; mkdir "$entry"; fi
  done
  for entry in hosts hostname resolv.conf; do
    entry=$tree/etc/$entry
    if [ -L "$entry" ] || [ ! -f "$entry" ]; then rm -rf "${entry:?}"; : > "$entry"; fi
  done
}

# A newer image with the same Debian packages: its own files in /etc and /usr/local, unless somebody changed them here
newer() {
  local path kind size time link
  listed "$from/" > "$own/files.new"
  if ! cmp -s "$own/files" "$own/files.new"; then
    listed "$tree" > "$own/files.now"
    # what this workspace has as the older image had it (or as a link to it), and the newer one has otherwise or no more
    comm -23 "$own/files" "$own/files.new" | while IFS=$'\t' read -r path kind size time link; do
      if { [ "$kind" = f ] && [ "$(readlink "$tree/$path")" = "$image/$path" ]; } || grep -qxF "$path"$'\t'"$kind"$'\t'"$size"$'\t'"$time"$'\t'"$link" "$own/files.now"; then
        rm -f "${tree:?}/${path:?}"
      fi
    done
    comm -13 "$own/files" "$own/files.new" | while IFS=$'\t' read -r path kind size time link; do
      if [ -e "$tree/$path" ] || [ -L "$tree/$path" ]; then continue; fi
      mkdir -p "$tree/${path%/*}"
      if [ "$kind" = f ] && [ "$size" -gt 4194304 ]; then ln -sfnT "$image/$path" "$tree/$path"; else cp -a "$from/$path" "$tree/$path" 2> /dev/null; fi
    done
    unlink "$own/files.now"
  fi
  mv "$own/files.new" "$own/files"
}

start() {
  local folder
  if [ ! -e "$own/copied" ]; then
    nothing
    links
  elif [ "$(packages "$from")" = "$(cat "$own/packages" 2> /dev/null)" ]; then
    newer
  else
    # Another set of Debian packages: what was installed here fits the older image only, and is installed again (again)
    if [ -d "$tree/old" ]; then
      added "$tree" >> "$tree/old/more"
    else
      mkdir -p "$tree/old.next"
      for folder in usr etc var opt; do mv "$tree/$folder" "$tree/old.next/"; done
      mv "$tree/old.next" "$tree/old"
    fi
    nothing
    links
  fi
  places
}

# The image's folders in place of the links to them, once
copy() {
  [ -e "$own/copied" ] && return
  exec 8> "$own/lock"
  flock 8
  if [ ! -e "$own/copied" ]; then
    [ "$(df --output=avail -k "$own" | tail -1)" -gt 1000000 ] || fail 'The disk of this workspace is too full for system packages: the first one needs 1 GB of free space.'
    say 'Getting the system folders of this workspace ready for packages (once).'
    local folder next entry
    for folder in usr var; do
      next=$tree/$folder/.nexgile-next
      rm -rf "${next:?}" && mkdir "$next" || exit 1
      if [ "$folder" = usr ]; then
        (cd "$image/usr" && large) > "$own/large"
        (cd "$image/usr" && tar -cf - --anchored --no-wildcards -X <(sed 's#^#./#' "$own/large") .) | tar -xpf - -C "$next" || fail 'The system folders of this workspace could not be copied.'
        while read -r entry; do ln -s "$image/usr/$entry" "$next/$entry"; done < "$own/large"
        unlink "$own/large"
      else
        # the image's /var has files that only its root reads: old logs
        cp -a "$image/var/." "$next/" 2> /dev/null
        [ -s "$next/lib/dpkg/status" ] || fail 'The system folders of this workspace could not be copied.'
      fi
      for entry in "$next"/* "$next"/.[!.]*; do
        mv --exchange -T "$entry" "$tree/$folder/${entry##*/}" || fail 'The system folders of this workspace could not be put in place.'
      done
      rm -rf "${next:?}"
    done
    mkdir -p "$own/debs"
    cp "$image/var/lib/dpkg/status" "$own/status"
    : > "$own/copied"
  fi
  exec 8>&-
}

# --- as user 0 -----------------------------------------------------------------------------------------------------

mounts=()
fake=()
mounted() {
  local folder entry lib name
  [ ${#mounts[@]} -gt 0 ] && return
  for folder in usr etc var opt; do mounts+=(--bind "$tree/$folder" "/$folder"); done
  # what the image has in /opt, each a mount of its own in the command's sandbox
  while read -r _ _ _ _ entry _; do case "$entry" in /opt/*/*) ;; /opt/*) mounts+=(--ro-bind "$entry" "$entry") ;; esac; done < /proc/self/mountinfo
  # The certificates that a machine of the customer brings are a file mounted into the image's folders. The workspace's
  # copy of it may be older, or made anew by "update-ca-certificates"
  for name in NODE_EXTRA_CA_CERTS SSL_CERT_FILE CURL_CA_BUNDLE GIT_SSL_CAINFO REQUESTS_CA_BUNDLE PIP_CERT; do
    [ -z "${!name:-}" ] || ! grep -qF " $image${!name} " /proc/self/mountinfo || export "$name=$image${!name}"
  done
  lib=("$image"/usr/lib/*-linux-gnu/libfakeroot/libfakeroot-tcp.so)
  fake=("$image/usr/bin/fakeroot-tcp" -l "${lib[0]}" -f "$image/usr/bin/faked-tcp" --)
}

root() {
  mounted
  # There is one user here: the kernel would answer "invalid" to every other owner, and not "not permitted", which
  # fakeroot expects
  local -x FAKEROOTDONTTRYCHOWN=1
  # A shell of a person has no folders of programs for root on its path, and dpkg looks for some there
  local -x PATH="$PATH:/usr/local/sbin:/usr/sbin:/sbin"
  "$image/usr/bin/bwrap" --unshare-user --uid 0 --gid 0 --dev-bind / / "${mounts[@]}" -- "${fake[@]}" "$@"
}

inside() { [ "$(id -u)" = 0 ]; }

# --- the packages --------------------------------------------------------------------------------------------------

# One command after the other changes the packages; what a killed one left half done is finished first
alone() {
  local -a noninteractive=(env DEBIAN_FRONTEND=noninteractive)
  exec 9> "$own/work.lock"
  if ! flock -n 9; then
    say 'Waiting for another installation in this workspace.'
    flock 9
  fi
  if [ -n "$(ls -A "$tree/var/lib/dpkg/updates" 2> /dev/null)" ] || grep -qE '^Status: .* (half-installed|unpacked|half-configured|triggers-awaited|triggers-pending)$' "$tree/var/lib/dpkg/status"; then
    say 'An installation before this one was interrupted: finishing it.'
    root "${noninteractive[@]}" /usr/bin/dpkg --configure -a --force-confdef --force-confold >&2 && ! grep -qE '^Status: .* half-installed$' "$tree/var/lib/dpkg/status" ||
      root "${noninteractive[@]}" /usr/bin/apt-get -y -q --fix-broken install >&2
  fi
}

installed() { awk '/^Package: / { p = $2 } /^Status: .* installed$/ { print p }' "$1" | sort -u; }

# The packages of $1 that its image does not have
added() { comm -13 <(installed "$1/var/.nexgile/status") <(installed "$1/var/lib/dpkg/status"); }

# Is Debian's server open for this workspace? Said before a long wait, and in words
reachable() {
  local connect
  connect=$(curl -sS -o /dev/null -m 20 -w '%{http_connect}' https://deb.debian.org/ 2> /dev/null)
  [ "$connect" != 403 ] || fail 'This workspace does not reach deb.debian.org, where the packages of Debian are. Whoever may change it opens it under Settings, Network access: "Debian packages".'
}

apt() {
  local program=$1 verb='' word lists files=() options=() code
  shift
  for word in "$@"; do case "$word" in -*) ;; *) verb=$word; break ;; esac; done
  # what changes nothing needs nothing
  case "$verb" in '' | help | moo | list | search | show | showsrc | policy | depends | rdepends | indextargets) exec "/usr/bin/$program" "$@" ;; esac
  for word in "$@"; do case "$word" in -s | --simulate | --just-print | --dry-run | --recon | --no-act) exec "/usr/bin/$program" "$@" ;; esac; done
  case "$verb" in clean | autoclean | remove | purge | autoremove | autopurge) ;; *) reachable ;; esac
  copy
  alone
  mounted
  [ -n "${SSL_CERT_FILE:-}" ] && options+=(-o "Acquire::https::CaInfo=$SSL_CERT_FILE")
  if [ ! -t 0 ]; then
    export DEBIAN_FRONTEND="${DEBIAN_FRONTEND:-noninteractive}"
    options+=(-o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold)
  fi
  case "$verb" in
    install | upgrade | full-upgrade | dist-upgrade | build-dep | satisfy | source | download)
      lists=$(find "$tree/var/lib/apt/lists" -maxdepth 1 -name '*Packages*' -mmin -1440 2> /dev/null)
      [ -n "$lists" ] || root /usr/bin/apt-get "${options[@]}" -qq update
      ;;
  esac
  root "/usr/bin/$program" "${options[@]}" "$@"
  code=$?
  if [ $code = 0 ] && [ "$verb" = install ]; then
    for word in "$@"; do case "$word" in *.deb) [ -f "$word" ] && files+=("$word") ;; esac; done
    keep "${files[@]}"
    say 'This stays in the workspace, also after a stop. For every new workspace of the repository, list it under "packages" in .nexgile/environment.yaml.'
  fi
  return $code
}

# A package from a file is nowhere else, when it has to be installed again
keep() { [ $# = 0 ] || cp -f -- "$@" "$own/debs/" 2> /dev/null; }

dpkg() {
  local word change='' files=() code
  for word in "$@"; do
    case "$word" in
      -i | --install | --unpack | -A | --record-avail | --configure | --triggers-only | -r | --remove | -P | --purge | --set-selections | --clear-selections | --add-architecture | --remove-architecture | --update-avail | --merge-avail | --clear-avail | --forget-old-unavail) change=1 ;;
      *.deb) [ -f "$word" ] && files+=("$word") ;;
    esac
  done
  [ -n "$change" ] || exec /usr/bin/dpkg "$@"
  copy
  alone
  root /usr/bin/dpkg "$@"
  code=$?
  [ $code != 0 ] || keep "${files[@]}"
  return $code
}

sudo() {
  local user=root shell='' settings=()
  while [ $# -gt 0 ]; do
    case "$1" in
      -u | --user) user=${2:-root}; shift ;;
      -u*) user=${1#-u} ;;
      --user=*) user=${1#*=} ;;
      -g | -h | -p | -C | -T | -R | -D | -U | -r | -t | --group | --host | --prompt) shift ;;
      -i | -s | --login | --shell) shell=1 ;;
      -v | -k | -K | -l | --validate | --list | --reset-timestamp | --remove-timestamp) [ $# -gt 1 ] || return 0 ;;
      -V | --version | --help) say 'sudo of a Nexgile workspace: runs a command that may change the system folders of this workspace (/usr, /etc, /var, /opt).'; return 0 ;;
      --) shift; break ;;
      -*) ;;
      *) break ;;
    esac
    shift
  done
  while [ $# -gt 0 ]; do case "$1" in [A-Za-z_]*=*) settings+=("$1"); shift ;; *) break ;; esac; done
  if [ $# = 0 ]; then
    [ -n "$shell" ] || fail 'usage: sudo command [argument ...]'
    set -- /bin/bash
  elif [ -n "$shell" ]; then
    set -- /bin/bash -c "$*"
  fi
  # Every other user of the workspace is the one that runs its commands: there is only one
  case "$user" in root | 0 | '#0') ;; *) exec env "${settings[@]}" "$@" ;; esac
  inside && exec env "${settings[@]}" "$@"
  # these know best what they need
  case "$1" in
    apt-get | apt | dpkg | /usr/bin/apt-get | /usr/bin/apt | /usr/bin/dpkg) exec env "${settings[@]}" "$tree/bin/${1##*/}" "${@:2}" ;;
  esac
  copy
  root env "${settings[@]}" "$@"
}

# --- again ---------------------------------------------------------------------------------------------------------

# From the folders of before: files that belong to no package and not to the image, and settings that somebody changed.
# In /usr only where people put files of their own; caches and lists are made anew by the packages
kept() {
  local made='^(etc/(passwd|group|shadow|gshadow|sub[ug]id)-?|etc/(\.pwd\.lock|ld\.so\.cache|ssl/certs/.*|alternatives/.*|apt/apt\.conf\.d/99nexgile|apt/sources\.list\.d/debian\.sources)|var/(\.nexgile|cache|log)/.*|var/lib/(dpkg|apt)/.*)$'
  {
    # files of nobody. The paths of packages begin with /bin or /lib too, which are links into /usr
    comm -23 \
      <(find etc opt usr/local usr/share/keyrings var -xdev ! -type d -printf '%p\n' 2> /dev/null | sort -u) \
      <({ sed -E 's#^/(bin|sbin|lib|lib64|lib32)/#/usr/\1/#; s#^/##' var/lib/dpkg/info/*.list; cut -f1 var/.nexgile/files; } | sort -u)
    # settings of packages that are no longer as the package brought them
    awk '/^Conffiles:/ { on = 1; next } /^[^ ]/ { on = 0 } on && $1 ~ /^\// && length($2) == 32 { print $2 "  " substr($1, 2) }' var/lib/dpkg/status | md5sum -c --quiet 2> /dev/null | sed -n 's/: FAILED$//p'
    # files of the image that somebody changed
    comm -13 var/.nexgile/files <(listed .) | cut -f1 | sort -u | comm -12 - <(cut -f1 var/.nexgile/files | sort -u) | while read -r path; do [ -L "$path" ] || echo "$path"; done
  } | grep -vE "$made" | sort -u
}

again() {
  local old=$tree/old names automatic missing=() package debs
  [ -d "$old" ] || return 0
  copy
  alone
  names=$({ added "$old"; cat "$old/more" 2> /dev/null; } | sort -u)
  automatic=$(awk '/^Package: / { p = $2 } /^Auto-Installed: 1/ { print p }' "$old/var/lib/apt/extended_states" 2> /dev/null | sort -u | comm -12 - <(printf '%s\n' "$names"))
  (cd "$old" && kept | tar -cf - --no-recursion --null -T <(tr '\n' '\0') 2> /dev/null) | tar -xpf - -C "$tree" 2> /dev/null
  cp -a "$old/var/.nexgile/debs/." "$own/debs/" 2> /dev/null
  debs=("$own"/debs/*.deb)
  export DEBIAN_FRONTEND=noninteractive
  local options=(-y -q --no-install-recommends -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold)
  if [ -n "$names" ]; then
    reachable
    root /usr/bin/apt-get -q update || return 1
    # shellcheck disable=SC2086
    if ! root /usr/bin/apt-get "${options[@]}" install "${debs[@]}" $names; then
      # one of them is gone from the server: those that somebody asked for, one after the other
      [ ${#debs[@]} = 0 ] || root /usr/bin/apt-get "${options[@]}" install "${debs[@]}"
      for package in $(comm -23 <(printf '%s\n' "$names") <(printf '%s\n' "$automatic")); do
        root /usr/bin/apt-get "${options[@]}" install "$package" || missing+=("$package")
      done
    fi
    # shellcheck disable=SC2086
    [ -z "$automatic" ] || root /usr/bin/apt-mark auto $automatic > /dev/null 2>&1
  fi
  printf '%s\n' "${missing[@]}" > "$own/missing"
  rm -rf "${old:?}"
}

case "$name" in
  system | system.sh)
    case "${1:-}" in
      start) start ;;
      again) again ;;
      reset) rm -rf "${tree:?}/old" && nothing && links && places ;;
      *) fail 'usage: system start|again|reset' 2 ;;
    esac
    ;;
  # A command that did not get these folders (a session that is kept apart from the workspace) has the image's programs alone
  sudo) [ -w "$own" ] || fail 'sudo: command not found' 127 ;;&
  apt | apt-get | dpkg) [ -w "$own" ] || exec "/usr/bin/$name" "$@" ;;&
  apt | apt-get)
    inside && exec "/usr/bin/$name" "$@"
    apt "$name" "$@"
    ;;
  dpkg)
    inside && exec /usr/bin/dpkg "$@"
    dpkg "$@"
    ;;
  sudo) sudo "$@" ;;
  *) fail "$name: not a name of this program" 2 ;;
esac

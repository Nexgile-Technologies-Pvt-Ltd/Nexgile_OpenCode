#!/bin/bash
# What a command in the sandbox of a Mac hears from Apple's own `git`, `make`, `python3`, `cc` and `swiftc`, by what the sandbox says of the folder in /var/folders.
set -u
sw_vers; xcode-select -p; id -un
D=$(getconf DARWIN_USER_TEMP_DIR); U=$(cd "$D/.." && pwd -P); echo "folder of the user: $U"; ls -la "$U"
W=$(cd "$(mktemp -d /tmp/pw.XXXXXX)" && pwd -P); mkdir -p "$W/tmp" "$W/home" "$W/src/pkg/Sources/Hello" "$W/src/own"
cd "$W/src"
printf '#include <stdio.h>\nint main(void){puts("c works");return 0;}\n' > a.c
printf 'import Foundation\nprint("swift works", NSTemporaryDirectory())\n' > a.swift
printf 'all:\n\t@cc -o m a.c && ./m\n\t@cc -c a.c -o n.o\n' > Makefile
printf '// swift-tools-version:5.9\nimport PackageDescription\nlet package = Package(name: "Hello", platforms: [.iOS(.v16), .macOS(.v13)], products: [.library(name: "Hello", targets: ["Hello"])], targets: [.target(name: "Hello")])\n' > pkg/Package.swift
printf 'import SwiftUI\npublic struct Hello: View { public init() {}; public var body: some View { Text("hi") } }\n' > pkg/Sources/Hello/Hello.swift
cat > each.sh <<'X'
step() { local name=$1; shift; local t=$(date +%s); "$@" > "$OUT/$name" 2>&1; local code=$?
  echo "  $name: exit $code, $(grep -c xcrun_db "$OUT/$name") messages, $(( $(date +%s) - t )) s | $(grep -v xcrun_db "$OUT/$name" | tail -1 | cut -c1-150)"; }
step temp getconf DARWIN_USER_TEMP_DIR
step cache getconf DARWIN_USER_CACHE_DIR
step git /usr/bin/git --version
step make /usr/bin/make --version
step python /usr/bin/python3 -c 'import tempfile; print("python", tempfile.gettempdir())'
step cc /usr/bin/cc -o a a.c
step run ./a
step makefile /usr/bin/make
step swiftc /usr/bin/swiftc -o s a.swift
step swiftrun ./s
step swiftbuild /usr/bin/swift build --disable-sandbox --package-path pkg --scratch-path "$TMPDIR/build"
step version /usr/bin/xcodebuild -version
step mac /usr/bin/xcodebuild -scheme Hello -destination 'generic/platform=macOS' -derivedDataPath "$TMPDIR/dd" -IDEPackageSupportDisableManifestSandbox=1 -IDEPackageSupportDisablePluginExecutionSandbox=1 CODE_SIGNING_ALLOWED=NO build
step ios /usr/bin/xcodebuild -scheme Hello -destination 'generic/platform=iOS Simulator' -derivedDataPath "$TMPDIR/dd" -IDEPackageSupportDisableManifestSandbox=1 -IDEPackageSupportDisablePluginExecutionSandbox=1 CODE_SIGNING_ALLOWED=NO build
step again /usr/bin/git --version
step real node -e 'console.log(require("fs").realpathSync(require("os").tmpdir()))'
X
sed -i '' 's#^step mac #cd pkg; step mac #' each.sh
RULES="(version 1)(allow default)(deny file-write*)(allow file-write* (subpath \"$W\"))(allow file-write* (literal \"/dev/null\") (literal \"/dev/zero\") (literal \"/dev/dtracehelper\") (regex #\"^/dev/tty\") (regex #\"^/dev/fd/\"))"
N=0
try() { # name, more rules, more of the environment
  N=$((N + 1)); echo "== $1"; rm -f "$U"/T/xcrun_db*; rm -rf "$W"/tmp/* "$W/src/s" "$W/src/a" "$W/src/pkg/.build"; mkdir -p "$W/out$N"
  [ -n "${WARM:-}" ] && { /usr/bin/git --version; /usr/bin/make --version; /usr/bin/python3 --version; /usr/bin/cc --version; /usr/bin/swiftc --version; } > /dev/null 2>&1
  env -i HOME="$W/home" USER="$USER" LANG=en_US.UTF-8 PATH="${FIRST:-}/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin" TMPDIR="$W/tmp" CLANG_MODULE_CACHE_PATH="$W/tmp/clang" OUT="$W/out$N" ${3:-A=1} ${RUN:-sandbox-exec -p "$RULES$2"} /bin/bash each.sh
  echo "  in the folder of the user: $(ls "$U/T" | grep -c xcrun_db), in its own: $(find "$W/tmp" -name 'xcrun_db*' | head -3 | tr '\n' ' ')"
}
RUN="env B=1" try "no sandbox at all" ""
try "today" ""
try "xcrun_nocache" "" xcrun_nocache=1
mkdir -p "$U/T/nx-try" "$U/C/nx-try"
try "a folder of its own by DIRHELPER_USER_DIR_SUFFIX" "(allow file-write* (subpath \"$U/T/nx-try\") (subpath \"$U/C/nx-try\"))" DIRHELPER_USER_DIR_SUFFIX=nx-try
try "nobody is told that the folder of the user is there" "(deny file-read-metadata (regex #\"^/private/var/folders/[^/]+/[^/]+\$\"))"
WARM=1 try "somebody outside asked before" ""
FIRST="$(xcode-select -p)/usr/bin:" try "the real ones first in PATH" ""
echo "== what the step 'ios' said in each"; for n in $(seq 1 $N); do echo "-- $n"; grep -v "^ *\(cd\|builtin\|export\)" "$W/out$n/ios" | grep -i "error\|warning\|succeeded\|failed" | head -8 | cut -c1-240; done
for n in 2 5; do echo "-- cc of $n"; head -5 "$W/out$n/cc"; echo "-- mac of $n"; tail -6 "$W/out$n/mac" | cut -c1-240; done

echo; echo "== what macOS starts for an account, and what ends it"
A=nxprobe; N1=561; while dscl . -list /Users UniqueID | awk '{print $2}' | grep -qx $N1; do N1=$((N1 + 1)); done
for kv in "/Groups/$A" "/Groups/$A PrimaryGroupID $N1" "/Users/$A" "/Users/$A UniqueID $N1" "/Users/$A PrimaryGroupID $N1" "/Users/$A UserShell /bin/zsh" "/Users/$A NFSHomeDirectory /Users/$A"; do sudo dscl . -create $kv; done
sudo mkdir -p /Users/$A && sudo chown $N1:$N1 /Users/$A
of() { ps -axo pid=,ppid=,ruid=,command= | awk -v u=$N1 '$3==u' | cut -c1-130; }
cd /; sudo launchctl bootout user/$N1; echo "bootout before anything ran: $?"
sudo -u $A env -i HOME=/Users/$A PATH=/usr/bin:/bin /bin/bash -c 'cd /; defaults write test.nexgile a -int 1; (nohup sleep 3000 > /dev/null 2>&1 &); xcrun simctl list devices > /dev/null 2>&1; plutil -help > /dev/null; true'
sleep 3; echo "-- it runs"; of
sudo launchctl print gui/$N1 > /dev/null 2>&1; echo "signed in: $?"
T0=$(date +%s); sudo launchctl bootout user/$N1; echo "bootout: $? in $(( $(date +%s) - T0 )) s"; sleep 1; echo "-- after it"; of
sudo pkill -9 -u $N1; sleep 1; echo "-- after the kill"; of; sleep 20; echo "-- 20 s later"; of
sudo -u $A env -i HOME=/Users/$A PATH=/usr/bin:/bin /bin/bash -c 'cd /; defaults read test.nexgile a'; echo "works again: $?"
exit 0

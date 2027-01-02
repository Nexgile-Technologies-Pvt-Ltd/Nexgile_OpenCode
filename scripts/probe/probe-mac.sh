#!/bin/bash
# What the sandbox of a chat refuses to Apple's builders, from the system's own log (MCH-11, #2336).
set -u
HERE=$PWD
W=$(cd "$(mktemp -d /tmp/pw.XXXXXX)" && pwd -P)
mkdir -p "$W"/{tmp,home,src/pkg/Sources/Hello,src/pkg/Tests/HelloTests}; cd "$W/src"
U=$(dirname "$(getconf DARWIN_USER_TEMP_DIR)"); U=$(cd "$U" && pwd -P)
printf 'import Foundation\nprint("swift works", NSTemporaryDirectory(), NSHomeDirectory())\n' > a.swift
printf '// swift-tools-version:5.9\nimport PackageDescription\nlet package = Package(name: "Hello", platforms: [.iOS(.v16), .macOS(.v13)], products: [.library(name: "Hello", targets: ["Hello"])], targets: [.target(name: "Hello"), .testTarget(name: "HelloTests", dependencies: ["Hello"])])\n' > pkg/Package.swift
printf 'public func three() -> Int { 3 }\n' > pkg/Sources/Hello/Hello.swift
printf 'import XCTest\n@testable import Hello\nfinal class HelloTests: XCTestCase { func testThree() { XCTAssertEqual(three(), 3) } }\n' > pkg/Tests/HelloTests/HelloTests.swift
mkdir -p app/Shop app/Shop.xcodeproj
printf 'import SwiftUI\n@main struct ShopApp: App { var body: some Scene { WindowGroup { Text("Shop") } } }\n' > app/Shop/ShopApp.swift
cat > app/Shop.xcodeproj/project.pbxproj <<'X'
// !$*UTF8*$!
{
  archiveVersion = 1; classes = { }; objectVersion = 77;
  objects = {
    A00000000000000000000001 = { isa = PBXFileReference; explicitFileType = wrapper.application; includeInIndex = 0; path = Shop.app; sourceTree = BUILT_PRODUCTS_DIR; };
    A00000000000000000000002 = { isa = PBXFileSystemSynchronizedRootGroup; path = Shop; sourceTree = "<group>"; };
    A00000000000000000000003 = { isa = PBXGroup; children = ( A00000000000000000000002, A00000000000000000000004 ); sourceTree = "<group>"; };
    A00000000000000000000004 = { isa = PBXGroup; children = ( A00000000000000000000001 ); name = Products; sourceTree = "<group>"; };
    A00000000000000000000005 = { isa = PBXSourcesBuildPhase; buildActionMask = 2147483647; files = ( ); runOnlyForDeploymentPostprocessing = 0; };
    A00000000000000000000006 = { isa = PBXNativeTarget; buildConfigurationList = A00000000000000000000009; buildPhases = ( A00000000000000000000005 ); buildRules = ( ); dependencies = ( ); fileSystemSynchronizedGroups = ( A00000000000000000000002 ); name = Shop; productName = Shop; productReference = A00000000000000000000001; productType = "com.apple.product-type.application"; };
    A00000000000000000000007 = { isa = PBXProject; attributes = { LastUpgradeCheck = 2600; }; buildConfigurationList = A0000000000000000000000A; developmentRegion = en; hasScannedForEncodings = 0; knownRegions = ( en ); mainGroup = A00000000000000000000003; preferredProjectObjectVersion = 77; productRefGroup = A00000000000000000000004; projectDirPath = ""; projectRoot = ""; targets = ( A00000000000000000000006 ); };
    A00000000000000000000008 = { isa = XCBuildConfiguration; buildSettings = { GENERATE_INFOPLIST_FILE = YES; IPHONEOS_DEPLOYMENT_TARGET = 17.0; PRODUCT_BUNDLE_IDENTIFIER = test.acme.shop; PRODUCT_NAME = "$(TARGET_NAME)"; SDKROOT = iphoneos; SWIFT_VERSION = 5.0; TARGETED_DEVICE_FAMILY = 1; INFOPLIST_KEY_UILaunchScreen_Generation = YES; }; name = Debug; };
    A00000000000000000000009 = { isa = XCConfigurationList; buildConfigurations = ( A00000000000000000000008 ); defaultConfigurationName = Debug; };
    A0000000000000000000000B = { isa = XCBuildConfiguration; buildSettings = { ONLY_ACTIVE_ARCH = YES; }; name = Debug; };
    A0000000000000000000000A = { isa = XCConfigurationList; buildConfigurations = ( A0000000000000000000000B ); defaultConfigurationName = Debug; };
  };
  rootObject = A00000000000000000000007;
}
X
cp -R "$HERE/apps/cloud-runner/test/fixtures/own-system/macos" shop 2>/dev/null; ls shop | tr '\n' ' '; echo
cat > each.sh <<'X'
step() { local name=$1; shift; local t=$(date +%s); ( "$@" ) > "$OUT/$name" 2>&1; local code=$?
  echo "  $name: exit $code, $(grep -c xcrun_db "$OUT/$name") messages, $(( $(date +%s) - t )) s | $(grep -v xcrun_db "$OUT/$name" | tail -1 | cut -c1-170)"; }
P="-derivedDataPath $TMPDIR/dd -IDEPackageSupportDisableManifestSandbox=1 -IDEPackageSupportDisablePluginExecutionSandbox=1 CODE_SIGNING_ALLOWED=NO"
for s in $STEPS; do case $s in
  swift) step swift /usr/bin/swift a.swift;;
  swiftbuild) step swiftbuild /usr/bin/swift build --disable-sandbox --package-path pkg --scratch-path "$TMPDIR/build";;
  swiftbuildplain) step swiftbuildplain /usr/bin/swift build --package-path pkg --scratch-path "$TMPDIR/build2";;
  swifttest) step swifttest /usr/bin/swift test --disable-sandbox --package-path pkg --scratch-path "$TMPDIR/build";;
  mac) step mac bash -c "cd pkg && /usr/bin/xcodebuild -scheme Hello -destination generic/platform=macOS $P build";;
  ios) step ios bash -c "cd pkg && /usr/bin/xcodebuild -scheme Hello -destination 'generic/platform=iOS Simulator' $P build";;
  mactest) step mactest bash -c "cd pkg && /usr/bin/xcodebuild test -scheme Hello -destination platform=macOS $P";;
  app) step app bash -c "cd app && /usr/bin/xcodebuild -scheme Shop -destination 'generic/platform=iOS Simulator' -derivedDataPath $TMPDIR/dda CODE_SIGNING_ALLOWED=NO build";;
  appplain) step appplain bash -c "cd app && /usr/bin/xcodebuild -scheme Shop -destination 'generic/platform=iOS Simulator' CODE_SIGNING_ALLOWED=NO build";;
  macplain) step macplain bash -c "cd pkg && /usr/bin/xcodebuild -scheme Hello -destination generic/platform=macOS CODE_SIGNING_ALLOWED=NO build";;
  simlist) step simlist /usr/bin/xcrun simctl list devices available;;
  shop) step shop bash -c "cd shop && zsh build.zsh && zsh simulator.zsh";;
esac; done
X
RULES="(version 1)(allow default)(deny file-write*)(allow file-write* (subpath \"$W\") (subpath \"$U/T/nx-try\") (subpath \"$U/C/nx-try\"))(allow file-write* (literal \"/dev/null\") (literal \"/dev/zero\") (literal \"/dev/dtracehelper\") (regex #\"^/dev/tty\") (regex #\"^/dev/fd/\"))"
N=0
try() { # name, steps, more rules, more of the environment
  N=$((N + 1)); echo; echo "== $1"; rm -rf "$W"/tmp/* "$W/src/pkg/.build" "$W/src/shop/build" "$U"/T/nx-try "$U"/C/nx-try; mkdir -p "$W/out$N" "$U/T/nx-try" "$U/C/nx-try"
  local from; from=$(date '+%Y-%m-%d %H:%M:%S')
  env -i HOME="$W/home" USER="$USER" LANG=en_US.UTF-8 PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin" TMPDIR="$W/tmp" CLANG_MODULE_CACHE_PATH="$W/tmp/clang" OUT="$W/out$N" STEPS="$2" DIRHELPER_USER_DIR_SUFFIX=nx-try ${4:-A=1} ${RUN:-sandbox-exec -p "$RULES$3"} /bin/bash each.sh
  sleep 2
  echo "  refused by the sandbox:"
  sudo log show --start "$from" --style compact --predicate 'sender == "Sandbox" OR eventMessage CONTAINS "deny(1)"' 2>/dev/null | grep -o '[A-Za-z0-9_.-]*([0-9]*) deny([0-9]*) .*' | sed -E 's/\([0-9]+\) deny/ deny/; s#/[0-9A-F]{8}-[0-9A-F-]{27}#/<id>#g; s#[A-Za-z0-9]{6,8}$#&#' | sort | uniq -c | sort -rn | head -40 | cut -c1-230
}
A="swift swiftbuild swiftbuildplain swifttest mac ios mactest macplain app appplain"
RUN="env B=1" try "no sandbox at all" "swift swifttest mac mactest macplain app appplain" ""
try "a folder of its own" "$A" ""
try "a folder of its own, and the home of the workspace" "$A" "" CFFIXED_USER_HOME="$W/home"
RUN="env B=1" try "the shop in the simulator, no sandbox" "simlist shop" ""
xcrun simctl shutdown all > /dev/null 2>&1
try "the shop in the simulator" "simlist shop" ""
xcrun simctl shutdown all > /dev/null 2>&1
try "the shop in the simulator, with the rules of a company's Mac" "simlist shop" '(deny file-mount)(deny mach-lookup (global-name "com.apple.netauth.sys.auth") (global-name "com.apple.netauth.sys.gui") (global-name "com.apple.netauth.user.auth") (global-name "com.apple.netauth.user.gui"))(deny job-creation)(deny lsopen)(deny appleevent-send)'
echo; for n in $(seq 1 $N); do for s in swiftbuildplain swifttest mac ios mactest macplain app appplain simlist shop; do [ -f "$W/out$n/$s" ] && { echo "-- $s of $n"; grep -v "^ *\(cd\|builtin\|export\)" "$W/out$n/$s" | grep -i "error\|denied\|permitted\|succeeded\|failed\|picture\|passed" | head -7 | cut -c1-260; }; done; done
exit 0

#!/bin/zsh
# Tests the shop on the Mac and builds it for the simulator.
set -euo pipefail
mkdir -p build/Shop.app
xcrun --sdk macosx swiftc Basket.swift Tests/main.swift -o build/tests
./build/tests
xcrun --sdk iphonesimulator swiftc -target "$(uname -m)-apple-ios17.0-simulator" -parse-as-library Basket.swift App.swift -o build/Shop.app/Shop
cp Info.plist build/Shop.app/
echo "built for the simulator"

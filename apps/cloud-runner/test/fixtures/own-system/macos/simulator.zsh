#!/bin/zsh
# Starts the shop in a simulator, takes a picture of it and ends the simulator.
set -euo pipefail
device=$(xcrun simctl list devices available -j | /usr/bin/python3 -c 'import json, sys; print(next(d["udid"] for r, ds in json.load(sys.stdin)["devices"].items() if "iOS" in r for d in ds if d["name"].startswith("iPhone")))')
trap 'xcrun simctl shutdown "$device" || true' EXIT
xcrun simctl boot "$device" || true
xcrun simctl bootstatus "$device" -b > /dev/null
xcrun simctl install "$device" build/Shop.app
xcrun simctl launch "$device" test.acme.shop
sleep 3
xcrun simctl io "$device" screenshot build/shop.png 2> /dev/null
echo "the picture has $(wc -c < build/shop.png | tr -d ' ') bytes"

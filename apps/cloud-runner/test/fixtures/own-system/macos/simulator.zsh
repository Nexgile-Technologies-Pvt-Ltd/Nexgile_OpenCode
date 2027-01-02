#!/bin/zsh
# Starts the shop in a simulator, takes a picture of it and ends the simulator. On a small Mac that takes longer than a command of an agent may run, so the first
# call begins it in the background, and every call waits a while and shows how far it is.
set -euo pipefail
log=build/simulator.log
if [[ "${1:-}" != in-the-background ]]; then
  if [[ ! -f $log ]]; then
    : > $log
    nohup zsh simulator.zsh in-the-background >> $log 2>&1 < /dev/null &
  fi
  for second in {1..90}; do
    if grep -q 'it ended with' $log; then break; fi
    sleep 1
  done
  cat $log
  exit 0
fi
device=
trap 'code=$?; [[ -z $device ]] || xcrun simctl shutdown "$device" || true; echo "it ended with $code"' EXIT
device=$(xcrun simctl list devices available -j | /usr/bin/python3 -c 'import json, sys; print(next(d["udid"] for r, ds in json.load(sys.stdin)["devices"].items() if "iOS" in r for d in ds if d["name"].startswith("iPhone")))')
xcrun simctl boot "$device" || true
xcrun simctl bootstatus "$device" -b > /dev/null
echo "the simulator runs"
xcrun simctl install "$device" build/Shop.app
xcrun simctl launch "$device" test.acme.shop
sleep 3
xcrun simctl io "$device" screenshot build/shop.png
echo "the picture has $(wc -c < build/shop.png | tr -d ' ') bytes"

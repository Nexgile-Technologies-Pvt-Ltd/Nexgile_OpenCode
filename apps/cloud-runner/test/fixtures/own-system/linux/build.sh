#!/bin/sh
set -eu
[ "$(sh basket.sh 2)" = "100 cents" ] && [ "$(sh basket.sh 3)" = "135 cents" ] && echo "2 tests passed"

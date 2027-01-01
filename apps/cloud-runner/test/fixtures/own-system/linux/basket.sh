#!/bin/sh
# What a basket costs: from three pieces on a tenth less.
if [ "$1" -ge 3 ]; then echo "$(($1 * 50 * 9 / 10)) cents"; else echo "$(($1 * 50)) cents"; fi

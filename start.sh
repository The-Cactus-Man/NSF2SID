#!/bin/sh
cd "$(dirname "$0")" || exit 1
command -v node >/dev/null || { echo "NSF2SID needs Node.js. Install it from https://nodejs.org and start again."; exit 1; }
exec node server.js --open

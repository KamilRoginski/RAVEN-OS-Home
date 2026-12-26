#!/bin/sh
cd "$(dirname "$0")" || exit 1
# Finder may start Terminal without Homebrew's paths.
PATH="$PATH:/opt/homebrew/bin:/usr/local/bin"
export PATH
if ! node -e "process.exit(Number(process.versions.node.split('.')[0]) >= 22 && typeof require('node:zlib').crc32 === 'function' ? 0 : 1)" >/dev/null 2>&1; then
  echo "RAVEN OS Home requires Node.js 22.2 or newer."
  echo "Install the LTS version from https://nodejs.org/ and reopen this launcher."
  echo "To try the demo without Node.js, open home/index.html."
  exit 1
fi
exec node server.cjs --open

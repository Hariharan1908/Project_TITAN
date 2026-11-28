#!/bin/sh
set -e
cd "$(dirname "$0")/frontend"
[ -d node_modules ] || npm install
npm run dev -- --open

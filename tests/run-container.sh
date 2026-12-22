#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
# Send only test inputs, excluding local secrets, editor files and node_modules.
tar -cf - extension.js qrImage.js vendor/qrcode.js \
  tests/Dockerfile tests/extension.test.cjs tests/native.js |
  docker build -f tests/Dockerfile -t clipqr-tests -
docker run --rm --network none clipqr-tests

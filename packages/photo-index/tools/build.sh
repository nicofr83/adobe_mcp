#!/bin/sh
# Compiles the content helper. Run once; the binary is gitignored.
set -e
cd "$(dirname "$0")"
mkdir -p bin
swiftc -O -o bin/contentpass contentpass.swift \
  -framework CoreImage -framework Vision -framework Foundation
echo "built tools/bin/contentpass"

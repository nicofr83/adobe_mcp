#!/bin/sh
# Builds the PDF page extractor. Swift, like the content pass, because PDFKit
# and Core Graphics are the only things on this machine that read these scans.
set -e
cd "$(dirname "$0")"
mkdir -p bin
swiftc -O -o bin/pdfpages pdfpages.swift
echo "built tools/bin/pdfpages"

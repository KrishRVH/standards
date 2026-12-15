#!/usr/bin/env bash
set -Eeuo pipefail
IFS=$'\n\t'

printf 'Hello, %s!\n' "${1:-world}"

#!/bin/sh

set -eu

mode="${1:-}"
report_directory="${2:-}"
if { [ "$mode" != full ] && [ "$mode" != diff ]; } || [ -z "$report_directory" ]; then
  echo "Usage: $0 <full|diff> <report-directory>" >&2
  exit 2
fi

MUTATION_REPORT_MODE="$mode" \
  MUTATION_REPORT_DIRECTORY="$report_directory" \
  cargo nextest run --locked --all-features --test mutation_report_policy --no-tests fail \
  -- --ignored --exact --nocapture verify_configured_report

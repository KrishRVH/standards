#!/usr/bin/env bash
set -Eeuo pipefail
IFS=$'\n\t'

readonly SUBCOMMAND="${1:?usage: shell-standards.sh <fmt|fmt-check|lint|syntax|policy|test>}"
readonly -a SHFMT_FLAGS=(-i 2 -ci -sr)

project_files() {
  if command -v git > /dev/null 2>&1 && git rev-parse --is-inside-work-tree > /dev/null 2>&1; then
    git ls-files -coz --exclude-standard
  else
    find . \
      -type d \( -name .build -o -name .cache -o -name .elixir_ls -o -name .git \
      -o -name .godot -o -name .gradle -o -name .kotlin \
      -o -name .lua-language-server -o -name .lua_modules \
      -o -name .next -o -name .nuxt -o -name .phpstan.cache \
      -o -name .phpunit.cache -o -name .stack-work -o -name .svelte-kit \
      -o -name .turbo -o -name .venv -o -name .vite -o -name .zig-cache \
      -o -name __pycache__ -o -name _build -o -name build \
      -o -name coverage -o -name deps -o -name dist -o -name dist-newstyle \
      -o -name node_modules -o -name obj -o -name out -o -name sbom \
      -o -name target -o -name vendor -o -name zig-cache \
      -o -name zig-out -o -name zig-pkg \
      -o -path '*/bin/Debug' -o -path '*/bin/Release' \) -prune \
      -o -type f -print0 | while IFS= read -r -d '' file; do
        printf '%s\0' "${file#./}"
      done
  fi
}

has_shebang() {
  local line=""
  IFS= read -r line < "$1" || :
  [[ "${line}" == '#!'* ]]
}

shebang_dialect() {
  local command=""
  IFS= read -r command < "$1" || :
  [[ "${command}" == '#!'* ]] || return 1
  command="${command#\#!}"

  case "${command}" in
    */env\ -S\ *) command="${command#*"/env -S "}" ;;
    */env\ *) command="${command#*"/env "}" ;;
    *) command="${command##*/}" ;;
  esac

  case "${command}" in
    bats | bats\ *)
      printf 'bats'
      ;;
    zsh | zsh\ *)
      printf 'zsh'
      ;;
    bash | bash\ *)
      printf 'bash'
      ;;
    sh | sh\ *)
      printf 'posix'
      ;;
    *)
      return 1
      ;;
  esac
}

has_shell_extension() {
  case "$1" in
    *.sh | *.bash | *.bats | *.zsh) return 0 ;;
    *) return 1 ;;
  esac
}

is_shell_file() {
  has_shell_extension "$1" || { [ -f "$1" ] && shebang_dialect "$1" > /dev/null; }
}

reject_shell_symlinks() {
  local file
  local status=0

  while IFS= read -r -d '' file; do
    [ -L "${file}" ] || continue
    if is_shell_file "${file}"; then
      echo "${file}: shell source symlinks are not supported." >&2
      status=1
    fi
  done < "${project_file_list}"

  return "${status}"
}

shell_files() {
  local file
  while IFS= read -r -d '' file; do
    [ ! -L "${file}" ] || continue
    [ -f "${file}" ] || continue
    if is_shell_file "${file}"; then
      printf './%s\0' "${file}"
    fi
  done < "${project_file_list}"
}

case "${SUBCOMMAND}" in
  fmt | fmt-check | lint | syntax | policy | test) ;;
  *)
    echo "Unknown shell standards subcommand: ${SUBCOMMAND}" >&2
    exit 2
    ;;
esac

project_file_list="$(mktemp)"
readonly project_file_list
trap 'rm -f -- "${project_file_list}"' EXIT
project_files > "${project_file_list}"

reject_shell_symlinks || exit 1

dialect_for() {
  if shebang_dialect "$1"; then
    return
  fi

  case "$1" in
    *.bats)
      printf 'bats'
      ;;
    *.zsh)
      printf 'zsh'
      ;;
    *)
      printf 'bash'
      ;;
  esac
}

is_glue_script() {
  case "$1" in
    scripts/* | bin/* | ci/* | tools/* | dev/*)
      return 0
      ;;
    *)
      return 1
      ;;
  esac
}

run_tool() {
  local tool="$1" file dialect
  local status=0 count=0

  while IFS= read -r -d '' file; do
    dialect="$(
      set -e
      dialect_for "${file}"
    )"
    case "${tool}:${dialect}" in
      shfmt:zsh | shellcheck:zsh | syntax:bats) continue ;;
      syntax:posix | shellcheck:posix) dialect="sh" ;;
      # ShellCheck reads Bats files, including @test, as Bash.
      shellcheck:bats) dialect="bash" ;;
      *) ;;
    esac

    count=$((count + 1))
    case "${tool}" in
      shfmt)
        shfmt "$2" "${SHFMT_FLAGS[@]}" -ln "${dialect}" "${file}" || status=1
        ;;
      shellcheck)
        shellcheck -s "${dialect}" "${file}" || status=1
        ;;
      syntax)
        if [[ "${dialect}" == zsh ]] && ! command -v zsh > /dev/null 2>&1; then
          echo "${file}: zsh is required to syntax-check zsh scripts." >&2
          status=1
        else
          "${dialect}" -n "${file}" || status=1
        fi
        ;;
      *) return 2 ;;
    esac
  done < <(shell_files)

  if [ "${count}" -eq 0 ]; then
    case "${tool}" in
      shfmt) echo "No shfmt-compatible shell files found." ;;
      shellcheck) echo "No ShellCheck-compatible shell files found." ;;
      syntax) echo "No standalone shell scripts found for syntax checks." ;;
      *) return 2 ;;
    esac
  fi

  return "${status}"
}

run_policy() {
  local status=0
  local file finding

  while IFS= read -r -d '' file; do
    is_glue_script "${file}" && [ -f "${file}" ] || continue
    if shebang_dialect "${file}" > /dev/null; then
      continue
    fi
    if has_shell_extension "${file}" || { [ -x "${file}" ] && ! has_shebang "${file}"; }; then
      echo "${file}: project glue scripts need a recognized shell shebang." >&2
      status=1
    fi
  done < "${project_file_list}"

  # A suppression names the invariant that makes the warning safe to ignore.
  while IFS= read -r -d '' file; do
    while IFS= read -r finding; do
      echo "${file#./}:${finding%%:*}: add a reason after the ShellCheck suppression:" \
        "# shellcheck disable=SC1234 # reason" >&2
      status=1
    done < <(grep -nE '^[[:space:]]*#[[:space:]]*shellcheck[[:space:]].*disable=' -- "${file}" |
      grep -vE 'disable=[^#]*#[[:space:]]*[^[:space:]]' || :)
  done < <(shell_files)

  return "${status}"
}

run_tests() {
  local files=()
  local file

  while IFS= read -r -d '' file; do
    [[ "${file}" == *.bats && -f "${file}" && ! -L "${file}" ]] || continue
    files+=("./${file}")
  done < "${project_file_list}"

  if [ "${#files[@]}" -eq 0 ]; then
    echo "No Bats tests found."
    return 0
  fi

  bats --print-output-on-failure "${files[@]}"
}

case "${SUBCOMMAND}" in
  fmt)
    run_tool shfmt -w
    ;;
  fmt-check)
    run_tool shfmt -d
    ;;
  lint)
    status=0
    run_tool shellcheck || status=1
    run_tool syntax || status=1
    run_policy || status=1
    exit "${status}"
    ;;
  syntax)
    run_tool syntax
    ;;
  policy)
    run_policy
    ;;
  test)
    run_tests
    ;;
  *) exit 2 ;;
esac

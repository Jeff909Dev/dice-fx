#!/bin/bash
# Tests remove-previous.sh and console-user.sh against fake homes and volumes in a fresh folder
# under $TMPDIR. Never touches the real home. Run with `npm run installer:test`.
set -euo pipefail

scripts="$(cd "$(dirname "$0")/../scripts" && pwd)"
root=$(mktemp -d "${TMPDIR:-/tmp}/dicefx-installer-test.XXXXXX")
trap 'rm -rf "$root"' EXIT
failed=0

pass() { echo "ok   $1"; }
fail() { echo "FAIL $1: $2"; failed=1; }

# --- remove-previous.sh: the target bundle and the development copy -------------------------
volume="$root/remove/volume"
home="$root/remove/fake-home"
for base in "$volume" "$home"; do
  mkdir -p "$base/Library/Audio/Plug-Ins/VST3/Dice FX.vst3/Contents" "$base/Library/Audio/Plug-Ins/VST3/Other.vst3"
done
out=$(/bin/sh "$scripts/remove-previous.sh" "$volume/" "Library/Audio/Plug-Ins/VST3/Dice FX.vst3" "$home")
if [ ! -e "$volume/Library/Audio/Plug-Ins/VST3/Dice FX.vst3" ] && [ ! -e "$home/Library/Audio/Plug-Ins/VST3/Dice FX.vst3" ] &&
  [ -d "$volume/Library/Audio/Plug-Ins/VST3/Other.vst3" ] && [ -d "$home/Library/Audio/Plug-Ins/VST3/Other.vst3" ]; then
  pass "remove-previous: both copies gone, neighbours kept"
else
  fail "remove-previous" "$(tree "$root/remove")"
fi
n=$(echo "$out" | grep -c "removing" || true)
[ "$n" = 2 ] && pass "remove-previous: logs each removal" || fail "remove-previous: logs each removal" "$out"
if out=$(/bin/sh "$scripts/remove-previous.sh" "$volume" "Library/Audio/Plug-Ins/VST3/Dice FX.vst3" "") && [ -z "$out" ]; then
  pass "remove-previous: nothing to remove, exit 0"
else
  fail "remove-previous: nothing to remove" "$out"
fi

# --- console-user.sh: a home from Directory Services for a real user, nothing for root ---------
. "$scripts/console-user.sh"
me=$(id -un)
home_of_me=$(user_home "$me")
[ -n "$home_of_me" ] && [ -d "$home_of_me" ] && pass "console-user: user_home finds $me's home" || fail "console-user: user_home" "got '$home_of_me' for $me"
[ -z "$(user_home no-such-user-dicefx 2>/dev/null)" ] && pass "console-user: no home for an unknown user" || fail "console-user: unknown user" "got a home"

# --- every install script parses -----------------------------------------------------------
for f in "$scripts"/*; do
  shell=sh
  head -1 "$f" | grep -q bash && shell=bash
  if $shell -n "$f" 2>/dev/null; then pass "syntax: $(basename "$f")"; else fail "syntax: $(basename "$f")" "$shell -n failed"; fi
done

# --- the build installs the UI's packages only into a folder of its own ----------------------
if node --test "$scripts/../../scripts/ui-deps.test.mjs" >/dev/null 2>&1; then pass "ui-deps: npm ci never runs through a linked ui/node_modules"; else fail "ui-deps" "$(node --test "$scripts/../../scripts/ui-deps.test.mjs" 2>&1 | grep -E 'not ok|Error' | head -3)"; fi

exit "$failed"

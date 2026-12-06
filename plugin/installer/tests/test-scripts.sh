#!/bin/bash
# Tests the install scripts (remove-previous.sh, migrate-data.sh, console-user.sh, the product.sh
# that build-installer.mjs writes) against fake homes and volumes in a fresh folder under $TMPDIR,
# and the installer's names. Never touches the real home. Run with `npm run installer:test`.
set -euo pipefail

installer="$(cd "$(dirname "$0")/.." && pwd)"
scripts="$installer/scripts"
root=$(mktemp -d "${TMPDIR:-/tmp}/dicefx-installer-test.XXXXXX")
trap 'rm -rf "$root"' EXIT
failed=0

pass() { echo "ok   $1"; }
fail() { echo "FAIL $1: $2"; failed=1; }

# The scripts as a component package holds them, with the product.sh of a product called "New Name"
# that was called "Old Name" and "Older" before.
pkg="$root/scripts"
cp -R "$scripts" "$pkg"
if ! INSTALLER="$installer" node --input-type=module -e '
  const { productSh } = await import(process.env.INSTALLER + "/product-sh.mjs")
  process.stdout.write(productSh({ name: "New Name", previous: ["Old Name", "Older"], bundleId: "com.example.ours" }))
' >"$pkg/product.sh" 2>"$root/product-sh.err"; then
  fail "product.sh: product-sh.mjs writes it" "$(grep -m1 Error "$root/product-sh.err")"
elif (. "$pkg/product.sh" &&[ "$product_name" = "New Name" ] && [ "$bundle_id" = com.example.ours ] &&
  [ "$(each_previous_name echo)" = "$(printf 'Old Name\nOlder')" ]); then
  pass "product.sh: the name, the bundle id and each previous name"
else
  fail "product.sh" "$(cat "$pkg/product.sh")"
fi

# A bundle at $1 whose Info.plist says CFBundleIdentifier $2.
bundle() {
  mkdir -p "$1/Contents"
  printf '<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>%s</string></dict></plist>\n' "$2" >"$1/Contents/Info.plist"
}

# --- remove-previous.sh: the bundle under the product's name, and any other with its bundle id ---
volume="$root/remove/volume"
home="$root/remove/fake-home"
vst3="Library/Audio/Plug-Ins/VST3"
bundle "$volume/$vst3/New Name.vst3" com.example.ours
bundle "$volume/$vst3/Old Name.vst3" com.example.ours
bundle "$volume/$vst3/Other.vst3" com.example.other
mkdir -p "$volume/$vst3/No Plist.vst3/Contents"
mkdir -p "$home/$vst3/New Name.vst3/Contents" # broken: no Info.plist, still the product's name
bundle "$home/$vst3/Older.vst3" com.example.ours
bundle "$home/$vst3/Ours.component" com.example.ours
out=$(/bin/sh "$pkg/remove-previous.sh" "$volume/" "$vst3" vst3 "$home")
left=$(cd "$root/remove" && find . -name '*.vst3' -o -name '*.component' | sort | tr '\n' ' ')
if [ "$left" = "./fake-home/$vst3/Ours.component ./volume/$vst3/No Plist.vst3 ./volume/$vst3/Other.vst3 " ]; then
  pass "remove-previous: the product's bundles gone under any name in both places, other bundles kept"
else
  fail "remove-previous" "left $left"
fi
n=$(echo "$out" | grep -c "New Name: removing" || true)
[ "$n" = 4 ] && pass "remove-previous: logs each removal" || fail "remove-previous: logs each removal" "$out"
if out=$(/bin/sh "$pkg/remove-previous.sh" "$volume" "$vst3" vst3 "") && [ -z "$out" ]; then
  pass "remove-previous: nothing to remove, exit 0"
else
  fail "remove-previous: nothing to remove" "$out"
fi
if out=$(/bin/sh "$pkg/remove-previous.sh" "$root/no-such-volume" "$vst3" vst3 "$root/no-such-home") && [ -z "$out" ]; then
  pass "remove-previous: no such folder, exit 0"
else
  fail "remove-previous: no such folder" "$out"
fi

# --- migrate-data.sh: the Standalone's settings move from a previous name, once ----------------
home="$root/migrate/fake-home"
support="$home/Library/Application Support"
mkdir -p "$support/Old Name"
echo old >"$support/Old Name.settings"
echo data >"$support/Old Name/file"
echo older >"$support/Older.settings"
out=$(/bin/sh "$pkg/migrate-data.sh" "$home" 2>&1) || true
if [ "$(cat "$support/New Name.settings" 2>/dev/null)" = old ] && [ "$(cat "$support/New Name/file")" = data ] &&
  [ ! -e "$support/Old Name.settings" ] && [ ! -e "$support/Old Name" ] && [ "$(cat "$support/Older.settings")" = older ]; then
  pass "migrate-data: the first previous name's settings and folder move, a later one never overwrites them"
else
  fail "migrate-data" "$(cd "$support" && ls -R)"
fi
n=$(echo "$out" | grep -c "New Name: moving" || true)
[ "$n" = 2 ] && pass "migrate-data: logs each move" || fail "migrate-data: logs each move" "$out"
before=$(cd "$support" && ls -R)
if out=$(/bin/sh "$pkg/migrate-data.sh" "$home") && [ -z "$out" ] && [ "$(cd "$support" && ls -R)" = "$before" ]; then
  pass "migrate-data: a second run moves nothing"
else
  fail "migrate-data: a second run" "$out"
fi
if out=$(/bin/sh "$pkg/migrate-data.sh" "") && [ -z "$out" ] && out=$(/bin/sh "$pkg/migrate-data.sh" "$root/no-such-home") && [ -z "$out" ]; then
  pass "migrate-data: no home, exit 0"
else
  fail "migrate-data: no home" "$out"
fi

# --- console-user.sh: a home from Directory Services for a real user, nothing for root ---------
. "$scripts/console-user.sh"
me=$(id -un)
home_of_me=$(user_home "$me")
[ -n "$home_of_me" ] && [ -d "$home_of_me" ] && pass "console-user: user_home finds $me's home" || fail "console-user: user_home" "got '$home_of_me' for $me"
[ -z "$(user_home no-such-user-dicefx 2>/dev/null)" ] && pass "console-user: no home for an unknown user" || fail "console-user: unknown user" "got a home"

# --- every install script parses, product.sh too -------------------------------------------
for f in "$pkg"/*; do
  shell=sh
  head -1 "$f" | grep -q bash && shell=bash
  if $shell -n "$f" 2>/dev/null; then pass "syntax: $(basename "$f")"; else fail "syntax: $(basename "$f")" "$shell -n failed"; fi
done

# --- node tests: the installer's names, and the UI's packages only into a folder of its own ----
if node --test "$installer/tests/names.test.mjs" >/dev/null 2>&1; then pass "names: the installer says the product's name and no old one"; else fail "names" "$(node --test "$installer/tests/names.test.mjs" 2>&1 | grep -E 'not ok|Error|expected|actual' | head -6)"; fi
if node --test "$installer/../scripts/ui-deps.test.mjs" >/dev/null 2>&1; then pass "ui-deps: npm ci never runs through a linked ui/node_modules"; else fail "ui-deps" "$(node --test "$installer/../scripts/ui-deps.test.mjs" 2>&1 | grep -E 'not ok|Error' | head -3)"; fi

exit "$failed"

#!/bin/sh
# Usage: remove-previous.sh <target volume> <folder from the volume root> <extension> [<home>]
#
# Installer overlays a payload on whatever sits at the destination, so files left from an older
# bundle would stay inside the new one and break its code-signature seal (Stepista audit D5-9).
# This clears <volume>/<folder> and, given a home, <home>/<folder>, where `npm run plugin:full`
# puts the development copy. It removes the bundle under the product's name and every other
# *.<extension> whose CFBundleIdentifier is the product's. A bundle left under a name the product
# had before goes too, so a DAW never lists it twice. product.sh gives the name and the id.
# Every removal is logged; Installer writes the output to /var/log/install.log.
set -eu
here=$(dirname "$0")
. "$here/product.sh"

volume="${1%/}"
folder="$2"
extension="$3"
home="${4:-}"

remove() {
  if [ -e "$1" ] || [ -L "$1" ]; then
    echo "$product_name: removing $1"
    rm -rf "$1"
  fi
}

ours() {
  [ "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$1/Contents/Info.plist" 2>/dev/null)" = "$bundle_id" ]
}

clear_folder() {
  dir="$1/$folder"
  [ -d "$dir" ] || return 0
  remove "$dir/$product_name.$extension"
  for bundle in "$dir"/*."$extension"; do
    if [ -e "$bundle" ] && ours "$bundle"; then remove "$bundle"; fi
  done
}

clear_folder "$volume"
if [ -n "$home" ] && [ -d "$home" ]; then
  clear_folder "${home%/}"
fi
exit 0

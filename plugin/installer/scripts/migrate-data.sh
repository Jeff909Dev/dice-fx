#!/bin/sh
# Usage: migrate-data.sh <home>
#
# The Standalone keeps its settings (its audio device and its last state) in
# <home>/Library/Application Support/<name>.settings, under the product's name (JUCE's
# StandaloneFilterApp). After a rename this moves what a previous name left there, the .settings
# file and a folder of that name if there is one, to the product's name. It never overwrites: if
# the product's name already has its own, the old one stays where it is. A second run finds
# nothing to move. mv keeps the owner, so a run as root leaves the user's files theirs.
# product.sh gives the names. Every move is logged; Installer writes the output to
# /var/log/install.log.
set -eu
here=$(dirname "$0")
. "$here/product.sh"

home="${1:-}"
support="${home%/}/Library/Application Support"
[ -n "$home" ] && [ -d "$support" ] || exit 0

move() {
  if { [ -e "$1" ] || [ -L "$1" ]; } && [ ! -e "$2" ] && [ ! -L "$2" ]; then
    echo "$product_name: moving $1 to $2"
    mv "$1" "$2"
  fi
}

from() {
  move "$support/$1.settings" "$support/$product_name.settings"
  move "$support/$1" "$support/$product_name"
}

each_previous_name from
exit 0

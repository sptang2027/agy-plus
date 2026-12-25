#!/bin/bash
# Double-click to update AGY Plus (macOS only)
set -u
cd "$(dirname "$0")" || exit 1

echo
echo "======================================"
echo "  AGY Plus · Update (macOS)"
echo "======================================"
echo

chmod +x mac/update.sh mac/install.sh 2>/dev/null

if ./mac/update.sh; then
  :
else
  echo
  echo "❌ Update failed. Please share the output above."
fi

echo
read -r -n 1 -s -p "Press any key to close..."
echo

#!/bin/bash
# Double-click to install AGY Plus (macOS only)
set -u
cd "$(dirname "$0")" || exit 1

echo
echo "======================================"
echo "  AGY Plus · Install (macOS)"
echo "======================================"
echo

chmod +x mac/install.sh mac/uninstall.sh mac/update.sh 2>/dev/null

if ./mac/install.sh; then
  :
else
  echo
  echo "❌ Installation failed. Please share the output above."
fi

echo
read -r -n 1 -s -p "Press any key to close..."
echo

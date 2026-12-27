#!/usr/bin/env bash
# Build, pack, install (skip broken uninstall), and launch on the TV.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TOOLS="$HOME/.tizen-extension-platform/server/sdktools/data/tools"
SDB="$TOOLS/sdb"
TZ="$TOOLS/tizen-core/tz"
DEVICE="${1:-${TV_DEVICE:-}}"
if [[ -z "$DEVICE" ]]; then
  echo "Usage: $0 <tv-ip>:26101   (or set TV_DEVICE)" >&2
  exit 1
fi
APP_ID="DFhhKEiLw7.TizenIPTV"
WGT="$ROOT/Debug/TizenIPTV.wgt"
REMOTE_WGT="/home/owner/share/tmp/sdk_tools/tmp/TizenIPTV.wgt"

cd "$ROOT"
npm run build
"$TZ" pack -w "$ROOT"

"$SDB" connect "$DEVICE" || true
"$SDB" -s "$DEVICE" push "$WGT" "$REMOTE_WGT"
"$SDB" -s "$DEVICE" shell 0 vd_appinstall "$APP_ID" "$REMOTE_WGT"
"$TZ" run -w "$ROOT" -e "$DEVICE"

echo "Launched $APP_ID on $DEVICE"

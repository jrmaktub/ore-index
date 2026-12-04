#!/bin/bash
# Installs a macOS launchd job that runs chainlink-run.sh every 4 hours. Remove with: scripts/chainlink-schedule.sh remove
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PLIST="$HOME/Library/LaunchAgents/net.oreindex.chainlink.plist"
if [ "${1:-}" = "remove" ]; then launchctl unload "$PLIST" 2>/dev/null; rm -f "$PLIST"; echo removed; exit 0; fi
cat > "$PLIST" <<PL
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>net.oreindex.chainlink</string>
  <key>ProgramArguments</key><array><string>$ROOT/scripts/chainlink-run.sh</string></array>
  <key>StartInterval</key><integer>14400</integer>
  <key>RunAtLoad</key><true/>
  <key>StandardOutPath</key><string>$HOME/.oreindex-keys/chainlink.log</string>
  <key>StandardErrorPath</key><string>$HOME/.oreindex-keys/chainlink.log</string>
</dict></plist>
PL
launchctl unload "$PLIST" 2>/dev/null; launchctl load "$PLIST" && echo "installed: runs now and every 4 hours (log: ~/.oreindex-keys/chainlink.log)"

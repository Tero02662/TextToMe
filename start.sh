#!/usr/bin/env bash
# TextToMe — one-click launcher for the chat-video studio.
# Starts the local server and opens the studio in your browser.
set -euo pipefail
cd "$(dirname "$0")"
exec python3 app.py "$@"
#!/bin/bash
# Double-click this file to install Nova Code into your Applications folder.
cd "$(dirname "$0")"
osascript -e 'quit app "Nova Code"' 2>/dev/null; sleep 1
export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.npm-global/bin:$PATH"
echo ""
echo "  ✦  N O V A   C O D E  —  installing"
echo ""
if ! command -v npm >/dev/null; then
  echo "Node.js is missing. Install it from https://nodejs.org (LTS), then double-click this file again."
  open https://nodejs.org; read -p "Press Enter to close"; exit 1
fi
npm install || { echo "npm install failed — copy the text above and send it to Claude."; read -p "Press Enter to close"; exit 1; }
CSC_IDENTITY_AUTO_DISCOVERY=false npx electron-builder --mac --dir || { echo "Build failed — copy the text above and send it to Claude."; read -p "Press Enter to close"; exit 1; }
APP=$(ls -d dist/mac*/"Nova Code.app" | head -1)
rm -rf "/Applications/Nova Code.app"
cp -R "$APP" /Applications/ && xattr -cr "/Applications/Nova Code.app"
command -v claude >/dev/null || echo "Tip: Nova's build engine needs Claude Code: npm install -g @anthropic-ai/claude-code, then run 'claude' once to log in."
echo ""
echo "  ✦  Done! Nova Code is in your Applications folder. Opening it now…"
open "/Applications/Nova Code.app"

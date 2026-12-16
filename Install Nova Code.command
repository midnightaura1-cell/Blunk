#!/bin/bash
# Double-click this file to install Nova Code into your Applications folder.
# Node.js 26.13.1 is downloaded from nodejs.org, checked, and built into the app — nothing else to install.
cd "$(dirname "$0")"
osascript -e 'quit app "Nova Code"' 2>/dev/null; sleep 1
echo ""
echo "  ✦  N O V A   C O D E  —  installing"
echo ""
NODE_V=26.13.1
case "$(uname -m)" in
  arm64) ARCH=arm64; SUM=aec2514ea1ceb2ba52455e9ec65986f6749a06dd759e5db2a72e6889668c9735 ;;
  *)     ARCH=x64;   SUM=82bb96078a24ca50b9c9a38f2379e6be6d87171fcd400fc14c8934b3bce96e2f ;;
esac
if [ ! -x runtime/node/bin/node ] || [ "$(runtime/node/bin/node -v 2>/dev/null)" != "v$NODE_V" ]; then
  echo "  Getting Nova's built-in Node.js $NODE_V ($ARCH)…"
  TGZ="node-v$NODE_V-darwin-$ARCH.tar.gz"
  curl -fL --progress-bar -o "/tmp/$TGZ" "https://nodejs.org/dist/v$NODE_V/$TGZ" || { echo "Download failed — check your internet and try again."; read -p "Press Enter to close"; exit 1; }
  if [ "$(shasum -a 256 "/tmp/$TGZ" | cut -d' ' -f1)" != "$SUM" ]; then echo "Download check failed (checksum mismatch) — not installing it."; rm -f "/tmp/$TGZ"; read -p "Press Enter to close"; exit 1; fi
  rm -rf runtime/node && mkdir -p runtime/node && tar xzf "/tmp/$TGZ" -C runtime/node --strip-components=1 && rm -f "/tmp/$TGZ"
  echo "  ✓ Node.js $NODE_V ready"
fi
export PATH="$PWD/runtime/node/bin:$PATH"
npm install || { echo "npm install failed — copy the text above if you need help."; read -p "Press Enter to close"; exit 1; }
CSC_IDENTITY_AUTO_DISCOVERY=false npx electron-builder --mac --dir || { echo "Build failed — copy the text above if you need help."; read -p "Press Enter to close"; exit 1; }
APP=$(ls -d dist/mac*/"Nova Code.app" | head -1)
rm -rf "/Applications/Nova Code.app"
cp -R "$APP" /Applications/ && xattr -cr "/Applications/Nova Code.app"
echo ""
echo "  ✦  Done! Nova Code (with Node.js $NODE_V built in) is in your Applications folder. Opening it now…"
open "/Applications/Nova Code.app"

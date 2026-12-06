#!/usr/bin/env bash
# Selects the newest stable (non-beta) Xcode installed on the macOS runner (the jobs run on the `xcode-27`
# image, whose default is not always the newest). App Store Connect wants apps built with the newest iOS SDK
# (iOS 27 SDK from April 2027).
# MIN_IOS_SDK=<major>: warn when the selected SDK is older than that.
set -euo pipefail
echo "Installed:"
ls -d /Applications/Xcode*.app 2>/dev/null || true
best=$(ls -d /Applications/Xcode_*.app 2>/dev/null \
  | sed -nE 's#^/Applications/Xcode_([0-9]+(\.[0-9]+)*)\.app$#\1#p' \
  | sort -V | tail -1)
if [ -n "$best" ]; then
  sudo xcode-select -s "/Applications/Xcode_$best.app"
fi
xcodebuild -version
sdk=$(xcrun --sdk iphoneos --show-sdk-version)
echo "iOS SDK $sdk"
if [ -n "${MIN_IOS_SDK:-}" ] && [ "${sdk%%.*}" -lt "$MIN_IOS_SDK" ]; then
  echo "::warning::Built with the iOS $sdk SDK; App Store Connect requires the iOS $MIN_IOS_SDK SDK (Xcode $MIN_IOS_SDK) from April 2027, and this runner has no newer Xcode."
fi

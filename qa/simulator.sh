set -euo pipefail
work="$RUNNER_TEMP/framecut-web-check"
app="$work/Probe.app"
mkdir -p "$app"
phone="$(xcrun simctl list -j devices available | python3 -c 'import json,sys; ds=json.load(sys.stdin)["devices"]; names=sorted((k for k in ds if ".iOS-" in k),key=lambda x:tuple(int(n) for n in x.split("iOS-")[1].split("-")),reverse=True); print(next(d["udid"] for k in names for d in ds[k] if d["name"].startswith("iPhone")))')"
xcrun simctl list devices | grep "$phone"
xcrun simctl boot "$phone" || true
sdk="$(xcrun --sdk iphonesimulator --show-sdk-path)"
xcrun --sdk iphonesimulator swiftc -swift-version 5 -target "$(uname -m)-apple-ios17.0-simulator" -sdk "$sdk" -framework UIKit -framework WebKit qa/main.swift -o "$app/Probe"
python3 - "$app/Info.plist" <<'PY'
import plistlib,sys
with open(sys.argv[1],'wb') as f: plistlib.dump(dict(CFBundleName='FramecutCheck',CFBundleIdentifier='app.framecut.webcheck',CFBundleVersion='1',CFBundleShortVersionString='1.0',CFBundleExecutable='Probe',CFBundlePackageType='APPL',MinimumOSVersion='17.0',UIDeviceFamily=[1],CFBundleSupportedPlatforms=['iPhoneSimulator'],UILaunchScreen={}),f)
PY
cp qa/scenario.js "$app/scenario.js"
codesign --force --sign - "$app"
xcrun simctl bootstatus "$phone" -b
xcrun simctl install "$phone" "$app"
xcrun simctl launch "$phone" app.framecut.webcheck
container="$(xcrun simctl get_app_container "$phone" app.framecut.webcheck data)"
for n in {1..100}; do
  if [[ -s "$container/Documents/verdict.txt" ]]; then cat "$container/Documents/verdict.txt"; grep -q '^PASS' "$container/Documents/verdict.txt"; exit; fi
  sleep 2
done
echo 'The iPhone did not deliver an export verdict'; exit 1

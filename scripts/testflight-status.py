#!/usr/bin/env python3
"""Print the TestFlight state of the app's latest builds and beta groups (App Store Connect API).

Reads APPSTORE_KEY_ID, APPSTORE_ISSUER_ID, APPSTORE_PRIVATE_KEY and BUNDLE_ID from the environment.
The repository is public, so this prints states and counts only: never tester names or e-mail addresses.
"""
import json
import os
import sys
import time
import urllib.error
import urllib.request

import jwt  # PyJWT

API = "https://api.appstoreconnect.apple.com"


def token():
    now = int(time.time())
    return jwt.encode(
        {"iss": os.environ["APPSTORE_ISSUER_ID"], "iat": now, "exp": now + 900, "aud": "appstoreconnect-v1"},
        os.environ["APPSTORE_PRIVATE_KEY"],
        algorithm="ES256",
        headers={"kid": os.environ["APPSTORE_KEY_ID"], "typ": "JWT"},
    )


TOKEN = token()


def get(path):
    req = urllib.request.Request(API + path, headers={"Authorization": f"Bearer {TOKEN}"})
    try:
        with urllib.request.urlopen(req) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:
        print(f"GET {path.split('?')[0]} -> HTTP {e.code}: {e.read().decode()[:400]}")
        return {"data": []}


def main():
    bundle = os.environ.get("BUNDLE_ID") or "app.cardfall.scanner"
    apps = get(f"/v1/apps?filter[bundleId]={bundle}")["data"]
    if not apps:
        sys.exit("No app record for the configured bundle id")
    app_id = apps[0]["id"]
    print("App record found")

    print("\n== Latest builds ==")
    builds = get(
        f"/v1/builds?filter[app]={app_id}&sort=-uploadedDate&limit=6"
        "&include=buildBetaDetail,preReleaseVersion"
    )
    inc = {(i["type"], i["id"]): i["attributes"] for i in builds.get("included", [])}
    for b in builds["data"]:
        a = b["attributes"]
        rel = b["relationships"]
        pre = inc.get(("preReleaseVersions", (rel["preReleaseVersion"].get("data") or {}).get("id")), {})
        beta = inc.get(("buildBetaDetails", (rel["buildBetaDetail"].get("data") or {}).get("id")), {})
        print(
            f"{pre.get('version', '?')} ({a.get('version')}): uploaded {a.get('uploadedDate')}, "
            f"processing={a.get('processingState')}, expired={a.get('expired')}, minOS={a.get('minOsVersion')}, "
            f"nonExemptEncryption={a.get('usesNonExemptEncryption')}, "
            f"internal={beta.get('internalBuildState')}, external={beta.get('externalBuildState')}"
        )
        individual = get(f"/v1/builds/{b['id']}/individualTesters?limit=50")["data"]
        if individual:
            print(f"    individual testers on this build: {len(individual)}")

    print("\n== Beta groups ==")
    for g in get(f"/v1/apps/{app_id}/betaGroups?limit=50")["data"]:
        a = g["attributes"]
        kind = "internal" if a.get("isInternalGroup") else "external"
        gb = get(f"/v1/betaGroups/{g['id']}/builds?limit=20")["data"]
        versions = sorted(x["attributes"].get("version") for x in gb)
        testers = get(f"/v1/betaGroups/{g['id']}/betaTesters?limit=200")["data"]
        states = {}
        for t in testers:
            s = f"{t['attributes'].get('inviteType')}/{t['attributes'].get('state')}"
            states[s] = states.get(s, 0) + 1
        print(
            f"{kind} group: allBuilds={a.get('hasAccessToAllBuilds')}, publicLink={a.get('publicLinkEnabled')}, "
            f"builds={versions}, testers={len(testers)} {states}"
        )


if __name__ == "__main__":
    main()

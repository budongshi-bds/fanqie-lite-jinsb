#!/usr/bin/env python3
"""Build repo.json from tweaks/*/package.json + tweak.js.

repo.json carries each package's script inline, so jinsb can fetch the
single file as a source (Sources tab, URL ending in .json).
"""
import json
from pathlib import Path

ROOT = Path(__file__).parent


def main() -> None:
    packages = []
    for pkg_dir in sorted((ROOT / "tweaks").iterdir()):
        meta = json.loads((pkg_dir / "package.json").read_text(encoding="utf-8"))
        meta["script"] = (pkg_dir / "tweak.js").read_text(encoding="utf-8")
        packages.append(meta)
        print(f"packed {meta['id']} {meta['version']} ({len(meta['script'])} chars)")
    repo = {
        "name": "番茄净化源",
        "description": "jinsb app tweaks: 番茄小说底栏优化 + 去广告。",
        "packages": packages,
    }
    out = ROOT / "repo.json"
    out.write_text(json.dumps(repo, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"wrote {out} ({out.stat().st_size} bytes)")


if __name__ == "__main__":
    main()

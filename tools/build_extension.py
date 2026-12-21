"""按扩展清单将运行文件复制到 dist，直接加载该目录即可。"""
import json
from pathlib import Path
import shutil

import build_ui


def main():
    root = Path(__file__).resolve().parents[1]
    manifest = json.loads((root / "manifest.json").read_text(encoding="utf-8"))
    build_ui.main()
    files = {manifest["background"]["service_worker"], *manifest["icons"].values()}
    for group in manifest["content_scripts"]:
        files.update(group["js"])
    output = root / "dist"
    files.add("manifest.json")
    for name in sorted(files):
        target = output / name
        target.parent.mkdir(parents=True, exist_ok=True)
        if not target.exists() or target.read_bytes() != (root / name).read_bytes():
            temporary = target.with_suffix(target.suffix + ".tmp")
            shutil.copyfile(root / name, temporary)
            temporary.replace(target)
    print(output)


if __name__ == "__main__":
    main()

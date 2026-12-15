"""将界面源文件打包为扩展加载的 ui-assets.js。"""

import json
from pathlib import Path


def main():
    project = Path(__file__).resolve().parent
    source = project / "ui-source"
    assets = {
        name: json.dumps((source / f"panel.{name}").read_text(encoding="utf-8"),
                         ensure_ascii=False)
        for name in ("css", "html")
    }
    javascript = (
        "// 由 build_ui.py 生成。请编辑 ui-source 中的 CSS 和 HTML。\n"
        "globalThis.__TK_ASSETS__ = {\n"
        f"  css: {assets['css']},\n"
        f"  html: {assets['html']}\n"
        "};\n"
    )
    (project / "ui-assets.js").write_bytes(javascript.encode("utf-8"))


if __name__ == "__main__":
    main()

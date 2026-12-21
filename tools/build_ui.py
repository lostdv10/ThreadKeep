"""将界面源文件打包为扩展加载的 ui-assets.js。"""

import json
from pathlib import Path


def main():
    project = Path(__file__).resolve().parents[1]
    source = project / "src/ui"
    assets = {
        name: json.dumps((source / f"panel.{name}").read_text(encoding="utf-8"),
                         ensure_ascii=False)
        for name in ("css", "html")
    }
    javascript = (
        "// 由 build_ui.py 生成。请编辑 src/ui 中的 CSS 和 HTML。\n"
        "globalThis.__TK_ASSETS__ = {\n"
        f"  css: {assets['css']},\n"
        f"  html: {assets['html']}\n"
        "};\n"
    )
    output = source / "ui-assets.js"
    data = javascript.encode("utf-8")
    if not output.exists() or output.read_bytes() != data:
        temporary = output.with_suffix(".js.tmp")
        temporary.write_bytes(data)
        temporary.replace(output)


if __name__ == "__main__":
    main()

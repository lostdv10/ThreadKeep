# ThreadKeep

**v3.2.0** · [开发日志](docs/changelog.html) · [开发计划](#开发计划) · [本地开发](#本地开发)

把 ChatGPT、DeepSeek 和 Claude 的网页对话保存为 Markdown，适合在 Obsidian 中归档，也可以生成 ZIP 保存图片和调试样本。

| 功能 | ChatGPT | DeepSeek / Claude |
| --- | --- | --- |
| 自动遍历历史、仅导出当前已渲染消息 | 支持 | 支持 |
| 标准 Markdown、Obsidian、可选 YAML 属性 | 支持 | 支持 |
| 消息正文 HTML 样本 | 支持 | 支持 |
| 空回复补采、起点检查 | 支持 | 暂不支持 |
| 下载图片到 ZIP | 支持 | 暂不支持 |

普通附件不打包。网页可能按滚动位置卸载消息，长对话导出后请核对首尾和条数，等待 AI 回复结束再导出。

## 安装与使用

1. 下载项目源码并解压。打开 Chrome 的 `chrome://extensions` 或 Edge 的 `edge://extensions`，打开开发者模式。
2. 选择「加载已解压的扩展程序」，选中包含 `manifest.json` 的项目根目录。自行构建后也可选择 `dist/`，两者只加载一份。
3. 刷新对话页，点右下角 **tk** 展开操作栏。也可以使用工具栏图标或右键菜单。

**导出对话** 可直接开始，导出过程中再次点击可取消。关闭窗口不会取消任务。**读取页面** 用于提前检查消息数量和资源概况，不下载文件。点击「读取页面」后可点击「取消读取」停止扫描或清除读取结果。仅手动读取成功的结果可在 10 分钟内复用。直接导出不会为下次导出建立缓存。页面切换、采集参数变动或当前消息校验失败时重新扫描。

## 偏好设置

| 标签 | 可以调整什么 |
| --- | --- |
| 常规 | 文件格式、导出检查、高级采集参数和开发者选项。偏好自动保存在本机。 |
| 格式 | 选择 Markdown 风格。默认保留代码语言和公式源码，引用使用脚注。文件名支持 `{title}`、`{date}`、`{platform}`，图片目录默认为 `assets`。 |
| 主题 | 八套配色，仅影响扩展界面。 |

**文件格式**　自动模式在有已下载图片或启用 HTML 采集时生成 ZIP。仅 Markdown 模式保留图片链接、暂停 HTML 采集。ZIP 模式始终生成压缩包。

**Obsidian**　支持 Callout、图片宽度和可选 YAML 属性。「格式 → 写入 YAML 属性」默认开启，启用后，可用 Bases 按平台、时间、消息数和采集状态筛选。正文保留对话元信息。标准 Markdown 使用普通标题、引用和图片链接。

**排查问题**　需要对照转换结果时，再开启「常规 → 开发者选项 → 采集 HTML」（默认关闭）。对话 ZIP 内的 `tests/local/samples.json` 含消息 HTML、Markdown 和可能的私人资源链接，分享前请检查，用完可关闭采集。

## 开发计划

已完成的工作按版本记录在[开发日志](docs/changelog.html)。下列计划按优先级排列，尚未承诺发布日期。

### 近期

- [ ] 增加长对话首尾缺失、消息顺序和空回复的回归样本。
- [ ] 在导出结果中定位异常消息，显示序号和未完成原因。
- [ ] 评估只重新采集失败消息，先验证滚动后能否准确匹配原消息。

### 后续探索

- [ ] 增量导出，处理编辑、重新生成和对话分支。
- [ ] 验证 DeepSeek、Claude 图片来源及本地归档可行性。

## 本地开发

在项目根目录执行，构建使用 Python 3，测试使用 Node.js 20 或更新版本。

```sh
python tools/build_extension.py
node --test tests/regression.test.js
```

构建会先生成界面模板，再按清单复制运行文件到 `dist/`。修改后重新构建、重新加载扩展并刷新对话页。直接加载根目录时，修改 HTML 或 CSS 后可单独执行 `python tools/build_ui.py`。

| 位置 | 内容 |
| --- | --- |
| `manifest.json` | 版本号、权限和脚本加载顺序 |
| `src/content.js`、`src/background.js` | 导出流程、菜单和后台请求 |
| `src/collector.js`、`src/resources.js`、`src/markdown.js`、`src/exporter.js` | 采集、资源处理、转换与下载 |
| `src/settings.js`、`src/ui/` | 设置默认值、联动与界面。编辑 panel.html、panel.css 和 ui.js，ui-assets.js 自动生成。 |
| `src/capture.js` | 可选 HTML 样本 |
| `tests/` | 回归测试。将含 PoolMon 表格的导出放在 `tests/local/baseline.md` 可启用本地样本测试。 |
| `docs/changelog.html` | 独立静态开发日志，可用浏览器直接打开，不随扩展加载。 |

`dist/` 和 `tests/local/` 已被 Git 忽略。版本更新时同步修改清单、README 和开发日志，回归测试会检查版本是否一致。

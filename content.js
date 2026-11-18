(() => {
  'use strict';
  // 【content.js】内容脚本入口：识别当前站点，创建右下角工具栏（导出/设置/帮助），
  // 并编排整个导出流程：采集消息 -> 转 Markdown -> 打包图片附件 -> 下载。
  //
  // 根据域名识别平台，非支持站点或已安装过则直接退出（防止重复注入）
  const host = location.hostname.toLowerCase();
  const platform = host === 'chatgpt.com' || host === 'chat.openai.com' ? 'chatgpt' :
    host === 'chat.deepseek.com' ? 'deepseek' : host === 'claude.ai' ? 'claude' : null;
  if (!platform || window.__multiAIConversationExporterInstalled) return;
  window.__multiAIConversationExporterInstalled = true;
  // 各平台的显示名、助手标题名、标题回退值
  const platformInfo = {
    chatgpt: { name: 'ChatGPT', assistant: 'ChatGPT', fallback: 'ChatGPT对话', titleSuffix: /\s*[-|–]\s*ChatGPT.*$/i },
    deepseek: { name: 'DeepSeek', assistant: 'DeepSeek', fallback: 'DeepSeek对话', titleSuffix: /\s*[-|–]\s*DeepSeek.*$/i },
    claude: { name: 'Claude', assistant: 'Claude', fallback: 'Claude对话', titleSuffix: /\s*[-|–]\s*Claude.*$/i }
  }[platform];

  // 取出 manifest 中先加载的各功能模块导出的方法
  // Feature modules are loaded before this entry by manifest.json.
  const { isVisibleImage, classifyImage, dataUrlBytes, extensionFor, getImageData,
    safeAttachmentName, getAttachmentData, findAttachmentCandidates, extensionFromMime, extensionFromBytes, imageCounts } = globalThis.__MAIE_RESOURCES__;
  const { roleOf, findBody, collectPlatformMessages, findPlatformScrollContainer,
    collectPlatformMessagesAcrossHistory, collectMessages, findTimelineScroller,
    collectMessagesAcrossHistory } = globalThis.__MAIE_CREATE_COLLECTOR__(platform, isVisibleImage);
  const { escapeCell, markdownNode, escapeHtmlText, userQuestionHeading,
    extractMessageMedia, classifyUserMessage, wrapUserCallout } = globalThis.__MAIE_CREATE_MARKDOWN__(platform);
  const { cleanName, getConversationTitle, downloadTextFile, crc32, zipStore, zipStoreAsync } = globalThis.__MAIE_CREATE_EXPORTER__(platformInfo, platform);

  // 右下角悬浮工具栏；只有用户点击导出后才会扫描消息，保持启动轻量
  // Shared lower-right floating controls; message scanning happens only after the user clicks Export.
  const toolbar = document.createElement('div');
  toolbar.id = 'cgpt-exporter-toolbar';
  Object.assign(toolbar.style, {
    position: 'fixed', display: 'flex', alignItems: 'center', justifyContent: 'flex-end',
    gap: '7px', width: 'fit-content', maxWidth: 'calc(100% - 24px)',
    right: '20px', bottom: '112px', margin: '0', padding: '5px', zIndex: '2147483000',
    border: '1px solid var(--border, rgba(128,128,128,.25))', borderRadius: '12px',
    background: 'var(--main-surface-primary, rgba(32,33,35,.94))',
    boxShadow: '0 2px 9px rgba(0,0,0,.10)'
  });
  // 创建统一样式的工具栏按钮（含悬停效果）
  const makeToolButton = (label, title) => {
    const b = document.createElement('button'); b.type = 'button'; b.textContent = label; b.title = title;
    Object.assign(b.style, {
      border: '0', borderRadius: '8px', padding: '8px 11px', cursor: 'pointer',
      background: 'transparent', color: 'var(--text-primary, #fff)',
      font: '600 13px/1.2 system-ui, sans-serif', whiteSpace: 'nowrap'
    });
    b.addEventListener('mouseenter', () => b.style.background = 'var(--surface-tertiary, rgba(128,128,128,.2))');
    b.addEventListener('mouseleave', () => b.style.background = 'transparent');
    return b;
  };
  // 主按钮：导出对话（蓝底白字）；另有设置、帮助/诊断按钮
  const button = makeToolButton('导出对话', `导出当前页面的 ${platformInfo.name} 对话（无资源时为 Markdown，有图片或附件时为 ZIP）`);
  button.style.background = '#1769e0'; button.style.color = '#fff';
  const settingsButton = makeToolButton('⚙', '导出设置：图片和附件（ChatGPT 支持）');
  settingsButton.setAttribute('aria-label', '采集设置');
  const helpButton = makeToolButton('帮助 / 诊断', '查看格式说明、版本历史和导出诊断');
  toolbar.append(button, settingsButton, helpButton);

  // 保持轻量：不监听整个文档，仅每 2 秒检查一次工具栏是否仍在页面上（站点切换页面时会重建外壳），不读取任何消息内容
  // Keep startup cheap: never observe the whole document subtree. Each supported
  // site may replace its app shell during SPA navigation; this 2s check repairs
  // only the toolbar and never scans messages or conversation content.
  function ensureToolbarAttached() {
    // Keep the fixed toolbar outside the site's replaceable conversation tree.
    const root = document.documentElement || document.body;
    if (root && toolbar.parentElement !== root) root.appendChild(toolbar);
  }
  ensureToolbarAttached();
  window.setInterval(ensureToolbarAttached, 2000);


  // 设置面板：读取已保存设置并渲染；DeepSeek / Claude 隐藏“导出图片和附件”选项（仅 ChatGPT 支持）
  const settingsStore = globalThis.__MAIE_SETTINGS__;
  let exportSettings = settingsStore.defaults();
  settingsStore.load(value => { exportSettings = value; renderSettings(); });
  // 创建设置面板容器（样式）；其 HTML 结构在下方
  const settingsPanel = document.createElement('div');
  Object.assign(settingsPanel.style, { display:'none', position:'absolute', right:'0', bottom:'calc(100% + 6px)', top:'auto', zIndex:'1000', width:'260px', padding:'12px', border:'1px solid var(--border,rgba(128,128,128,.3))', borderRadius:'12px', background:'var(--main-surface-primary,#202123)', color:'var(--text-primary,#fff)', boxShadow:'0 8px 28px rgba(0,0,0,.22)', font:'13px/1.55 system-ui,sans-serif' });
  settingsPanel.style.width = '300px';
  settingsPanel.innerHTML = `
    <strong style="font-size:14px">导出设置</strong>
    <div style="margin:10px 0 6px;font-weight:600">历史采集</div>
    <label style="display:flex;gap:8px;align-items:center;margin:6px 0"><input type="radio" name="history-mode" value="auto" data-history> 自动遍历历史（推荐）</label>
    <label style="display:flex;gap:8px;align-items:center;margin:6px 0"><input type="radio" name="history-mode" value="loaded" data-history> 仅采集当前已加载消息</label>
    <div style="margin:12px 0 6px;font-weight:600">导出内容</div>
    <label data-assets-row style="display:flex;gap:8px;align-items:center;margin:6px 0"><input type="checkbox" data-assets> 导出图片和附件</label>
    <label style="display:flex;gap:8px;align-items:center;margin:6px 0"><input type="checkbox" data-citations> 保留来源引用</label>
    <label style="display:flex;gap:8px;align-items:center;margin:6px 0"><input type="checkbox" data-metadata> 导出对话元信息</label>
    <div style="margin:12px 0 6px;font-weight:600">Markdown 格式</div>
    <label style="display:flex;gap:8px;align-items:center;margin:6px 0"><input type="checkbox" data-question> 用户提问使用红色一级标题</label>
    <label style="display:flex;gap:8px;align-items:center;margin:6px 0"><input type="checkbox" data-feedback> 用户反馈使用 Callout</label>
    <div style="margin:12px 0 6px;font-weight:600">资源目录</div>
    <label style="display:block;margin:6px 0">图片目录<input data-image-dir type="text" spellcheck="false" style="display:block;box-sizing:border-box;width:100%;margin-top:4px;padding:6px;border:1px solid var(--border,rgba(128,128,128,.3));border-radius:6px;background:var(--surface-secondary,rgba(128,128,128,.12));color:inherit"></label>
    <label style="display:block;margin:6px 0">附件目录<input data-attachment-dir type="text" spellcheck="false" style="display:block;box-sizing:border-box;width:100%;margin-top:4px;padding:6px;border:1px solid var(--border,rgba(128,128,128,.3));border-radius:6px;background:var(--surface-secondary,rgba(128,128,128,.12));color:inherit"></label>
    <div data-settings-note style="color:var(--text-secondary,#999);font-size:11px;margin-top:10px">设置保存在本地浏览器。不同网站支持的资源类型可能不同。</div>`;
  if (platform !== 'chatgpt') settingsPanel.querySelector('[data-assets-row]').style.display = 'none';
  toolbar.appendChild(settingsPanel);
  // 保存设置：先规范化再写入存储
  function saveSettings() { exportSettings = settingsStore.normalize(exportSettings); settingsStore.save(exportSettings); }
  // 把当前设置回显到面板控件上
  function renderSettings() {
    settingsPanel.querySelector('[data-assets]').checked = exportSettings.includeAssets !== false;
    settingsPanel.querySelector('[data-citations]').checked = exportSettings.includeCitations !== false;
    settingsPanel.querySelector('[data-metadata]').checked = exportSettings.includeMetadata !== false;
    settingsPanel.querySelector('[data-question]').checked = exportSettings.questionHeading !== false;
    settingsPanel.querySelector('[data-feedback]').checked = exportSettings.feedbackCallout !== false;
    settingsPanel.querySelector('[data-image-dir]').value = exportSettings.imageDirectory || 'images';
    settingsPanel.querySelector('[data-attachment-dir]').value = exportSettings.attachmentDirectory || 'attachments';
    settingsPanel.querySelectorAll('[data-history]').forEach(input => { input.checked = input.value === (exportSettings.historyMode || 'auto'); });
  }
  // 点击齿轮按钮：切换面板显示（阻止冒泡以免被全局点击立即关闭）
  settingsButton.addEventListener('click', event => { event.stopPropagation(); renderSettings(); settingsPanel.style.display = settingsPanel.style.display === 'none' ? 'block' : 'none'; });
  settingsPanel.addEventListener('click', event => event.stopPropagation());
  // 设置面板选项被选中时的高亮样式
  const settingsStyle = document.createElement('style');
  settingsStyle.textContent = `
    #cgpt-exporter-toolbar [data-settings-panel] label { cursor:pointer; border:1px solid transparent; border-radius:7px; padding:5px 7px; transition:background .12s,border-color .12s; }
    #cgpt-exporter-toolbar [data-settings-panel] label:has(input:checked) { background:rgba(23,105,224,.17); border-color:rgba(65,145,255,.75); }
    #cgpt-exporter-toolbar [data-settings-panel] input { accent-color:#3985ed; }
    #cgpt-exporter-toolbar [data-settings-panel] input:focus-visible { outline:2px solid #3985ed; outline-offset:2px; }
  `;
  document.documentElement.appendChild(settingsStyle);
  settingsPanel.setAttribute('data-settings-panel', '');
  // 控件变化：同步到 exportSettings 并保存
  settingsPanel.addEventListener('change', e => {
    if (e.target.matches('[data-assets]')) exportSettings.includeAssets = e.target.checked;
    if (e.target.matches('[data-citations]')) exportSettings.includeCitations = e.target.checked;
    if (e.target.matches('[data-metadata]')) exportSettings.includeMetadata = e.target.checked;
    if (e.target.matches('[data-question]')) exportSettings.questionHeading = e.target.checked;
    if (e.target.matches('[data-feedback]')) exportSettings.feedbackCallout = e.target.checked;
    if (e.target.matches('[data-history]')) exportSettings.historyMode = e.target.value;
    if (e.target.matches('[data-image-dir]')) exportSettings.imageDirectory = e.target.value;
    if (e.target.matches('[data-attachment-dir]')) exportSettings.attachmentDirectory = e.target.value;
    saveSettings();
  });
  // 点击面板外部区域时关闭设置面板
  document.addEventListener('click', e => { if (!settingsPanel.contains(e.target) && e.target !== settingsButton) settingsPanel.style.display = 'none'; });

  // 帮助 / 诊断弹层：全屏遮罩 + 居中面板
  const helpOverlay = document.createElement('div');
  helpOverlay.id = 'cgpt-exporter-help';
  Object.assign(helpOverlay.style, {
    display: 'none', position: 'fixed', inset: '0', zIndex: '2147483647',
    background: 'rgba(0,0,0,.48)', alignItems: 'center', justifyContent: 'center', padding: '20px'
  });
  const helpPanel = document.createElement('section');
  Object.assign(helpPanel.style, {
    width: 'min(680px, 100%)', maxHeight: 'min(84vh, 820px)', overflow: 'auto',
    background: 'var(--main-surface-primary, #202123)', color: 'var(--text-primary, #fff)',
    border: '1px solid var(--border, rgba(128,128,128,.3))', borderRadius: '16px',
    padding: '22px', boxShadow: '0 18px 60px rgba(0,0,0,.35)',
    font: '14px/1.65 system-ui, sans-serif'
  });
  helpPanel.innerHTML = `
    <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:12px">
      <strong style="font-size:18px">多平台 AI 对话导出器 · v2.4.0</strong>
      <button type="button" data-close-help style="border:0;border-radius:8px;padding:6px 10px;cursor:pointer;background:var(--surface-tertiary,rgba(128,128,128,.2));color:inherit">关闭</button>
    </div>
    <p>面向 Obsidian 的多平台 AI 对话归档工具，支持 ChatGPT、DeepSeek 和 Claude。各网站使用独立的页面识别与导出逻辑。ChatGPT 支持图片、附件、数学公式和来源引用；DeepSeek / Claude 当前以文字导出为主。</p>
    <h3 style="font-size:14px;margin:16px 0 5px">用户消息分类</h3>
    <ul><li><b>用户提问</b>：默认类别，全文作为红色一级标题显示，包含普通提问、追问、补充条件、确认和其他用户消息。</li><li><b>用户反馈</b>：识别跨平台的操作结果和诊断材料，包括 Windows / Linux / macOS 终端输出、浏览器控制台、软件日志、异常堆栈、系统信息和网络/API 结果；以二级标题“用户反馈”加 Callout 显示，正文整体放入 text 代码块，按原始文本保留，避免 Markdown 误解析。无法确认时默认归为用户提问。</li></ul>
    <p>用户提问以红色一级标题显示；用户操作反馈保留 Obsidian 原生 Callout，正文整体放入代码块；背景和边框覆盖整条消息，不只是标签。图片统一放入 images/ 根目录，以 user-、generated-、reference- 文件名前缀区分用户上传、助手生成和引用/嵌入图片；分类依据页面角色及可识别的 DOM 标记，未识别的助手图片会保守归为引用/嵌入图片。</p>
    <h3 style="font-size:14px;margin:16px 0 5px">文件结构</h3>
    <pre style="white-space:pre-wrap;background:var(--surface-secondary,rgba(128,128,128,.12));padding:10px;border-radius:8px">纯文字对话：对话标题.md\n含已打包图片或附件：对话标题.zip\n├── 对话标题.md\n├── images/（图片）\n└── attachments/（附件）</pre>
    <h3 style="font-size:14px;margin:16px 0 5px">版本历史（包含已知问题）</h3>
    <div style="border-left:2px solid var(--border, #777);padding-left:12px;margin:8px 0">
      <p><b>v1.0.0（早期 ZIP 文件名为 v1.1；包内 manifest 实际写 v1.0.0）</b><br>最初版本：从当前 ChatGPT 页面提取 Markdown。已知问题：依赖旧版 DOM 结构；没有图片 ZIP 归档；只读取页面当时已加载的消息。版本号记录以 ZIP 内 manifest 为准，避免把文件名误当作正式版本号。</p>
      <p><b>v2.0.0</b><br>重构为 ZIP + Markdown + 图片导出。<b>已发生故障：</b>用户在新版 ChatGPT 页面实测提示“没有识别到已加载的对话消息”，核心导出流程无法工作。该失败记录保留，不把它写成已修复的成功版本。</p>
      <p><b>v2.0.1</b><br>针对新版时间线增加消息选择器。<b>用户实测结果：</b>“这次可以用了，图片也 ok”。<b>遗留问题：</b>新版时间线存在虚拟化，DOM 可能只保留部分消息，长对话完整导出未解决。</p>
      <p><b>v2.1.0</b><br>增加对话标题命名、帮助窗口、用户消息 Callout、基础公式提取。<b>遗留/发现的问题：</b>用户消息分类曾有“提问 / 操作反馈 / 补充”三类，分类过细；用户要求只保留“用户 · 提问”和“用户 · 操作反馈”；图片未做三类来源区分；工具栏固定悬浮可能遮挡 ChatGPT 控件；真实 Chromium 页面、Obsidian 预览和长对话尚未完成回归。</p>
      <p><b>v2.2.0（当前构建）</b><br>用户消息只分“用户 · 提问”和“用户 · 操作反馈”；图片分“用户上传 / 助手生成 / 引用/嵌入”；分类在浏览器扩展内完成；增加紧凑引用来源、公式提取增强、隐私友好诊断报告；工具栏改为文档流布局。保留历史版本的失败和遗留问题，不覆盖旧记录。当前仍需真实 ChatGPT 页面与 Obsidian 实测。</p>
          <p><b>v2.2.0 性能故障记录</b><br><b>用户实测故障：</b>启用扩展后，电脑网页版 ChatGPT 内存占用超过 5 GB 且无法正常加载；关闭扩展后恢复，关闭扩展时页面内存约 381 MB。<b>定位到的高风险代码：</b>对 document.documentElement 使用 childList + subtree 的全页面 MutationObserver，每次页面节点变动都调用 attachToolbar()，而该函数又查询整个页面。该设计会随 ChatGPT 流式输出和动态渲染反复触发。此问题作为 v2.2.0 已知严重回归永久保留。</p>
      <p><b>v2.2.1（性能修复版）</b><br>移除全页面 MutationObserver；工具栏在 content script 启动时仅插入一次；消息正文、图片、公式仍只在用户点击导出或诊断时读取。后续发现单次插入无法应对 ChatGPT 延迟创建或替换 main 的情况，导致工具栏可能不显示或消失。</p>
      <p><b>v2.2.2（工具栏重挂载修复）</b><br>保留移除全页面 MutationObserver 的性能修复；改为每 1.5 秒仅检查工具栏是否仍挂在当前 main/body 上，缺失或页面容器被替换时才重新插入。不扫描消息内容，不在定时检查中读取图片或公式。需在真实 ChatGPT 页面继续验证工具栏显示和内存表现。</p>
      <p><b>v2.3.0</b><br>增加右键菜单入口；调整工具栏位置；改进含反引号的行内代码处理；图片统一放入 images/ 根目录并以 user-/generated-/reference- 前缀区分；调整来源链接输出。仍只读取当前已加载 DOM，长对话完整性未解决。</p>
      <p><b>v2.3.1</b><br>改进长对话滚动采集、标题识别、脚注引用和 ZIP 下载后的 URL 清理；保留 2.3.0 的扁平图片目录及文件名前缀。完整历史仍受 ChatGPT 页面虚拟化和滚动容器行为影响，需以诊断结果和实际长对话测试确认。</p>
      <p><b>v2.3.2</b><br>增加采集模式设置与右键快捷入口；图片和附件默认导出；统一助手消息标题，优化连续消息保留与轻量工具栏检查。完整历史仍以页面实际扫描结果为准。</p>
      <p><b>v2.3.4</b><br>以 2.3.2 为基础修复跨滚动窗口消息排序；清理重复的 ChatGPT 说话人标签；工具栏改为右下角悬浮位置。</p><p><b>v2.3.5</b><br>扩展为多平台导出器，新增 DeepSeek 与 Claude 的文字对话导出；采集方式设置简化为自动判断（推荐）；不同网站采用独立消息识别与标题处理逻辑。ChatGPT 原有导出流程保持不变。</p>
      <p><b>v2.3.6</b><br>统一用户提问与反馈的大纲结构：用户提问全文作为一级标题，不再重复输出提问 Callout；用户反馈增加二级标题并保留原有反馈 Callout；助手平台名称改为二级标题。没有图片或附件内容时直接下载 Markdown（.md）；存在图片或附件内容且资源导出开启时打包 ZIP。平台共用导出、格式化和打包逻辑，网站 DOM 识别仍由各自适配分支负责。</p>
      <p><b>v2.3.7（标题格式修正）</b><br>修正用户提问标题：使用 Markdown 的 <code>#</code> 一级标题语法，并在标题文本外包裹红色 HTML span 样式；确保标题仍是 Markdown 大纲可识别的一级标题，不再使用 HTML <code>&lt;h1&gt;</code> 标签替代 Markdown 标题。</p><p><b>v2.3.8（跨平台用户反馈识别）</b><br>以 2.3.7 为基础扩展反馈识别：覆盖 Windows / PowerShell、Linux / macOS、浏览器控制台、软件日志、异常堆栈、系统字段和 HTTP/API 诊断；行数和等号分隔线仅作辅助；明确提问优先保留为提问；不依赖上一轮 AI 文本，不引入复杂评分或 AI 分析。</p><p><b>v2.4.0（反馈内容代码块保护）</b><br>用户反馈在原有二级标题和 Callout 内整体使用 text 代码块包裹，避免命令输出、日志、配置和诊断文本被 Obsidian 当作 Markdown 语法解析；自动选择足够长的反引号围栏，避免反馈正文中已有代码围栏导致截断。其他分类和导出逻辑保持不变。</p>
    </div>
    <p><b>v2.4.0（模块重构与导出增强）</b><br>将页面采集、Markdown 转换、资源处理、后续导出、设置和后台请求拆分为独立文件；增加可取消任务、历史采集模式、Markdown 设置和资源目录设置；扩展 ChatGPT 普通附件识别，支持按文件名及 MIME 类型保留常见文件扩展名。新版本仍需在真实对话中验证各类文件卡片和取消时机。</p><h3 style="font-size:14px;margin:16px 0 5px">已知限制</h3>
    <p>ChatGPT 会尝试从时间线分段采集历史；DeepSeek 与 Claude 会自动尝试从页面顶部向下遍历可滚动区域，合并虚拟列表中逐步渲染的文字消息；若页面滚动容器或加载机制发生变化，仍可能不完整。DeepSeek / Claude 暂不打包图片和附件、独立 Artifact 面板或其他非文本内容。</p>
    <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:16px">
      <button type="button" data-diagnostics style="border:1px solid var(--border,rgba(128,128,128,.3));border-radius:8px;padding:8px 12px;cursor:pointer;background:var(--surface-secondary,rgba(128,128,128,.12));color:inherit">导出诊断报告</button>
    </div>
    <p style="color:var(--text-secondary, #999);font-size:12px;margin-top:12px">诊断报告只包含版本、页面结构、计数和错误状态，不包含对话正文、图片内容、Cookie 或 Token。</p>`;
  // 点击帮助按钮打开；点击遮罩、关闭按钮或按 Esc 关闭
  helpOverlay.appendChild(helpPanel); document.documentElement.appendChild(helpOverlay);
  helpButton.addEventListener('click', () => { helpOverlay.style.display = 'flex'; });
  helpOverlay.addEventListener('click', e => { if (e.target === helpOverlay || e.target.closest('[data-close-help]')) helpOverlay.style.display = 'none'; });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') helpOverlay.style.display = 'none'; });


  // 导出诊断报告：只含版本、页面布局类型、各类计数和状态，不含对话正文、图片地址、cookie 或令牌
  function exportDiagnostics() {
    const messages = collectMessages();
    // 判断当前页面布局类型（便于排查站点改版）
    const layout = platform === 'chatgpt' ? (document.querySelector('[data-app-action-timeline-scroll][role="region"]') ? 'chatgpt-new-app-shell' : 'chatgpt-legacy-or-mixed') : platform === 'deepseek' ? (document.querySelector('[data-virtual-list-item-key]') ? 'deepseek-virtual-list' : 'deepseek-dom') : (document.querySelector('[data-testid="transcript-row"]') ? 'claude-transcript-rows' : 'claude-dom');
    const images = imageCounts(messages);
    const users = messages.filter(m => m.role === 'user');
    const assistants = messages.filter(m => m.role === 'assistant');
    const feedback = users.filter(m => classifyUserMessage(m) === 'feedback').length;
    const report = [
      'Multi-platform AI Exporter Diagnostic Report',
      'Extension Version: 2.4.0',
      `Platform: ${platformInfo.name}`, 
      `Page Layout: ${layout}`,
      `Page Host: ${location.hostname}`,
      `Collected Messages: ${messages.length}`,
      `User Messages: ${users.length}`,
      `Assistant Messages: ${assistants.length}`,
      `User Feedback Messages: ${feedback}`,
      `User Question Messages: ${users.length - feedback}`,
      `User-uploaded Images: ${images['user-uploaded']}`,
      `Assistant-generated Images: ${images['assistant-generated']}`,
      `Referenced/Embedded Images: ${images.referenced}`,
      platform === 'chatgpt' ? 'History Completeness: UNKNOWN (full scroll scan runs during export)' : 'History Completeness: CURRENT DOM ONLY (virtualized history may be incomplete)',
      'Privacy: report excludes message text, image URLs, cookies, tokens, and account identifiers.'
    ].join('\n');
    downloadTextFile(`${platformInfo.name}_Exporter_Diagnostic_v2.4.0.txt`, report);
  }
  helpPanel.querySelector('[data-diagnostics]')?.addEventListener('click', exportDiagnostics);

  // 当前导出任务（同一时间只允许一个；再次点击按钮即为取消）
  let activeTask = null;
  // 取消标记：用特定错误信息贯穿整个流程来中断
  const CANCELLED = '__MAIE_EXPORT_CANCELLED__';
  // 导出主流程。若已有任务在运行，则本次点击视为“取消”：中止本页请求，并通知后台中止抓取
  async function exportChat() {
    if (activeTask) {
      activeTask.cancelled = true;
      activeTask.controller?.abort();
      try { chrome.runtime.sendMessage({ type: 'CGPT_EXPORT_CANCEL_TASK', taskId: activeTask.id }); } catch (_) {}
      button.textContent = '正在取消…';
      return;
    }
    // 新建任务：取消标志、唯一 ID、AbortController
    const task = { cancelled: false, id: `${Date.now()}-${Math.random().toString(36).slice(2)}`, controller: new AbortController() };
    activeTask = task;
    // 检查点：被取消则抛出特定错误，在流程各处调用
    const checkCancelled = () => { if (task.cancelled) throw new Error(CANCELLED); };
    // 先快速采集一次，确认页面里确实有消息，没有则提示并退出
    const initialMessages = collectMessages();
    if (!initialMessages.length) {
      activeTask = null;
      alert('没有识别到已加载的对话消息。请打开一条具体对话并刷新页面；如果仍失败，请使用“帮助 / 诊断”导出诊断报告。');
      return;
    }
    button.disabled = false;
    const oldLabel = '导出对话';
    button.textContent = platform === 'chatgpt' ? '正在扫描对话历史…' : '正在读取页面消息…';
    try {
      // 采集历史：ChatGPT 用时间线遍历，其他平台用滚动遍历；若选“仅已加载”则使用刚才的结果
      let history;
      checkCancelled();
      if (exportSettings.historyMode !== 'loaded' && platform === 'chatgpt') {
        history = await collectMessagesAcrossHistory(({ passes, messages: count }) => {
          button.textContent = `扫描历史 ${passes} 轮 / ${count} 条… 取消`; checkCancelled();
        });
      } else if (exportSettings.historyMode !== 'loaded' && platform !== 'chatgpt') {
        history = await collectPlatformMessagesAcrossHistory(({ passes, messages: count }) => {
          button.textContent = `自动采集历史 ${passes} 轮 / ${count} 条… 取消`; checkCancelled();
        });
      } else {
        history = { messages: initialMessages, scanned: 0, complete: false };
      }
      // 安全保护：历史为空或（ChatGPT）未确认到达起点时中止，避免导出不完整文件
      if (!history.messages.length) throw new Error('历史采集没有获得消息，已停止导出，避免生成空文件。');
      if (platform === 'chatgpt' && exportSettings.historyMode !== 'loaded' && !history.complete) {
        throw new Error(`历史遍历未能确认到达对话起点（已扫描 ${history.scanned || 0} 轮，识别 ${history.messages.length} 条）。本次没有导出不完整文件。请稍后重试，或在设置中明确选择“仅采集当前已加载消息”。`);
      }
      const messages = history.messages;
      if (!messages.length) throw new Error('未能采集到对话消息');
      button.textContent = platform === 'chatgpt' ? `正在整理 ${messages.length} 条消息和图片…` : `正在整理 ${messages.length} 条文字消息…`;
      // files：待打包文件；imageWarnings：失败说明；globalImageMap：图片去重表
      const files = [], imageWarnings = [], globalImageMap = new Map();
      // 各类图片的计数器，用于生成 user-001 / generated-001 / reference-001 等文件名
      const imageCounters = { 'user-uploaded': 0, 'assistant-generated': 0, referenced: 0 };
      // 引用脚注上下文（可由设置关闭）
      const citationContext = { byUrl: new Map(), entries: [], enabled: exportSettings.includeCitations !== false };
      let imageNo = 0, attachmentCount = 0, hasAssetContent = false;
      const globalAttachmentMap = new Map();
      // mdParts：每条消息转换后的 Markdown 片段
      const mdParts = [];
      // 逐条处理消息；每条先检查取消并更新进度
      for (let mi = 0; mi < messages.length; mi++) {
        checkCancelled();
        const m = messages[mi], imageMap = new Map();
        button.textContent = `正在转换 ${mi + 1}/${messages.length} 条消息… 取消`;
        // 仅 ChatGPT 且开启资源导出时才处理图片
        const imgs = platform === 'chatgpt' && exportSettings.includeAssets ? Array.from(m.body.querySelectorAll?.('img') || []).filter(isVisibleImage) : [];
        
        for (const img of imgs) {
          const src = img.currentSrc || img.getAttribute('src');
          if (!src) continue;
          // 分类图片；相同类型+地址只下载一次（复用已有结果）
          const category = classifyImage(img, m.role);
          const dedupeKey = `${category.type}|${src}`;
          if (globalImageMap.has(dedupeKey)) { imageMap.set(img, globalImageMap.get(dedupeKey)); continue; }
          imageNo++;
          imageCounters[category.type]++;
          try {
            // 下载图片，成功则写入 files 并记录相对路径
            const result = await getImageData(img, src, task.id, task.controller.signal);
            checkCancelled();
            if (!result?.ok && !result?.dataUrl) throw new Error(result?.error || '图片获取失败');
            const decoded = dataUrlBytes(result.dataUrl);
            const folder = category.type;
            // 按类型决定文件名前缀，目录来自设置
            const prefix = folder === 'user-uploaded' ? 'user' : folder === 'assistant-generated' ? 'generated' : 'reference';
            const categoryNo = imageCounters[category.type];
            const path = `${exportSettings.imageDirectory || 'images'}/${prefix}-${String(categoryNo).padStart(3, '0')}.${extensionFor(decoded.mime)}`;
            const info = { path, fallback: src, label: category.label };
            files.push({ name: path, data: decoded.bytes });
            hasAssetContent = true;
            globalImageMap.set(dedupeKey, info); imageMap.set(img, info);
          } catch (error) {
            if (task.cancelled || error?.message === CANCELLED) throw new Error(CANCELLED);
            // 下载失败：保留原链接，并记录警告供最终提示
            const info = { path: '', fallback: src, label: category.label };
            globalImageMap.set(dedupeKey, info); imageMap.set(img, info);
            imageWarnings.push(`${category.label}图片 ${imageNo}：${error.message || error}`);
          }
        }
        // 处理普通附件：找出候选链接、逐个下载并去重
        if (platform === 'chatgpt' && exportSettings.includeAssets) {
          const anchors = findAttachmentCandidates(m.body);
          for (const link of anchors) {
            button.textContent = `正在下载附件 ${attachmentCount + 1}/${anchors.length}… 取消`;
            const href = link.href || link.getAttribute('href');
            if (!href || imageMap.has(link) || !/^https:\/\//i.test(href) && !href.startsWith('blob:')) continue;
            if (globalAttachmentMap.has(href)) { imageMap.set(link, globalAttachmentMap.get(href)); continue; }
            // 从 URL 路径推断文件名，作为兜底
            const urlName = (() => { try { return decodeURIComponent(new URL(href).pathname.split('/').pop() || ''); } catch (_) { return ''; } })();
            let name = safeAttachmentName(link.getAttribute('download') || link.getAttribute('data-filename') || link.getAttribute('title') || link.innerText || urlName || 'attachment');
            try {
              const result = await getAttachmentData(href, task.id, task.controller.signal);
              checkCancelled();
              if (result?.filename) name = safeAttachmentName(result.filename);
              if (!result?.ok && !result?.dataUrl) throw new Error(result?.error || '附件下载失败');
              const decoded = dataUrlBytes(result.dataUrl);
              // 文件名没有扩展名时，依次用 MIME、URL、文件头魔数推断，最后用 .bin
              const ext = /\.[a-z0-9]{1,10}$/i.test(name) ? '' : `.${extensionFromMime(decoded.mime) || (urlName.match(/\.([a-z0-9]{1,10})$/i)?.[1]) || extensionFromBytes(decoded.bytes) || 'bin'}`;
              // 附件路径：目录/三位序号-文件名
              const path = `${exportSettings.attachmentDirectory || 'attachments'}/${String(attachmentCount + 1).padStart(3, '0')}-${name}${ext}`;
              files.push({ name: path, data: decoded.bytes });
              hasAssetContent = true;
              attachmentCount++;
              const attachmentInfo = { attachmentPath: path, name: name + ext };
              globalAttachmentMap.set(href, attachmentInfo);
              imageMap.set(link, attachmentInfo);
            } catch (error) {
              if (task.cancelled || error?.message === CANCELLED) throw new Error(CANCELLED);
              // 附件下载失败：保留原链接，并记录警告
              const fallbackInfo = { attachmentFallback: href, name };
              globalAttachmentMap.set(href, fallbackInfo);
              imageMap.set(link, fallbackInfo);
              imageWarnings.push(`附件 ${name}：${error.message || error}`);
            }
          }
        }
        // 把消息 DOM 转成 Markdown
        let md = Array.from(m.body.childNodes).map(n => markdownNode(n, imageMap, citationContext)).join('');
        // 关闭资源导出时，去掉图片引用并替换为说明文字
        if (platform === 'chatgpt' && !exportSettings.includeAssets) md = md.replace(/<!-- 图片类型：[\s\S]*?-->\s*/g, '').replace(/!\[[^\]]*\]\([^)]*\)/g, '（图片已按设置跳过）');
        // 压缩多余空行；若转换结果为空，则回退为纯文本
        md = md.replace(/\n{3,}/g, '\n\n').trim();
        if (!md && m.text) md = m.text;
        // 用户消息：反馈 -> “## 用户反馈”（可套 Callout）；提问 -> 红色一级标题，并附上图片/附件
        if (m.role === 'user') {
          const kind = classifyUserMessage(m);
          if (kind === 'feedback') {
            mdParts.push(exportSettings.feedbackCallout === false ? `## 用户反馈\n\n${md}` : `## 用户反馈\n\n${wrapUserCallout(md)}`);
          } else {
            const heading = exportSettings.questionHeading === false ? md : userQuestionHeading(m);
            const media = extractMessageMedia(m.body, imageMap, citationContext);
            mdParts.push([heading, media].filter(Boolean).join('\n\n'));
          }
        } else {
          // 助手消息：去掉站点注入的“ChatGPT 说：”等说话人前缀，统一输出为“## 平台名”标题
          // Remove UI-injected platform labels; all sites share the same output heading.
          const speakerPrefix = platform === 'chatgpt' ? /^(?:(?:\*\*ChatGPT\*\*|\*\*ChatGPT\s*说[：:]\*\*|#{1,6}\s*ChatGPT(?:\s*说[：:]?)?|ChatGPT\s*说[：:])\s*)+/i : platform === 'deepseek' ? /^(?:(?:\*\*DeepSeek\*\*|#{1,6}\s*DeepSeek)\s*)+/i : /^(?:(?:\*\*Claude\*\*|#{1,6}\s*Claude(?:\s*responded:?|\s*说[：:]?)?)\s*)+/i;
          md = md.trimStart();
          let previous;
          do { previous = md; md = md.replace(speakerPrefix, '').trimStart(); } while (md !== previous);
          mdParts.push(`## ${platformInfo.assistant}\n\n${md || '（此消息没有可提取的文本内容）'}`);
        }
      }
      checkCancelled();
      // 整理文档头：标题、导出时间、条数、图片分类、历史扫描结果、采集方式、平台及提示
      const title = getConversationTitle();
      const totalImages = imageCounters['user-uploaded'] + imageCounters['assistant-generated'] + imageCounters.referenced;
      const header = [
        `# ${title}`, '',
        `> 导出时间：${new Date().toLocaleString()}`,
        `> 导出消息：${messages.length} 条`,
        ...(platform === 'chatgpt' ? [`> 图片分类：用户上传 ${imageCounters['user-uploaded']} 张 / 助手生成 ${imageCounters['assistant-generated']} 张 / 引用或嵌入 ${imageCounters.referenced} 张`] : []),
        ...(history.scanned ? [`> 历史扫描：${history.scanned} 轮；${history.complete ? '已遍历到页面底部' : '未能确认遍历到页面底部'}`] : []),
        ...(history.orderConflicts ? [`> 顺序约束冲突：${history.orderConflicts} 条消息采用位置回退排序，请核对该部分`] : []),
        `> 采集方式：${exportSettings.historyMode === 'loaded' ? '仅当前已加载消息' : '自动遍历历史'}`, 
        ...(platform === 'chatgpt' ? [`> 图片和附件：${exportSettings.includeAssets ? `开启（成功打包附件 ${attachmentCount} 个；失败时保留原链接）` : '关闭'}`] : []),
        `> 平台：${platformInfo.name}`, ...(platform === 'chatgpt' ? ['> 注意：ChatGPT 虚拟化可能隐藏部分历史，建议用长对话核对导出条数。'] : [history.complete ? '> 已自动遍历当前页面可滚动区域；建议用长对话核对导出条数。' : '> 注意：页面未确认遍历到底部，虚拟列表未加载的历史可能不会包含。']), ''
      ];
      // 文末脚注定义：[^n]: [标题](链接)
      const citationDefinitions = citationContext.entries.length
        ? '\n\n' + citationContext.entries.map(x => `[^${x.index}]: [${(x.title || `来源 ${x.index}`).replace(/\]/g, '\\]')}](${x.href})`).join('\n') + '\n'
        : '';
      // 附加“图片/附件导出说明”，列出未能下载的资源
      const warningText = imageWarnings.length ? `\n\n## 图片/附件导出说明\n\n以下图片或附件未能下载，Markdown 中保留了原始链接：\n\n${imageWarnings.map(x => '- ' + x).join('\n')}\n` : '';
      // 拼装最终 Markdown（关闭元信息时只保留标题行）
      const markdown = (exportSettings.includeMetadata === false ? header.slice(0, 2) : header).concat(mdParts).join('\n\n') + citationDefinitions + warningText;
      const markdownName = `${cleanName(title)}.md`;
      // 输出方式：无图片/附件 -> 直接下载 .md；否则 -> 打包为 .zip
      if (!hasAssetContent) {
        // A conversation without exportable image/file content remains a direct Markdown file.
        downloadTextFile(markdownName, markdown);
      } else {
        // 把 Markdown 放在 ZIP 首位，然后异步打包并下载
        files.unshift({ name: markdownName, data: markdown });
        checkCancelled();
        const blob = await zipStoreAsync(files, checkCancelled, (done, total) => { button.textContent = `正在打包 ${done}/${total} 个文件… 取消`; });
        const url = URL.createObjectURL(blob), a = document.createElement('a');
        a.href = url; a.download = cleanName(title) + '.zip';
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 120000);
      }
      // 显示完成状态；有失败资源时额外弹窗提醒
      const outputType = hasAssetContent ? 'ZIP' : 'MD';
      button.textContent = platform === 'chatgpt' ? `完成：${messages.length} 条 / ${totalImages} 张图 / ${attachmentCount} 个附件（${outputType}）` : `完成：${messages.length} 条消息（${outputType}）`;
      if (imageWarnings.length) alert(`导出完成，但有 ${imageWarnings.length} 个图片/附件无法下载。已在 Markdown 中保留原始链接和失败说明。`);
    // 错误处理
    } catch (error) {
      if (error?.message === CANCELLED) { button.textContent = '已取消导出'; }
      else { console.error(`[${platformInfo.name} Exporter]`, error); alert('导出失败：' + (error.message || error)); button.textContent = '导出失败，点击重试'; }
    } finally {
      // 收尾：清除任务状态，5 秒后把按钮文字恢复为“导出对话”
      activeTask = null;
      button.disabled = false;
      setTimeout(() => { if (!activeTask) button.textContent = oldLabel; }, 5000);
    }
  }
  // 绑定按钮；并响应后台传来的右键菜单消息（显示工具栏 / 直接开始导出）
  button.addEventListener('click', exportChat);
  chrome.runtime.onMessage.addListener(message => {
    if (message?.type === 'CGPT_EXPORT_SHOW') { ensureToolbarAttached(); toolbar.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
    if (message?.type === 'CGPT_EXPORT_START') { ensureToolbarAttached(); exportChat(); }
    
  });

  // 仅测试用：URL 带 exporter_test=1 时才暴露内部函数，正常使用不会开启
  // Test-only hooks are enabled only by an explicit query flag in the local fixture.
  if (location.search.includes('exporter_test=1')) {
    window.__multiAIExporterTest = { platform, collectMessages, collectPlatformMessages, collectPlatformMessagesAcrossHistory, collectMessagesAcrossHistory, markdownNode, zipStore, crc32, isVisibleImage, classifyImage, classifyUserMessage, wrapUserCallout, userQuestionHeading, escapeHtmlText, extractMessageMedia, getConversationTitle, cleanName, imageCounts, exportSettings, get activeTask() { return activeTask; } };
  }
})();

















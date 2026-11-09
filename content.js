(() => {
  'use strict';
  const host = location.hostname.toLowerCase();
  const platform = host === 'chatgpt.com' || host === 'chat.openai.com' ? 'chatgpt' :
    host === 'chat.deepseek.com' ? 'deepseek' : host === 'claude.ai' ? 'claude' : null;
  if (!platform || window.__multiAIConversationExporterInstalled) return;
  window.__multiAIConversationExporterInstalled = true;
  const platformInfo = {
    chatgpt: { name: 'ChatGPT', assistant: 'ChatGPT', fallback: 'ChatGPT对话', titleSuffix: /\s*[-|–]\s*ChatGPT.*$/i },
    deepseek: { name: 'DeepSeek', assistant: 'DeepSeek', fallback: 'DeepSeek对话', titleSuffix: /\s*[-|–]\s*DeepSeek.*$/i },
    claude: { name: 'Claude', assistant: 'Claude', fallback: 'Claude对话', titleSuffix: /\s*[-|–]\s*Claude.*$/i }
  }[platform];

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
  const button = makeToolButton('导出对话', `导出当前页面的 ${platformInfo.name} 对话（无资源时为 Markdown，有图片或附件时为 ZIP）`);
  button.style.background = '#1769e0'; button.style.color = '#fff';
  const settingsButton = makeToolButton('⚙', '导出设置：图片和附件（ChatGPT 支持）');
  settingsButton.setAttribute('aria-label', '采集设置');
  const helpButton = makeToolButton('帮助 / 诊断', '查看格式说明、版本历史和导出诊断');
  toolbar.append(button, settingsButton, helpButton);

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


  const defaultSettings = { mode: 'auto', includeAssets: true };
  let exportSettings = { ...defaultSettings };
  try { chrome.storage?.local?.get(['cgptExportSettings'], result => { if (result?.cgptExportSettings) exportSettings = { ...defaultSettings, ...result.cgptExportSettings, mode: 'auto' }; }); } catch (_) {}
  const settingsPanel = document.createElement('div');
  Object.assign(settingsPanel.style, { display:'none', position:'absolute', right:'0', bottom:'calc(100% + 6px)', top:'auto', zIndex:'1000', width:'260px', padding:'12px', border:'1px solid var(--border,rgba(128,128,128,.3))', borderRadius:'12px', background:'var(--main-surface-primary,#202123)', color:'var(--text-primary,#fff)', boxShadow:'0 8px 28px rgba(0,0,0,.22)', font:'13px/1.55 system-ui,sans-serif' });
  settingsPanel.innerHTML = '<strong>采集方式</strong><div style="margin:7px 0 12px;padding:7px 9px;border-radius:7px;background:var(--surface-secondary,rgba(128,128,128,.12))">自动判断（推荐）</div><label data-assets-row style="display:flex;gap:8px;align-items:center"><input type="checkbox" data-assets> 导出图片和附件（默认开启）</label><div data-settings-note style="color:var(--text-secondary,#999);font-size:11px;margin-top:8px">采集方式由插件根据当前网站自动选择。</div>';
  if (platform !== 'chatgpt') settingsPanel.querySelector('[data-assets-row]').style.display = 'none';
  if (platform !== 'chatgpt') settingsPanel.querySelector('[data-settings-note]').textContent = 'DeepSeek / Claude 当前导出文字内容。';
  toolbar.appendChild(settingsPanel);
  function saveSettings() { try { chrome.storage?.local?.set({ cgptExportSettings: exportSettings }); } catch (_) {} }
  function renderSettings() {
    exportSettings.mode = 'auto';
    settingsPanel.querySelector('[data-assets]').checked = exportSettings.includeAssets !== false;
  }
  settingsButton.addEventListener('click', () => { renderSettings(); settingsPanel.style.display = settingsPanel.style.display === 'none' ? 'block' : 'none'; });
  settingsPanel.addEventListener('change', e => {
    if (e.target.matches('[data-assets]')) exportSettings.includeAssets = e.target.checked;
    saveSettings();
  });
  document.addEventListener('click', e => { if (!settingsPanel.contains(e.target) && e.target !== settingsButton) settingsPanel.style.display = 'none'; });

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
      <strong style="font-size:18px">多平台 AI 对话导出器 · v2.3.7</strong>
      <button type="button" data-close-help style="border:0;border-radius:8px;padding:6px 10px;cursor:pointer;background:var(--surface-tertiary,rgba(128,128,128,.2));color:inherit">关闭</button>
    </div>
    <p>面向 Obsidian 的多平台 AI 对话归档工具，支持 ChatGPT、DeepSeek 和 Claude。各网站使用独立的页面识别与导出逻辑。ChatGPT 支持图片、附件、数学公式和来源引用；DeepSeek / Claude 当前以文字导出为主。</p>
    <h3 style="font-size:14px;margin:16px 0 5px">用户消息分类</h3>
    <ul><li><b>用户提问</b>：默认类别，全文作为红色一级标题显示，包含普通提问、追问、补充条件、确认和其他用户消息。</li><li><b>用户反馈</b>：识别命令执行结果、终端输出、日志、堆栈和明显的运行报错；以二级标题“用户反馈”加原有 Callout 显示。</li></ul>
    <p>用户提问以红色一级标题显示；用户操作反馈保留 Obsidian 原生 Callout，背景和边框覆盖整条消息，不只是标签。图片统一放入 images/ 根目录，以 user-、generated-、reference- 文件名前缀区分用户上传、助手生成和引用/嵌入图片；分类依据页面角色及可识别的 DOM 标记，未识别的助手图片会保守归为引用/嵌入图片。</p>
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
      <p><b>v2.3.7（标题格式修正）</b><br>修正用户提问标题：使用 Markdown 的 <code>#</code> 一级标题语法，并在标题文本外包裹红色 HTML span 样式；确保标题仍是 Markdown 大纲可识别的一级标题，不再使用 HTML <code>&lt;h1&gt;</code> 标签替代 Markdown 标题。其他导出规则不变。</p>
    </div>
    <h3 style="font-size:14px;margin:16px 0 5px">已知限制</h3>
    <p>ChatGPT 会尝试从时间线分段采集历史；DeepSeek 与 Claude 会自动尝试从页面顶部向下遍历可滚动区域，合并虚拟列表中逐步渲染的文字消息；若页面滚动容器或加载机制发生变化，仍可能不完整。DeepSeek / Claude 暂不打包图片和附件、独立 Artifact 面板或其他非文本内容。</p>
    <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:16px">
      <button type="button" data-diagnostics style="border:1px solid var(--border,rgba(128,128,128,.3));border-radius:8px;padding:8px 12px;cursor:pointer;background:var(--surface-secondary,rgba(128,128,128,.12));color:inherit">导出诊断报告</button>
    </div>
    <p style="color:var(--text-secondary, #999);font-size:12px;margin-top:12px">诊断报告只包含版本、页面结构、计数和错误状态，不包含对话正文、图片内容、Cookie 或 Token。</p>`;
  helpOverlay.appendChild(helpPanel); document.documentElement.appendChild(helpOverlay);
  helpButton.addEventListener('click', () => { helpOverlay.style.display = 'flex'; });
  helpOverlay.addEventListener('click', e => { if (e.target === helpOverlay || e.target.closest('[data-close-help]')) helpOverlay.style.display = 'none'; });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') helpOverlay.style.display = 'none'; });

  const cleanName = s => {
    let name = (s || platformInfo.fallback).replace(/[\\/:*?"<>|]/g, '_').replace(/[\. ]+$/g, '').replace(/\s+/g, ' ').trim().slice(0, 90) || platformInfo.fallback;
    if (/^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(name)) name = '_' + name;
    return name;
  };

  const escapeCell = s => String(s).replace(/\|/g, '\\|').replace(/[\r\n]+/g, ' ').trim();
  const isVisibleImage = img => {
    const alt = (img.getAttribute('alt') || '').toLowerCase();
    const src = img.currentSrc || img.getAttribute('src') || '';
    if (!src || /avatar|profile|logo|icon/i.test(alt)) return false;
    const rect = img.getBoundingClientRect();
    const width = Number(img.getAttribute('width')) || img.naturalWidth || 0;
    const height = Number(img.getAttribute('height')) || img.naturalHeight || 0;
    return rect.width > 24 && rect.height > 24 || width > 24 && height > 24 || img.hasAttribute('data-testid');
  };

  // Three-way image provenance. Classification happens in the browser extension.
  // User-role images are uploads; assistant images require explicit generation UI
  // markers; all remaining assistant-side images are conservatively references.
  function classifyImage(img, messageRole) {
    if (messageRole === 'user') return { type: 'user-uploaded', label: '用户上传' };
    let node = img, signals = '';
    for (let depth = 0; node && depth < 6; depth++, node = node.parentElement) {
      const attrs = [
        node.getAttribute?.('data-testid'), node.getAttribute?.('data-state'),
        node.getAttribute?.('aria-label'), node.getAttribute?.('title'),
        node.getAttribute?.('data-image-generation'), node.getAttribute?.('data-tool-name'),
        typeof node.className === 'string' ? node.className : ''
      ].filter(Boolean);
      signals += ' ' + attrs.join(' ');
      const controls = Array.from(node.querySelectorAll?.(
        'button[aria-label], [role="button"][aria-label], [data-testid*="image"]'
      ) || []).slice(0, 20);
      signals += ' ' + controls.map(x => [
        x.getAttribute('aria-label'), x.getAttribute('title'), x.getAttribute('data-testid')
      ].filter(Boolean).join(' ')).join(' ');
    }
    if (/image[-_ ]?gen|generated[-_ ]?image|dall.?e|created[-_ ]?image|image_generation|image-generation|生成图片|生成的图片|已生成图片|图片已生成|下载图片|保存图片/i.test(signals)) {
      return { type: 'assistant-generated', label: '助手生成' };
    }
    return { type: 'referenced', label: '引用/嵌入' };
  }

  function roleOf(el) {
    const roleNode = el.matches?.('[data-message-author-role]') ? el : el.querySelector?.('[data-message-author-role]');
    const role = roleNode?.getAttribute('data-message-author-role');
    if (role === 'user' || role === 'assistant') return role;
    // New ChatGPT app shell (Nov 2026): legacy author-role attributes are absent.
    const unitKey = el.getAttribute?.('data-content-search-unit-key') || el.closest?.('[data-content-search-unit-key]')?.getAttribute('data-content-search-unit-key') || '';
    if (unitKey.endsWith(':user')) return 'user';
    if (unitKey.endsWith(':assistant')) return 'assistant';
    if (el.matches?.('[data-user-message-bubble="true"]')) return 'user';
    const tests = [el.getAttribute?.('data-testid'), ...Array.from(el.querySelectorAll?.('[data-testid]') || []).slice(0, 12).map(x => x.getAttribute('data-testid'))].filter(Boolean).join(' ');
    if (/user-message|user-turn/i.test(tests)) return 'user';
    if (/assistant-message|assistant-turn/i.test(tests)) return 'assistant';
    const turn = el.getAttribute?.('data-turn') || el.querySelector?.('[data-turn]')?.getAttribute('data-turn');
    if (turn === 'user' || turn === 'assistant') return turn;
    return null;
  }
  function findBody(el) {
    const selectors = [
      '[data-message-content]', '.markdown', '.prose', '[class*="markdown"]',
      '.whitespace-pre-wrap', '[data-testid*="message-content"]',
      '[data-user-message-bubble="true"]'
    ];
    for (const selector of selectors) {
      const found = el.matches?.(selector) ? el : el.querySelector?.(selector);
      if (found && (found.innerText || found.querySelector('img, pre, table'))) return found;
    }
    return el;
  }

  function collectPlatformMessages() {
    const out = [], seen = new Set();
    const add = (role, body) => {
      if (!body || seen.has(body)) return;
      // Avoid nested duplicate assistant/user content containers.
      if (Array.from(seen).some(parent => parent.contains?.(body))) return;
      for (const prior of Array.from(seen)) if (body.contains?.(prior)) seen.delete(prior);
      seen.add(body);
      const text = (body.innerText || body.textContent || '').trim();
      if (text) out.push({ role, body, text });
    };
    if (platform === 'deepseek') {
      const virtualItems = Array.from(document.querySelectorAll('[data-virtual-list-item-key]'));
      for (const item of virtualItems) {
        const assistant = item.querySelector('.ds-assistant-message-main-content, [data-message-author-role="assistant"]') || item.querySelector('.ds-markdown');
        const user = item.querySelector('.ds-message, [data-message-author-role="user"], [data-testid="user-message"]');
        if (assistant) add('assistant', assistant);
        else if (user) add('user', user);
      }
      if (!out.length) {
        const candidates = [
          ...document.querySelectorAll('[data-message-author-role="user"], [data-testid="user-message"], .user-message, [class*="UserMessage"]'),
          ...document.querySelectorAll('[data-message-author-role="assistant"], .ds-markdown, [class*="AssistantMessage"]')
        ];
        candidates.sort((a,b) => { const p=a.compareDocumentPosition(b); return p & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : p & Node.DOCUMENT_POSITION_PRECEDING ? 1 : 0; });
        for (const el of candidates) {
          const role = el.matches('[data-message-author-role="user"], [data-testid="user-message"], .user-message, [class*="UserMessage"]') ? 'user' : 'assistant';
          add(role, el);
        }
      }
    } else if (platform === 'claude') {
      const rows = Array.from(document.querySelectorAll('[data-testid="transcript-row"][data-index], [data-testid="transcript-row"]'));
      for (const row of rows) {
        const perfRole = row.getAttribute('data-perf-row');
        const user = row.querySelector('[data-testid="user-message"]');
        const assistant = row.querySelector('[data-testid="assistant-message"], .font-claude-response');
        const assistantBody = assistant?.querySelector('.prose') || assistant;
        if (perfRole === 'human' || user) add('user', user || row);
        else if (perfRole === 'assistant' || assistantBody) add('assistant', assistantBody || row);
      }
      if (!out.length) {
        const candidates = [
          ...document.querySelectorAll('[data-testid="user-message"], [data-testid="user_message"], .font-user-message'),
          ...document.querySelectorAll('[data-testid="assistant-message"], .font-claude-response, [data-author="assistant"]')
        ];
        candidates.sort((a,b) => { const p=a.compareDocumentPosition(b); return p & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : p & Node.DOCUMENT_POSITION_PRECEDING ? 1 : 0; });
        for (const el of candidates) {
          const role = el.matches('[data-testid="user-message"], [data-testid="user_message"], .font-user-message') ? 'user' : 'assistant';
          const body = role === 'assistant' ? (el.querySelector('.prose') || el) : el;
          add(role, body);
        }
      }
    }
    return out;
  }

  function findPlatformScrollContainer() {
    if (platform === 'deepseek') {
      const list = document.querySelector('.ds-virtual-list');
      if (list && list.scrollHeight > list.clientHeight + 40) return list;
    }
    const first = platform === 'claude'
      ? document.querySelector('[data-testid="transcript-row"], [data-testid="user-message"]')
      : document.querySelector('[data-virtual-list-item-key], .ds-message, .ds-assistant-message-main-content');
    for (let node = first?.parentElement, depth = 0; node && depth < 14; node = node.parentElement, depth++) {
      const style = getComputedStyle(node);
      if (/(auto|scroll|overlay)/.test(style.overflowY || '') && node.scrollHeight > node.clientHeight + 40) return node;
    }
    const root = document.scrollingElement || document.documentElement;
    return root && root.scrollHeight > root.clientHeight + 40 ? root : null;
  }

  async function collectPlatformMessagesAcrossHistory(onProgress = () => {}) {
    const scroller = findPlatformScrollContainer();
    const rootScroller = scroller === document.scrollingElement || scroller === document.documentElement || scroller === document.body;
    const originalTop = rootScroller ? (window.scrollY || scroller?.scrollTop || 0) : (scroller?.scrollTop || 0);
    const collected = new Map();
    let passes = 0, reachedBottom = false;
    const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
    const setTop = value => { if (!scroller) return; if (rootScroller) window.scrollTo(0, value); else scroller.scrollTop = value; };
    const getTop = () => !scroller ? 0 : rootScroller ? (window.scrollY || scroller.scrollTop || 0) : scroller.scrollTop;
    const getMax = () => !scroller ? 0 : Math.max(0, scroller.scrollHeight - scroller.clientHeight);
    const collectViewport = () => {
      const current = collectPlatformMessages();
      const occurrences = new Map();
      for (const message of current) {
        const row = platform === 'deepseek'
          ? message.body.closest('[data-virtual-list-item-key]')
          : message.body.closest('[data-testid="transcript-row"]');
        const stable = platform === 'deepseek'
          ? row?.getAttribute('data-virtual-list-item-key')
          : row?.getAttribute('data-index') || row?.getAttribute('data-rs-index');
        const fingerprint = `${message.role}|${message.text}`;
        const occurrence = occurrences.get(fingerprint) || 0;
        occurrences.set(fingerprint, occurrence + 1);
        const key = stable != null ? `${platform}|${message.role}|${stable}` : `${fingerprint}|${occurrence}`;
        if (!collected.has(key)) collected.set(key, { role: message.role, body: message.body.cloneNode(true), text: message.text });
      }
    };
    if (!scroller) return { messages: collectPlatformMessages(), scanned: 0, complete: false };
    try {
      setTop(0);
      await pause(180);
      for (let i = 0; i < 300; i++) {
        collectViewport();
        passes++;
        onProgress({ passes, messages: collected.size });
        const max = getMax(), top = getTop();
        if (top >= max - 4) { reachedBottom = true; break; }
        const step = Math.max(180, Math.floor((scroller.clientHeight || window.innerHeight || 700) * 0.72));
        const next = Math.min(max, top + step);
        if (next <= top) break;
        setTop(next);
        await pause(180);
      }
      collectViewport();
    } finally {
      setTop(originalTop);
    }
    return { messages: Array.from(collected.values()), scanned: passes, complete: reachedBottom };
  }

  function collectMessages() {
    if (platform !== 'chatgpt') return collectPlatformMessages();
    const out = [], seenNodes = new Set();

    // New ChatGPT app shell (observed Oct–Nov 2026). The visible timeline is
    // virtualized and the old conversation-turn / author-role selectors may
    // match nothing. Scope to the real timeline to avoid its hidden duplicate.
    const timeline = document.querySelector('[data-app-action-timeline-scroll][role="region"]');
    if (timeline) {
      const newCandidates = [];
      for (const bubble of timeline.querySelectorAll('[data-user-message-bubble="true"]')) {
        newCandidates.push({ role: 'user', node: bubble });
      }
      const assistantUnits = Array.from(timeline.querySelectorAll('[data-content-search-unit-key$=":assistant"]'));
      for (const unit of assistantUnits) {
        // Keep the outermost assistant unit only; nested copies can occur.
        if (unit.parentElement?.closest('[data-content-search-unit-key$=":assistant"]')) continue;
        newCandidates.push({ role: 'assistant', node: unit });
      }
      newCandidates.sort((a, b) => {
        const pos = a.node.compareDocumentPosition(b.node);
        return pos & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : pos & Node.DOCUMENT_POSITION_PRECEDING ? 1 : 0;
      });
      for (const item of newCandidates) {
        const body = item.role === 'user' ? item.node : findBody(item.node);
        if (!body || seenNodes.has(body)) continue;
        seenNodes.add(body);
        const text = (body.innerText || body.textContent || '').trim();
        const images = Array.from(body.querySelectorAll?.('img') || []).filter(isVisibleImage);
        if (text || images.length) out.push({ role: item.role, body, text });
      }
    }

    // Legacy ChatGPT layouts and safe fallback for accounts not yet migrated.
    if (!out.length) {
      const turnNodes = Array.from(document.querySelectorAll(
        'article[data-testid^="conversation-turn"], [data-testid^="conversation-turn-"], article[data-turn]'
      ));
      const roleNodes = Array.from(document.querySelectorAll('[data-message-author-role="user"], [data-message-author-role="assistant"]'));
      const candidates = turnNodes.length ? turnNodes : roleNodes;
      for (const el of candidates) {
        const role = roleOf(el);
        if (!role) continue;
        let body = findBody(el);
        if (body === el && !el.matches('[data-message-author-role]')) {
          const specific = el.querySelector('[data-message-author-role]');
          if (specific) body = findBody(specific);
        }
        if (seenNodes.has(body)) continue;
        seenNodes.add(body);
        const text = (body.innerText || body.textContent || '').trim();
        const images = Array.from(body.querySelectorAll?.('img') || []).filter(isVisibleImage);
        if (text || images.length) out.push({ role, body, text });
      }
      if (!out.length && roleNodes.length) {
        for (const el of roleNodes) {
          const body = findBody(el);
          if (seenNodes.has(body)) continue;
          seenNodes.add(body);
          const images = Array.from(body.querySelectorAll?.('img') || []).filter(isVisibleImage);
          const text = (body.innerText || body.textContent || '').trim();
          if (text || images.length) out.push({ role: roleOf(el), body, text });
        }
      }
    }
    return out;
  }

  const waitForTimeline = ms => new Promise(resolve => setTimeout(resolve, ms));

  function findTimelineScroller(timeline) {
    for (let node = timeline; node && node !== document.body; node = node.parentElement) {
      const style = getComputedStyle(node);
      const overflow = `${style.overflowY} ${style.overflow}`;
      if (/(auto|scroll)/i.test(overflow) && node.scrollHeight > node.clientHeight + 80) return node;
    }
    const root = document.scrollingElement;
    return root && root.scrollHeight > root.clientHeight + 80 ? root : timeline;
  }

  async function collectMessagesAcrossHistory(onProgress = () => {}) {
    const timeline = document.querySelector('[data-app-action-timeline-scroll][role="region"]') || document.querySelector('main');
    if (!timeline) return { messages: collectMessages(), scanned: 1, complete: false, orderConflicts: 0 };

    const scroller = findTimelineScroller(timeline);
    const originalTop = scroller.scrollTop;
    const originalBehavior = scroller.style.scrollBehavior;
    const snapshots = new Map();
    const edges = new Map();
    const maxPasses = 240;
    let previousTop = Number.NaN;
    let stagnant = 0;
    let scanned = 0;
    let reachedTop = false;
    let topStable = 0;

    const capture = () => {
      const windowKeys = [];
      const fallbackOccurrences = new Map();
      const scrollerRect = scroller.getBoundingClientRect();
      for (const message of collectMessages()) {
        const clone = message.body.cloneNode(true);
        const originalImages = Array.from(message.body.querySelectorAll('img'));
        const clonedImages = Array.from(clone.querySelectorAll('img'));
        clonedImages.forEach((img, index) => {
          const original = originalImages[index];
          const src = original?.currentSrc || original?.getAttribute('src') || img.getAttribute('src');
          if (src) img.setAttribute('src', src);
          if (original) {
            const rect = original.getBoundingClientRect();
            if (rect.width > 0) img.setAttribute('width', String(Math.round(rect.width)));
            if (rect.height > 0) img.setAttribute('height', String(Math.round(rect.height)));
          }
          img.removeAttribute('srcset');
          img.removeAttribute('sizes');
        });
        const text = (clone.innerText || clone.textContent || '').trim();
        const imageKeys = clonedImages.map(x => x.getAttribute('src') || '').join('|');
        const rect = message.body.getBoundingClientRect();
        // Distance from the bottom is stable when older history is prepended
        // and the browser adjusts scrollTop to preserve the visible anchor.
        const bottomOrder = scroller.scrollHeight - (scroller.scrollTop + rect.top - scrollerRect.top);
        const identityNode = message.body.closest('[data-message-id], [data-testid^="conversation-turn-"], [data-content-search-unit-key]');
        const identity = identityNode?.getAttribute('data-message-id') || identityNode?.getAttribute('data-content-search-unit-key') || identityNode?.getAttribute('data-testid') || '';
        let key;
        if (identity) {
          key = `${message.role}\u0000${identity}`;
        } else {
          const fingerprint = `${message.role}\u0000${text}\u0000${imageKeys}`;
          const occurrence = fallbackOccurrences.get(fingerprint) || 0;
          fallbackOccurrences.set(fingerprint, occurrence + 1);
          key = `${fingerprint}\u0000${Math.round(bottomOrder / 16)}\u0000${occurrence}`;
        }
        if (!snapshots.has(key)) snapshots.set(key, { role: message.role, body: clone, text, bottomOrder, firstSeen: snapshots.size });
        if (!edges.has(key)) edges.set(key, new Set());
        windowKeys.push(key);
      }
      // Each rendered viewport is an ordered slice of the conversation.
      // Adjacent constraints from overlapping slices merge into one chronology.
      for (let i = 1; i < windowKeys.length; i++) {
        const before = windowKeys[i - 1], after = windowKeys[i];
        if (before !== after) {
          if (!edges.has(before)) edges.set(before, new Set());
          edges.get(before).add(after);
        }
      }
    };

    try {
      scroller.style.scrollBehavior = 'auto';
      scroller.scrollTop = scroller.scrollHeight;
      await waitForTimeline(250);
      capture();
      for (let pass = 0; pass < maxPasses; pass++) {
        const before = scroller.scrollTop;
        const step = Math.max(240, Math.floor((scroller.clientHeight || window.innerHeight || 800) * 0.72));
        scroller.scrollTop = Math.max(0, before - step);
        await waitForTimeline(180);
        capture();
        scanned++;
        const now = scroller.scrollTop;
        onProgress({ passes: scanned, messages: snapshots.size });
        if (now <= 0) {
          const oldHeight = scroller.scrollHeight;
          const oldCount = snapshots.size;
          await waitForTimeline(400);
          capture();
          if (scroller.scrollTop > 0 || scroller.scrollHeight > oldHeight + 20 || snapshots.size > oldCount) {
            stagnant = 0;
            topStable = 0;
            previousTop = scroller.scrollTop;
            continue;
          }
          topStable++;
          if (topStable >= 3) { reachedTop = true; break; }
          continue;
        }
        if (now === before || now === previousTop) stagnant++;
        else stagnant = 0;
        if (stagnant >= 3) break;
        previousTop = now;
      }
    } finally {
      scroller.scrollTop = originalTop;
      scroller.style.scrollBehavior = originalBehavior;
    }

    // Stable topological ordering: every viewport contributes the actual DOM
    // order it displayed. Distance-from-bottom is only a tie-breaker for slices
    // that never overlapped; it is not used to reorder connected messages.
    const indegree = new Map();
    for (const key of snapshots.keys()) indegree.set(key, 0);
    for (const [from, tos] of edges) {
      if (!snapshots.has(from)) continue;
      for (const to of tos) if (snapshots.has(to)) indegree.set(to, (indegree.get(to) || 0) + 1);
    }
    const ready = [];
    const compareReady = (a, b) => {
      const A = snapshots.get(a), B = snapshots.get(b);
      return (B.bottomOrder - A.bottomOrder) || (A.firstSeen - B.firstSeen);
    };
    for (const [key, degree] of indegree) if (degree === 0) ready.push(key);
    ready.sort(compareReady);
    const orderedKeys = [];
    while (ready.length) {
      const key = ready.shift();
      orderedKeys.push(key);
      for (const next of edges.get(key) || []) {
        if (!indegree.has(next)) continue;
        const degree = indegree.get(next) - 1;
        indegree.set(next, degree);
        if (degree === 0) { ready.push(next); ready.sort(compareReady); }
      }
    }
    const orderConflicts = snapshots.size - orderedKeys.length;
    if (orderConflicts) {
      const orderedSet = new Set(orderedKeys);
      const remaining = Array.from(snapshots.keys()).filter(key => !orderedSet.has(key)).sort(compareReady);
      orderedKeys.push(...remaining);
    }
    const messages = orderedKeys.map(key => {
      const { role, body, text } = snapshots.get(key);
      return { role, body, text };
    });
    return { messages, scanned, complete: reachedTop && scanned < maxPasses, orderConflicts };
  }

  function markdownNode(node, imageMap, citationContext = { byUrl: new Map(), entries: [] }) {
    if (node.nodeType === Node.TEXT_NODE) return node.nodeValue;
    if (node.nodeType !== Node.ELEMENT_NODE) return '';
    const tag = node.tagName.toLowerCase();
    if (['button', 'svg', 'nav', 'script', 'style', 'annotation'].includes(tag) || node.getAttribute('aria-hidden') === 'true') return '';
    // Preserve the original TeX source exposed by KaTeX, MathJax or MathML.
    if (node.matches?.('.katex, .katex-display, mjx-container, [data-math-display="true"], math, [data-math]')) {
      const annotation = node.querySelector('annotation[encoding="application/x-tex"], annotation[encoding="application/x-mathjax-tex"]');
      const latex = annotation?.textContent?.trim() || node.getAttribute('data-latex') ||
        node.getAttribute('alttext') || node.getAttribute('aria-label') || node.getAttribute('data-math');
      if (latex) {
        const display = node.matches('.katex-display, mjx-container[display="true"], [data-math-display="true"], math[display="block"]') ||
          node.getAttribute('display') === 'block';
        const safeLatex = latex.replace(/\r\n?/g, '\n');
        return display ? `\n\n$$\n${safeLatex}\n$$\n\n` : `$${safeLatex}$`;
      }
    }
    if (tag === 'input' && node.type === 'checkbox') return node.checked ? '[x] ' : '[ ] ';
    if (tag === 'img') {
      const info = imageMap.get(node);
      if (!info) return '';
      const target = info.path || `<${String(info.fallback).replace(/>/g, '%3E')}>`;
      const provenance = info.label ? `<!-- 图片类型：${info.label} -->\n` : '';
      return `\n${provenance}![${(node.getAttribute('alt') || 'ChatGPT 图片').replace(/\]/g, '\\]')}](${target})\n`;
    }
    if (tag === 'audio' || tag === 'video') {
      const source = node.currentSrc || node.getAttribute('src') || node.querySelector('source')?.getAttribute('src') || '';
      const label = tag === 'audio' ? '音频' : '视频';
      if (source && /^https?:\/\//i.test(source)) return `\n[${label}内容](${source})\n`;
      if (source.startsWith('blob:') || node.querySelector('source[src^="blob:"]')) {
        return `\n（检测到${label}内容，但它使用页面临时媒体地址；当前版本未将其持久化，原页面关闭后可能无法播放。）\n`;
      }
      return `\n（检测到${label}内容，未能提取可保存的媒体地址。）\n`;
    }
    if (tag === 'iframe') {
      const source = node.getAttribute('src') || '';
      const label = node.getAttribute('title') || (/map/i.test(source) ? '地图' : '嵌入内容');
      return source && /^https?:\/\//i.test(source) ? `\n[${label}](${source})\n` : `\n（检测到嵌入内容：${label}；未能提取稳定链接。）\n`;
    }
    if (tag === 'br') return '\n';
    if (tag === 'pre') {
      const code = node.querySelector('code');
      const cls = code?.className || '';
      const lang = (cls.match(/language-([\w+-]+)/) || [])[1] || '';
      return `\n\n\`\`\`${lang}\n${(code || node).textContent.replace(/\n+$/, '')}\n\`\`\`\n\n`;
    }
    if (tag === 'code') {
      const value = node.textContent || '';
      const runs = value.match(/`+/g) || [];
      const fence = '`'.repeat(Math.max(0, ...runs.map(x => x.length)) + 1);
      const pad = /^`|`$|^ | $/.test(value) ? ' ' : '';
      return fence + pad + value + pad + fence;
    }
    if (tag === 'strong' || tag === 'b') return '**' + Array.from(node.childNodes).map(n => markdownNode(n, imageMap, citationContext)).join('') + '**';
    if (tag === 'em' || tag === 'i') return '*' + Array.from(node.childNodes).map(n => markdownNode(n, imageMap, citationContext)).join('') + '*';
    if (tag === 'a') {
      const label = Array.from(node.childNodes).map(n => markdownNode(n, imageMap, citationContext)).join('').trim();
      const href = node.getAttribute('href');
      const attachmentInfo = imageMap.get(node);
      if (attachmentInfo?.attachmentPath) return `\n[附件：${attachmentInfo.name}](${attachmentInfo.attachmentPath})\n`;
      const attachmentSignal = node.hasAttribute('download') || node.matches('[data-testid*=\"file\" i], [data-testid*=\"attachment\" i], [aria-label*=\"attachment\" i]') || !!node.closest('[data-testid*=\"file\" i], [data-testid*=\"attachment\" i]');
      if (attachmentSignal && href) return `\n[附件：${label || node.getAttribute('download') || '打开附件'}](${href})\n`;
      if (!href || !label) return label;
      const citationMarker = node.matches('[data-citation-id], [data-testid*="citation"], [class*="citation"], [aria-label*="source" i], [aria-label*="来源"]') ||
        !!node.closest('[data-citation-id], [data-testid*="citation"], [class*="citation"], [aria-label*="source" i], [aria-label*="来源"]') ||
        /^\[?\d{1,3}\]?$/.test(label) || !!node.querySelector('sup') || !!node.closest('sup');
      if (citationMarker && /^https?:\/\//i.test(href)) {
        let index = citationContext.byUrl.get(href);
        if (!index) {
          index = citationContext.entries.length + 1;
          citationContext.byUrl.set(href, index);
          citationContext.entries.push({ index, href, title: (node.getAttribute('title') || node.getAttribute('aria-label') || node.closest('[data-citation-id], [data-testid*=\"citation\"], [class*=\"citation\"]')?.innerText || label).replace(/[\r\n]+/g, ' ').trim() });
        }
        return `[^${index}]`;
      }
      return `[${label}](${href})`;
    }
    if (tag === 'hr') return '\n\n---\n\n';
    if (/^h[1-6]$/.test(tag)) return `\n\n${'#'.repeat(Number(tag[1]))} ${Array.from(node.childNodes).map(n => markdownNode(n, imageMap, citationContext)).join('').trim()}\n\n`;
    if (tag === 'blockquote') {
      const quote = Array.from(node.childNodes).map(n => markdownNode(n, imageMap, citationContext)).join('').trim();
      const first = (quote.split('\n')[0] || '').replace(/^>\s*/, '').trim();
      const callout = /^(注意|警告|重要提醒|风险提示|危险操作)[：:！! ]*/.exec(first);
      const tip = /^(提示|小技巧|建议)[：:！! ]*/.exec(first);
      const conclusion = /^(核心结论|最终结论|结论)[：:！! ]*/.exec(first);
      if (callout || tip || conclusion) {
        const type = callout ? 'warning' : tip ? 'tip' : 'success';
        const title = callout ? '重要提醒' : tip ? '提示' : '核心结论';
        const body = quote.split('\n').map((line, i) => i === 0 ? line.replace(/^(注意|警告|重要提醒|风险提示|危险操作|提示|小技巧|建议|核心结论|最终结论|结论)[：:！! ]*/, '').trim() : line);
        return `\n\n> [!${type}] ${title}\n` + body.map(line => line ? `> ${line}` : '>').join('\n') + '\n\n';
      }
      return '\n\n' + quote.split('\n').map(x => '> ' + x).join('\n') + '\n\n';
    }
    if (tag === 'ul' || tag === 'ol') {
      const items = Array.from(node.children).filter(x => x.tagName.toLowerCase() === 'li');
      return '\n' + items.map((li, i) => (tag === 'ol' ? `${i + 1}. ` : '- ') + Array.from(li.childNodes).map(n => markdownNode(n, imageMap, citationContext)).join('').trim().replace(/\n/g, '\n  ')).join('\n') + '\n';
    }
    if (tag === 'table') {
      const rows = Array.from(node.querySelectorAll('tr')).map(tr => Array.from(tr.children).map(td => escapeCell(td.innerText || td.textContent || '')));
      if (!rows.length) return '';
      const width = Math.max(...rows.map(r => r.length));
      const normalized = rows.map(r => Array.from({length: width}, (_, i) => r[i] || ''));
      return '\n\n| ' + normalized[0].join(' | ') + ' |\n| ' + normalized[0].map(() => '---').join(' | ') + ' |\n' + normalized.slice(1).map(r => '| ' + r.join(' | ') + ' |').join('\n') + '\n\n';
    }
    const children = Array.from(node.childNodes).map(n => markdownNode(n, imageMap, citationContext)).join('');
    if (/^(p|div|section|article|h[1-6])$/.test(tag)) return '\n\n' + children.trim() + '\n\n';
    return children;
  }

  function escapeHtmlText(value) {
    return String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function userQuestionHeading(message) {
    const question = String(message.text || message.body?.innerText || message.body?.textContent || '').trim();
    const safeQuestion = escapeHtmlText(question || '（空白提问）').replace(/\r\n?/g, '\n').replace(/\n/g, '<br>');
    return `# <span style="color: red;">${safeQuestion}</span>`;
  }

  // Keep non-text payloads at their original message position when the text
  // itself has moved into the question heading.
  function extractMessageMedia(body, imageMap, citationContext) {
    if (!body?.querySelectorAll) return '';
    return Array.from(body.querySelectorAll('img, a[href], audio, video, iframe')).map(node => {
      if (node.tagName === 'IMG' && imageMap.has(node)) return markdownNode(node, imageMap, citationContext);
      if (node.tagName === 'A' && imageMap.get(node)?.attachmentPath) return markdownNode(node, imageMap, citationContext);
      if (['AUDIO', 'VIDEO', 'IFRAME'].includes(node.tagName)) return markdownNode(node, imageMap, citationContext);
      return '';
    }).filter(Boolean).join('\n').trim();
  }

  function classifyUserMessage(message) {
    const text = (message.text || message.body?.innerText || '').trim();
    const body = message.body;
    const preText = Array.from(body?.querySelectorAll?.('pre') || [])
      .map(x => x.innerText || x.textContent || '').join('\n');
    const combined = `${text}\n${preText}`;
    const lines = combined.split(/\r?\n/).map(x => x.trim()).filter(Boolean);
    const promptPattern = /^(?:root@[^\n]*?[#$]|[\w.-]+@[^\n]*?[#$]|PS\s+[A-Z]:\\[^>]*>|[A-Z]:\\[^>]*>|\$\s+\S+|#\s+(?:df|ip|opkg|uci|logread|ps|free|wget|curl|uname|ls|cat|grep|dmesg)\b)/i;
    const promptIndex = lines.findIndex(line => promptPattern.test(line));
    const outputAfterPrompt = promptIndex >= 0 && lines.slice(promptIndex + 1).some(line =>
      !promptPattern.test(line) && !/^(?:>|\.\.\.)$/.test(line));
    const errorOnlyOutput = /^(?:Segmentation fault|Traceback \(most recent call last\)|(?:ERROR|FATAL|WARN)\b|Exception\b)/im.test(text) &&
      !/[?？]|什么意思|是什么|为什么/.test(text);
    const stackTraceOutput = /Traceback \(most recent call last\)|Segmentation fault|\b(?:FATAL|Unhandled exception)\b|\bERROR\b.{0,100}(?:failed|failure|error|错误|失败)/i.test(combined) &&
      (preText.trim().length > 0 || lines.length > 1 || /(?:日志|报错|错误输出|执行结果|运行结果)/i.test(text));
    const explicitResult = /(?:命令执行结果|我执行了命令.{0,20}结果如下|我运行了命令.{0,20}结果如下|执行结果如下|运行结果如下|终端输出如下|命令输出如下|执行后输出|运行后输出|下面是.*(?:命令|终端|执行|运行).*(?:结果|输出)|日志如下|报错信息如下|输出结果如下|command output|execution result|I ran the command)/i.test(text);
    const hasOutputBlock = preText.trim().length > 0 || /\n[^\n]+\n/.test(text);
    const structuredOutput = hasOutputBlock && /(?:^|\n)\s*(?:Filesystem\s+Size\s+Used\s+Avail|Mem:\s+\d+|Swap:\s+\d+|overlay\s+\d+(?:\.\d+)?[KMG]?\s+\d+.*\d+%|\/dev\/\S+\s+\d+.*\d+%|Package:\s+.+|Version:\s+.+|Status:\s+.+|\d{4}-\d{2}-\d{2}.*(?:INFO|WARN|ERROR|DEBUG))/im.test(combined);
    if (outputAfterPrompt || errorOnlyOutput || stackTraceOutput || structuredOutput || (explicitResult && hasOutputBlock)) return 'feedback';
    return 'question';
  }

  function wrapUserCallout(markdown) {
    const lines = String(markdown || '（此消息没有可提取的文本内容）').split('\n');
    return '> [!tip] 用户 · 操作反馈\n' + lines.map(line => line ? `> ${line}` : '>').join('\n');
  }

  function getConversationTitle() {
    let candidates = [];
    if (platform === 'chatgpt') candidates = [
      document.querySelector('[data-testid="conversation-title"]')?.innerText,
      document.title?.replace(/\s*[-|–]\s*ChatGPT.*$/i, '').replace(/\s*\|\s*ChatGPT.*$/i, ''),
      document.querySelector('header h1')?.innerText
    ];
    if (platform === 'deepseek') candidates = [
      document.querySelector('[data-testid="chat-title"], [class*="chat-title"], header h1')?.innerText,
      document.querySelector('aside [aria-current="page"], aside [data-active="true"]')?.innerText,
      document.title?.replace(/\s*[-|–]\s*DeepSeek.*$/i, '').replace(/\s*\|\s*DeepSeek.*$/i, '')
    ];
    if (platform === 'claude') candidates = [
      document.querySelector('[data-testid="page-header"]')?.innerText,
      document.querySelector('[data-testid="chat-header"]')?.innerText,
      document.querySelector('main h1')?.innerText,
      document.title?.replace(/\s*[-|–]\s*Claude.*$/i, '').replace(/\s*\|\s*Claude.*$/i, '')
    ];
    for (const candidate of candidates) {
      const value = (candidate || '').split('\n')[0].trim();
      if (value && !/^(chatgpt|deepseek|claude)(?:\s|$)/i.test(value) && value.length < 180) return value;
    }
    return platformInfo.fallback;
  }

  function crc32(bytes) {
    let c = -1;
    for (let i = 0; i < bytes.length; i++) {
      c ^= bytes[i];
      for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xEDB88320 : 0);
    }
    return (c ^ -1) >>> 0;
  }
  const u16 = n => [n & 255, (n >>> 8) & 255];
  const u32 = n => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255];
  function zipStore(files) {
    const enc = new TextEncoder(), local = [], central = [];
    let offset = 0;
    for (const file of files) {
      const name = enc.encode(file.name), data = file.data instanceof Uint8Array ? file.data : enc.encode(file.data);
      const crc = crc32(data), size = data.length;
      const header = new Uint8Array([...u32(0x04034b50), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0), ...u32(crc), ...u32(size), ...u32(size), ...u16(name.length), ...u16(0), ...name]);
      local.push(header, data);
      const ch = new Uint8Array([...u32(0x02014b50), ...u16(20), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0), ...u32(crc), ...u32(size), ...u32(size), ...u16(name.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(offset), ...name]);
      central.push(ch);
      offset += header.length + data.length;
    }
    const centralSize = central.reduce((n, x) => n + x.length, 0);
    const end = new Uint8Array([...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(files.length), ...u16(files.length), ...u32(centralSize), ...u32(offset), ...u16(0)]);
    return new Blob([...local, ...central, end], { type: 'application/zip' });
  }

  function dataUrlBytes(dataUrl) {
    const match = dataUrl.match(/^data:([^;,]+);base64,([\s\S]+)$/);
    if (!match) throw new Error('无效图片数据');
    const raw = atob(match[2]), bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    return { mime: match[1], bytes };
  }
  function extensionFor(mime) {
    return ({'image/jpeg':'jpg','image/png':'png','image/webp':'webp','image/gif':'gif','image/svg+xml':'svg','image/avif':'avif'})[mime] || 'img';
  }
  async function getImageData(img, src) {
    if (src.startsWith('data:')) return { dataUrl: src };
    if (src.startsWith('blob:')) {
      const response = await fetch(src);
      if (!response.ok) throw new Error(`图片读取失败：HTTP ${response.status}`);
      const blob = await response.blob();
      if (blob.size > 15 * 1024 * 1024) throw new Error('图片超过 15 MB');
      return { dataUrl: await new Promise((resolve, reject) => {
        const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = reject; reader.readAsDataURL(blob);
      }) };
    }
    return await chrome.runtime.sendMessage({ type: 'CGPT_EXPORT_FETCH_IMAGE', url: src });
  }
  const safeAttachmentName = value => (String(value || 'attachment').split(/[\\/]/).pop().replace(/[\\/:*?\"<>|]/g, '_').replace(/[. ]+$/g, '').slice(0, 100) || 'attachment');
  async function getAttachmentData(url) {
    if (url.startsWith('blob:')) {
      const response = await fetch(url); if (!response.ok) throw new Error(`附件读取失败：HTTP ${response.status}`);
      const blob = await response.blob(); if (blob.size > 25 * 1024 * 1024) throw new Error('附件超过 25 MB');
      return { dataUrl: await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = reject; reader.readAsDataURL(blob); }) };
    }
    return await chrome.runtime.sendMessage({ type: 'CGPT_EXPORT_FETCH_ATTACHMENT', url });
  }

  function imageCounts(messages) {
    const counts = { 'user-uploaded': 0, 'assistant-generated': 0, referenced: 0 };
    const seen = new Set();
    for (const m of messages) {
      for (const img of Array.from(m.body.querySelectorAll?.('img') || []).filter(isVisibleImage)) {
        const category = classifyImage(img, m.role);
        const src = img.currentSrc || img.getAttribute('src') || '';
        const key = `${category.type}|${src}`;
        if (!seen.has(key)) { seen.add(key); counts[category.type]++; }
      }
    }
    return counts;
  }

  function downloadTextFile(name, content) {
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob), a = document.createElement('a');
    a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 15000);
  }

  function exportDiagnostics() {
    const messages = collectMessages();
    const layout = platform === 'chatgpt' ? (document.querySelector('[data-app-action-timeline-scroll][role="region"]') ? 'chatgpt-new-app-shell' : 'chatgpt-legacy-or-mixed') : platform === 'deepseek' ? (document.querySelector('[data-virtual-list-item-key]') ? 'deepseek-virtual-list' : 'deepseek-dom') : (document.querySelector('[data-testid="transcript-row"]') ? 'claude-transcript-rows' : 'claude-dom');
    const images = imageCounts(messages);
    const users = messages.filter(m => m.role === 'user');
    const assistants = messages.filter(m => m.role === 'assistant');
    const feedback = users.filter(m => classifyUserMessage(m) === 'feedback').length;
    const report = [
      'Multi-platform AI Exporter Diagnostic Report',
      'Extension Version: 2.3.7',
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
    downloadTextFile(`${platformInfo.name}_Exporter_Diagnostic_v2.3.7.txt`, report);
  }
  helpPanel.querySelector('[data-diagnostics]')?.addEventListener('click', exportDiagnostics);

  async function exportChat() {
    const initialMessages = collectMessages();
    if (!initialMessages.length) {
      alert('没有识别到已加载的对话消息。请打开一条具体对话并刷新页面；如果仍失败，请使用“帮助 / 诊断”导出诊断报告。');
      return;
    }
    button.disabled = true;
    const oldLabel = button.textContent;
    button.textContent = platform === 'chatgpt' ? '正在扫描对话历史…' : '正在读取页面消息…';
    try {
      let history;
      const hasTimeline = platform === 'chatgpt' && !!document.querySelector('[data-app-action-timeline-scroll][role="region"]');
      if (platform === 'chatgpt' && hasTimeline) {
        history = await collectMessagesAcrossHistory(({ passes, messages: count }) => {
          button.textContent = `扫描历史 ${passes} 轮 / ${count} 条…`;
        });
      } else if (platform !== 'chatgpt') {
        history = await collectPlatformMessagesAcrossHistory(({ passes, messages: count }) => {
          button.textContent = `自动采集历史 ${passes} 轮 / ${count} 条…`;
        });
      } else {
        history = { messages: initialMessages, scanned: 0, complete: false };
      }
      if (!history.messages.length) history = { messages: initialMessages, scanned: 0, complete: false };
      const messages = history.messages;
      if (!messages.length) throw new Error('未能采集到对话消息');
      button.textContent = platform === 'chatgpt' ? `正在整理 ${messages.length} 条消息和图片…` : `正在整理 ${messages.length} 条文字消息…`;
      const files = [], imageWarnings = [], globalImageMap = new Map();
      const imageCounters = { 'user-uploaded': 0, 'assistant-generated': 0, referenced: 0 };
      const citationContext = { byUrl: new Map(), entries: [] };
      let imageNo = 0, attachmentCount = 0, hasAssetContent = false;
      const mdParts = [];
      for (let mi = 0; mi < messages.length; mi++) {
        const m = messages[mi], imageMap = new Map();
        const imgs = platform === 'chatgpt' && exportSettings.includeAssets ? Array.from(m.body.querySelectorAll?.('img') || []).filter(isVisibleImage) : [];
        if (imgs.some(img => img.currentSrc || img.getAttribute('src'))) hasAssetContent = true;
        for (const img of imgs) {
          const src = img.currentSrc || img.getAttribute('src');
          if (!src) continue;
          const category = classifyImage(img, m.role);
          const dedupeKey = `${category.type}|${src}`;
          if (globalImageMap.has(dedupeKey)) { imageMap.set(img, globalImageMap.get(dedupeKey)); continue; }
          imageNo++;
          imageCounters[category.type]++;
          try {
            const result = await getImageData(img, src);
            if (!result?.ok && !result?.dataUrl) throw new Error(result?.error || '图片获取失败');
            const decoded = dataUrlBytes(result.dataUrl);
            const folder = category.type;
            const prefix = folder === 'user-uploaded' ? 'user' : folder === 'assistant-generated' ? 'generated' : 'reference';
            const categoryNo = imageCounters[category.type];
            const path = `images/${prefix}-${String(categoryNo).padStart(3, '0')}.${extensionFor(decoded.mime)}`;
            const info = { path, fallback: src, label: category.label };
            files.push({ name: path, data: decoded.bytes });
            globalImageMap.set(dedupeKey, info); imageMap.set(img, info);
          } catch (error) {
            const info = { path: '', fallback: src, label: category.label };
            globalImageMap.set(dedupeKey, info); imageMap.set(img, info);
            imageWarnings.push(`${category.label}图片 ${imageNo}：${error.message || error}`);
          }
        }
        if (platform === 'chatgpt' && exportSettings.includeAssets) {
          const anchors = Array.from(m.body.querySelectorAll?.('a[href]') || []).filter(a => a.hasAttribute('download') || a.matches('[data-testid*=\"file\" i], [data-testid*=\"attachment\" i]') || !!a.closest('[data-testid*=\"file\" i], [data-testid*=\"attachment\" i]'));
          if (anchors.length) hasAssetContent = true;
          for (const link of anchors) {
            const href = link.href || link.getAttribute('href');
            if (!href || imageMap.has(link) || !/^https:\/\//i.test(href) && !href.startsWith('blob:')) continue;
            const name = safeAttachmentName(link.getAttribute('download') || link.innerText || link.getAttribute('aria-label') || 'attachment');
            try {
              const result = await getAttachmentData(href);
              if (!result?.ok && !result?.dataUrl) throw new Error(result?.error || '附件下载失败');
              const decoded = dataUrlBytes(result.dataUrl);
              const ext = name.includes('.') ? '' : (decoded.mime === 'application/pdf' ? '.pdf' : decoded.mime === 'text/plain' ? '.txt' : decoded.mime === 'application/zip' ? '.zip' : '.bin');
              const path = `attachments/${String(attachmentCount + 1).padStart(3, '0')}-${name}${ext}`;
              files.push({ name: path, data: decoded.bytes });
              attachmentCount++;
              imageMap.set(link, { attachmentPath: path, name: name + ext });
            } catch (error) {
              imageWarnings.push(`附件 ${name}：${error.message || error}`);
            }
          }
        }
        let md = Array.from(m.body.childNodes).map(n => markdownNode(n, imageMap, citationContext)).join('');
        if (platform === 'chatgpt' && !exportSettings.includeAssets) md = md.replace(/<!-- 图片类型：[\s\S]*?-->\s*/g, '').replace(/!\[[^\]]*\]\([^)]*\)/g, '（图片已按设置跳过）');
        md = md.replace(/\n{3,}/g, '\n\n').trim();
        if (!md && m.text) md = m.text;
        if (m.role === 'user') {
          const kind = classifyUserMessage(m);
          if (kind === 'feedback') {
            mdParts.push(`## 用户反馈\n\n${wrapUserCallout(md)}`);
          } else {
            const heading = userQuestionHeading(m);
            const media = extractMessageMedia(m.body, imageMap, citationContext);
            mdParts.push([heading, media].filter(Boolean).join('\n\n'));
          }
        } else {
          // Remove UI-injected platform labels; all sites share the same output heading.
          const speakerPrefix = platform === 'chatgpt' ? /^(?:(?:\*\*ChatGPT\*\*|\*\*ChatGPT\s*说[：:]\*\*|#{1,6}\s*ChatGPT(?:\s*说[：:]?)?|ChatGPT\s*说[：:])\s*)+/i : platform === 'deepseek' ? /^(?:(?:\*\*DeepSeek\*\*|#{1,6}\s*DeepSeek)\s*)+/i : /^(?:(?:\*\*Claude\*\*|#{1,6}\s*Claude(?:\s*responded:?|\s*说[：:]?)?)\s*)+/i;
          md = md.trimStart();
          let previous;
          do { previous = md; md = md.replace(speakerPrefix, '').trimStart(); } while (md !== previous);
          mdParts.push(`## ${platformInfo.assistant}\n\n${md || '（此消息没有可提取的文本内容）'}`);
        }
      }
      const title = getConversationTitle();
      const totalImages = imageCounters['user-uploaded'] + imageCounters['assistant-generated'] + imageCounters.referenced;
      const header = [
        `# ${title}`, '',
        `> 导出时间：${new Date().toLocaleString()}`,
        `> 导出消息：${messages.length} 条`,
        ...(platform === 'chatgpt' ? [`> 图片分类：用户上传 ${imageCounters['user-uploaded']} 张 / 助手生成 ${imageCounters['assistant-generated']} 张 / 引用或嵌入 ${imageCounters.referenced} 张`] : []),
        ...(history.scanned ? [`> 历史扫描：${history.scanned} 轮；${history.complete ? '已遍历到页面底部' : '未能确认遍历到页面底部'}`] : []),
        ...(history.orderConflicts ? [`> 顺序约束冲突：${history.orderConflicts} 条消息采用位置回退排序，请核对该部分`] : []),
        '> 采集方式：自动判断（推荐）',
        ...(platform === 'chatgpt' ? [`> 图片和附件：${exportSettings.includeAssets ? `开启（成功打包附件 ${attachmentCount} 个；失败时保留原链接）` : '关闭'}`] : []),
        `> 平台：${platformInfo.name}`, ...(platform === 'chatgpt' ? ['> 注意：ChatGPT 虚拟化可能隐藏部分历史，建议用长对话核对导出条数。'] : [history.complete ? '> 已自动遍历当前页面可滚动区域；建议用长对话核对导出条数。' : '> 注意：页面未确认遍历到底部，虚拟列表未加载的历史可能不会包含。']), ''
      ];
      const citationDefinitions = citationContext.entries.length
        ? '\n\n' + citationContext.entries.map(x => `[^${x.index}]: [${(x.title || `来源 ${x.index}`).replace(/\]/g, '\\]')}](${x.href})`).join('\n') + '\n'
        : '';
      const warningText = imageWarnings.length ? `\n\n## 图片/附件导出说明\n\n以下图片或附件未能下载，Markdown 中保留了原始链接：\n\n${imageWarnings.map(x => '- ' + x).join('\n')}\n` : '';
      const markdown = header.concat(mdParts).join('\n\n') + citationDefinitions + warningText;
      const markdownName = `${cleanName(title)}.md`;
      if (!hasAssetContent) {
        // A conversation without exportable image/file content remains a direct Markdown file.
        downloadTextFile(markdownName, markdown);
      } else {
        files.unshift({ name: markdownName, data: markdown });
        const blob = zipStore(files);
        const url = URL.createObjectURL(blob), a = document.createElement('a');
        a.href = url; a.download = cleanName(title) + '.zip';
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 120000);
      }
      const outputType = hasAssetContent ? 'ZIP' : 'MD';
      button.textContent = platform === 'chatgpt' ? `完成：${messages.length} 条 / ${totalImages} 张图 / ${attachmentCount} 个附件（${outputType}）` : `完成：${messages.length} 条消息（${outputType}）`;
      if (imageWarnings.length) alert(`导出完成，但有 ${imageWarnings.length} 个图片/附件无法下载。已在 Markdown 中保留原始链接和失败说明。`);
    } catch (error) {
      console.error(`[${platformInfo.name} Exporter]`, error);
      alert('导出失败：' + (error.message || error));
      button.textContent = '导出失败，点击重试';
    } finally {
      button.disabled = false;
      setTimeout(() => { button.textContent = oldLabel; }, 5000);
    }
  }
  button.addEventListener('click', exportChat);
  chrome.runtime.onMessage.addListener(message => {
    if (message?.type === 'CGPT_EXPORT_SHOW') { ensureToolbarAttached(); toolbar.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
    if (message?.type === 'CGPT_EXPORT_START') { ensureToolbarAttached(); exportChat(); }
    
  });

  // Test-only hooks are enabled only by an explicit query flag in the local fixture.
  if (location.search.includes('exporter_test=1')) {
    window.__multiAIExporterTest = { platform, collectMessages, collectPlatformMessages, collectPlatformMessagesAcrossHistory, collectMessagesAcrossHistory, markdownNode, zipStore, crc32, isVisibleImage, classifyImage, classifyUserMessage, wrapUserCallout, userQuestionHeading, escapeHtmlText, extractMessageMedia, getConversationTitle, cleanName, imageCounts, exportSettings };
  }
})();

















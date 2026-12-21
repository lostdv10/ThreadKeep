// 【ui.js】ThreadKeep 界面层：在页面中创建 Shadow DOM（样式与页面互不影响），
// 渲染“三个常驻按钮 + 预览/导出窗口 + 偏好设置窗口”，并提供状态更新接口。
// 只负责“显示与交互”；真正的读取、导出、保存设置都通过 ui.hooks 回调交给 content.js。
// 对外暴露 globalThis.__TK_UI__.create(platformInfo, platform)。
(() => {
  'use strict';

  const escapeHtml = value => String(value).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

  // 兼容开启了 Trusted Types 的页面：先直接赋值，失败再尝试创建一个策略
  let htmlPolicy = null;
  function setHtml(element, html) {
    try { element.innerHTML = html; return; } catch (_) { /* 继续尝试策略 */ }
    try {
      htmlPolicy = htmlPolicy || globalThis.trustedTypes.createPolicy('threadkeep', { createHTML: value => value });
      element.innerHTML = htmlPolicy.createHTML(html);
    } catch (error) { console.error('[ThreadKeep] 无法渲染界面：', error); }
  }

  // 悬浮图标 / 收起按钮的补充样式（和 ui-assets.js 里的主样式一起注入 Shadow DOM）
  const DOCK_CSS = `
.tk-fab{position:fixed;z-index:100;right:26px;bottom:112px;width:46px;height:46px;padding:0;border:1px solid var(--line);border-radius:14px;background:linear-gradient(135deg,var(--accent),var(--violet));color:#fff;font:800 16px/1 'DM Mono',ui-monospace,Menlo,Consolas,monospace;letter-spacing:-.5px;cursor:pointer;box-shadow:0 10px 30px #0005;transition:transform .16s,filter .16s}
.tk-fab:hover{transform:translateY(-2px) scale(1.05);filter:brightness(1.08)}
.tk-fab:focus-visible,.launch-collapse:focus-visible{outline:2px solid var(--accent2);outline-offset:2px}
/* 导出进行中且已收起时：图标右上角显示脉冲小圆点 */
.tk-fab.busy::after{content:'';position:absolute;top:-4px;right:-4px;width:12px;height:12px;border-radius:50%;background:var(--glow);border:2px solid var(--panel);animation:tkPulse 1.1s ease-in-out infinite}
.v6-launcher .launch-collapse{flex:0 0 auto;width:34px;min-width:0;padding:0;border:1px solid var(--line);background:transparent;color:var(--muted);font-size:17px}
.v6-launcher .launch-collapse:hover{color:var(--ink);border-color:var(--accent2)}
@keyframes tkPop{from{opacity:0;transform:translateY(8px) scale(.96)}to{opacity:1;transform:none}}
@keyframes tkPulse{0%,100%{transform:scale(1);opacity:1}50%{transform:scale(1.35);opacity:.6}}
.tk-fab:not(.hidden),.v6-launcher:not(.hidden){animation:tkPop .18s ease-out}
@media(max-width:600px){.tk-fab{right:10px;bottom:10px}}
@media(prefers-reduced-motion:reduce){.tk-fab,.v6-launcher{animation:none!important}.tk-fab.busy::after{animation:none}}
`;

  function create(platformInfo, platform) {
    const assets = globalThis.__TK_ASSETS__;

    // ---------- 1. 宿主元素 + Shadow DOM ----------
    const host = document.createElement('div');
    host.id = 'threadkeep-root';
    host.setAttribute('data-theme', 'sakura');
    const root = host.attachShadow({ mode: 'open' });

    // 样式：优先用 adoptedStyleSheets（不受页面 CSP 的 style-src 限制），不支持时退回 <style>
    try {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(assets.css);
      const dockSheet = new CSSStyleSheet();
      dockSheet.replaceSync(DOCK_CSS);
      root.adoptedStyleSheets = [sheet, dockSheet];
    } catch (_) {
      const style = document.createElement('style');
      style.textContent = assets.css + DOCK_CSS;
      root.appendChild(style);
    }
    const shell = document.createElement('div');
    setHtml(shell, assets.html);
    root.appendChild(shell);

    const $ = selector => root.querySelector(selector);
    const $$ = selector => [...root.querySelectorAll(selector)];

    // 内容脚本在这里挂接真实逻辑
    const hooks = { read() {}, exportToggle() {}, settingChange() {}, diagnostics() {} };

    const previewPanel = $('#previewPanel');
    const settingsPanel = $('#settingsPanel');
    const exportButtonText = $('#exportButtonText');

    // ---------- 1.5 常驻入口：默认只显示一个小图标，点开后才显示三个按钮 ----------
    const launcher = $('#launcher');
    // 小图标（收起状态下唯一可见的元素）
    const fab = document.createElement('button');
    fab.type = 'button';
    fab.className = 'tk-fab';
    fab.id = 'tkFab';
    fab.title = 'ThreadKeep：点击展开';
    fab.setAttribute('aria-label', '打开 ThreadKeep');
    fab.setAttribute('aria-expanded', 'false');
    fab.textContent = 'tk';
    shell.appendChild(fab);
    // 收起按钮（加在三个按钮的末尾）
    const collapseButton = document.createElement('button');
    collapseButton.type = 'button';
    collapseButton.className = 'launch-collapse';
    collapseButton.id = 'launchCollapse';
    collapseButton.title = '收起';
    collapseButton.setAttribute('aria-label', '收起 ThreadKeep');
    collapseButton.textContent = '»';
    launcher.appendChild(collapseButton);
    // 展开 / 收起：收起时一并关闭所有窗口（导出若正在进行不会中断，图标上会显示脉冲圆点）
    function setDockOpen(open) {
      launcher.classList.toggle('hidden', !open);
      fab.classList.toggle('hidden', open);
      fab.setAttribute('aria-expanded', String(open));
      if (!open) closePanels();
    }
    setDockOpen(false);   // 默认收起，只显示图标
    let toastTimer = null;
    let currentSettings = null;

    const { scanFields } = globalThis.__MAIE_SETTINGS__;
    for (const [key, field] of Object.entries(scanFields)) {
      const row = document.createElement('label');
      row.className = 'setting-row';
      const caption = document.createElement('span');
      const title = document.createElement('b');
      title.textContent = field.label;
      const range = document.createElement('small');
      const unit = key.endsWith('Ms') ? '毫秒' : '次';
      range.textContent = `${field.min}–${field.max} ${unit} · 默认 ${field.value}`;
      caption.append(title, range);
      const input = document.createElement('input');
      input.type = 'number';
      input.dataset.key = key;
      input.min = field.min;
      input.max = field.max;
      row.append(caption, input);
      $('#scanFields').append(row);
    }
    $('#resetScan').addEventListener('click', () => hooks.resetScan());

    // ---------- 2. 平台适配 ----------
    $('#pageKicker').textContent = `${platformInfo.name.toUpperCase()} · 当前页面`;
    // DeepSeek / Claude 目前只导出文字，图片和附件开关禁用并说明原因
    if (platform !== 'chatgpt') {
      for (const key of ['includeImages', 'includeAttachments']) {
        const input = $(`[data-key="${key}"]`);
        if (!input) continue;
        input.disabled = true;
        input.title = `${platformInfo.name} 暂不支持图片与附件打包`;
        const label = input.closest('label');
        if (label) { label.style.opacity = '.55'; label.style.cursor = 'not-allowed'; label.title = input.title; }
      }
    }

    // ---------- 3. 窗口显示 / 关闭 ----------
    function showPanel(panel) {
      setDockOpen(true);   // 外部（右键菜单、工具栏图标）要求打开窗口时，先确保按钮已展开
      previewPanel.classList.add('hidden');
      settingsPanel.classList.add('hidden');
      panel.classList.remove('hidden');
    }
    function closePanels() {
      previewPanel.classList.add('hidden');
      settingsPanel.classList.add('hidden');
    }

    // ---------- 4. 状态显示 ----------
    // 顶部状态点 + 文本 + 右侧状态标签
    function setStatus(text, state = 'idle') {
      $('#statusText').textContent = text;
      const chip = $('#readState');
      chip.className = `state-chip ${state}`;
      chip.textContent = ({ idle: '未读取', ready: '已读取', busy: '处理中', done: '已完成' })[state] || state;
      $('#statusDot').style.background = state === 'busy' ? 'var(--glow)' : state === 'done' || state === 'ready' ? 'var(--accent2)' : 'var(--muted)';
    }
    // 采集状态行（标签 / 标题 / 描述）
    function setCollection(label, title, desc) {
      if (label != null) $('#collectionLabel').textContent = label;
      if (title != null) $('#collectionTitle').textContent = title;
      if (desc != null) $('#collectionDesc').textContent = desc;
    }

    // ---------- 5. 读取页面 ----------
    function readStarted() {
      setCollection('读取中', '正在读取当前页面…', '正在识别标题、消息数量和资源信息；历史较长时会自动滚动页面，请稍候。');
      setStatus('READING', 'busy');
    }
    function readProgress(text) { setCollection(null, null, text); }
    // info: { title, subtitle, count, images, attachments, code, citations, complete, note }
    function readDone(info) {
      $('#pageTitle').textContent = info.title;
      $('#pageSubtitle').textContent = info.subtitle;
      const summary = $('#pageSummary');
      summary.classList.remove('unread');
      setHtml(summary,
        `<div class="summary-top"><strong>${Number(info.count)}</strong><span>条消息 · 页面读取完成</span><span class="read-tag">${info.complete ? 'READ COMPLETE' : 'PARTIAL'}</span></div>` +
        `<div class="pills"><span class="pill">▧ 图片 ${Number(info.images)}</span><span class="pill">▤ 附件 ${Number(info.attachments)}</span><span class="pill">⌘ 代码块 ${Number(info.code)}</span><span class="pill">↗ 引用 ${Number(info.citations)}</span></div>`);
      setCollection('页面信息已读取', '已识别当前对话', info.note);
      setStatus('PAGE READY', 'ready');
    }
    function readFailed(message) {
      setCollection('读取失败', '未能读取当前页面', message);
      setStatus('READ FAILED', 'idle');
    }
    function readCancelled() {
      setCollection('读取已取消', '已取消读取', '你可以随时重新点击「读取页面」。');
      setStatus('CANCELLED', 'idle');
    }

    // ---------- 6. 导出 ----------
    // 进度条：每 25% 对应 采集 / 资源 / 转换 / 打包 四个阶段
    function setProgress(value) {
      const percent = Math.max(0, Math.min(100, Math.round(value)));
      $('#progressPercent').textContent = `${percent}%`;
      $('#progressBar').style.width = `${percent}%`;
      const step = Math.min(3, Math.floor(percent / 25));
      $$('.progress-steps [data-step]').forEach((node, index) => {
        node.classList.toggle('current', index === step && percent < 100);
        node.classList.toggle('passed', index < step || percent === 100);
      });
      const labels = ['正在采集对话内容', '正在处理图片与附件', '正在转换 Markdown', '正在生成归档文件'];
      $('#progressLabel').textContent = percent >= 100 ? '导出任务已完成' : labels[step];
    }
    function setRunning(running) {
      fab.classList.toggle('busy', running);
      exportButtonText.textContent = running ? '取消...' : '导出对话';
    }
    function showResult(kind, title, desc) {
      const card = $('#resultCard');
      card.classList.remove('hidden');
      card.classList.toggle('bad', kind !== 'ok');
      $('#resultMark').textContent = kind === 'ok' ? '✓' : '!';
      $('#resultTitle').textContent = title;
      $('#resultDesc').textContent = desc;
    }
    function hideResultTree() {
      $('#resultTree').classList.add('hidden');
      $('#resultTreeToggle').classList.add('hidden');
      $('#resultTreeArrow').textContent = '＋';
    }
    function exportStarted() {
      $('#resultCard').classList.add('hidden');
      hideResultTree();
      $('#progressWrap').classList.remove('hidden');
      setCollection('正在导出', '正在创建对话归档', '导出流程正在运行。再次点击右下角「取消...」可立即停止。');
      setStatus('EXPORTING', 'busy');
      setRunning(true);
      setProgress(0);
    }
    // 导出完成。options: { title, desc, files: [路径...], showResult, showTree, pageRead }
    function exportDone(options) {
      setRunning(false);
      $('#progressWrap').classList.add('hidden');
      const title = options.warning ? '导出完成，请核对内容' : '导出完成';
      if (options.showResult) showResult(options.warning ? 'bad' : 'ok', title, options.desc);
      setCollection('导出已完成', '对话归档已准备就绪', options.showResult ? '文件已交给浏览器下载。' : options.desc);
      setStatus('COMPLETE', 'done');
      if (options.showTree && options.files?.length) renderResultTree(options.files);
    }
    function exportCancelled(progress, pageRead) {
      setRunning(false);
      $('#progressWrap').classList.add('hidden');
      showResult('bad', '已取消导出', `任务在 ${Math.round(progress)}% 时取消，没有生成归档文件。`);
      setCollection('导出已取消', '本次导出已取消', '你可以随时重新点击「导出对话」开始新的任务。');
      setStatus('CANCELLED', pageRead ? 'ready' : 'idle');
    }
    function exportFailed(message, pageRead) {
      setRunning(false);
      $('#progressWrap').classList.add('hidden');
      showResult('bad', '导出失败', message);
      setCollection('导出失败', '本次导出未完成', '没有生成归档文件。可在偏好设置中导出诊断报告以便排查。');
      setStatus('FAILED', pageRead ? 'ready' : 'idle');
    }

    // ---------- 7. 文件结构预览 ----------
    // 把路径列表渲染成缩进的目录树（用 DOM API 创建，避免文件名被当作 HTML）
    function fillTree(container, files, limit) {
      container.textContent = '';
      const add = (text, className) => { const row = document.createElement('div'); row.className = className; row.textContent = text; container.appendChild(row); };
      const folders = new Set();
      let shown = 0;
      for (const path of files) {
        if (shown >= limit) break;
        const parts = path.split('/');
        const file = parts.pop();
        if (parts.length && !folders.has(parts.join('/'))) { folders.add(parts.join('/')); add(`▾ ${parts.join('/')}/`, 'folder'); }
        add(`${parts.length ? '　' : ''}${/\.md$/i.test(file) ? '▤' : '▧'} ${file}`, parts.length ? 'indent muted-file' : 'indent file');
        shown++;
      }
      if (files.length > shown) add(`… 另有 ${files.length - shown} 个文件`, 'muted-file');
    }
    function renderResultTree(files) {
      fillTree($('#resultTree'), files, 14);
      $('#resultTreeToggle').classList.remove('hidden');
    }
    // 设置窗口里的示例目录结构，随“资源目录名称”实时变化
    function renderSampleTree(settings) {
      const dir = settings.assetDirectory || 'assets';
      const name = settings.fileNameTemplate ? settings.fileNameTemplate : '对话标题';
      fillTree($('#tree'), [`${name}.md`, `${dir}/user-001.png`, `${dir}/generated-001.webp`, `${dir}/001-附件.pdf`], 8);
    }

    // ---------- 8. 提示 ----------
    function toast(message, warn = false) {
      const node = $('#toast');
      node.textContent = message;
      node.classList.toggle('warn', warn);
      node.classList.remove('hidden');
      window.clearTimeout(toastTimer);
      toastTimer = window.setTimeout(() => node.classList.add('hidden'), 3200);
    }

    // ---------- 9. 设置 <-> 控件 ----------
    // fromUser=true 表示变化来自用户操作：控件已经是最新状态，只需更新主题和示例目录树
    function applySettings(settings, fromUser = false) {
      currentSettings = settings;
      host.setAttribute('data-theme', settings.theme);
      $$('.theme-option').forEach(button => button.classList.toggle('selected', button.dataset.theme === settings.theme));
      if (!fromUser) {
        $$('[data-key]').forEach(input => {
          const key = input.dataset.key;
          if (input.type === 'checkbox') input.checked = !!settings[key];
          else if (input.type === 'radio') input.checked = input.value === settings[key];
          else input.value = settings[key] ?? '';
        });
      }
      const mdOnly = settings.outputFormat === 'md';
      $('[data-key="captureHtml"]').disabled = mdOnly;
      $('#captureHint').textContent = mdOnly
        ? '仅 Markdown 模式下暂停采集。请先在「导出」中选择自动或 ZIP。'
        : '自动模式会生成 ZIP。样本含消息 HTML 和 Markdown，可能含私人对话和资源链接。';
      const standard = settings.markdownMode === 'standard';
      $('#obsidianProperties').classList.toggle('hidden', standard);
      $('[data-key="feedbackCallout"]').closest('label').classList.toggle('hidden', standard);
      renderSampleTree(settings);
    }

    // 控件变化 -> 通知 content.js 保存（复选框 / 单选 / 文本输入）
    function onControlChange(event) {
      const input = event.target.closest?.('[data-key]');
      if (!input || input.disabled) return;
      if (input.type === 'radio' && !input.checked) return;
      if (input.type === 'number') {
        hooks.settingChange(input.dataset.key, input.valueAsNumber);
        input.value = currentSettings[input.dataset.key];
        return;
      }
      const value = input.type === 'checkbox' ? input.checked : input.value;
      hooks.settingChange(input.dataset.key, value);
    }
    root.addEventListener('change', onControlChange);
    root.addEventListener('input', event => { if (event.target.type === 'text') onControlChange(event); });

    // ---------- 10. 事件绑定 ----------
    fab.addEventListener('click', () => setDockOpen(true));
    collapseButton.addEventListener('click', () => setDockOpen(false));
    $('#launchRead').addEventListener('click', () => { showPanel(previewPanel); hooks.read(); });
    $('#launchExport').addEventListener('click', () => hooks.exportToggle());
    $('#launchSettings').addEventListener('click', () => showPanel(settingsPanel));
    $('#closePreview').addEventListener('click', closePanels);
    $('#closeSettings').addEventListener('click', closePanels);
    $('#settingsOkay').addEventListener('click', closePanels);
    $('#diagBtn').addEventListener('click', () => hooks.diagnostics());

    // 设置的五个标签页
    $$('.setting-tab').forEach(tab => tab.addEventListener('click', () => {
      $$('.setting-tab').forEach(item => item.classList.toggle('active', item === tab));
      ['general', 'export', 'content', 'format', 'theme'].forEach(id => $('#setting-' + id).classList.toggle('hidden', id !== tab.dataset.settingTab));
    }));
    // 主题：点击即时切换并保存
    $$('.theme-option').forEach(button => button.addEventListener('click', () => {
      applySettings({ ...currentSettings, theme: button.dataset.theme }, true);
      hooks.settingChange('theme', button.dataset.theme);
    }));
    // 目录预览折叠
    $('#treeToggle').addEventListener('click', () => {
      $('#tree').classList.toggle('hidden');
      $('#treeArrow').textContent = $('#tree').classList.contains('hidden') ? '＋' : '－';
    });
    $('#resultTreeToggle').addEventListener('click', () => {
      $('#resultTree').classList.toggle('hidden');
      $('#resultTreeArrow').textContent = $('#resultTree').classList.contains('hidden') ? '＋' : '－';
    });

    // 键盘：在界面内输入时不让按键冒泡到页面（避免触发 ChatGPT / Claude 的快捷键）；Esc 关闭窗口。
    // 关闭窗口不会中断正在进行的导出，仍可通过常驻按钮取消。
    for (const type of ['keydown', 'keyup', 'keypress']) {
      shell.addEventListener(type, event => {
        if (type === 'keydown' && event.key === 'Escape') closePanels();
        event.stopPropagation();
      });
    }

    // ---------- 11. 挂到页面 ----------
    // 站点切换页面时可能重建 <body>，所以由 content.js 定期调用，确保宿主元素仍在页面上
    function ensureAttached() {
      if (!host.isConnected) (document.documentElement || document.body).appendChild(host);
    }
    ensureAttached();

    return {
      hooks, ensureAttached, applySettings, toast,
      expand: () => setDockOpen(true), collapse: () => setDockOpen(false),
      showPreview: () => showPanel(previewPanel), showSettings: () => showPanel(settingsPanel), closePanels,
      readStarted, readProgress, readDone, readFailed, readCancelled,
      exportStarted, setProgress, setRunning, setDetail: text => setCollection(null, null, text),
      exportDone, exportCancelled, exportFailed
    };
  }

  globalThis.__TK_UI__ = { create, escapeHtml };
})();

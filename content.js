(() => {
  'use strict';
  // 【content.js】ThreadKeep 内容脚本入口（编排层）。
  //   界面：ui.js（Shadow DOM，三个常驻按钮 + 预览/导出窗口 + 偏好设置窗口）
  //   逻辑：collector.js 采集消息 -> markdown.js 转 Markdown -> resources.js 抓图片/附件 -> exporter.js 打包下载
  // 本文件负责把两边接起来：读取页面、导出对话（可取消）、设置读写、诊断报告。
  //
  // 根据域名识别平台，非支持站点或已安装过则直接退出（防止重复注入）
  const host = location.hostname.toLowerCase();
  const platform = host === 'chatgpt.com' || host === 'chat.openai.com' ? 'chatgpt' :
    host === 'chat.deepseek.com' ? 'deepseek' : host === 'claude.ai' ? 'claude' : null;
  if (!platform || window.__threadKeepInstalled) return;
  window.__threadKeepInstalled = true;
  const VERSION = '3.2.0';

  // 各平台的显示名、助手标题名、标题回退值
  const platformInfo = {
    chatgpt: { name: 'ChatGPT', assistant: 'ChatGPT', fallback: 'ChatGPT对话', titleSuffix: /\s*[-|–]\s*ChatGPT.*$/i },
    deepseek: { name: 'DeepSeek', assistant: 'DeepSeek', fallback: 'DeepSeek对话', titleSuffix: /\s*[-|–]\s*DeepSeek.*$/i },
    claude: { name: 'Claude', assistant: 'Claude', fallback: 'Claude对话', titleSuffix: /\s*[-|–]\s*Claude.*$/i }
  }[platform];

  // 取出 manifest 中先加载的各功能模块导出的方法
  const { isVisibleImage, classifyImage, dataUrlBytes, extensionFor, getImageData,
    safeAttachmentName, getAttachmentData, findAttachmentCandidates, extensionFromMime, extensionFromBytes, imageCounts } = globalThis.__MAIE_RESOURCES__;
  const { roleOf, findBody, collectPlatformMessages, findPlatformScrollContainer,
    collectPlatformMessagesAcrossHistory, collectMessages, stripSpeakerPrefix, findTimelineScroller,
    collectMessagesAcrossHistory } = globalThis.__MAIE_CREATE_COLLECTOR__(platform, isVisibleImage, previewReply);
  const { escapeCell, markdownNode, markdownChildren, escapeHtmlText, userQuestionHeading, isLongQuestion, tidyMarkdown, demoteHeadings,
    extractMessageMedia, classifyUserMessage, wrapUserCallout } = globalThis.__MAIE_CREATE_MARKDOWN__(platform);
  const { cleanName, getConversationTitle, downloadTextFile, crc32, zipStore, zipStoreAsync } = globalThis.__MAIE_CREATE_EXPORTER__(platformInfo, platform);

  // 采集时试转正文。独立的引用表避免试读改变正式导出的脚注编号。
  function previewReply(body) {
    const images = new Map();
    for (const image of body.querySelectorAll('img')) {
      if (isVisibleImage(image)) images.set(image, { fallback: image.getAttribute('src') });
    }
    const preview = markdownChildren(body, images, { byUrl: new Map(), entries: [] });
    return tidyMarkdown(preview);
  }

  // ====================================================================
  // 1. 界面与设置
  // ====================================================================
  const ui = globalThis.__TK_UI__.create(platformInfo, platform);
  const settingsStore = globalThis.__MAIE_SETTINGS__;
  let settings = settingsStore.defaults();
  ui.applySettings(settings);
  // 异步读取已保存的设置并回显到界面
  settingsStore.load(value => { settings = value; ui.applySettings(settings); });

  // 界面里任何设置项变化：规范化 -> 保存 -> 更新主题/示例目录树
  ui.hooks.settingChange = (key, value) => {
    settings = settingsStore.save({ ...settings, [key]: value });
    ui.applySettings(settings, true);
  };

  // “显示轻量操作提示”开启时才弹出 toast
  const notify = (message, warn = false) => { if (settings.showToasts) ui.toast(message, warn); };

  // 站点切换页面时可能重建 <body>，每 2 秒确认一次界面仍挂在页面上（不读取任何消息内容，保持轻量）
  window.setInterval(() => ui.ensureAttached(), 2000);

  // ====================================================================
  // 2. 通用辅助
  // ====================================================================
  const CANCELLED = '__MAIE_EXPORT_CANCELLED__';        // 取消标记：用特定错误信息贯穿流程来中断
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const normText = value => String(value || '').replace(/\s+/g, ' ').trim();
  // 消息指纹：用“页面实时渲染时”的文本（liveText），用于判断缓存是否仍然有效
  const fingerprint = m => `${m.role}\u0000${normText(m.liveText ?? m.text)}`;
  const sum = obj => Object.values(obj).reduce((a, b) => a + b, 0);

  // 文件名：模板留空 = 对话标题；支持 {title} {date} {platform}
  function buildFileBase(title) {
    const template = (settings.fileNameTemplate || '').trim();
    if (!template) return cleanName(title);
    const date = new Date();
    const day = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    return cleanName(template.replace(/\{title\}/gi, title).replace(/\{date\}/gi, day).replace(/\{platform\}/gi, platformInfo.name)) || cleanName(title);
  }
  // ThreadKeep 3.2：图片文件名里的“可读标题”——优先取 alt，其次是覆盖在图片上的按钮 aria-label（“Open 页面标题”）。
  // 只保留字母、数字、汉字、下划线和连字符（空格和括号会破坏 Markdown 图片链接），最多 40 个字符；没有有意义的标题则返回空串
  function imageSlug(img) {
    const overlay = img.closest('[data-d-component="image"]');
    const labelled = overlay && overlay.querySelector('button[aria-label]');
    const raw = img.getAttribute('alt') || (labelled && labelled.getAttribute('aria-label') || '').replace(/^Open\s+/i, '');
    const slug = Array.from(String(raw || '').replace(/&[a-z]+;/gi, ' ').replace(/[^\p{L}\p{N}]+/gu, '-')).slice(0, 40).join('').replace(/^-+|-+$/g, '');
    if (slug.length < 2 || /^(image|img|photo|picture|uploaded-image|generated-image|图片|图像|已上传图片|已生成图片)$/i.test(slug)) return '';
    return '-' + slug;
  }
  // 触发浏览器下载一个 Blob
  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob), a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 120000);
  }

  // ====================================================================
  // 3. 历史采集与“已读取页面”缓存
  // ====================================================================
  // 采集完整历史：ChatGPT 用时间线遍历，DeepSeek / Claude 用滚动遍历；选“仅已加载”则只取当前渲染的消息
  async function collectHistory(checkCancelled, onProgress) {
    const initial = collectMessages();
    if (!initial.length) throw new Error('没有识别到已加载的对话消息。请打开一条具体对话并刷新页面；如果仍失败，请在偏好设置中导出诊断报告。');
    if (settings.historyMode === 'loaded') return { messages: initial, scanned: 0, complete: false };
    const scan = platform === 'chatgpt' ? collectMessagesAcrossHistory : collectPlatformMessagesAcrossHistory;
    const history = await scan(progress => { onProgress(progress); checkCancelled(); });
    if (!history.messages.length) throw new Error('历史采集没有获得消息，已停止导出，避免生成空文件。');
    return history;
  }

  // 已读取页面的缓存：保存最近一次完整扫描结果，导出时可直接复用，避免再滚动一遍
  let pageCache = null;
  function rememberPage(history) {
    pageCache = { url: location.href, time: Date.now(), mode: settings.historyMode, history, keys: new Set(history.messages.map(fingerprint)) };
  }
  // 判断缓存是否仍可用：同一页面、10 分钟内、同一采集模式，且当前屏幕上的消息都在缓存里
  // （页面出现新消息时，屏幕上会有缓存中没有的内容，此时放弃缓存重新扫描）
  function reusableHistory() {
    if (!settings.reuseLoaded || settings.historyMode === 'loaded' || !pageCache) return null;
    const stats = pageCache.history.retryStats;
    if (stats?.timedOut || stats?.unfinished || pageCache.hasEmptyReplies) return null;
    if (pageCache.url !== location.href || pageCache.mode !== settings.historyMode) return null;
    if (Date.now() - pageCache.time > 10 * 60 * 1000) return null;
    const current = collectMessages();
    if (!current.length) return null;
    for (const m of current) if (!pageCache.keys.has(fingerprint(m))) return null;
    return pageCache.history;
  }

  // 按实际观察到的阶段归类，媒体节点可能只是装饰图标。
  function diagnoseEmptyReply(message, beforeCleanup, beforePrefix, afterPrefix) {
    if (message.attempts > 0 && message.missingReads === message.attempts) {
      return `补采期间始终未匹配到原消息（可用标识：${message.identifiers?.join('、') || '仅内容和位置'}）`;
    }
    if (message.attempts >= message.retryLimit && beforePrefix.trim() && !afterPrefix.trim()) {
      return '正文补采超时，去掉说话人前缀后正文为空';
    }
    if (afterPrefix.trim()) return '标题处理后正文为空';
    if (beforePrefix.trim()) return '去掉说话人前缀后正文为空';
    if (beforeCleanup.trim()) return 'Markdown 清理后正文为空';
    if (message.text?.trim()) return '已采到文字，转换后正文为空';
    if (message.body.querySelector('img[src], svg, video, audio, canvas, iframe')) {
      return '检测到媒体节点，未生成可导出的正文';
    }
    if (message.body.querySelector('a[href]')) return '检测到链接，未生成可导出的正文';
    if (message.attempts >= message.retryLimit) return '正文补采超时';
    if (message.attempts) return '补采未完成，快照仍为空';
    return '采集快照为空，未触发补采';
  }
  // 扫描进度 -> 0~24%（采集阶段）；轮数越多越接近 24%
  const collectPercent = passes => 2 + 22 * (1 - Math.exp(-(passes || 0) / 40));

  // 读取页面时的统计：图片 / 附件 / 代码块 / 去重后的引用数
  function summarizePage(messages) {
    let attachments = 0, code = 0;
    const context = { byUrl: new Map(), entries: [], mode: 'footnote' };
    for (const m of messages) {
      try { attachments += findAttachmentCandidates(m.body).length; } catch (_) { /* 统计失败不影响读取 */ }
      code += m.body.querySelectorAll?.('pre').length || 0;
      // 借用 Markdown 转换统计去重后的引用来源
      try { Array.from(m.body.childNodes).forEach(n => markdownNode(n, new Map(), context)); } catch (_) { /* 忽略 */ }
    }
    return { images: sum(imageCounts(messages)), attachments, code, citations: context.entries.length };
  }

  // ====================================================================
  // 4. 读取页面（只生成预览，不导出）
  // ====================================================================
  let readTask = null;     // 当前读取任务 { cancelled, promise }
  let exportTask = null;   // 当前导出任务（同一时间只允许一个）

  async function readPage() {
    ui.showPreview();
    if (exportTask) { notify('导出正在进行，请先等待完成或取消'); return; }
    if (readTask) return;                 // 已在读取中
    const task = { cancelled: false };
    const checkCancelled = () => { if (task.cancelled) throw new Error(CANCELLED); };
    task.promise = (async () => {
      ui.readStarted();
      try {
        const history = await collectHistory(checkCancelled, ({ passes, messages: count, phase }) => ui.readProgress(phase === 'bottom' ? '正在等待页面底部内容加载完成…' : `已扫描 ${passes} 轮 · 识别 ${count} 条消息…`));
        if (settings.historyMode === 'auto') rememberPage(history);
        const stats = summarizePage(history.messages);
        const note = settings.historyMode === 'loaded'
          ? '已按设置仅读取当前已加载的消息。点击「导出对话」即可导出。'
          : history.complete
            ? '历史已遍历完成。点击「导出对话」即可导出，导出时会复用这次读取的结果。'
            : '未能确认遍历到对话边界，历史可能不完整。可稍后重试，或点击「导出对话」。';
        ui.readDone({
          title: getConversationTitle(),
          subtitle: `${platformInfo.name} 对话 · 读取于 ${new Date().toLocaleTimeString()}`,
          count: history.messages.length, ...stats,
          complete: settings.historyMode === 'loaded' || history.complete, note
        });
      } catch (error) {
        if (error?.message === CANCELLED) ui.readCancelled();
        else { console.error('[ThreadKeep] 读取失败', error); ui.readFailed(error.message || String(error)); }
      } finally { readTask = null; }
    })();
    readTask = task;
    await task.promise;
  }
  ui.hooks.read = readPage;

  // ====================================================================
  // 5. 导出对话
  // ====================================================================
  // 主流程。再次点击“取消...”时：中止本页请求，并通知后台中止抓取
  async function exportChat() {
    if (exportTask) { cancelExport(); return; }
    if (settings.confirmBeforeExport && !window.confirm(
      `即将导出当前${platformInfo.name}对话\n范围：${settings.historyMode === 'loaded' ? '仅当前已加载消息' : '完整历史（会自动滚动页面）'}\n格式：${({ auto: '自动选择', md: 'Markdown', zip: 'ZIP 压缩包' })[settings.outputFormat]}\n\n继续吗？`)) return;
    ui.showPreview();
    // 正在读取页面时，先取消读取并等它恢复滚动位置，再开始导出
    if (readTask) { readTask.cancelled = true; try { await readTask.promise; } catch (_) { /* 已在读取任务内处理 */ } }

    // 新建任务：取消标志、唯一 ID、AbortController
    const task = { cancelled: false, id: `${Date.now()}-${Math.random().toString(36).slice(2)}`, controller: new AbortController(), progress: 0 };
    exportTask = task;
    const checkCancelled = () => { if (task.cancelled) throw new Error(CANCELLED); };
    const progress = value => { task.progress = Math.max(task.progress, value); ui.setProgress(task.progress); };
    ui.exportStarted();

    try {
      if (!settings.includeUser && !settings.includeAssistant) throw new Error('请在「偏好设置 → 内容」中至少选择用户消息或 AI 回复。');

      // ---------- 阶段 1：采集（0–24%） ----------
      let history = reusableHistory();
      const reused = !!history;
      if (reused) {
        progress(24);
        ui.setDetail(`已复用 ${Math.max(1, Math.round((Date.now() - pageCache.time) / 60000))} 分钟内读取的页面状态，跳过重复滚动。`);
      } else {
        ui.setDetail(platform === 'chatgpt' ? '正在扫描对话历史…' : '正在读取页面消息…');
        history = await collectHistory(checkCancelled, ({ passes, messages: count, phase }) => {
          progress(collectPercent(passes));
          ui.setDetail(phase === 'bottom' ? '正在等待页面底部内容加载完成…' : `已扫描 ${passes} 轮 · 识别 ${count} 条消息…`);
        });
        if (settings.historyMode === 'auto') rememberPage(history);
      }
      checkCancelled();
      // 安全保护：（ChatGPT）未确认到达起点时中止，避免导出不完整文件；可在设置里关闭该检查
      if (settings.checkIntegrity && platform === 'chatgpt' && settings.historyMode !== 'loaded' && !history.complete) {
        throw new Error(`历史遍历未能确认到达对话起点（已扫描 ${history.scanned || 0} 轮，识别 ${history.messages.length} 条）。本次没有导出不完整文件。请稍后重试，或在设置中选择“当前已加载”，或关闭“导出前检查内容完整性”。`);
      }
      // 按设置筛选消息类型
      const messages = history.messages.filter(m => m.role === 'user' ? settings.includeUser : settings.includeAssistant);
      if (!messages.length) throw new Error('按当前“内容”设置筛选后没有可导出的消息。');
      progress(24);

      // 本次要处理的资源（仅 ChatGPT 支持）。Markdown 格式下只保留原链接，不下载
      const wantImages = platform === 'chatgpt' && settings.includeImages;
      const wantAttachments = false;   // ThreadKeep 3.2：只导出图片，其他附件不放进 Obsidian（附件在正文里只保留一行名称）
      const downloadAssets = settings.outputFormat !== 'md';
      if (settings.checkResources && (wantImages || wantAttachments)) {
        let attachmentTotal = 0;
        for (const m of messages) { try { attachmentTotal += findAttachmentCandidates(m.body).length; } catch (_) { /* 忽略 */ } }
        const imageTotal = sum(imageCounts(messages));
        ui.setDetail(`共 ${messages.length} 条消息；将${downloadAssets ? '处理' : '以链接保留'} ${wantImages ? imageTotal : 0} 张图片、${wantAttachments ? attachmentTotal : 0} 个附件。`);
      }

      // files：待打包文件；imageWarnings：失败说明；globalImageMap：图片去重表
      const files = [], imageWarnings = [], globalImageMap = new Map();
      // 各类图片的计数器，用于生成 user-001 / generated-001 / reference-001 等文件名
      const imageCounters = { 'user-uploaded': 0, 'assistant-generated': 0, referenced: 0 };
      const assetDir = settings.assetDirectory || 'assets';
      let imageNo = 0, attachmentCount = 0, hasAssetContent = false;
      const globalAttachmentMap = new Map();
      const imageMaps = [];   // 每条消息的“节点 -> 资源信息”映射，供阶段 3 转换时使用

      // ---------- 阶段 2：处理图片与附件（25–49%） ----------
      for (let mi = 0; mi < messages.length; mi++) {
        checkCancelled();
        progress(25 + 24 * (mi / messages.length));
        const m = messages[mi], imageMap = new Map();
        imageMaps.push(imageMap);
        // 仅 ChatGPT 且开启图片导出时才处理图片
        const imgs = wantImages ? Array.from(m.body.querySelectorAll?.('img') || []).filter(isVisibleImage) : [];
        for (const img of imgs) {
          const src = img.currentSrc || img.getAttribute('src');
          if (!src) continue;
          // 分类图片；相同类型+地址只处理一次（复用已有结果）
          const category = classifyImage(img, m.role);
          const dedupeKey = `${category.type}|${src}`;
          if (globalImageMap.has(dedupeKey)) { imageMap.set(img, globalImageMap.get(dedupeKey)); continue; }
          imageNo++;
          imageCounters[category.type]++;
          // Markdown 格式：不下载，保留原链接
          if (!downloadAssets) {
            const info = { path: '', fallback: src, label: category.label };
            globalImageMap.set(dedupeKey, info); imageMap.set(img, info);
            continue;
          }
          ui.setDetail(`正在下载图片 ${imageNo}…`);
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
            const path = `${assetDir}/${prefix}-${String(categoryNo).padStart(3, '0')}${imageSlug(img)}.${extensionFor(decoded.mime)}`;   // ThreadKeep 3.2：序号 + alt 标题，便于在 Obsidian 里辨认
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
        // 处理普通附件：找出候选链接、逐个处理并去重
        if (wantAttachments) {
          const anchors = findAttachmentCandidates(m.body);
          for (const link of anchors) {
            const href = link.href || link.getAttribute('href');
            if (!href || imageMap.has(link) || !/^https:\/\//i.test(href) && !href.startsWith('blob:')) continue;
            if (globalAttachmentMap.has(href)) { imageMap.set(link, globalAttachmentMap.get(href)); continue; }
            // 从 URL 路径推断文件名，作为兜底
            const urlName = (() => { try { return decodeURIComponent(new URL(href).pathname.split('/').pop() || ''); } catch (_) { return ''; } })();
            let name = safeAttachmentName(link.getAttribute('download') || link.getAttribute('data-filename') || link.getAttribute('title') || link.innerText || urlName || 'attachment');
            // Markdown 格式：不下载，保留原链接
            if (!downloadAssets) {
              const info = { attachmentFallback: href, name };
              globalAttachmentMap.set(href, info); imageMap.set(link, info);
              continue;
            }
            ui.setDetail(`正在下载附件：${name}`);
            try {
              const result = await getAttachmentData(href, task.id, task.controller.signal);
              checkCancelled();
              if (result?.filename) name = safeAttachmentName(result.filename);
              if (!result?.ok && !result?.dataUrl) throw new Error(result?.error || '附件下载失败');
              const decoded = dataUrlBytes(result.dataUrl);
              // 文件名没有扩展名时，依次用 MIME、URL、文件头魔数推断，最后用 .bin
              const ext = /\.[a-z0-9]{1,10}$/i.test(name) ? '' : `.${extensionFromMime(decoded.mime) || (urlName.match(/\.([a-z0-9]{1,10})$/i)?.[1]) || extensionFromBytes(decoded.bytes) || 'bin'}`;
              // 附件路径：资源目录/三位序号-文件名
              const path = `${assetDir}/${String(attachmentCount + 1).padStart(3, '0')}-${name}${ext}`;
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
      }

      // ---------- 阶段 3：转换 Markdown（50–74%） ----------
      // 渲染选项通过 context 传给 markdownNode：引用模式 / 代码块 / 语言标记 / LaTeX
      const citationContext = {
        byUrl: new Map(), entries: [],
        mode: !settings.includeCitations ? 'none' : settings.citationFootnotes ? 'footnote' : 'inline',
        includeCode: settings.includeCode, codeLang: settings.codeLanguage, latexSource: settings.latexSource
      };
      const mdParts = [];   // 每条消息转换后的 Markdown 片段
      const diagnostics = [];
      let emptyAssistantReplies = 0;
      const emptyReasons = new Map();
      for (let mi = 0; mi < messages.length; mi++) {
        checkCancelled();
        progress(50 + 24 * (mi / messages.length));
        if (mi % 20 === 0) { ui.setDetail(`正在转换 ${mi + 1}/${messages.length} 条消息…`); await sleep(0); }   // 偶尔让出线程，保证界面可响应取消
        const m = messages[mi], imageMap = imageMaps[mi];
        // 把消息 DOM 转成 Markdown
        let md = markdownChildren(m.body, imageMap, citationContext);   // ThreadKeep：按子节点转换，并识别代码块头部（语言标签）
        // 关闭图片导出时，去掉图片引用并替换为说明文字
        if (platform === 'chatgpt' && !wantImages) md = md.replace(/<!-- 图片类型：[\s\S]*?-->\s*/g, '').replace(/!\[[^\]]*\]\([^)]*\)/g, '（图片已按设置跳过）');
        // 压缩多余空行；若转换结果为空，则回退为纯文本
        const beforeCleanup = md;
        md = tidyMarkdown(md);   // ThreadKeep：合并相邻加粗、清理空白行、压缩空行（围栏代码块内部不动）
        if (!md && m.text) md = m.text;
        // 用户消息：反馈 -> “## 用户反馈”（可套 Callout）；提问 -> 红色一级标题，并附上图片/附件
        if (m.role === 'user') {
          const kind = settings.distinguishFeedback ? classifyUserMessage(m) : 'question';
          if (kind === 'feedback') {
            mdParts.push(settings.feedbackCallout === false ? `## 用户反馈\n\n${md}` : `## 用户反馈\n\n${wrapUserCallout(md)}`);
          } else if (settings.questionHeading === false) {
            mdParts.push(md);   // 不用标题时正文已包含图片/附件，无需再单独附加
          } else {
            // ThreadKeep 修改：标题只放第一行摘要；较长 / 多行的提问把完整正文（已转换好的 Markdown）放在标题下面
            mdParts.push([userQuestionHeading(m), isLongQuestion(m) ? md : extractMessageMedia(m.body, imageMap, citationContext)].filter(Boolean).join('\n\n'));
          }
        } else {
          // 助手消息：去掉站点注入的“ChatGPT 说：”等说话人前缀，统一输出为“## 平台名”标题
          const beforePrefix = md;
          md = stripSpeakerPrefix(md);
          const afterPrefix = md;
          // ThreadKeep 新增：降级回复里的标题（### 起），回复里的 # / ## 不再和提问、「## 助手」同级
          if (settings.demoteHeadings !== false) md = demoteHeadings(md, 2);   // 没有「## ChatGPT」后，回复里最高的标题对应 ##   // 默认开启；旧版 settings.js 没有这个键时也照常生效
          // ThreadKeep 3.2：不再输出「## ChatGPT」标题（大纲里每轮都重复一条），回复紧跟在提问标题后面
          if (downloadAssets && m.trace) {
            const report = {
              messageNumber: mi + 1,
              result: md.trim() ? 'recovered' : 'empty',
              attempts: m.attempts, missingReads: m.missingReads,
              markdownLength: beforeCleanup.trim().length,
              ...m.trace
            };
            diagnostics.push({
              name: `diagnostics/reply-${mi + 1}-${report.result}.json`,
              data: JSON.stringify(report, null, 2)
            });
          }
          if (!md.trim()) {
            emptyAssistantReplies++;
            if (pageCache?.history === history) pageCache.hasEmptyReplies = true;
            const reason = diagnoseEmptyReply(m, beforeCleanup, beforePrefix, afterPrefix);
            emptyReasons.set(reason, (emptyReasons.get(reason) || 0) + 1);
            const retries = m.attempts === undefined ? '未启用补采'
              : `重试 ${m.attempts}/${m.retryLimit} 次 · 其中未匹配到原消息 ${m.missingReads} 次`;
            md = `> [!warning] 采集为空\n> 第 ${mi + 1} 条导出消息 · ${reason}\n> ${retries} · 快照文字 ${m.text?.trim().length || 0} 字符 · 转换原文 ${beforeCleanup.trim().length} 字符`;
          }
          mdParts.push(md);
        }
      }
      checkCancelled();
      progress(75);

      // ---------- 阶段 4：拼装文档并打包下载（75–100%） ----------
      // 整理文档头：标题、导出时间、条数、图片分类、历史扫描结果、采集方式、平台及提示
      const title = getConversationTitle();
      const totalImages = sum(imageCounters);
      const assetLine = !wantImages && !wantAttachments ? '关闭'
        : downloadAssets ? `开启（成功打包附件 ${attachmentCount} 个；失败时保留原链接）` : '仅保留原链接（Markdown 格式不打包文件）';
      const stats = history.retryStats;
      const header = [
        `# ${title}`, '',
        `> 导出时间：${new Date().toLocaleString()}`,
        `> 识别消息：${history.messages.length} 条`,
        `> 导出消息：${messages.length} 条`,
        ...(platform === 'chatgpt' ? [`> 图片分类：用户上传 ${imageCounters['user-uploaded']} 张 / 助手生成 ${imageCounters['assistant-generated']} 张 / 引用或嵌入 ${imageCounters.referenced} 张`] : []),
        ...(history.scanned ? [`> 历史扫描：${history.scanned} 轮；${history.complete ? '已遍历到页面底部' : '未能确认遍历到页面底部'}`] : []),
        ...(stats ? [
          `> 触发补采：${stats.triggered} 条`,
          `> 补采成功：${stats.repaired} 条`,
          `> 补采超时：${stats.timedOut} 条`,
          `> 补采未完成：${stats.unfinished} 条`
        ] : []),
        `> Markdown 转换为空：${emptyAssistantReplies} 条助手回复`,
        ...Array.from(emptyReasons, ([reason, count]) => `> 空回复原因：${reason}（${count} 条）`),
        // ThreadKeep 新增：滚到底后页面内容超时仍在变化（如 AI 仍在生成回复），提示最新消息可能不完整
        ...(history.bottomSettled === false ? ['> 注意：滚动到底部后页面内容仍在变化（可能仍在生成回复），最后几条消息可能不完整。'] : []),
        ...(history.orderConflicts ? [`> 顺序约束冲突：${history.orderConflicts} 条消息采用位置回退排序，请核对该部分`] : []),
        `> 采集方式：${settings.historyMode === 'loaded' ? '仅当前已加载消息' : '自动遍历历史'}${reused ? '（复用已读取的页面状态）' : ''}`,
        ...(platform === 'chatgpt' ? [`> 图片和附件：${assetLine}`] : []),
        `> 平台：${platformInfo.name}`, ...(platform === 'chatgpt' ? ['> 注意：ChatGPT 虚拟化可能隐藏部分历史，建议用长对话核对导出条数。'] : [history.complete ? '> 已自动遍历当前页面可滚动区域；建议用长对话核对导出条数。' : '> 注意：页面未确认遍历到底部，虚拟列表未加载的历史可能不会包含。']), ''
      ];
      // 文末脚注定义：[^n]: [标题](链接)
      const citationDefinitions = citationContext.entries.length
        ? '\n\n' + citationContext.entries.map(x => `[^${x.index}]: [${(x.title || `来源 ${x.index}`).replace(/\]/g, '\\]')}](${x.href})`).join('\n') + '\n'
        : '';
      // 附加“图片/附件导出说明”，列出未能下载的资源
      const warningText = imageWarnings.length ? `\n\n## 图片/附件导出说明\n\n以下图片或附件未能下载，Markdown 中保留了原始链接：\n\n${imageWarnings.map(x => '- ' + x).join('\n')}\n` : '';
      // 拼装最终 Markdown（关闭元信息时只保留标题行）
      const markdown = (settings.includeMetadata === false ? header.slice(0, 2) : header).concat(mdParts).join('\n\n') + citationDefinitions + warningText;
      const fileBase = buildFileBase(title);
      const markdownName = `${fileBase}.md`;
      files.push(...diagnostics);
      const asZip = settings.outputFormat === 'zip' ||
        (settings.outputFormat === 'auto' && (hasAssetContent || diagnostics.length > 0));
      let outputNames;
      if (!asZip) {
        progress(90);
        downloadTextFile(markdownName, markdown);
        outputNames = [markdownName];
      } else {
        // 把 Markdown 放在 ZIP 首位，然后异步打包并下载
        files.unshift({ name: markdownName, data: markdown });
        checkCancelled();
        const blob = await zipStoreAsync(files, checkCancelled, (done, total) => {
          progress(75 + 24 * (done / Math.max(1, total)));
          ui.setDetail(`正在打包 ${done}/${total} 个文件…`);
        });
        downloadBlob(blob, `${fileBase}.zip`);
        outputNames = files.map(f => f.name);
      }
      progress(100);

      // 显示完成状态；有失败资源时在结果里提醒
      const outputType = asZip ? 'ZIP' : 'MD';
      let desc = `${title} · ${messages.length} 条消息 · ${asZip ? `${files.length - 1} 个资源文件` : '仅 Markdown'}（${outputType}）`;
      if (imageWarnings.length) desc += `。有 ${imageWarnings.length} 个图片/附件无法下载，已保留原链接并在文末说明。`;
      ui.exportDone({ desc, files: outputNames, showResult: settings.showResult, showTree: settings.keepTreePreview });
      notify(imageWarnings.length ? `导出完成，但有 ${imageWarnings.length} 个资源未能下载` : `导出完成：${messages.length} 条消息（${outputType}）`, imageWarnings.length > 0);
    } catch (error) {
      // 错误处理：取消和失败分别显示
      const pageRead = !!pageCache;
      if (error?.message === CANCELLED) { ui.exportCancelled(task.progress, pageRead); notify('已取消导出'); }
      else {
        console.error('[ThreadKeep]', error);
        ui.exportFailed(error.message || String(error), pageRead);
        notify('导出失败：' + (error.message || error), true);
      }
    } finally {
      // 收尾：清除任务状态，按钮恢复为“导出对话”
      exportTask = null;
      ui.setRunning(false);
    }
  }
  // 取消导出：立即标记、中止本页请求，并通知后台中止该任务下所有抓取
  function cancelExport() {
    const task = exportTask;
    if (!task || task.cancelled) return;
    task.cancelled = true;
    task.controller?.abort();
    try { chrome.runtime.sendMessage({ type: 'CGPT_EXPORT_CANCEL_TASK', taskId: task.id }); } catch (_) { /* 扩展被重载时忽略 */ }
    ui.setDetail('正在取消…');
  }
  ui.hooks.exportToggle = exportChat;

  // ====================================================================
  // 6. 诊断报告（设置窗口右下角）
  // ====================================================================
  // 只含版本、页面布局类型、各类计数和状态，不含对话正文、图片地址、cookie 或令牌
  function exportDiagnostics() {
    const messages = collectMessages();
    // 判断当前页面布局类型（便于排查站点改版）
    const layout = platform === 'chatgpt' ? (document.querySelector('[data-app-action-timeline-scroll][role="region"]') ? 'chatgpt-new-app-shell' : 'chatgpt-legacy-or-mixed') : platform === 'deepseek' ? (document.querySelector('[data-virtual-list-item-key]') ? 'deepseek-virtual-list' : 'deepseek-dom') : (document.querySelector('[data-testid="transcript-row"]') ? 'claude-transcript-rows' : 'claude-dom');
    const images = imageCounts(messages);
    const users = messages.filter(m => m.role === 'user');
    const assistants = messages.filter(m => m.role === 'assistant');
    const feedback = users.filter(m => classifyUserMessage(m) === 'feedback').length;
    const report = [
      'ThreadKeep Diagnostic Report',
      `Extension Version: ${VERSION}`,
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
      `Page Cache: ${pageCache ? 'PRESENT' : 'NONE'}`,
      platform === 'chatgpt' ? 'History Completeness: UNKNOWN (full scroll scan runs during read/export)' : 'History Completeness: CURRENT DOM ONLY (virtualized history may be incomplete)',
      'Privacy: report excludes message text, image URLs, cookies, tokens, and account identifiers.'
    ].join('\n');
    downloadTextFile(`ThreadKeep_${platformInfo.name}_Diagnostic_v${VERSION}.txt`, report);
    notify('诊断报告已下载');
  }
  ui.hooks.diagnostics = exportDiagnostics;

  // ====================================================================
  // 7. 后台消息（右键菜单 / 工具栏图标）
  // ====================================================================
  chrome.runtime.onMessage.addListener(message => {
    if (message?.type === 'CGPT_EXPORT_SHOW') { ui.ensureAttached(); ui.showPreview(); }
    if (message?.type === 'CGPT_EXPORT_START') { ui.ensureAttached(); exportChat(); }
  });

  // 仅测试用：URL 带 exporter_test=1 时才暴露内部函数，正常使用不会开启
  if (location.search.includes('exporter_test=1')) {
    window.__multiAIExporterTest = { platform, collectMessages, collectPlatformMessages, collectPlatformMessagesAcrossHistory, collectMessagesAcrossHistory, markdownNode, zipStore, crc32, isVisibleImage, classifyImage, classifyUserMessage, wrapUserCallout, userQuestionHeading, escapeHtmlText, extractMessageMedia, getConversationTitle, cleanName, imageCounts, get settings() { return settings; }, get exportTask() { return exportTask; }, get pageCache() { return pageCache; } };
  }
})();

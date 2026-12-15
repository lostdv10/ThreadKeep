// 【resources.js】资源辅助：图片可见性判断与来源分类、data URL 解码、附件识别与抓取、扩展名推断。
// 全部导出到 globalThis.__MAIE_RESOURCES__。
/* Multi AI Exporter resource helpers. */
(() => {
  'use strict';
  // ── 图片识别与分类 ──
  // 判断是否为“有意义的图片”：排除头像/logo/图标；要求有地址，且渲染或自然尺寸大于 24px（或带 data-testid）
  const isVisibleImage = img => {
    const alt = (img.getAttribute('alt') || '').toLowerCase();
    const src = img.currentSrc || img.getAttribute('src') || '';
    if (!src || /avatar|profile|logo|icon/i.test(alt)) return false;
    const rect = img.getBoundingClientRect();
    // 优先使用快照保存的显示尺寸，再取图片原始尺寸；都不可用时按 0 处理。
    const width = Number(img.getAttribute('width')) || img.naturalWidth || 0;
    const height = Number(img.getAttribute('height')) || img.naturalHeight || 0;
    return rect.width > 24 && rect.height > 24 || width > 24 && height > 24 || img.hasAttribute('data-testid');
  };

  // 图片来源三分类：用户上传 / 助手生成 / 引用或嵌入（分类在浏览器端完成，依据页面角色与 DOM 标记）
  // Three-way image provenance. Classification happens in the browser extension.
  // User-role images are uploads; assistant images require explicit generation UI
  // markers; all remaining assistant-side images are conservatively references.
  // classifyImage(图片元素, 消息角色)：返回 {type, label}
  function classifyImage(img, messageRole) {
    if (messageRole === 'user') return { type: 'user-uploaded', label: '用户上传' };
    // 向上最多 6 层祖先，收集属性、类名及附近按钮的文字，拼成“信号字符串”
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
    // 信号里出现图片生成相关关键词（含中文）则判定为助手生成
    if (/image[-_ ]?gen|generated[-_ ]?image|dall.?e|created[-_ ]?image|image_generation|image-generation|生成图片|生成的图片|已生成图片|图片已生成|下载图片|保存图片/i.test(signals)) {
      return { type: 'assistant-generated', label: '助手生成' };
    }
    // 其余助手侧图片保守归为引用/嵌入
    return { type: 'referenced', label: '引用/嵌入' };
  }

  // ── 图片数据解码与下载 ──
  // 把 base64 data URL 解析为 {mime, bytes(Uint8Array)}；格式不对则抛错
  // ThreadKeep 修复【问题 6】：原来只认 base64，内联 SVG 那种百分号编码的 data: URL 会报「无效图片数据」
  function dataUrlBytes(dataUrl) {
    const match = /^data:([^;,]*)(?:;[^;,=]+=[^;,]*)*(;base64)?,([\s\S]*)$/i.exec(String(dataUrl || ''));
    if (!match) throw new Error('无效图片数据');
    const mime = match[1] || 'application/octet-stream';
    if (match[2]) {
      const raw = atob(match[3].replace(/\s+/g, ''));
      const bytes = new Uint8Array(raw.length);
      for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
      return { mime, bytes };
    }
    return { mime, bytes: new TextEncoder().encode(decodeURIComponent(match[3])) };
  }
  // 根据图片 MIME 返回文件扩展名，未知返回 'img'
  function extensionFor(mime) {
    return ({'image/jpeg':'jpg','image/png':'png','image/webp':'webp','image/gif':'gif','image/svg+xml':'svg','image/avif':'avif'})[mime] || 'img';
  }
  // 获取图片数据：data: 直接用；blob: 在页面内 fetch 并限制 15MB；其他地址交给后台脚本抓取（跨域+cookie）
  async function getImageData(img, src, taskId, signal) {
    if (src.startsWith('data:')) return { dataUrl: src };
    if (src.startsWith('blob:')) {
      const response = await fetch(src, { signal });
      if (!response.ok) throw new Error(`图片读取失败：HTTP ${response.status}`);
      const blob = await response.blob();
      if (blob.size > 15 * 1024 * 1024) throw new Error('图片超过 15 MB');
      return { dataUrl: await new Promise((resolve, reject) => {
        const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = reject; reader.readAsDataURL(blob);
      }) };
    }
    return await chrome.runtime.sendMessage({ type: 'CGPT_EXPORT_FETCH_IMAGE', url: src, taskId });
  }
  // ── 附件发现、下载和文件名处理 ──
  // 清洗附件文件名：取首行、去路径、替换非法字符、去末尾点/空格、限制 100 字符
  const safeAttachmentName = value => (String(value || 'attachment').split(/[\r\n]/)[0].trim().split(/[\\/]/).pop().replace(/[\\/:*?\"<>|]/g, '_').replace(/[. ]+$/g, '').slice(0, 100) || 'attachment');
  // 获取附件数据：blob: 在页面内读取（限制 25MB 并解析文件名）；其他地址交给后台脚本抓取
  async function getAttachmentData(url, taskId, signal) {
    if (url.startsWith('blob:')) {
      const response = await fetch(url, { signal }); if (!response.ok) throw new Error(`附件读取失败：HTTP ${response.status}`);
      const blob = await response.blob(); if (blob.size > 25 * 1024 * 1024) throw new Error('附件超过 25 MB');
      const disposition = response.headers.get('content-disposition') || '';
      const filenameMatch = disposition.match(/filename\*=UTF-8''([^;]+)|filename=\"?([^\";]+)\"?/i);
      const filename = filenameMatch ? decodeURIComponent(filenameMatch[1] || filenameMatch[2]) : '';
      return { filename, dataUrl: await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = reject; reader.readAsDataURL(blob); }) };
    }
    return await chrome.runtime.sendMessage({ type: 'CGPT_EXPORT_FETCH_ATTACHMENT', url, taskId });
  }


  // 附件链接在三个站点的标记并不统一：接受明确的下载/文件卡片标记，以及看起来像文件的 URL，同时避开普通引用链接
  // Attachment links are not consistently marked by the three AI sites.
  // Accept explicit download/file-card signals and recognizable file URLs,
  // while avoiding ordinary source/citation hyperlinks.
  // 返回去重后的附件 <a> 列表
  function findAttachmentCandidates(body) {
    const candidates = Array.from(body?.querySelectorAll?.('a[href]') || []);
    // 常见文件扩展名白名单（压缩包、文档、表格、代码、音视频、图片等）
    const fileExtension = /\.(?:zip|7z|rar|tar|gz|bz2|xz|pdf|md|markdown|txt|rtf|docx?|xlsx?|pptx?|odt|ods|odp|csv|tsv|json|xml|ya?ml|toml|ini|log|js|jsx|ts|tsx|html?|css|scss|py|ipynb|c|h|cc|cpp|hpp|java|go|rs|sh|bat|ps1|sql|mp3|wav|m4a|ogg|flac|mp4|mov|webm|avi|png|jpe?g|gif|webp|svg|avif)(?:$|[?#])/i;
    const seen = new Set();
    return candidates.filter(link => {
      const href = link.href || link.getAttribute('href') || '';
      if (!href || seen.has(href)) return false;
      const card = link.closest('[data-testid*="file" i], [data-testid*="attachment" i], [data-message-attachment], [class*="attachment" i], [class*="file-card" i]');
      // “明确信号”：带 download 属性、data-testid 含 file/attachment，或位于文件卡片容器内
      const explicit = link.hasAttribute('download') || link.matches('[data-testid*="file" i], [data-testid*="attachment" i], [aria-label*="attachment" i]') || !!card;
      // “URL 特征”：路径扩展名、/files|attachments|downloads/ 路径，或带 file_id 等查询参数
      let urlLooksLikeFile = false;
      try { const url = new URL(href, location.href); urlLooksLikeFile = fileExtension.test(url.pathname) || /\/(?:files?|attachments?|downloads?)\//i.test(url.pathname) || /(?:file_id|attachment_id|download)=/i.test(url.search); } catch (_) {}
      if (!(explicit || urlLooksLikeFile)) return false;
      seen.add(href);
      return true;
    });
  }

  // ── 文件类型识别 ──
  // MIME -> 扩展名映射表，未知返回空串
  function extensionFromMime(mime) {
    const map = {
      'application/zip':'zip','application/x-zip-compressed':'zip','application/x-7z-compressed':'7z','application/vnd.rar':'rar',
      'application/x-tar':'tar','application/gzip':'gz','application/pdf':'pdf','text/markdown':'md','text/plain':'txt',
      'text/csv':'csv','application/rtf':'rtf','application/msword':'doc','application/vnd.openxmlformats-officedocument.wordprocessingml.document':'docx',
      'application/vnd.ms-excel':'xls','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':'xlsx',
      'application/vnd.ms-powerpoint':'ppt','application/vnd.openxmlformats-officedocument.presentationml.presentation':'pptx',
      'application/json':'json','application/xml':'xml','text/xml':'xml','text/html':'html','text/css':'css',
      'application/javascript':'js','text/javascript':'js','audio/mpeg':'mp3','audio/wav':'wav','video/mp4':'mp4','video/webm':'webm',
      'image/jpeg':'jpg','image/png':'png','image/webp':'webp','image/gif':'gif','image/svg+xml':'svg','image/avif':'avif'
    };
    return map[String(mime || '').toLowerCase()] || '';
  }


  // MIME 有时只是通用类型；当卡片和 URL 都没有扩展名时，用文件头魔数（magic bytes）保守推断常见格式
  // MIME headers are sometimes generic. File signatures provide a conservative
  // fallback for common binary formats when neither the card nor URL has an extension.
  // 按文件开头字节判断类型（zip/7z/rar/gz/pdf/png/jpg/gif/exe/旧版 doc）
  function extensionFromBytes(bytes) {
    const b = bytes || [];
    const starts = (...values) => values.every((value, index) => b[index] === value);
    if (starts(0x50,0x4b,0x03,0x04) || starts(0x50,0x4b,0x05,0x06)) return 'zip';
    if (starts(0x37,0x7a,0xbc,0xaf,0x27,0x1c)) return '7z';
    if (starts(0x52,0x61,0x72,0x21,0x1a,0x07)) return 'rar';
    if (starts(0x1f,0x8b)) return 'gz';
    if (starts(0x25,0x50,0x44,0x46)) return 'pdf';
    if (starts(0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a)) return 'png';
    if (starts(0xff,0xd8,0xff)) return 'jpg';
    if (starts(0x47,0x49,0x46,0x38)) return 'gif';
    if (starts(0x4d,0x5a)) return 'exe';
    if (starts(0xd0,0xcf,0x11,0xe0,0xa1,0xb1,0x1a,0xe1)) return 'doc';
    return '';
  }

  // ── 消息资源统计 ──
  // 统计各类图片数量（按 类型+地址 去重），用于诊断报告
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

  // 对外暴露的方法
  globalThis.__MAIE_RESOURCES__ = { isVisibleImage, classifyImage, dataUrlBytes, extensionFor, extensionFromMime, extensionFromBytes, safeAttachmentName, getImageData, getAttachmentData, findAttachmentCandidates, imageCounts };
})();

// 【markdown.js】DOM -> Markdown 转换，以及用户消息的格式化：红色一级标题、反馈识别与 Callout 包装。
// 通过 globalThis.__MAIE_CREATE_MARKDOWN__ 暴露工厂函数。
/* DOM-to-Markdown conversion and user-message formatting. */
(() => {
  'use strict';
  function createMarkdownTools(platform) {
  // 只处理原始纯文本。生成的 Markdown（例如行内代码、图片）保留自身语法。
  function escapeInlineText(value) {
    return String(value ?? '').replace(/[\r\n]+/g, ' ')
      .replace(/[\\`*_[\]~$]/g, '\\$&')
      .replace(/%%|==/g, token => '\\' + token)
      .replace(/(^|\s)#(?=\S)/g, '$1\\#');
  }

  // 已格式化的卡片单元格只处理分列符，保留加粗和行内代码。
  function escapeColumnSeparator(value) {
    return value.replace(/(\\*)\|/g, (match, slashes) =>
      slashes.length % 2 ? match : slashes + '\\|');
  }

  function escapeCell(value) {
    const text = escapeInlineText(value).replace(/&/g, '&amp;')
      .replace(/</g, '&lt;').replace(/>/g, '&gt;').trim();
    return escapeColumnSeparator(text);
  }

  // URL 只编码可能打断 Markdown 目标的字符，保留已有的 %xx、查询串和片段。
  function linkTarget(value) {
    return String(value).replace(/[\s()<>\\]/gu, char => {
      if (char === '(') return '%28';
      if (char === ')') return '%29';
      return encodeURIComponent(char);
    });
  }

  function citationFootnote(entry) {
    const title = escapeInlineText(entry.title || `来源 ${entry.index}`);
    return `[^${entry.index}]: [${title}](${linkTarget(entry.href)})`;
  }




  // ── 代码块识别与围栏 ──
  // ===================== ThreadKeep 新增：代码块头部 / 链接清理 / 卡片图示 =====================

  // 代码块头部的语言标签 -> 围栏语言名（“纯文本”→ text，“C”→ c，“C++”→ cpp ……）；认不出来则返回空串
  function normalizeCodeLang(label) {
    const raw = String(label || '').replace(/\s+/g, ' ').trim();
    if (!raw) return '';
    const key = raw.toLowerCase();
    const map = { '纯文本': 'text', 'plain text': 'text', 'plaintext': 'text', 'text': 'text', 'c++': 'cpp', 'c#': 'csharp', 'shell': 'bash',
      'sh': 'bash', 'javascript': 'js', 'typescript': 'ts', 'markdown': 'md', 'objective-c': 'objc', 'html/xml': 'html' };
    if (map[key]) return map[key];
    return /^[a-z0-9+#._-]{1,20}$/.test(key) ? key : '';
  }
  const BLOCK_TAG = /^(div|section|article|header|footer|main|aside|figure|figcaption)$/;
  const SEMANTIC_BLOCKS = 'p,ul,ol,li,h1,h2,h3,h4,h5,h6,pre,table,blockquote,iframe,hr';
  // 判断一个元素是不是“代码块头部”：块级、带按钮或图标（复制 / 折叠）、文字很短且只有一行（如“C”“纯文本”）。返回标签文字，不是则返回 null
  function codeHeaderLabel(el) {
    if (!el || el.nodeType !== 1 || !BLOCK_TAG.test(el.tagName.toLowerCase())) return null;
    if (!el.querySelector('button, svg') || el.querySelector(SEMANTIC_BLOCKS + ', img, a, code')) return null;
    // 标签文字要先排除按钮和图标：复制按钮常带“复制代码”之类的文字，否则标签会变成“C复制代码”
    const copy = el.cloneNode(true);
    copy.querySelectorAll('button, svg, [aria-hidden="true"]').forEach(node => node.remove());
    const text = (copy.textContent || '').replace(/\s+/g, ' ').trim();
    return text && text.length <= 24 ? text : null;
  }
  // 判断一个元素是不是“代码块主体”：它本身是 pre / code，或者里面除了一段代码之外没有别的文字
  function isCodeBody(el) {
    if (!el || el.nodeType !== 1) return false;
    const tag = el.tagName.toLowerCase();
    if (tag === 'pre') return true;
    const code = tag === 'code' ? el : el.querySelector('pre, code');
    return !!code && (el.textContent || '').trim() === (code.textContent || '').trim();
  }
  // 输出围栏代码块：去掉首尾多余空行；内容里若有 ``` 则自动加长围栏
  function fencedBlock(text, lang) {
    const body = String(text).replace(/\r\n?/g, '\n').replace(/^\n+/, '').replace(/\s+$/, '');
    const runs = body.match(/`{3,}/g) || [];
    const fence = '`'.repeat(Math.max(3, ...runs.map(run => run.length + 1)));
    return `\n\n${fence}${lang || ''}\n${body}\n${fence}\n\n`;
  }
  // ── 链接清理 ──
  // 去掉链接里 ChatGPT 自动加的追踪参数 utm_source=chatgpt.com
  function cleanHref(href) {
    try {
      const url = new URL(href);
      if (!/^https?:$/.test(url.protocol) || url.searchParams.get('utm_source') !== 'chatgpt.com') return href;
      url.searchParams.delete('utm_source');
      return url.toString().replace(/\?(?=#|$)/, '');
    } catch (_) { return href; }
  }
  // 只有 blob: 或 OpenAI 自家域名的链接才可能是“附件”；其他站点的网页链接（哪怕以 .html / .pdf / .h 结尾）都是普通链接
  function isOwnAssetUrl(href) {
    try {
      const url = new URL(href, location.href);
      if (url.protocol === 'blob:') return true;
      return url.protocol === 'https:' && (url.hostname === location.hostname || /(^|\.)(chatgpt\.com|openai\.com|oaiusercontent\.com)$/i.test(url.hostname));
    } catch (_) { return false; }
  }

  // ── 交互组件与卡片 ──
  // 布局方向：row（横排的格子）/ column（竖排）/ null。
  // 优先读采集阶段在页面上实际量到的标记 data-tk-layout（克隆出来的节点没有样式，必须靠它）；
  // 其次看节点是否仍在页面上（直接读计算样式）；最后退回 class / 行内样式里的 flex、grid 提示
  function layoutOf(node) {
    const tagged = node.getAttribute?.('data-tk-layout');
    if (tagged) return tagged;
    try {
      if (node.isConnected) {
        const cs = getComputedStyle(node);
        if (/flex/.test(cs.display)) return /^column/.test(cs.flexDirection) ? 'column' : 'row';
        if (/grid/.test(cs.display)) return cs.gridTemplateColumns.split(' ').filter(Boolean).length > 1 ? 'row' : 'column';
        return null;
      }
    } catch (_) { /* 取样式失败则走下面的提示 */ }
    const cls = String(node.getAttribute?.('class') || ''), style = String(node.getAttribute?.('style') || '');
    if (/display:\s*(inline-)?flex/i.test(style)) return /flex-direction:\s*column/i.test(style) ? 'column' : 'row';
    if (/(^|\s)flex(\s|$)/.test(cls)) return /(^|\s)flex-col(\s|$)/.test(cls) ? 'column' : 'row';
    if (/(^|\s)grid-cols-(\d+)/.test(cls) && Number(/grid-cols-(\d+)/.exec(cls)[1]) > 1) return 'row';
    return null;
  }
  // 箭头 / 连接符（流程图里的 ↓ →）：它们常被标成 aria-hidden，不能和其他界面噪音一起丢掉
  const CONNECTOR = /^[\s↓↑→←↔↕⇒⇐⇔⇓⇑▼▲▶◀➜➔⟶⟵]+$/;
  // 判断是否为“卡片图示”：纯 div 搭出来的图示（没有段落 / 列表 / 表格 / 代码等语义块），且至少有 3 个带文字的块级叶子
  function isWidget(node) {
    if (!BLOCK_TAG.test(node.tagName.toLowerCase())) return false;
    if (node.querySelector(SEMANTIC_BLOCKS + ', pre, code, math, .katex')) return false;
    if ((node.textContent || '').length > 800) return false;
    let leaves = 0;
    for (const el of node.querySelectorAll('div, section, article')) {
      if (!el.querySelector('div, section, article') && (el.textContent || '').trim()) leaves++;
    }
    return leaves >= 3;
  }
  // 卡片图示 -> 若干行文字：竖排容器逐行输出；横排容器合并成一行（4 个以上的极短格子视为“位序列”，用代码样式）；
  // 夹在内容之间、本身没有文字的元素（箭头图标）输出为 ↓
  function widgetLines(node, imageMap, ctx) {
    const tag = node.nodeType === 1 ? node.tagName.toLowerCase() : '';
    if (node.nodeType === 3) { const t = node.nodeValue.replace(/\s+/g, ' ').trim(); return t ? [t] : []; }
    if (node.nodeType !== 1) return [];
    const text = (node.textContent || '').trim();
    if (['button', 'script', 'style'].includes(tag)) return [];
    if (!text && (tag === 'svg' || node.getAttribute('aria-hidden') === 'true')) return null;   // 无文字的装饰元素：由上层判断是不是箭头
    if (node.getAttribute('aria-hidden') === 'true' && CONNECTOR.test(text)) return [text.replace(/\s+/g, '')];
    if (node.getAttribute('aria-hidden') === 'true') return [];
    const kids = Array.from(node.childNodes).filter(n => n.nodeType === 1 || (n.nodeType === 3 && n.nodeValue.trim()));
    // 没有块级子元素：这是一个“叶子”，按行内内容输出一行
    if (!kids.some(n => n.nodeType === 1 && BLOCK_TAG.test(n.tagName.toLowerCase()))) {
      let line = markdownChildren(node, imageMap, ctx).replace(/\s+/g, ' ').trim();
      const role = node.getAttribute('role');
      if (/^(radio|checkbox|option)$/.test(role || '') || node.hasAttribute('aria-checked')) {
        const on = node.getAttribute('aria-checked') === 'true' || node.getAttribute('aria-selected') === 'true';
        line = `${role === 'checkbox' ? (on ? '☑' : '☐') : (on ? '●' : '○')} ${line}`;
      }
      return line ? [line] : [];
    }
    const parts = kids.map(n => widgetLines(n, imageMap, ctx));
    const isRow = layoutOf(node) === 'row';
    // 夹在两块内容之间、本身没有文字的装饰元素（svg / aria-hidden 的箭头图标）：竖排输出 ↓，横排输出 →
    const hasBefore = i => parts.slice(0, i).some(p => p && p.length);
    const hasAfter = i => parts.slice(i + 1).some(p => p && p.length);
    const cells = [];
    parts.forEach((p, i) => {
      if (p === null) { if (hasBefore(i) && hasAfter(i)) cells.push([isRow ? '→' : '↓']); }
      else if (p.length) cells.push(p);
    });
    const lines = [];
    if (isRow && cells.length > 1) {
      const isArrow = c => c.length === 1 && c[0] === '→';
      const plain = cells.filter(c => !isArrow(c)).map(c => c.join(' · ').replace(/\*\*/g, ''));
      // 4 个以上、每个不超过 4 个字符的格子：典型的位 / 字节序列，输出成一段行内代码
      if (!cells.some(isArrow) && plain.length >= 4 && plain.every(c => c.length <= 4)) {
        lines.push('`' + plain.join(' ') + '`');
      } else {
        let text = '';
        cells.forEach((c, i) => { text += isArrow(c) ? ' → ' : (i && !isArrow(cells[i - 1]) ? ' ｜ ' : '') + c.join(' · '); });
        lines.push(text);
      }
    } else {
      cells.forEach(c => lines.push(...c));
    }
    return lines;
  }
  function renderWidget(node, imageMap, ctx) {
    const lines = (widgetLines(node, imageMap, ctx) || []).filter(Boolean);
    if (!lines.length) return '';
    return '\n\n' + lines.map(line => `> ${line}`).join('  \n') + '\n\n';   // 引用块 + 行尾两个空格：保持“一格一行”
  }

  // ===================== ThreadKeep 新增（3.2）：ChatGPT 新版“组件化”卡片 =====================
  // 新版页面里的流程图 / 测验 / 对比 / 字段示意等卡片，都带 data-d-component（box / row / grid / badge / radio / divider / icon …）
  // 和 data-d-direction，结构是确定的，不需要再靠布局猜测。整张卡片转成一个引用块，一行对应一个元素。
  const dcomp = el => (el && el.nodeType === 1 && el.getAttribute('data-d-component')) || '';
  const isDilCard = el => dcomp(el) === 'box' && el.hasAttribute('data-d-has-border');   // 卡片根：带边框的 box
  const isBadge = el => dcomp(el) === 'badge';
  const DIL_BLOCK = /^(box|row|grid|grid-item|badge|divider|radio-group|radio|table|list|icon)$/;
  const isBlockChild = n => n.nodeType === 1 && (BLOCK_TAG.test(n.tagName.toLowerCase()) ||
    /^(p|ul|ol|li|h[1-6]|table|pre|blockquote|label|hr)$/.test(n.tagName.toLowerCase()) || DIL_BLOCK.test(dcomp(n)));

  // 徽标：来源徽标（带站点图标，如“Developer Help +1”）输出为 〔名称 +N · 域名〕——原始链接页面里没有，只能保留名称和域名；
  // 普通徽标（“串口通信”“校验通过”）输出为行内代码

  // ThreadKeep 修复【问题 5、8】：保留页面徽章的颜色（data-color="danger" / "success" …）
  const BADGE_COLORS = {
    danger:  { fg: '#c0392b', bg: '#fdecec' },
    success: { fg: '#1e8449', bg: '#e9f7ef' },
    warning: { fg: '#9a6400', bg: '#fef5e7' },
    info:    { fg: '#1f618d', bg: '#eaf2fa' },
    default: { fg: '#57606a', bg: '#f0f2f5' }
  };
  function badgeHtml(label, color) {
    const c = BADGE_COLORS[String(color || '').toLowerCase()] || BADGE_COLORS.default;
    const safe = escapeHtmlText(label).replace(/\|/g, '｜');
    return `<span style="background:${c.bg};color:${c.fg};border-radius:4px;padding:0 5px;white-space:nowrap">${safe}</span>`;
  }

  function inlineBadge(node, standard) {
    const favicon = node.querySelector('img');
    const texts = Array.from(node.querySelectorAll('[data-d-component="text"]')).map(t => t.textContent.trim()).filter(Boolean);
    if (favicon) {
      let domain = '';
      try { domain = (new URL(favicon.getAttribute('src')).searchParams.get('domain') || '').replace(/^https?:\/\//, '').replace(/\/.*$/, ''); } catch (_) { /* 取不到域名就只显示名称 */ }
      const name = texts[0] || domain;
      if (!name) return '';
      return `〔${name}${texts.length > 1 ? ' ' + texts.slice(1).join('') : ''}${domain && domain !== name ? ' · ' + domain : ''}〕`;
    }
    const text = (node.textContent || '').replace(/\s+/g, ' ').trim();
    if (standard) return escapeInlineText(text);
    const color = node.getAttribute('data-color') || node.querySelector('[data-color]')?.getAttribute('data-color') || '';
    return text ? badgeHtml(text, color) : '';
  }
  // 箭头图标：按 svg 路径识别方向（↓ → ↕），认不出来则按所在容器方向（横排 →，竖排 ↓）
  function iconGlyph(el, row) {
    const svg = el.matches && el.matches('svg') ? el : el.querySelector('svg');
    const d = (svg && svg.querySelector('path') && svg.querySelector('path').getAttribute('d')) || '';
    if (/^M12\.707 18\.707/.test(d)) return '↓';
    if (/^M18\.707 12\.707/.test(d)) return '→';
    if (/^M3\.61/.test(d)) return '↕';
    return row ? '→' : '↓';
  }
  // 横排的一行：内容用 ｜ 分隔；徽标 / 图片紧跟前一项；箭头图标变成 →；4 个以上、每个不超过 4 字符的格子视为位序列
  function rowLine(cells) {
    const texts = cells.map(c => c.arrow ? null : c.lines.filter(Boolean).join(' · '));
    const content = texts.filter(Boolean);
    if (!content.length) return '';
    const hasArrow = cells.some(c => c.arrow);
    if (content.length === 1 && !hasArrow) return content[0];
    const plain = content.map(t => t.replace(/\*\*/g, ''));
    if (!hasArrow && plain.length >= 4 && plain.every(t => t.length <= 4)) return '`' + plain.join(' ') + '`';
    let out = '';
    cells.forEach((cell, i) => {
      if (cell.arrow) { out += ` ${cell.arrow} `; return; }
      const text = texts[i];
      if (!text) return;
      if (out && !(i > 0 && cells[i - 1].arrow)) out += (/^`[^`]+`$|^<span/.test(text) || /^!\[/.test(text) || /^!\[/.test(out)) ? ' ' : ' ｜ ';
      out += text;
    });
    return out.trim();
  }
  // 网格：按 grid-template-columns 的列数和每项的 span 排成若干行（字段示意图：SOF / ID / RTR …）
  function gridLines(node, kids, parts) {
    const cols = Number((/repeat\((\d+)/.exec(node.getAttribute('style') || '') || [])[1]) || kids.length || 1;
    const items = kids.map((kid, i) => ({
      span: Math.min(cols, Number((/--grid-item-column:\s*span\s*(\d+)/.exec((kid.getAttribute && kid.getAttribute('style')) || '') || [])[1]) || 1),
      text: (parts[i] || []).filter(Boolean).join(' · ')
    })).filter(item => item.text);
    const rows = [];
    let row = [], used = 0;
    for (const item of items) {
      if (used + item.span > cols && row.length) { rows.push(row); row = []; used = 0; }
      row.push(item.text); used += item.span;
    }
    if (row.length) rows.push(row);
    return rows.map(r => r.join(' ｜ '));
  }
  // 卡片 -> 行数组（'' 表示段落分隔）。返回 null 表示“只有图标、没有文字”（交给上一层决定是不是箭头）
  function dilLines(node, imageMap, ctx, root = false) {
    if (node.nodeType === 3) { const t = node.nodeValue.replace(/\s+/g, ' ').trim(); return t ? [t] : []; }
    if (node.nodeType !== 1) return [];
    const tag = node.tagName.toLowerCase(), comp = dcomp(node);
    if (['script', 'style', 'button'].includes(tag)) return [];
    if (tag === 'svg') return null;
    const text = (node.textContent || '').trim();
    if (!text && node.querySelector('svg') && !node.querySelector('img')) return null;
    if (comp === 'divider') return [''];
    if (isBadge(node)) { const badge = inlineBadge(node, ctx.standard); return badge ? [badge] : []; }
    // 选项（测验）：- ○ 文字（选中为 ●）
    if (comp === 'radio') {
      const control = node.querySelector('[role="radio"], [role="checkbox"]');
      const on = !!control && control.getAttribute('aria-checked') === 'true';
      const copy = node.cloneNode(true);
      copy.querySelectorAll('button').forEach(b => b.remove());
      const label = copy.textContent.replace(/\s+/g, ' ').trim();
      const mark = control && control.getAttribute('role') === 'checkbox' ? (on ? '☑' : '☐') : (on ? '●' : '○');
      return label ? [`- ${mark} ${label}`] : [];
    }
    // 卡片里的标题（h1 / h2）只是版式，不能成为文档标题，否则会污染大纲：一律改成粗体行
    if (/^h[1-6]$/.test(tag) || comp === 'title') {
      const title = markdownChildren(node, imageMap, ctx).replace(/\s+/g, ' ').trim().replace(/^\*\*(.+)\*\*$/, '$1');
      return title ? [`**${title}**`] : [];
    }
    // 表格 / 列表 / 代码块 / 引用：交给常规转换，再拆成行
    if (/^(table|ul|ol|pre|blockquote)$/.test(tag) || comp === 'table' || comp === 'list') {
      ctx.dilDepth = (ctx.dilDepth || 0) + 1;
      let md;
      try { md = markdownNode(node, imageMap, ctx); } finally { ctx.dilDepth--; }
      return md.trim() ? md.trim().split('\n') : [];
    }
    // 图片框（搜索结果缩略图）：输出图片，并带上 Obsidian 的宽度写法 ![alt|108](…)
    if (node.hasAttribute('data-d-image-frame')) {
      // 去掉图片来源注释（缩略图都是“引用或嵌入”）；alt 里的 | 会和 Obsidian 的 ![alt|宽度] 写法混淆，换成 -
      let line = markdownChildren(node, imageMap, ctx).replace(/<!--[\s\S]*?-->/g, '').replace(/\s+/g, ' ').trim();
      const width = !ctx.standard && (/max-width:\s*(\d+)px/.exec(node.getAttribute('style') || '') || [])[1];
      line = line.replace(/!\[([^\]]*)\]\(/g, (m, alt) => `![${alt.replace(/\s*\|\s*/g, ' - ')}${width ? '|' + width : ''}](`);
      return line ? [line] : [];
    }
    if (node.getAttribute('aria-hidden') === 'true') return [];
    const kids = Array.from(node.childNodes).filter(n => n.nodeType === 1 || (n.nodeType === 3 && n.nodeValue.trim()));
    // 叶子：没有块级子元素，整体当作一行行内内容
    if (!kids.some(isBlockChild)) {
      const line = markdownChildren(node, imageMap, ctx).replace(/\s+/g, ' ').trim();
      return line ? [line] : [];
    }
    const parts = kids.map(n => dilLines(n, imageMap, ctx));
    if (comp === 'grid') return gridLines(node, kids, parts);
    const isRow = comp === 'row' || node.getAttribute('data-d-direction') === 'row';
    // 夹在两块内容之间、只有图标的元素 = 箭头
    const before = i => parts.slice(0, i).some(p => p && p.some(Boolean));
    const after = i => parts.slice(i + 1).some(p => p && p.some(Boolean));
    const cells = [];
    parts.forEach((p, i) => {
      if (p === null) { if (before(i) && after(i)) cells.push({ arrow: iconGlyph(kids[i], isRow) }); }
      else if (p.length) cells.push({ lines: p });
    });
    if (isRow) { const line = rowLine(cells.filter(c => c.arrow || c.lines.some(Boolean))); return line ? [line] : []; }
    // 竖排里“名称 + 说明”这类 2~3 行很短的内容合并成一行（卡片根除外）
    const single = cells.filter(c => c.lines && c.lines.some(Boolean));
    if (!root && cells.length === single.length && single.length >= 2 && single.length <= 3 &&
      single.every(c => c.lines.filter(Boolean).length === 1 && !/^(- |\||!\[|>)/.test(c.lines.find(Boolean)))) {
      const joined = single.map(c => c.lines.find(Boolean)).join(' · ');
      if (joined.length <= 90) return [joined];
    }
    return cells.flatMap(c => c.arrow ? [c.arrow] : c.lines);
  }

  // ThreadKeep 修复【问题 2 的 805】：把「名称 · 长度」排成一行的卡片（SOF · 1 bit ｜ ID · 11 bit …）
  // 改成两列表格
  const PAIR_SPLIT = /^(.+?)\s*·\s*(.+)$/;
  const LEN_VALUE = /^[0-9０-９.~～\-–+＋]+\s*(bit|Byte|字节|bps|kbps|Mbps|%)/i;
  const NAME_OK = t => /^\*\*[^*]{1,24}\*\*$/.test(t) || /^[A-Za-z0-9_\-. ]{1,16}$/.test(t);
  function tabulatePairRows(lines) {
    const out = [], run = [];
    const flush = () => {
      if (!run.length) return;
      const cells = run.flatMap(line => line.replace(/\s+$/, '').split(/\s*｜\s*/).map(s => s.trim()).filter(Boolean));
      const pairs = cells.map(c => PAIR_SPLIT.exec(c));
      // 格子太少、有格子不含「·」、或名称不像标识符（散文化内容）时原样保留，避免误伤别的卡片
      if (cells.length < 3 || pairs.some(p => !p) || !pairs.every(p => NAME_OK(p[1].trim()))) { out.push(...run); run.length = 0; return; }
      const values = pairs.map(p => p[2].trim());
      const header = values.every(v => LEN_VALUE.test(v)) ? ['字段', '长度'] : ['名称', '说明'];
      out.push(`| ${header[0]} | ${header[1]} |`, '| --- | --- |',
        ...pairs.map(p => `| ${escapeColumnSeparator(p[1].trim())} | ${escapeColumnSeparator(p[2].trim())} |`));
      run.length = 0;
    };
    for (const line of lines) {
      if (line && line.includes('·') && !/^\s*(\||- |\d+\. |`{3,}|~{3,}|> |#)/.test(line) && !/^[↓↑→←↔↕]+$/.test(line.trim())) run.push(line);
      else { flush(); out.push(line); }
    }
    flush();
    return out;
  }

  // 整张卡片 -> 引用块；纯文本卡片固定输出居中 HTML（原页面这类卡片本身就是居中的）
  function renderDilCard(node, imageMap, ctx) {
    ctx.dilDepth = (ctx.dilDepth || 0) + 1;
    let lines;
    try { lines = dilLines(node, imageMap, ctx, true) || []; } finally { ctx.dilDepth--; }
    const cleaned = [];
    for (const line of lines) { if (line === '' && (!cleaned.length || cleaned[cleaned.length - 1] === '')) continue; cleaned.push(line); }
    while (cleaned.length && cleaned[cleaned.length - 1] === '') cleaned.pop();
    if (!cleaned.length) return '';
    // 修复【问题 2 的 805】：先尝试把成对内容排成表格
    const shaped = tabulatePairRows(cleaned);
    const plain = x => x !== undefined && x !== '' && !/^(\||- |\d+\. |`{3,}|~{3,}|#|> )/.test(x);
    // 修复【问题 1】：不含表格/列表/围栏/图片的纯文本卡片，一律居中，不设开关
    const simple = shaped.every(l => l === '' || (plain(l) && !/!\[[^\]]*\]\(/.test(l)));
    // 标准模式直接输出卡片的段落与表格，避免依赖 Callout 解析。
    if (ctx.standard) {
      const blocks = [];
      let inTable = false;
      let fence = null;
      for (const line of shaped) {
        const marker = FENCE_START.exec(line);
        const tableRow = !fence && /^\s*\|/.test(line);
        if (tableRow !== inTable && blocks.length && blocks.at(-1)) blocks.push('');
        blocks.push(line);
        inTable = tableRow;
        if (fence) {
          if (closesFence(line, marker, fence)) fence = null;
        } else if (marker) fence = marker[1];
      }
      return '\n\n' + blocks.join('\n') + '\n\n';
    }
    if (simple && shaped.some(l => l !== '')) {
      const inline = l => escapeHtmlText(l).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`([^`]+)`/g, '<code>$1</code>');
      return '\n\n<div align="center">\n\n' + shaped.filter(l => l !== '').map(inline).join('<br>\n') + '\n\n</div>\n\n';
    }
    // Obsidian 用 Callout 包住整张表，标题与表头之间保留一个空引用行。
    const separator = /^\s*\|(?:\s*:?-{3,}:?\s*\|)+\s*$/;
    const output = [];
    let fence = null;
    for (let i = 0; i < shaped.length; i++) {
      const line = shaped[i];
      if (!fence && /^\s*\|/.test(line) && separator.test(shaped[i + 1])) {
        const caption = shaped[0];
        const singleIntro = i === 1 || (i === 2 && !shaped[1]);
        const hasCaption = singleIntro && plain(caption) && !caption.includes('![');
        const title = hasCaption ? caption : '表格';
        const type = /模拟|示例|样例/.test(title) ? 'example' : 'info';
        if (hasCaption) output.length = 0;
        if (output.length) output.push('');
        output.push(`> [!${type}] ${title}`, '>', '> ' + line.trimStart());
        while (/^\s*\|/.test(shaped[i + 1])) {
          i++;
          output.push('> ' + shaped[i].trimStart());
        }
        if (i + 1 < shaped.length) output.push('');
        continue;
      }
      const marker = FENCE_START.exec(line);
      if (fence) {
        if (closesFence(line, marker, fence)) fence = null;
      } else if (marker) fence = marker[1];
      if (!line) {
        if (output.at(-1)) output.push('>');
        continue;
      }
      const hard = !fence && plain(line) && plain(shaped[i + 1]);
      output.push('> ' + line + (hard ? '  ' : ''));
    }
    return '\n\n' + output.join('\n') + '\n\n';
  }

  // ── 代码块、行内代码与引用链接 ──
  function renderCodeBlock(node, citationContext) {
    // ThreadKeep 新增：关闭“代码块”导出时，用一行说明代替整个代码块
    const pendingLabel = citationContext.pendingCodeLang;   // 来自代码块头部的语言标签（见 markdownChildren）
    citationContext.pendingCodeLang = undefined;
    if (citationContext.includeCode === false) return '\n\n（代码块已按设置省略）\n\n';
    const code = node.querySelector('code');
    const cls = code?.className || '';
    // 语言来源（按可靠程度）：code 的 language-xxx 类 -> 头部标签 -> pre 内部自带的头部标签
    let lang = (cls.match(/language-([\w+-]+)/) || [])[1] || normalizeCodeLang(pendingLabel);
    if (!lang) {
      const inner = Array.from(node.querySelectorAll('div')).map(codeHeaderLabel).find(label => label !== null);
      lang = normalizeCodeLang(inner);
    }
    // ThreadKeep 新增：关闭“保留代码语言标记”时不写语言名
    if (citationContext.codeLang === false) lang = '';
    return fencedBlock((code || node).textContent, lang);
  }

  function renderCode(node, citationContext) {
    const value = node.textContent || '';
    // 跨行内容或带语言标签的独立 code 元素也按代码块处理。
    if (/\n/.test(value.replace(/\n+$/, '')) || citationContext.pendingCodeLang !== undefined) {
      const label = citationContext.pendingCodeLang;
      citationContext.pendingCodeLang = undefined;
      if (citationContext.includeCode === false) return '\n\n（代码块已按设置省略）\n\n';
      const lang = citationContext.codeLang === false ? '' : ((String(node.className || '').match(/language-([\w+-]+)/) || [])[1] || normalizeCodeLang(label));
      return fencedBlock(value, lang);
    }
    const runs = value.match(/`+/g) || [];
    const fence = '`'.repeat(Math.max(0, ...runs.map(x => x.length)) + 1);
    const pad = /^`|`$|^ | $/.test(value) ? ' ' : '';
    return fence + pad + value + pad + fence;
  }

  function renderLink(node, imageMap, citationContext) {
    const label = Array.from(node.childNodes).map(n => markdownNode(n, imageMap, citationContext)).join('').trim();
    const href = cleanHref(node.getAttribute('href') || '') || node.getAttribute('href');
    // 已下载的附件 -> 指向包内路径（或失败时的原链接）
    const attachmentInfo = imageMap.get(node);
    if (attachmentInfo?.attachmentPath) return `\n[附件：${escapeInlineText(attachmentInfo.name)}](${linkTarget(attachmentInfo.attachmentPath)})\n`;
    if (attachmentInfo?.attachmentFallback) return `\n[附件：${escapeInlineText(attachmentInfo.name)}](${linkTarget(attachmentInfo.attachmentFallback)})\n`;
    // 未下载但有附件特征（download 属性或文件卡片）-> 输出附件链接
    const attachmentSignal = node.hasAttribute('download') || node.matches('[data-testid*=\"file\" i], [data-testid*=\"attachment\" i], [aria-label*=\"attachment\" i]') || !!node.closest('[data-testid*=\"file\" i], [data-testid*=\"attachment\" i]');
    // ThreadKeep 修改：外部网站的链接（如来源徽标、以 .html / .pdf / .h 结尾的网页）不是附件，只有 blob: 或 OpenAI 自家域名才算
    if (attachmentSignal && href && (node.hasAttribute('download') || isOwnAssetUrl(href))) return `📎 ${label || node.getAttribute('download') || '附件'}`;   // ThreadKeep：附件不导出，只保留名称
    if (!href || !label) return label;
    // 判断是否为引用来源角标：特定属性/类名、纯数字标记或位于 <sup> 内
    const citationMarker = node.matches('[data-citation-id], [data-testid*="citation"], [class*="citation"], [aria-label*="source" i], [aria-label*="来源"]') ||
      !!node.closest('[data-citation-id], [data-testid*="citation"], [class*="citation"], [aria-label*="source" i], [aria-label*="来源"]') ||
      /^\[?\d{1,3}\]?$/.test(label) || !!node.querySelector('sup') || !!node.closest('sup');
    // ThreadKeep 新增：引用三种模式 —— footnote 脚注（默认）/ inline 行内链接 / none 完全省略角标
    // （兼容旧字段：enabled === false 等价于 inline）
    const citationMode = citationContext.mode || (citationContext.enabled === false ? 'inline' : 'footnote');
    if (citationMarker && citationMode === 'none' && /^https?:\/\//i.test(href)) return '';
    if (citationMarker && citationMode === 'footnote' && /^https?:\/\//i.test(href)) {
      // 同一 URL 复用同一个脚注编号，新 URL 则登记并递增；正文输出为 [^n]
      let index = citationContext.byUrl.get(href);
      if (!index) {
        index = citationContext.entries.length + 1;
        citationContext.byUrl.set(href, index);
        citationContext.entries.push({ index, href, title: (node.getAttribute('title') || node.getAttribute('aria-label') || node.closest('[data-citation-id], [data-testid*=\"citation\"], [class*=\"citation\"]')?.innerText || label).replace(/[\r\n]+/g, ' ').trim() });
      }
      return `[^${index}]`;
    }
    const plainLabel = Array.from(node.childNodes).every(child => child.nodeType === Node.TEXT_NODE);
    const display = plainLabel ? escapeInlineText(label) : label;
    return `[${display}](${linkTarget(href)})`;
  }

  // ── HTML 节点递归转换为 Markdown ──
  // 按“子节点列表”转换，并识别“代码块头部 + 代码块主体”的搭配：头部的文字（C / 纯文本 ……）作为围栏语言，不再单独输出
  function markdownChildren(node, imageMap, ctx) {
    const nodes = Array.from(node.childNodes);
    let out = '';
    for (let i = 0; i < nodes.length; i++) {
      const child = nodes[i];
      if (child.nodeType === 1) {
        const label = codeHeaderLabel(child);
        if (label !== null) {
          let next = i + 1;
          while (next < nodes.length && nodes[next].nodeType === 3 && !nodes[next].nodeValue.trim()) next++;
          if (nodes[next] && isCodeBody(nodes[next])) { ctx.pendingCodeLang = label; continue; }
        }
      }
      out += markdownNode(child, imageMap, ctx);
    }
    return out;
  }

  // 递归把 DOM 节点转为 Markdown。imageMap：图片/附件节点 -> 保存信息；citationContext：脚注引用的收集器
  function markdownNode(node, imageMap, citationContext = { byUrl: new Map(), entries: [] }) {
    // 文本节点原样返回；非元素节点返回空
    if (node.nodeType === Node.TEXT_NODE) return node.nodeValue;
    if (node.nodeType !== Node.ELEMENT_NODE) return '';
    const tag = node.tagName.toLowerCase();
    // 忽略按钮、SVG、导航、脚本、样式及 aria-hidden 元素（界面噪音）
    if (['button', 'svg', 'nav', 'script', 'style', 'annotation'].includes(tag) || node.getAttribute('aria-hidden') === 'true') return '';
    // 数学公式：优先取 KaTeX / MathJax / MathML 暴露的 TeX 源码，行内用 $...$，块级用 $$...$$
    // Preserve the original TeX source exposed by KaTeX, MathJax or MathML.
    if (node.matches?.('.katex, .katex-display, mjx-container, [data-math-display="true"], math, [data-math]')) {
      const annotation = node.querySelector('annotation[encoding="application/x-tex"], annotation[encoding="application/x-mathjax-tex"]');
      const latex = annotation?.textContent?.trim() || node.getAttribute('data-latex') ||
        node.getAttribute('alttext') || node.getAttribute('aria-label') || node.getAttribute('data-math');
      if (latex) {
        const display = node.matches('.katex-display, mjx-container[display="true"], [data-math-display="true"], math[display="block"]') ||
          node.getAttribute('display') === 'block';
        const safeLatex = latex.replace(/\r\n?/g, '\n');
        // ThreadKeep 新增：关闭“保留 LaTeX 源码”时，输出公式渲染后的可读文本（取不到则退回源码）
        if (citationContext.latexSource === false) {
          const visible = (node.querySelector('.katex-html')?.textContent || latex).trim();
          return display ? `\n\n${visible}\n\n` : visible;
        }
        return display ? `\n\n$$\n${safeLatex}\n$$\n\n` : `$${safeLatex}$`;
      }
    }
    // 复选框 -> 任务列表标记
    if (tag === 'input' && node.type === 'checkbox') return node.checked ? '[x] ' : '[ ] ';
    // 图片：根据 imageMap 输出 Markdown 图片；已保存则用相对路径，否则用原链接，并附带图片类型注释
    if (tag === 'img') {
      const info = imageMap.get(node);
      if (!info) return '';
      const target = info.path ? linkTarget(info.path) : `<${linkTarget(info.fallback)}>`;
      const provenance = info.label && !citationContext.standard ? `<!-- 图片类型：${info.label} -->\n` : '';
            return `\n${provenance}![${cleanAlt(node.getAttribute('alt'))}](${target})\n`;
    }
    // 音视频：http(s) 地址输出链接；blob: 临时地址无法持久化，给出提示
    if (tag === 'audio' || tag === 'video') {
      const source = node.currentSrc || node.getAttribute('src') || node.querySelector('source')?.getAttribute('src') || '';
      const label = tag === 'audio' ? '音频' : '视频';
      if (source && /^https?:\/\//i.test(source)) return `\n[${label}内容](${linkTarget(source)})\n`;
      if (source.startsWith('blob:') || node.querySelector('source[src^="blob:"]')) {
        return `\n（检测到${label}内容，但它使用页面临时媒体地址；当前版本未将其持久化，原页面关闭后可能无法播放。）\n`;
      }
      return `\n（检测到${label}内容，未能提取可保存的媒体地址。）\n`;
    }
    // 嵌入内容：有 http(s) 地址则输出链接，否则给出提示
    if (tag === 'iframe') {
      const source = node.getAttribute('src') || '';
      const label = node.getAttribute('title') || (/map/i.test(source) ? '地图' : '嵌入内容');
      return source && /^https?:\/\//i.test(source) ? `\n[${escapeInlineText(label)}](${linkTarget(source)})\n` : `\n（检测到嵌入内容：${label}；未能提取稳定链接。）\n`;
    }
    if (tag === 'br') return '\n';
    // 代码块：从 code 的 class 提取语言，输出围栏代码块
    if (tag === 'pre') return renderCodeBlock(node, citationContext);
    // 行内代码：围栏长度取内容中最长反引号序列 +1，必要时加空格，避免内容里的反引号破坏格式
    if (tag === 'code') return renderCode(node, citationContext);
    // 加粗 / 斜体
    if (tag === 'strong' || tag === 'b') return '**' + Array.from(node.childNodes).map(n => markdownNode(n, imageMap, citationContext)).join('') + '**';
    if (tag === 'em' || tag === 'i') return '*' + Array.from(node.childNodes).map(n => markdownNode(n, imageMap, citationContext)).join('') + '*';
    // 链接：依次判断是否为附件、引用角标，否则输出普通链接
    if (tag === 'a') return renderLink(node, imageMap, citationContext);
    // 分隔线 / 标题（h1-h6）
    if (tag === 'hr') return '\n\n---\n\n';
    // ThreadKeep 修改：标题文字外层的 ** 是多余的（标题本身已是粗体），去掉后再输出；级别在 content.js 里统一降级
    if (/^h[1-6]$/.test(tag)) return `\n\n${'#'.repeat(Number(tag[1]))} ${markdownChildren(node, imageMap, citationContext).replace(/\s+/g, ' ').trim().replace(/^\*\*(.+)\*\*$/, '$1')}\n\n`;
    // 引用块：若首行以“注意/提示/结论”等开头，转成 Obsidian Callout（warning / tip / success）；否则输出普通引用
    if (tag === 'blockquote') {
      const quote = Array.from(node.childNodes).map(n => markdownNode(n, imageMap, citationContext)).join('').trim();
      const first = (quote.split('\n')[0] || '').replace(/^>\s*/, '').trim();
      const callout = /^(注意|警告|重要提醒|风险提示|危险操作)[：:！! ]*/.exec(first);
      const tip = /^(提示|小技巧|建议)[：:！! ]*/.exec(first);
      const conclusion = /^(核心结论|最终结论|结论)[：:！! ]*/.exec(first);
      if (!citationContext.standard && (callout || tip || conclusion)) {
        const type = callout ? 'warning' : tip ? 'tip' : 'success';
        const title = callout ? '重要提醒' : tip ? '提示' : '核心结论';
        const body = quote.split('\n').map((line, i) => i === 0 ? line.replace(/^(注意|警告|重要提醒|风险提示|危险操作|提示|小技巧|建议|核心结论|最终结论|结论)[：:！! ]*/, '').trim() : line);
        return `\n\n> [!${type}] ${title}\n` + body.map(line => line ? `> ${line}` : '>').join('\n') + '\n\n';
      }
      return '\n\n' + quote.split('\n').map(x => '> ' + x).join('\n') + '\n\n';
    }
    // 有序 / 无序列表：子项内容缩进两格以保持层级
    if (tag === 'ul' || tag === 'ol') {
      const items = Array.from(node.children).filter(x => x.tagName.toLowerCase() === 'li');
      return '\n' + items.map((li, i) => (tag === 'ol' ? `${i + 1}. ` : '- ') + markdownChildren(li, imageMap, citationContext).trim().replace(/\n{3,}/g, '\n\n').replace(/\n(?!\n)/g, '\n  ')).join('\n') + '\n';
    }
    // 表格：按最大列数补齐，第一行作为表头
    if (tag === 'table') {
      const rows = Array.from(node.querySelectorAll('tr')).map(tr => Array.from(tr.children).map(td => escapeCell(td.innerText || td.textContent || '')));
      if (!rows.length) return '';
      const width = Math.max(...rows.map(r => r.length));
      const normalized = rows.map(r => Array.from({length: width}, (_, i) => r[i] || ''));
      return '\n\n| ' + normalized[0].join(' | ') + ' |\n| ' + normalized[0].map(() => '---').join(' | ') + ' |\n' + normalized.slice(1).map(r => '| ' + r.join(' | ') + ' |').join('\n') + '\n\n';
    }
    // ThreadKeep 3.2：徽标 -> 行内；带边框的组件化卡片 -> 引用块（已经在卡片里面时只输出行，不再嵌套引用）
    if (isBadge(node)) return inlineBadge(node, citationContext.standard);
    // 卡片之外的横排行（如列表项里的“标题 + 徽标”）：合并成一行，而不是拆成两个段落
    if (dcomp(node) === 'row' && !isDilCard(node)) { const line = (dilLines(node, imageMap, citationContext) || []).filter(Boolean).join(' '); return line ? `\n\n${line}\n\n` : ''; }
    if (isDilCard(node)) {
      if (citationContext.dilDepth > 0) {
        const lines = (dilLines(node, imageMap, citationContext, true) || []).filter((l, i, a) => !(l === '' && (i === 0 || a[i - 1] === '')));
        return lines.length ? '\n' + lines.join('  \n') + '\n' : '';
      }
      return renderDilCard(node, imageMap, citationContext);
    }
    // ThreadKeep 新增：纯 div 搭成的卡片图示（流程图、位序列、测验卡片等）整体转成紧凑的引用块，避免每个格子变成单独的段落
    if (isWidget(node)) return renderWidget(node, imageMap, citationContext);
    // 其余元素：递归处理子节点；块级元素前后补空行
    const children = markdownChildren(node, imageMap, citationContext);
    if (/^(p|div|section|article|h[1-6])$/.test(tag)) return '\n\n' + children.trim() + '\n\n';
    return children;
  }

  // ── 文本转义与提问标题 ──
  // HTML 转义（用于写入标题里的 <span>）
  function escapeHtmlText(value) {
    return String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  // ThreadKeep 修复【问题 6】：alt 里的换行会截断 ![](…) 语法，导致图片显示不出来
  function cleanAlt(value) {
    const text = String(value || '').replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim()
      .replace(/\[/g, '(').replace(/\]/g, ')').replace(/\|/g, ' - ');
    const chars = Array.from(text);
    const shortAlt = chars.length > 120 ? chars.slice(0, 120).join('').trim() + '…' : text;
    return escapeInlineText(shortAlt || '图片');
  }

  // ThreadKeep 修改：用户提问 -> 红色一级标题。标题只取“第一行”并限制在 60 个字符内，
  // 否则一大段粘贴内容会整段变成标题，把大纲撑爆；较长 / 多行的提问，完整正文由 content.js 放在标题下面（见 isLongQuestion）
  const QUESTION_HEADING_MAX = 60;
  function questionText(message) {
    // 优先用采集时在页面上实时取到的文字（liveText）：脱离页面的克隆节点取 innerText 会丢掉 <br> / 块级元素产生的换行
    return String(message.liveText || message.text || message.body?.innerText || message.body?.textContent || '').replace(/\r\n?/g, '\n').trim();
  }
  // 提问是否“较长”（多行，或超过标题长度上限）：这类提问标题只是摘要，正文需要另外输出
  function isLongQuestion(message) {
    const text = questionText(message);
    return /\n/.test(text) || Array.from(text).length > QUESTION_HEADING_MAX;
  }
  // ThreadKeep 修复【问题 4】：超长时才截断，并且在标点处断开；没超长就不加省略号
  function userQuestionHeading(message, standard = false) {
    const text = questionText(message).replace(/[ \t]+/g, ' ');
    const head = (text.split('\n').find(line => line.trim()) || '').trim();
    const chars = Array.from(head);
    let out = head;
    if (chars.length > QUESTION_HEADING_MAX) {
      const cut = chars.slice(0, QUESTION_HEADING_MAX).join('');
      // 在标点或空格处断开，别把句子切成半个词
      const m = /[。！？；：、，,.!?;:\s][^。！？；：、，,.!?;:\s]*$/.exec(cut);
      out = (m && m.index >= QUESTION_HEADING_MAX * 0.6 ? cut.slice(0, m.index + 1) : cut)
        .replace(/[，,、；;：:\s]+$/, '').trim() + '…';
    }
    if (standard) return '# ' + escapeHtmlText(escapeInlineText(out) || '（空白提问）');
    return `# <span style="color: red;">${escapeHtmlText(escapeInlineText(out) || '（空白提问）')}</span>`;
  }

  // ── Markdown 空白、行首标记与标题层级 ──
  // 例如四个反引号开启的代码块，三个反引号无法关闭。
  const FENCE_START = /^\s{0,3}(`{3,}|~{3,})/;
  function closesFence(line, match, opening) {
    return match && match[1][0] === opening[0] && match[1].length >= opening.length
      && /^\s*(`{3,}|~{3,})\s*$/.test(line);
  }

  // ThreadKeep 新增：整理 Markdown（只处理围栏代码块之外的内容）——
  // 合并相邻加粗（**A****B** -> **AB**，常见于 CAN_H 这类被拆开的词）、清掉只含空白的行、连续空行最多保留一个
  function tidyMarkdown(md) {
    const out = [];
    let fence = null, blank = 0;
    for (const raw of String(md).split('\n')) {
      const m = FENCE_START.exec(raw);
      if (fence) {
        out.push(raw);
        if (closesFence(raw, m, fence)) fence = null;
        continue;
      }
      if (m) { fence = m[1]; blank = 0; out.push(raw); continue; }
      if (!raw.trim()) { if (++blank <= 1) out.push(''); continue; }
      blank = 0;
      // 行内代码保持原样，其余部分合并相邻加粗
      out.push(raw.replace(/^( {0,3})\+(?=[ \t])/, '$1\\+').split(/(`[^`]*`)/).map((part, i) => i % 2 ? part : part.replace(/\*\*\*\*/g, '')).join(''));
    }
    return out.join('\n').trim();
  }

  // ThreadKeep 新增：降级回复里的标题。回复在文档里位于「## 助手」之下，所以回复中最高的标题级别统一对应 base（默认 3，即 ###），
  // 其余级别按相对关系顺延，最深到 ######；同时去掉标题文字外层多余的 **。这样大纲里不会出现和提问同级甚至更高的标题
  function demoteHeadings(md, base = 3) {
    const lines = String(md).split('\n');
    const found = [];
    let fence = null;
    lines.forEach((line, index) => {
      const f = FENCE_START.exec(line);
      if (fence) { if (closesFence(line, f, fence)) fence = null; return; }
      if (f) { fence = f[1]; return; }
      const h = /^(#{1,6})\s+(.*)$/.exec(line);
      if (h) found.push({ index, level: h[1].length, text: h[2] });
    });
    if (!found.length) return md;
    const top = Math.min(...found.map(h => h.level));
    for (const h of found) {
      const level = Math.min(6, base + (h.level - top));
      lines[h.index] = `${'#'.repeat(level)} ${h.text.replace(/^\*\*(.+)\*\*$/, '$1')}`;
    }
    return lines.join('\n');
  }

  // ── 消息媒体、用户反馈与 Callout ──
  // 提问文字已移入标题时，把图片 / 附件 / 音视频 / 嵌入内容单独提取，保留在消息原位置
  // Keep non-text payloads at their original message position when the text
  // itself has moved into the question heading.
  function extractMessageMedia(body, imageMap, citationContext) {
    if (!body?.querySelectorAll) return '';
    return Array.from(body.querySelectorAll('img, a[href], audio, video, iframe')).map(node => {
      if (node.tagName === 'IMG' && imageMap.has(node)) return markdownNode(node, imageMap, citationContext);
      if (node.tagName === 'A' && (imageMap.get(node)?.attachmentPath || imageMap.get(node)?.attachmentFallback)) return markdownNode(node, imageMap, citationContext);
      if (['AUDIO', 'VIDEO', 'IFRAME'].includes(node.tagName)) return markdownNode(node, imageMap, citationContext);
      return '';
    }).filter(Boolean).join('\n').trim();
  }

  // 用户消息分类：返回 'question'（默认）或 'feedback'（操作结果/诊断输出）。
  // 纯规则、轻量，不调用 AI，也不依赖上一轮内容
  function classifyUserMessage(message) {
    // Keep this deliberately rule-based and cheap. We classify only the two
    // existing output styles: question (default) and operational feedback.
    // No whole-page scan, AI call, score system, or previous-turn dependency.
    const text = String(message.liveText || message.text || message.body?.innerText || message.body?.textContent || '').trim();   // ThreadKeep：优先用页面实时文字，保留换行结构
    const body = message.body;
    // 收集消息中的预格式化块文本，与正文合并后一起分析
    const preBlocks = Array.from(body?.querySelectorAll?.('pre') || [])
      .map(node => String(node.innerText || node.textContent || '').trim())
      .filter(Boolean);
    const preText = preBlocks.join('\n');
    const combined = `${text}\n${preText}`.trim();
    if (!combined) return 'question';

    const lines = combined.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    const hasCodeBlock = preBlocks.length > 0;

    // A direct question should normally remain a question, even when it quotes
    // an error or includes a screenshot/code block for explanation.
    // 明确的提问（疑问句、“为什么/如何/怎么办”等）：除非明确说明是在汇报运行结果，否则一律归为提问
    const asksForExplanation = /[?？]\s*$|为什么|怎么(?:办|解决|回事|处理|理解)|如何|是什么|什么意思|能不能|可不可以|帮我(?:看看|分析|解释|检查)|请(?:解释|分析|说明)/i.test(text);
    // 明确在汇报结果的措辞（“执行…结果如下”、“command output”等）
    const explicitlyReportsResult = /(?:执行|运行|测试|操作|安装|编译|启动|访问|请求).{0,24}(?:结果|输出|日志|报错)|(?:结果|输出|日志|报错).{0,12}(?:如下|在下面|贴在下面)|我(?:执行|运行|测试|操作)了|according to your instructions|here(?:'|’)s the (?:output|log|result)|command output|execution result/i.test(text);
    if (asksForExplanation && !explicitlyReportsResult) return 'question';

    // 信号 1：命令行提示符（PowerShell / cmd / Unix / SSH）后面跟着输出
    // 1) Interactive shell prompts across Windows, PowerShell, Unix and SSH.
    const promptPattern = /^(?:PS\s+[A-Z]:\\[^>\r\n]*>|[A-Z]:\\[^>\r\n]*>|(?:[\w.-]+@[\w.-]+(?::[^#$\r\n]*)?[#$])\s*|(?:\w+@\w+\s+[^#$\r\n]*[#$])\s*|\$\s+\S|#\s+(?:ip|ifconfig|ping|tracert|traceroute|nslookup|netstat|ss|ps|top|free|df|du|systemctl|journalctl|docker|kubectl|git|python|node|npm|gcc|g\+\+|cmake|curl|wget|uname|ls|cat|grep|dmesg|opkg|uci)\b)/i;
    const promptIndexes = lines.map((line, index) => promptPattern.test(line) ? index : -1).filter(index => index >= 0);
    const hasCommandAndFollowingOutput = promptIndexes.some(index =>
      lines.slice(index + 1).some(line => line && !promptPattern.test(line))
    );

    // 信号 2：各运行时的异常堆栈 / 崩溃信息
    // 2) Stack traces / crash diagnostics from common runtimes and platforms.
    const hasStackTrace = /(?:Traceback \(most recent call last\)|\bCaused by:\s|\bException in thread\b|\bUnhandled exception\b|\bat\s+[\w.$<>]+\s*\([^\r\n]*:\d+|\b at [^\r\n]+ in [^\r\n]+:line \d+|\bpanic:|goroutine \d+ \[|\bthread '.*' panicked|\bSegmentation fault\b|\bcore dumped\b|\bCall Stack\b|\bStack trace\b)/i.test(combined);

    // 信号 3：至少 2 行“时间戳 + 日志级别”
    // 3) Repeated timestamp + log-level lines, rather than a lone word like ERROR.
    const timestampLogLines = lines.filter(line =>
      /(?:\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}|\b\d{2}:\d{2}:\d{2})/.test(line) &&
      /\b(?:TRACE|DEBUG|INFO|NOTICE|WARN(?:ING)?|ERROR|FATAL|CRITICAL)\b/i.test(line)
    ).length;
    const hasLogOutput = timestampLogLines >= 2;

    // 信号 4：结构化诊断（已知系统字段、键值行、HTTP 结果），要求多行以避免关键词误判
    // 4) Structured diagnostics: recognizable system fields, HTTP results,
    // or repeated key/value rows. Requiring multiple lines avoids keyword traps.
    const knownFieldPattern = /^(?:MemTotal|MemFree|MemAvailable|SwapTotal|SwapFree|Filesystem|Mounted on|Device|Inode|PID|PPID|UID|USER|COMMAND|%CPU|%MEM|Event ID|Level|ProviderName|TimeCreated|LogName|Status|Version|Package|Name|State|Uptime|Local Address|Foreign Address|HTTP\/\d(?:\.\d)?|SQLSTATE|errno|Error Code)\s*[:=\s]/i;
    const knownFieldLines = lines.filter(line => knownFieldPattern.test(line)).length;
    const keyValueLines = lines.filter(line => /^[\w.$/ -]{2,40}\s*[:=]\s*\S/.test(line)).length;
    const httpResultLines = lines.filter(line => /\b(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+\S+\s+(?:[1-5]\d\d)\b|\bHTTP\/\d(?:\.\d)?\s+[1-5]\d\d\b|\bnet::ERR_[A-Z_]+\b/i.test(line)).length;
    const hasStructuredOutput = knownFieldLines >= 2 || keyValueLines >= 3 || httpResultLines >= 1;

    // 信号 5：常见错误特征，需有多行或代码块佐证
    // 5) Common standalone error signatures. A lone mention in a question is
    // not enough; require additional lines or an actual preformatted block.
    const hasErrorSignature = /\b(?:Permission denied|Connection refused|Connection timed out|No such file or directory|Segmentation fault|Out of memory|not enough memory|ModuleNotFoundError|ImportError|SyntaxError|TypeError|ReferenceError|CMake Error|fatal error:|undefined reference|Error response from daemon|CrashLoopBackOff|ImagePullBackOff|SQLSTATE\[|ORA-\d{4,}|ERR_[A-Z_]+)\b/i.test(combined);
    const hasDiagnosticError = hasErrorSignature && (lines.length >= 2 || hasCodeBlock);

    // 信号 6：用户习惯的 ==== 标题 ==== 分隔线，仅作辅助
    // 6) The user's separator convention: four or more '=' on both sides of
    // a title, on its own line. It is only a weak supporting signal.
    const hasSectionSeparator = /^={4,}\s*\S.*\S\s*={4,}\s*$/m.test(text);
    const longEnoughToSupportOutput = lines.length > 10;

    // A separator/line count never classifies a message by itself. Require at
    // least one independent output/diagnostic signal as well.
    // 至少要有一个独立的输出/诊断证据才判为反馈；行数、分隔线单独都不算
    const hasOutputEvidence = hasCommandAndFollowingOutput || hasStackTrace ||
      hasLogOutput || hasStructuredOutput || hasDiagnosticError;
    if (hasOutputEvidence) return 'feedback';
    if (explicitlyReportsResult && (hasCodeBlock || longEnoughToSupportOutput || hasSectionSeparator)) return 'feedback';
    if (hasSectionSeparator && longEnoughToSupportOutput && hasStructuredOutput) return 'feedback';

    return 'question';
  }

  // 把用户反馈包成 Obsidian Callout，正文放进 text 代码块按原文保留
  function wrapUserCallout(markdown) {
    // Treat feedback as literal diagnostic/output text, not Markdown. Pick a
    // fence longer than any backtick run in the body so pasted code fences
    // cannot accidentally terminate the wrapper.
    const body = String(markdown || '（此消息没有可提取的文本内容）').replace(/\r\n?/g, '\n');
    const backtickRuns = body.match(/`+/g) || [];
    const maxBackticks = backtickRuns.reduce((max, run) => Math.max(max, run.length), 0);
    // 围栏长度比正文中最长的反引号序列多 1，避免正文中的代码围栏提前结束包装
    const fence = '`'.repeat(Math.max(3, maxBackticks + 1));
    const quoted = (value) => value.split('\n').map(line => line ? `> ${line}` : '>').join('\n');
    return '> [!tip] 用户 · 操作反馈\n>\n' +
      `> ${fence}text\n` + quoted(body) + '\n' + `> ${fence}`;
  }

  // YAML 用本地时间和原生数字、布尔值，便于 Obsidian 按类型排序和筛选。
  function yamlFrontmatter(properties) {
    const lines = ['---'];
    for (const [key, value] of Object.entries(properties)) {
      if (value !== undefined) lines.push(`${key}: ${JSON.stringify(value)}`);
    }
    return lines.join('\n') + '\n---\n\n';
  }

    // 对外暴露的方法
    return { yamlFrontmatter, escapeCell, escapeInlineText, citationFootnote, markdownNode, markdownChildren, escapeHtmlText, userQuestionHeading, isLongQuestion, tidyMarkdown, demoteHeadings, extractMessageMedia, classifyUserMessage, wrapUserCallout };
  }
  globalThis.__MAIE_CREATE_MARKDOWN__ = createMarkdownTools;
})();

// 【markdown.js】DOM -> Markdown 转换，以及用户消息的格式化：红色一级标题、反馈识别与 Callout 包装。
// 通过 globalThis.__MAIE_CREATE_MARKDOWN__ 暴露工厂函数。
/* DOM-to-Markdown conversion and user-message formatting. */
(() => {
  'use strict';
  function createMarkdownTools(platform) {
  // 表格单元格转义：转义竖线并把换行压成空格
  const escapeCell = s => String(s).replace(/\|/g, '\\|').replace(/[\r\n]+/g, ' ').trim();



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
      const target = info.path || `<${String(info.fallback).replace(/>/g, '%3E')}>`;
      const provenance = info.label ? `<!-- 图片类型：${info.label} -->\n` : '';
      return `\n${provenance}![${(node.getAttribute('alt') || 'ChatGPT 图片').replace(/\]/g, '\\]')}](${target})\n`;
    }
    // 音视频：http(s) 地址输出链接；blob: 临时地址无法持久化，给出提示
    if (tag === 'audio' || tag === 'video') {
      const source = node.currentSrc || node.getAttribute('src') || node.querySelector('source')?.getAttribute('src') || '';
      const label = tag === 'audio' ? '音频' : '视频';
      if (source && /^https?:\/\//i.test(source)) return `\n[${label}内容](${source})\n`;
      if (source.startsWith('blob:') || node.querySelector('source[src^="blob:"]')) {
        return `\n（检测到${label}内容，但它使用页面临时媒体地址；当前版本未将其持久化，原页面关闭后可能无法播放。）\n`;
      }
      return `\n（检测到${label}内容，未能提取可保存的媒体地址。）\n`;
    }
    // 嵌入内容：有 http(s) 地址则输出链接，否则给出提示
    if (tag === 'iframe') {
      const source = node.getAttribute('src') || '';
      const label = node.getAttribute('title') || (/map/i.test(source) ? '地图' : '嵌入内容');
      return source && /^https?:\/\//i.test(source) ? `\n[${label}](${source})\n` : `\n（检测到嵌入内容：${label}；未能提取稳定链接。）\n`;
    }
    if (tag === 'br') return '\n';
    // 代码块：从 code 的 class 提取语言，输出围栏代码块
    if (tag === 'pre') {
      // ThreadKeep 新增：关闭“代码块”导出时，用一行说明代替整个代码块
      if (citationContext.includeCode === false) return '\n\n（代码块已按设置省略）\n\n';
      const code = node.querySelector('code');
      const cls = code?.className || '';
      // ThreadKeep 新增：关闭“保留代码语言标记”时不写语言名
      const lang = citationContext.codeLang === false ? '' : ((cls.match(/language-([\w+-]+)/) || [])[1] || '');
      return `\n\n\`\`\`${lang}\n${(code || node).textContent.replace(/\n+$/, '')}\n\`\`\`\n\n`;
    }
    // 行内代码：围栏长度取内容中最长反引号序列 +1，必要时加空格，避免内容里的反引号破坏格式
    if (tag === 'code') {
      const value = node.textContent || '';
      const runs = value.match(/`+/g) || [];
      const fence = '`'.repeat(Math.max(0, ...runs.map(x => x.length)) + 1);
      const pad = /^`|`$|^ | $/.test(value) ? ' ' : '';
      return fence + pad + value + pad + fence;
    }
    // 加粗 / 斜体
    if (tag === 'strong' || tag === 'b') return '**' + Array.from(node.childNodes).map(n => markdownNode(n, imageMap, citationContext)).join('') + '**';
    if (tag === 'em' || tag === 'i') return '*' + Array.from(node.childNodes).map(n => markdownNode(n, imageMap, citationContext)).join('') + '*';
    // 链接：依次判断是否为附件、引用角标，否则输出普通链接
    if (tag === 'a') {
      const label = Array.from(node.childNodes).map(n => markdownNode(n, imageMap, citationContext)).join('').trim();
      const href = node.getAttribute('href');
      // 已下载的附件 -> 指向包内路径（或失败时的原链接）
      const attachmentInfo = imageMap.get(node);
      if (attachmentInfo?.attachmentPath) return `\n[附件：${attachmentInfo.name}](${attachmentInfo.attachmentPath})\n`;
      if (attachmentInfo?.attachmentFallback) return `\n[附件：${attachmentInfo.name}](${attachmentInfo.attachmentFallback})\n`;
      // 未下载但有附件特征（download 属性或文件卡片）-> 输出附件链接
      const attachmentSignal = node.hasAttribute('download') || node.matches('[data-testid*=\"file\" i], [data-testid*=\"attachment\" i], [aria-label*=\"attachment\" i]') || !!node.closest('[data-testid*=\"file\" i], [data-testid*=\"attachment\" i]');
      if (attachmentSignal && href) return `\n[附件：${label || node.getAttribute('download') || '打开附件'}](${href})\n`;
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
      return `[${label}](${href})`;
    }
    // 分隔线 / 标题（h1-h6）
    if (tag === 'hr') return '\n\n---\n\n';
    if (/^h[1-6]$/.test(tag)) return `\n\n${'#'.repeat(Number(tag[1]))} ${Array.from(node.childNodes).map(n => markdownNode(n, imageMap, citationContext)).join('').trim()}\n\n`;
    // 引用块：若首行以“注意/提示/结论”等开头，转成 Obsidian Callout（warning / tip / success）；否则输出普通引用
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
    // 有序 / 无序列表：子项内容缩进两格以保持层级
    if (tag === 'ul' || tag === 'ol') {
      const items = Array.from(node.children).filter(x => x.tagName.toLowerCase() === 'li');
      return '\n' + items.map((li, i) => (tag === 'ol' ? `${i + 1}. ` : '- ') + Array.from(li.childNodes).map(n => markdownNode(n, imageMap, citationContext)).join('').trim().replace(/\n/g, '\n  ')).join('\n') + '\n';
    }
    // 表格：按最大列数补齐，第一行作为表头
    if (tag === 'table') {
      const rows = Array.from(node.querySelectorAll('tr')).map(tr => Array.from(tr.children).map(td => escapeCell(td.innerText || td.textContent || '')));
      if (!rows.length) return '';
      const width = Math.max(...rows.map(r => r.length));
      const normalized = rows.map(r => Array.from({length: width}, (_, i) => r[i] || ''));
      return '\n\n| ' + normalized[0].join(' | ') + ' |\n| ' + normalized[0].map(() => '---').join(' | ') + ' |\n' + normalized.slice(1).map(r => '| ' + r.join(' | ') + ' |').join('\n') + '\n\n';
    }
    // 其余元素：递归处理子节点；块级元素前后补空行
    const children = Array.from(node.childNodes).map(n => markdownNode(n, imageMap, citationContext)).join('');
    if (/^(p|div|section|article|h[1-6])$/.test(tag)) return '\n\n' + children.trim() + '\n\n';
    return children;
  }

  // HTML 转义（用于写入标题里的 <span>）
  function escapeHtmlText(value) {
    return String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  // 用户提问 -> 红色一级标题（保持 Markdown # 语法，文本包裹红色 span，换行转 <br>）
  function userQuestionHeading(message) {
    const question = String(message.text || message.body?.innerText || message.body?.textContent || '').trim();
    const safeQuestion = escapeHtmlText(question || '（空白提问）').replace(/\r\n?/g, '\n').replace(/\n/g, '<br>');
    return `# <span style="color: red;">${safeQuestion}</span>`;
  }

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
    const text = String(message.text || message.body?.innerText || message.body?.textContent || '').trim();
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

    // 对外暴露的方法
    return { escapeCell, markdownNode, escapeHtmlText, userQuestionHeading, extractMessageMedia, classifyUserMessage, wrapUserCallout };
  }
  globalThis.__MAIE_CREATE_MARKDOWN__ = createMarkdownTools;
})();

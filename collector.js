// 【collector.js】页面消息采集：识别消息角色与正文，处理 ChatGPT / DeepSeek / Claude 的虚拟列表，
// 并通过滚动遍历把分段渲染的历史消息合并成完整、有序的对话。
// 通过 globalThis.__MAIE_CREATE_COLLECTOR__ 暴露工厂函数。
/* Page collection and virtual-history traversal. */
(() => {
  'use strict';
  // platform：当前站点；isVisibleImage：判断图片是否有效（用于过滤头像等）
  function createCollector(platform, isVisibleImage) {
  // 判断元素对应的消息角色（'user' / 'assistant' / null），同一节点可命中多个标记，以下从上到下取第一个有效角色
  function getChatGPTRole(el) {
    // 方式 1：旧版标记 data-message-author-role
    const roleNode = el.matches?.('[data-message-author-role]') ? el : el.querySelector?.('[data-message-author-role]');
    const role = roleNode?.getAttribute('data-message-author-role');
    if (role === 'user' || role === 'assistant') return role;
    // 方式 2：新版 ChatGPT 外壳（旧属性消失）改用 data-content-search-unit-key 的 :user / :assistant 后缀
    // New ChatGPT app shell (Nov 2026): legacy author-role attributes are absent.
    const unitKey = el.getAttribute?.('data-content-search-unit-key') || el.closest?.('[data-content-search-unit-key]')?.getAttribute('data-content-search-unit-key') || '';
    if (unitKey.endsWith(':user')) return 'user';
    if (unitKey.endsWith(':assistant')) return 'assistant';
    // 方式 3：用户消息气泡标记
    if (el.matches?.('[data-user-message-bubble="true"]')) return 'user';
    // 方式 4：根据自身及前 12 个后代的 data-testid 文本推断
    const tests = [el.getAttribute?.('data-testid'), ...Array.from(el.querySelectorAll?.('[data-testid]') || []).slice(0, 12).map(x => x.getAttribute('data-testid'))].filter(Boolean).join(' ');
    if (/user-message|user-turn/i.test(tests)) return 'user';
    if (/assistant-message|assistant-turn/i.test(tests)) return 'assistant';
    // 方式 5：data-turn 属性
    const turn = el.getAttribute?.('data-turn') || el.querySelector?.('[data-turn]')?.getAttribute('data-turn');
    if (turn === 'user' || turn === 'assistant') return turn;
    return null;
  }
  // 在消息容器中定位“正文节点”：按候选选择器依次尝试，找到有文本或含图片/代码/表格的即返回，否则返回自身
  function findChatGPTMessageBody(el) {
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

  // 滚动到底部，并等待“底部内容真正加载稳定”后才返回。
  async function settleAtBottom({ scrollToBottom, signature, onTick = () => {}, timeout = 6000, interval = 250, stableRounds = 3 }) {
    const started = Date.now();
    let last = null, stable = 0;
    while (Date.now() - started < timeout) {
      scrollToBottom();
      await new Promise(resolve => setTimeout(resolve, interval));
      const current = signature();
      if (current === last) { if (++stable >= stableRounds) return true; }
      else { stable = 0; last = current; }
      onTick();
    }
    return false;
  }

  // DeepSeek / Claude 采集当前已渲染的消息，返回 [{role, body, text}]
  function collectDeepSeekOrClaudeMessages() {
    const out = [], seen = new Set();
    // 添加一条消息：去重，并处理嵌套容器（保留最外层，丢弃被包含的内层），文本为空则忽略
    const add = (role, body) => {
      if (!body || seen.has(body)) return;
      // Avoid nested duplicate assistant/user content containers.
      if (Array.from(seen).some(parent => parent.contains?.(body))) return;
      for (const prior of Array.from(seen)) if (body.contains?.(prior)) seen.delete(prior);
      seen.add(body);
      const text = (body.innerText || body.textContent || '').trim();
      if (text) out.push({ role, body, text });
    };
    // DeepSeek：优先从虚拟列表项中识别助手/用户消息
    if (platform === 'deepseek') {
      const virtualItems = Array.from(document.querySelectorAll('[data-virtual-list-item-key]'));
      for (const item of virtualItems) {
        const assistant = item.querySelector('.ds-assistant-message-main-content, [data-message-author-role="assistant"]') || item.querySelector('.ds-markdown');
        const user = item.querySelector('.ds-message, [data-message-author-role="user"], [data-testid="user-message"]');
        if (assistant) add('assistant', assistant);
        else if (user) add('user', user);
      }
      // 兜底：虚拟列表未命中时，用通用选择器收集，并按文档顺序排序
      if (!out.length) {
        const candidates = [
          ...document.querySelectorAll('[data-message-author-role="user"], [data-testid="user-message"], .user-message, [class*="UserMessage"]'),
          ...document.querySelectorAll('[data-message-author-role="assistant"], .ds-markdown, [class*="AssistantMessage"]')
        ];
        // 按 DOM 位置排序（compareDocumentPosition），保证消息顺序与页面一致
        candidates.sort((a,b) => { const p=a.compareDocumentPosition(b); return p & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : p & Node.DOCUMENT_POSITION_PRECEDING ? 1 : 0; });
        for (const el of candidates) {
          const role = el.matches('[data-message-author-role="user"], [data-testid="user-message"], .user-message, [class*="UserMessage"]') ? 'user' : 'assistant';
          add(role, el);
        }
      }
    // Claude：从 transcript-row 行中识别用户/助手消息，助手正文优先取 .prose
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

  // 查找 DeepSeek / Claude 的滚动容器：先试虚拟列表，再从首条消息向上找最多 14 层可滚动祖先，最后退回页面根滚动元素
  function findDeepSeekOrClaudeScroller() {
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

  // DeepSeek / Claude 历史遍历：从顶部向下逐屏滚动，每屏采集一次，合并虚拟列表中分批渲染的消息。
  // 返回 {messages, scanned(扫描轮数), complete(是否到达底部)}
  async function collectDeepSeekOrClaudeHistory(onProgress = () => {}) {
    const scroller = findDeepSeekOrClaudeScroller();
    const rootScroller = scroller === document.scrollingElement || scroller === document.documentElement || scroller === document.body;
    // 记住原滚动位置，结束后恢复（finally 中还原）
    const originalTop = rootScroller ? (window.scrollY || scroller?.scrollTop || 0) : (scroller?.scrollTop || 0);
    const collected = new Map();
    let passes = 0, reachedBottom = false;
    let bottomSettled = false;   // ThreadKeep 新增：底部内容是否已确认加载稳定
    const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
    // 统一的滚动读写辅助：兼容“页面根滚动”和“元素内部滚动”两种情况
    const setTop = value => { if (!scroller) return; if (rootScroller) window.scrollTo(0, value); else scroller.scrollTop = value; };
    const getTop = () => !scroller ? 0 : rootScroller ? (window.scrollY || scroller.scrollTop || 0) : scroller.scrollTop;
    const getMax = () => !scroller ? 0 : Math.max(0, scroller.scrollHeight - scroller.clientHeight);
    // 采集当前视口：给每条消息生成唯一键（优先用行的稳定编号，否则用 角色+文本+出现次序），已存在的不重复保存；保存克隆节点以免被虚拟列表回收
    const collectViewport = () => {
      const current = collectDeepSeekOrClaudeMessages();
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
    // 找不到滚动容器：只采集当前已渲染内容，标记为不完整
    if (!scroller) return { messages: collectDeepSeekOrClaudeMessages(), scanned: 0, complete: false };
    try {
      // 先回到顶部，等待内容渲染
      setTop(0);
      await pause(180);
      // 最多 300 轮：每轮采集 -> 判断是否到底 -> 向下滚动约 72% 视口高度 -> 等待渲染
      for (let i = 0; i < 300; i++) {
        collectViewport();
        passes++;
        onProgress({ passes, messages: collected.size });
        const max = getMax(), top = getTop();
        if (top >= max - 4) {
          // ThreadKeep 新增：到底后不要立刻结束，先等底部内容加载稳定再采集一次；
          // 若等待期间内容变长、已不在底部，则继续往下扫（循环有 300 轮上限，不会死循环）
          bottomSettled = await settleAtBottom({
            scrollToBottom: () => setTop(getMax()),
            signature: () => { const live = collectDeepSeekOrClaudeMessages(); const last = live[live.length - 1]; return `${scroller.scrollHeight}|${live.length}|${last ? last.text.length : 0}`; },
            onTick: () => onProgress({ passes, messages: collected.size, phase: 'bottom' })
          });
          collectViewport();
          if (getTop() >= getMax() - 4) { reachedBottom = true; break; }
          continue;
        }
        const step = Math.max(180, Math.floor((scroller.clientHeight || window.innerHeight || 700) * 0.72));
        const next = Math.min(max, top + step);
        if (next <= top) break;
        setTop(next);
        await pause(180);
      }
      collectViewport();
    } finally {
      // 无论成功失败都恢复用户原来的滚动位置
      setTop(originalTop);
    }
    return { messages: Array.from(collected.values()), scanned: passes, complete: reachedBottom, bottomSettled };
  }

  // ChatGPT 采集当前已渲染消息（仅扫描当前 DOM）
  function collectChatGPTMessages() {
    const out = [], seenNodes = new Set();

    // 新版 ChatGPT：时间线是虚拟化的，旧选择器可能一无所获。
    // 限定在真实时间线区域内查找，避免命中隐藏的重复副本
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
      // 按文档位置排序
      newCandidates.sort((a, b) => {
        const pos = a.node.compareDocumentPosition(b.node);
        return pos & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : pos & Node.DOCUMENT_POSITION_PRECEDING ? 1 : 0;
      });
      for (const item of newCandidates) {
        const body = item.role === 'user' ? item.node : findChatGPTMessageBody(item.node);
        if (!body || seenNodes.has(body)) continue;
        seenNodes.add(body);
        const text = (body.innerText || body.textContent || '').trim();
        const images = Array.from(body.querySelectorAll?.('img') || []).filter(isVisibleImage);
        if (text || images.length) out.push({ role: item.role, body, text });
      }
    }

    // 旧版布局及未迁移账号的兜底：先找 conversation-turn，没有再按 author-role 节点
    // Legacy ChatGPT layouts and safe fallback for accounts not yet migrated.
    if (!out.length) {
      const turnNodes = Array.from(document.querySelectorAll(
        'article[data-testid^="conversation-turn"], [data-testid^="conversation-turn-"], article[data-turn]'
      ));
      const roleNodes = Array.from(document.querySelectorAll('[data-message-author-role="user"], [data-message-author-role="assistant"]'));
      const candidates = turnNodes.length ? turnNodes : roleNodes;
      for (const el of candidates) {
        const role = getChatGPTRole(el);
        if (!role) continue;
        let body = findChatGPTMessageBody(el);
        if (body === el && !el.matches('[data-message-author-role]')) {
          const specific = el.querySelector('[data-message-author-role]');
          if (specific) body = findChatGPTMessageBody(specific);
        }
        if (seenNodes.has(body)) continue;
        seenNodes.add(body);
        const text = (body.innerText || body.textContent || '').trim();
        const images = Array.from(body.querySelectorAll?.('img') || []).filter(isVisibleImage);
        if (text || images.length) out.push({ role, body, text });
      }
      // 再兜底：直接按 author-role 节点逐个收集
      if (!out.length && roleNodes.length) {
        for (const el of roleNodes) {
          const body = findChatGPTMessageBody(el);
          if (seenNodes.has(body)) continue;
          seenNodes.add(body);
          const images = Array.from(body.querySelectorAll?.('img') || []).filter(isVisibleImage);
          const text = (body.innerText || body.textContent || '').trim();
          if (text || images.length) out.push({ role: getChatGPTRole(el), body, text });
        }
      }
    }
    return out;
  }

  // 简单的延时辅助
  const waitForTimeline = ms => new Promise(resolve => setTimeout(resolve, ms));

  // ChatGPT 从时间线节点向上查找真正可滚动的祖先；找不到则退回页面根滚动元素或时间线自身
  function findChatGPTScroller(timeline) {
    for (let node = timeline; node && node !== document.body; node = node.parentElement) {
      const style = getComputedStyle(node);
      const overflow = `${style.overflowY} ${style.overflow}`;
      if (/(auto|scroll)/i.test(overflow) && node.scrollHeight > node.clientHeight + 80) return node;
    }
    const root = document.scrollingElement;
    if (root && root.scrollHeight > root.clientHeight + 80) return root;
    return timeline;
  }

  function buildChatGPTMessageSnapshot(message, occurrences, scroller, scrollerRect) {
    // 克隆后将脱离页面，先保存每张图实际加载的地址和显示尺寸。
    const clone = message.body.cloneNode(true);
    const originals = Array.from(message.body.querySelectorAll('img'));
    const clones = Array.from(clone.querySelectorAll('img'));
    clones.forEach((img, index) => {
      const original = originals[index];
      const src = original?.currentSrc || original?.getAttribute('src') || img.getAttribute('src');
      if (src) img.setAttribute('src', src);
      if (original) {
        const rect = original.getBoundingClientRect();
        if (rect.width > 0) img.setAttribute('width', String(Math.round(rect.width)));
        if (rect.height > 0) img.setAttribute('height', String(Math.round(rect.height)));
      }
      img.removeAttribute('srcset'); img.removeAttribute('sizes');
    });

    // 取正文和距底部的位置，供消息匹配与排序使用。
    const text = (clone.innerText || clone.textContent || '').trim();
    const imageKeys = clones.map(x => x.getAttribute('src') || '').join('|');
    const rect = message.body.getBoundingClientRect();
    const bottomOrder = scroller.scrollHeight - (scroller.scrollTop + rect.top - scrollerRect.top);
    // 优先使用站点标识。\u0000 是内部键各字段之间的空字符分隔符。
    const identityNode = message.body.closest('[data-message-id], [data-testid^="conversation-turn-"], [data-content-search-unit-key]');
    const identity = identityNode?.getAttribute('data-message-id') || identityNode?.getAttribute('data-content-search-unit-key') || identityNode?.getAttribute('data-testid') || '';
    let key;
    if (identity) key = `${message.role}\u0000${identity}`;
    else {
      const fingerprint = `${message.role}\u0000${text}\u0000${imageKeys}`;
      const occurrence = occurrences.get(fingerprint) || 0;
      occurrences.set(fingerprint, occurrence + 1);
      key = `${fingerprint}\u0000${Math.round(bottomOrder / 16)}\u0000${occurrence}`;
    }
    return { key, clone, text, bottomOrder, role: message.role, liveText: message.text };
  }

  function hasMediaOrLink(body) {
    return body.querySelector('img[src], svg, video, audio, canvas, iframe, a[href]');
  }

  function captureChatGPTViewport(scroller, scan) {
    const { snapshots, edges, retryCounts } = scan;
    const pendingMessageKeys = [];
    const windowKeys = [];
    const occurrences = new Map();
    const scrollerRect = scroller.getBoundingClientRect();
    for (const message of collectChatGPTMessages()) {
      const info = buildChatGPTMessageSnapshot(message, occurrences, scroller, scrollerRect);
      const { key } = info;
      if (!snapshots.has(key)) snapshots.set(key, {
        role: info.role, body: info.clone, text: info.text, liveText: info.liveText,
        bottomOrder: info.bottomOrder, firstSeen: snapshots.size
      });
      const snap = snapshots.get(key);
      if (!snap.text && !hasMediaOrLink(snap.body)) {
        if (info.text || hasMediaOrLink(info.clone)) {
          Object.assign(snap, { body: info.clone, text: info.text, liveText: info.liveText });
          scan.repaired++;
        } else if ((retryCounts.get(key) || 0) < 5) pendingMessageKeys.push(key);
      }
      if (!edges.has(key)) edges.set(key, new Set());
      windowKeys.push(key);
    }

    // 同屏看到 A、B、C 时，记下 A 在 B 前、B 在 C 前。
    for (let i = 1; i < windowKeys.length; i++) {
      const before = windowKeys[i - 1], after = windowKeys[i];
      if (before !== after) {
        edges.get(before).add(after);
      }
    }
    return pendingMessageKeys;
  }

  async function readChatGPTViewportWithRetries(scroller, scan) {
    const { retryCounts } = scan;
    let pendingMessageKeys = captureChatGPTViewport(scroller, scan);
    while (pendingMessageKeys.length) {
      for (const key of pendingMessageKeys) retryCounts.set(key, (retryCounts.get(key) || 0) + 1);
      await waitForTimeline(300);
      pendingMessageKeys = captureChatGPTViewport(scroller, scan);
    }
  }

  // 排序单位是整条消息快照，正文中的段落和图片随消息一起移动。
  function orderChatGPTMessages(snapshots, edges) {
    // 计算入度（有多少消息必须排在它前面）
    const indegree = new Map();
    for (const key of snapshots.keys()) indegree.set(key, 0);
    for (const [from, tos] of edges) {
      if (!snapshots.has(from)) continue;
      for (const to of tos) if (snapshots.has(to)) indegree.set(to, (indegree.get(to) || 0) + 1);
    }
    const ready = [];
    // 并列时的比较：离底部越远（更早）越靠前，其次按首次出现顺序
    const compareReady = (a, b) => {
      const A = snapshots.get(a), B = snapshots.get(b);
      return (B.bottomOrder - A.bottomOrder) || (A.firstSeen - B.firstSeen);
    };
    for (const [key, degree] of indegree) if (degree === 0) ready.push(key);
    ready.sort(compareReady);
    const orderedKeys = [];
    // Kahn 算法：不断取出入度为 0 的消息，并减少后继的入度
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
    // 存在环（顺序矛盾）的消息没被排入，剩余的按位置回退排序追加到末尾，并统计冲突数
    const orderConflicts = snapshots.size - orderedKeys.length;
    if (orderConflicts) {
      const orderedSet = new Set(orderedKeys);
      const remaining = Array.from(snapshots.keys()).filter(key => !orderedSet.has(key)).sort(compareReady);
      orderedKeys.push(...remaining);
    }
    const messages = orderedKeys.map(key => {
      // ThreadKeep 新增：liveText 保留“页面上实时渲染”时的文本，用于之后判断缓存是否过期（见 content.js）
      const { role, body, text, liveText } = snapshots.get(key);
      return { role, body, text, liveText };
    });
    return { messages, orderConflicts };
  }

  // ChatGPT 历史遍历：从底部向上逐屏滚动并抓取快照，随后用“相邻关系 + 拓扑排序”还原消息顺序。
  // 返回 {messages, scanned, complete, orderConflicts(顺序冲突数)}
  async function collectChatGPTHistory(onProgress = () => {}) {
    const timeline = document.querySelector('[data-app-action-timeline-scroll][role="region"]') || document.querySelector('main');
    if (!timeline) return { messages: collectChatGPTMessages(), scanned: 1, complete: false, orderConflicts: 0 };

    const scroller = findChatGPTScroller(timeline);
    const originalTop = scroller.scrollTop;
    // 暂存页面设置，采集结束后恢复原来的平滑滚动行为。
    const originalBehavior = scroller.style.scrollBehavior;
    // snapshots：消息键 -> 快照；edges：消息键 -> 在同一屏中紧随其后的消息键集合（顺序约束）
    const snapshots = new Map();
    const edges = new Map();
    const maxPasses = 240;
    let previousTop = Number.NaN;
    let stagnant = 0;
    let scanned = 0;
    let reachedTop = false;
    let topStable = 0;
    let bottomSettled = false;   // ThreadKeep 新增：底部内容是否已确认加载稳定
    // retryCounts 按消息键跨轮计数；repaired 统计成功恢复的条数。
    const scan = { snapshots, edges, retryCounts: new Map(), repaired: 0 };

    try {
      // 关闭平滑滚动，保证 scrollTop 立即生效；先跳到底部再向上扫描
      scroller.style.scrollBehavior = 'auto';
      // ThreadKeep 修改：原来是“滚到底 -> 固定等 250ms -> 抓取”，刚滚到底时页面常常还没渲染完，会漏掉最新消息。
      // 现在改为反复滚到底，等高度、消息数、最后一条消息都稳定后才抓取第一屏。
      bottomSettled = await settleAtBottom({
        scrollToBottom: () => { scroller.scrollTop = scroller.scrollHeight; },
        signature: () => { const live = collectChatGPTMessages(); const last = live[live.length - 1]; return `${scroller.scrollHeight}|${live.length}|${last ? last.text.length : 0}`; },
        onTick: () => onProgress({ passes: 0, messages: snapshots.size, phase: 'bottom' })
      });
      await readChatGPTViewportWithRetries(scroller, scan);
      // 每轮向上滚动约 72% 视口高度并抓取；到达顶部后再等待一会儿，看是否还会加载更早历史
      for (let pass = 0; pass < maxPasses; pass++) {
        const before = scroller.scrollTop;
        const step = Math.max(240, Math.floor((scroller.clientHeight || window.innerHeight || 800) * 0.72));
        scroller.scrollTop = Math.max(0, before - step);
        await waitForTimeline(300);
        await readChatGPTViewportWithRetries(scroller, scan);
        scanned++;
        const now = scroller.scrollTop;
        onProgress({ passes: scanned, messages: snapshots.size });
        if (now <= 0) {
          const oldHeight = scroller.scrollHeight;
          const oldCount = snapshots.size;
          await waitForTimeline(600);
          await readChatGPTViewportWithRetries(scroller, scan);
          if (scroller.scrollTop > 0 || scroller.scrollHeight > oldHeight + 20 || snapshots.size > oldCount) {
            stagnant = 0;
            topStable = 0;
            previousTop = scroller.scrollTop;
            continue;
          }
          // 顶部连续 3 次无新增内容才认为真正到达对话起点
          topStable++;
          if (topStable >= 3) { reachedTop = true; break; }
          continue;
        }
        if (now === before || now === previousTop) stagnant++;
        else stagnant = 0;
        // 滚动位置连续 3 次没变化则放弃（避免死循环）
        if (stagnant >= 3) break;
        previousTop = now;
      }
    } finally {
      // 恢复原滚动位置和滚动行为
      scroller.scrollTop = originalTop;
      scroller.style.scrollBehavior = originalBehavior;
    }

    const { messages, orderConflicts } = orderChatGPTMessages(snapshots, edges);
    return { messages, scanned, complete: reachedTop && scanned < maxPasses, orderConflicts, bottomSettled, repaired: scan.repaired };
  }

    // 页面读取和缓存检查使用当前平台的采集器。
    const collectMessages = platform === 'chatgpt' ? collectChatGPTMessages : collectDeepSeekOrClaudeMessages;
    return {
      collectMessages,
      roleOf: getChatGPTRole,
      findBody: findChatGPTMessageBody,
      findTimelineScroller: findChatGPTScroller,
      collectPlatformMessagesAcrossHistory: collectDeepSeekOrClaudeHistory,
      collectPlatformMessages: collectDeepSeekOrClaudeMessages,
      findPlatformScrollContainer: findDeepSeekOrClaudeScroller,
      collectMessagesAcrossHistory: collectChatGPTHistory,
    };
  }
  // 平台由 content.js 在识别站点后传入
  // Platform is supplied by content.js after host detection.
  globalThis.__MAIE_CREATE_COLLECTOR__ = createCollector;
})();

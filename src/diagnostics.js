// 设置中的独立诊断报告只记录布局和统计信息。
(() => {
  'use strict';

  function detectLayout(platform) {
    if (platform === 'chatgpt') {
      return document.querySelector('[data-app-action-timeline-scroll][role="region"]')
        ? 'chatgpt-new-app-shell' : 'chatgpt-legacy-or-mixed';
    }
    if (platform === 'deepseek') {
      return document.querySelector('[data-virtual-list-item-key]') ? 'deepseek-virtual-list' : 'deepseek-dom';
    }
    return document.querySelector('[data-testid="transcript-row"]') ? 'claude-transcript-rows' : 'claude-dom';
  }

  function buildReport({ platform, platformName, version, messages, classifyUserMessage, hasCache }) {
    const layout = detectLayout(platform);
    const images = globalThis.__MAIE_RESOURCES__.imageCounts(messages);
    const users = messages.filter(m => m.role === 'user');
    const assistants = messages.filter(m => m.role === 'assistant');
    const feedback = users.filter(m => classifyUserMessage(m) === 'feedback').length;
    return [
      'ThreadKeep Diagnostic Report',
      `Extension Version: ${version}`,
      `Platform: ${platformName}`,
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
      `Page Cache: ${hasCache ? 'PRESENT' : 'NONE'}`,
      platform === 'chatgpt' ? 'History Completeness: UNKNOWN (full scroll scan runs during read/export)' : 'History Completeness: CURRENT DOM ONLY (virtualized history may be incomplete)',
      'Privacy: report excludes message text, image URLs, cookies, tokens, and account identifiers.'
    ].join('\n');
  }

  globalThis.__TK_DIAGNOSTICS__ = { buildReport };
})();

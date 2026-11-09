'use strict';

const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
const ALLOWED_HOST = /(^|\.)(chatgpt\.com|openai\.com|oaiusercontent\.com)$/i;

const PLATFORM_PATTERNS = ['https://chatgpt.com/*','https://chat.openai.com/*','https://chat.deepseek.com/*','https://claude.ai/*'];

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: 'cgpt-export-show', title: '显示 AI 对话导出按钮', contexts: ['page'], documentUrlPatterns: PLATFORM_PATTERNS
    });
    chrome.contextMenus.create({
      id: 'cgpt-export-start', title: '导出当前 AI 对话到 Obsidian', contexts: ['page'], documentUrlPatterns: PLATFORM_PATTERNS
    });
  });
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (!tab?.id || !['cgpt-export-show', 'cgpt-export-start'].includes(info.menuItemId)) return;
  chrome.tabs.sendMessage(tab.id, {
    type: info.menuItemId === 'cgpt-export-start' ? 'CGPT_EXPORT_START' : 'CGPT_EXPORT_SHOW'
  });
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || message.type !== 'CGPT_EXPORT_FETCH_ATTACHMENT' || typeof message.url !== 'string') return;
  (async () => {
    try {
      const url = new URL(message.url);
      if (url.protocol !== 'https:' || !ALLOWED_HOST.test(url.hostname)) throw new Error('附件域名不在允许范围内');
      const response = await fetch(url.href, { credentials: 'include', redirect: 'follow' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const type = (response.headers.get('content-type') || 'application/octet-stream').split(';')[0].trim().toLowerCase();
      const buffer = await response.arrayBuffer();
      if (buffer.byteLength > 25 * 1024 * 1024) throw new Error('附件超过 25 MB，未打包');
      const bytes = new Uint8Array(buffer); let binary = ''; const chunk = 0x8000;
      for (let i=0;i<bytes.length;i+=chunk) binary += String.fromCharCode(...bytes.subarray(i,i+chunk));
      sendResponse({ ok:true, dataUrl:`data:${type};base64,${btoa(binary)}`, contentType:type, size:bytes.length });
    } catch (error) { sendResponse({ ok:false, error:String(error && error.message || error) }); }
  })();
  return true;
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (
    !message ||
    message.type !== 'CGPT_EXPORT_FETCH_IMAGE' ||
    typeof message.url !== 'string'
  ) {
    return;
  }

  (async () => {
    try {
      const url = new URL(message.url);

      if (
        url.protocol !== 'https:' ||
        !ALLOWED_HOST.test(url.hostname)
      ) {
        throw new Error('图片域名不在允许范围内');
      }

      const response = await fetch(url.href, {
        credentials: 'include',
        redirect: 'follow'
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }

      const type = (response.headers.get('content-type') || '')
        .split(';')[0]
        .trim()
        .toLowerCase();

      if (!type.startsWith('image/')) {
        throw new Error(`返回内容不是图片（${type || '未知类型'}）`);
      }

      const buffer = await response.arrayBuffer();

      if (buffer.byteLength > MAX_IMAGE_BYTES) {
        throw new Error('图片超过 15 MB，未打包');
      }

      const bytes = new Uint8Array(buffer);
      let binary = '';
      const chunk = 0x8000;

      for (let i = 0; i < bytes.length; i += chunk) {
        binary += String.fromCharCode(
          ...bytes.subarray(i, i + chunk)
        );
      }

      sendResponse({
        ok: true,
        dataUrl: `data:${type};base64,${btoa(binary)}`,
        contentType: type,
        size: bytes.length
      });
    } catch (error) {
      sendResponse({
        ok: false,
        error: String(error && error.message || error)
      });
    }
  })();

  return true;
});
'use strict';

// 【background.js】后台 Service Worker：注册右键菜单、转发菜单点击，并代替内容脚本跨域抓取图片/附件（可取消）。
//
// 单张图片大小上限：15 MB
const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
// 允许抓取的域名白名单（OpenAI 相关域名及其子域），防止被用来请求任意地址
const ALLOWED_HOST = /(^|\.)(chatgpt\.com|openai\.com|oaiusercontent\.com)$/i;

// 进行中的请求登记表：taskId -> 该任务下所有 AbortController，用于一键取消整个导出任务
const activeFetches = new Map();

// 登记一个请求控制器，返回“注销函数”；任务下最后一个请求结束后清理对应条目
function registerFetch(taskId, controller) {
  if (!taskId) return () => {};
  if (!activeFetches.has(taskId)) activeFetches.set(taskId, new Set());
  activeFetches.get(taskId).add(controller);
  return () => { const set = activeFetches.get(taskId); set?.delete(controller); if (set?.size === 0) activeFetches.delete(taskId); };
}

// 右键菜单生效的页面范围（4 个受支持站点）
const PLATFORM_PATTERNS = ['https://chatgpt.com/*','https://chat.openai.com/*','https://chat.deepseek.com/*','https://claude.ai/*'];

// 扩展安装/更新时重建右键菜单（先 removeAll 避免重复创建）
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      // 菜单项 1：显示导出按钮
      id: 'cgpt-export-show', title: 'ThreadKeep：打开面板', contexts: ['page'], documentUrlPatterns: PLATFORM_PATTERNS
    });
    chrome.contextMenus.create({
      // 菜单项 2：直接开始导出
      id: 'cgpt-export-start', title: 'ThreadKeep：导出当前对话', contexts: ['page'], documentUrlPatterns: PLATFORM_PATTERNS
    });
  });
});

// 菜单被点击：把对应消息转发给该标签页的内容脚本（content.js 监听）
chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (!tab?.id || !['cgpt-export-show', 'cgpt-export-start'].includes(info.menuItemId)) return;
  chrome.tabs.sendMessage(tab.id, {
    type: info.menuItemId === 'cgpt-export-start' ? 'CGPT_EXPORT_START' : 'CGPT_EXPORT_SHOW'
  });
});

// ThreadKeep 新增：点击浏览器工具栏里的扩展图标 = 打开面板（在不受支持的页面上发送会失败，忽略即可）
chrome.action.onClicked.addListener(tab => {
  if (!tab?.id) return;
  chrome.tabs.sendMessage(tab.id, { type: 'CGPT_EXPORT_SHOW' }, () => void chrome.runtime.lastError);
});

// 监听取消消息：中止该 taskId 下所有进行中的 fetch，并清除登记
chrome.runtime.onMessage.addListener(message => {
  if (message?.type !== 'CGPT_EXPORT_CANCEL_TASK' || !message.taskId) return;
  const controllers = activeFetches.get(message.taskId);
  if (controllers) for (const controller of controllers) controller.abort();
  activeFetches.delete(message.taskId);
});

// 监听“抓取附件”请求：由后台代为 fetch（可携带登录 cookie），返回 base64 data URL
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || message.type !== 'CGPT_EXPORT_FETCH_ATTACHMENT' || typeof message.url !== 'string') return;
  const controller = new AbortController();
  const unregister = registerFetch(message.taskId, controller);
  (async () => {
    try {
      // 只允许 https 且域名在白名单内
      const url = new URL(message.url);
      if (url.protocol !== 'https:' || !ALLOWED_HOST.test(url.hostname)) throw new Error('附件域名不在允许范围内');
      const response = await fetch(url.href, { credentials: 'include', redirect: 'follow', signal: controller.signal });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      // 取响应的 MIME 类型（去掉 charset 等参数）
      const type = (response.headers.get('content-type') || 'application/octet-stream').split(';')[0].trim().toLowerCase();
      const disposition = response.headers.get('content-disposition') || '';
      // 从 Content-Disposition 头解析文件名（兼容 filename*=UTF-8'' 与普通 filename=）
      const filenameMatch = disposition.match(/filename\*=UTF-8''([^;]+)|filename=\"?([^\";]+)\"?/i);
      let filename = '';
      try { filename = filenameMatch ? decodeURIComponent(filenameMatch[1] || filenameMatch[2]) : ''; } catch (_) { filename = filenameMatch?.[2] || ''; }
      const buffer = await response.arrayBuffer();
      // 附件大小上限 25 MB
      if (buffer.byteLength > 25 * 1024 * 1024) throw new Error('附件超过 25 MB，未打包');
      // 分块（32KB）转成二进制字符串再 btoa，避免一次性展开参数导致调用栈溢出
      const bytes = new Uint8Array(buffer); let binary = ''; const chunk = 0x8000;
      for (let i=0;i<bytes.length;i+=chunk) binary += String.fromCharCode(...bytes.subarray(i,i+chunk));
      // 成功：返回 data URL、类型、文件名、大小；失败分支在 catch 中返回 ok:false 与错误信息
      sendResponse({ ok:true, dataUrl:`data:${type};base64,${btoa(binary)}`, contentType:type, filename, size:bytes.length });
    } catch (error) { sendResponse({ ok:false, error:String(error && error.message || error) }); }
    finally { unregister(); }
  })();
  // 返回 true 表示将异步调用 sendResponse（保持消息通道开启）
  return true;
});

// 监听“抓取图片”请求：流程与附件类似，但额外要求返回内容必须是 image/*
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (
    !message ||
    message.type !== 'CGPT_EXPORT_FETCH_IMAGE' ||
    typeof message.url !== 'string'
  ) {
    return;
  }

  const controller = new AbortController();
  const unregister = registerFetch(message.taskId, controller);
  (async () => {
    try {
      // 只允许 https 且域名在白名单内
      const url = new URL(message.url);

      if (
        url.protocol !== 'https:' ||
        !ALLOWED_HOST.test(url.hostname)
      ) {
        throw new Error('图片域名不在允许范围内');
      }

      const response = await fetch(url.href, {
        credentials: 'include',
        redirect: 'follow',
        signal: controller.signal
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }

      // 取响应的 MIME 类型并校验是否为图片
      const type = (response.headers.get('content-type') || '')
        .split(';')[0]
        .trim()
        .toLowerCase();

      // 拒绝非图片内容（例如登录页 HTML）
      if (!type.startsWith('image/')) {
        throw new Error(`返回内容不是图片（${type || '未知类型'}）`);
      }

      const buffer = await response.arrayBuffer();

      // 超过图片大小上限则放弃打包
      if (buffer.byteLength > MAX_IMAGE_BYTES) {
        throw new Error('图片超过 15 MB，未打包');
      }

      const bytes = new Uint8Array(buffer);
      // 同上：分块转 base64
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
    } finally { unregister(); }
  })();

  // 异步响应，保持消息通道开启
  return true;
});
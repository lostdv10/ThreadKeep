// 【settings.js】导出设置模块：定义默认值、规范化（校验/清洗）用户设置，并通过 chrome.storage.local 读写。
// 对外暴露全局对象 globalThis.__MAIE_SETTINGS__，供 content.js 使用。
/* Persisted export settings and backward-compatible defaults. */
(() => {
  'use strict';
  // 默认设置（冻结，防止被意外修改）
  const DEFAULTS = Object.freeze({
    // mode：采集模式（目前固定为 auto）；includeAssets：是否导出图片和附件
    mode: 'auto', includeAssets: true,
    // historyMode：auto=自动滚动遍历历史，loaded=仅采集当前已加载消息
    // includeCitations：保留来源引用；includeMetadata：导出对话元信息头
    historyMode: 'auto', includeCitations: true, includeMetadata: true,
    // questionHeading：用户提问用红色一级标题；feedbackCallout：用户反馈使用 Callout
    questionHeading: true, feedbackCallout: true,
    // 图片 / 附件在 ZIP 内的目录名
    imageDirectory: 'images', attachmentDirectory: 'attachments'
  });
  // 规范化：以默认值为底，再逐项校验用户输入，保证即使存储数据缺失或被篡改也能得到合法设置
  const normalize = raw => ({ ...DEFAULTS, ...(raw || {}),
    // 采集模式强制为 auto（旧版本遗留的其他值会被覆盖）
    mode: 'auto',
    // 只有明确为 'loaded' 才采用，其余一律回退为 'auto'
    historyMode: raw?.historyMode === 'loaded' ? 'loaded' : 'auto',
    // 布尔开关：只有显式为 false 才关闭，未设置（undefined）视为开启，保持向后兼容
    includeAssets: raw?.includeAssets !== false,
    includeCitations: raw?.includeCitations !== false,
    includeMetadata: raw?.includeMetadata !== false,
    questionHeading: raw?.questionHeading !== false,
    feedbackCallout: raw?.feedbackCallout !== false,
    // 目录名清洗：替换 Windows 非法字符为 _，去掉首尾的点，截断到 40 字符，为空则回退默认值
    imageDirectory: String(raw?.imageDirectory || 'images').replace(/[\\/:*?"<>|]+/g, '_').replace(/^\.+|\.+$/g, '').slice(0,40) || 'images',
    // 附件目录名：清洗规则同图片目录
    attachmentDirectory: String(raw?.attachmentDirectory || 'attachments').replace(/[\\/:*?"<>|]+/g, '_').replace(/^\.+|\.+$/g, '').slice(0,40) || 'attachments'
  });
  // 对外接口：defaults 返回默认值副本；load 异步读取并回调；save 规范化后写入；normalize 供外部直接校验
  globalThis.__MAIE_SETTINGS__ = {
    defaults: () => ({ ...DEFAULTS }),
    // 读取失败（如无 storage 权限）时回退为默认设置，保证流程不中断
    load(callback) { try { chrome.storage?.local?.get(['cgptExportSettings'], result => callback(normalize(result?.cgptExportSettings))); } catch (_) { callback(normalize()); } },
    save(value) { try { chrome.storage?.local?.set({ cgptExportSettings: normalize(value) }); } catch (_) {} },
    normalize
  };
})();

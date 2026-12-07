/* ThreadKeep 设置模块 */
// 【settings.js】设置模块：定义全部设置项的默认值，规范化（校验/清洗）用户输入，
// 并通过 chrome.storage.local 读写。对外暴露 globalThis.__MAIE_SETTINGS__。
(() => {
  'use strict';

  // 存储键名
  const STORAGE_KEY = 'threadkeepSettings';

  // 可选主题（与界面“主题”标签中的 8 个主题一一对应）
  const THEMES = ['sakura', 'daylight', 'matcha', 'peach', 'lavender', 'ocean', 'sunset', 'mono'];

  // 默认设置（冻结，防止被意外修改）。类型决定了规范化时的校验方式：布尔值只接受布尔值。
  const DEFAULTS = Object.freeze({
    theme: 'sakura',              // 界面主题
    // —— 常规 ——
    showResult: true,             // 导出完成后显示结果卡片
    rememberOptions: true,        // 记住上次使用的选项（关闭后只保存主题，其余每次恢复默认）
    confirmBeforeExport: false,   // 开始导出前弹出确认提示
    showToasts: true,             // 显示轻量操作提示
    reuseLoaded: true,            // 复用已读取页面的加载状态，导出时跳过重复滚动
    // —— 导出 ——
    historyMode: 'auto',          // auto=完整历史（自动滚动遍历） / loaded=仅当前已加载
    outputFormat: 'auto',         // auto=无资源 md，有资源 zip / md=仅 md / zip=始终 zip
    checkIntegrity: true,         // 历史未确认完整（ChatGPT）时中止导出
    checkResources: true,         // 导出前统计并显示将处理的图片/附件数量
    keepTreePreview: true,        // 导出完成后可查看文件结构
    // —— 内容 ——
    includeUser: true,            // 用户消息
    includeAssistant: true,       // AI 回复
    includeImages: true,          // 图片（仅 ChatGPT）
    includeAttachments: false,    // 普通附件：3.2 起不再导出（只导出图片），该项保留仅为兼容旧设置
    includeCode: true,            // 代码块
    includeCitations: true,       // 来源引用
    includeMetadata: true,        // 对话元信息头
    distinguishFeedback: true,    // 区分用户“提问”与“反馈”
    // —— 格式 ——
    fileNameTemplate: '',         // 文件名模板，留空=对话标题；可用 {title} {date} {platform}
    assetDirectory: 'assets',     // 图片/附件在 ZIP 内的目录名
    latexSource: true,            // 保留 LaTeX 源码
    codeLanguage: true,           // 保留代码语言标记
    citationFootnotes: true,      // 引用使用脚注形式（关闭则为行内链接）
    demoteHeadings: true,         // 降级回复里的标题（统一放在「## 助手」之下，避免大纲混乱）
    questionHeading: true,        // 用户提问使用红色一级标题
    feedbackCallout: true         // 用户反馈使用 Callout
  });

  // 目录名清洗：替换 Windows 非法字符为 _，去掉首尾的点和斜杠，截断到 40 字符，为空则回退默认
  const cleanDirectory = (value, fallback) =>
    String(value ?? '').replace(/[\\/:*?"<>|]+/g, '_').trim().replace(/^[./\s]+|[./\s]+$/g, '').slice(0, 40) || fallback;

  // 规范化：以默认值为底，再逐项校验用户输入，保证存储数据缺失或被篡改时也能得到合法设置
  const normalize = raw => {
    const source = raw && typeof raw === 'object' ? raw : {};
    const result = { ...DEFAULTS };
    for (const key of Object.keys(DEFAULTS)) {
      // 布尔项：只接受真正的布尔值，其余回退默认
      if (typeof DEFAULTS[key] === 'boolean' && typeof source[key] === 'boolean') result[key] = source[key];
    }
    if (THEMES.includes(source.theme)) result.theme = source.theme;
    // 历史模式 / 导出格式：只接受白名单里的值
    result.historyMode = source.historyMode === 'loaded' ? 'loaded' : 'auto';
    result.outputFormat = ['auto', 'md', 'zip'].includes(source.outputFormat) ? source.outputFormat : 'auto';
    // 文件名模板：单行、截断到 80 字符（真正的非法字符在导出时由 cleanName 处理）
    result.fileNameTemplate = String(source.fileNameTemplate ?? '').replace(/[\r\n]+/g, ' ').slice(0, 80);
    result.assetDirectory = cleanDirectory(source.assetDirectory, DEFAULTS.assetDirectory);
    return result;
  };

  // 对外接口
  globalThis.__MAIE_SETTINGS__ = {
    THEMES,
    // 返回默认值副本
    defaults: () => ({ ...DEFAULTS }),
    // 规范化（供外部直接校验）
    normalize,
    // 异步读取并回调；读取失败（如无 storage 权限）时回退默认设置，保证流程不中断
    load(callback) {
      try {
        chrome.storage.local.get([STORAGE_KEY], result => callback(normalize(result?.[STORAGE_KEY])));
      } catch (_) {
        callback(normalize());
      }
    },
    // 规范化后写入；关闭“记住上次使用的选项”时只保存主题和该开关本身
    save(value) {
      const normalized = normalize(value);
      const toStore = normalized.rememberOptions
        ? normalized
        : normalize({ rememberOptions: false, theme: normalized.theme });
      try { chrome.storage.local.set({ [STORAGE_KEY]: toStore }); } catch (_) { /* 无存储权限时静默忽略 */ }
      return normalized;
    }
  };
})();

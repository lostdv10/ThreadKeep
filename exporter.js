// 【exporter.js】导出工具：文件名清洗、对话标题识别、无压缩（Store）ZIP 打包、文本文件下载。
// 通过 globalThis.__MAIE_CREATE_EXPORTER__ 暴露工厂函数，由 content.js 传入平台信息后调用。
/* File naming, ZIP Store archive creation and browser downloads. */
(() => {
  'use strict';
  // 工厂函数：platformInfo 提供回退标题，platform 决定标题选择器
  function createExporter(platformInfo, platform) {
  // CRC-32 校验（多项式 0xEDB88320），ZIP 文件格式要求每个文件记录校验值
  function crc32(bytes) {
    let c = -1;
    for (let i = 0; i < bytes.length; i++) {
      c ^= bytes[i];
      for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xEDB88320 : 0);
    }
    return (c ^ -1) >>> 0;
  }
  // 小端序整数写入辅助：返回 2 字节 / 4 字节数组
  const u16 = n => [n & 255, (n >>> 8) & 255];
  const u32 = n => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255];
  // 同步版 ZIP 打包（Store，不压缩）。files: [{name, data(string|Uint8Array)}]，返回 Blob
  function zipStore(files) {
    const enc = new TextEncoder(), local = [], central = [];
    let offset = 0;
    for (const file of files) {
      const name = enc.encode(file.name), data = file.data instanceof Uint8Array ? file.data : enc.encode(file.data);
      const crc = crc32(data), size = data.length;
      // 本地文件头 (0x04034b50)：版本 20、标志位 0x0800 表示文件名为 UTF-8、方法 0=不压缩，后接 CRC、大小、文件名
      const header = new Uint8Array([...u32(0x04034b50), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0), ...u32(crc), ...u32(size), ...u32(size), ...u16(name.length), ...u16(0), ...name]);
      local.push(header, data);
      // 中央目录条目 (0x02014b50)：与本地头对应，并记录该文件在包内的偏移 offset
      const ch = new Uint8Array([...u32(0x02014b50), ...u16(20), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0), ...u32(crc), ...u32(size), ...u32(size), ...u16(name.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(offset), ...name]);
      central.push(ch);
      offset += header.length + data.length;
    }
    const centralSize = central.reduce((n, x) => n + x.length, 0);
    // 中央目录结束记录 (0x06054b50)：文件总数、中央目录大小与起始偏移
    const end = new Uint8Array([...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(files.length), ...u16(files.length), ...u32(centralSize), ...u32(offset), ...u16(0)]);
    return new Blob([...local, ...central, end], { type: 'application/zip' });
  }


  // 异步版 ZIP 打包（实际导出使用）：按 1MB 分块计算 CRC，并在块间让出事件循环，
  // 使页面能响应“取消”点击；checkCancelled 被取消时抛错，onProgress 回报进度
  // Asynchronous ZIP builder: yield between chunks so the toolbar can process
  // a cancellation click even when a conversation contains large files.
  async function zipStoreAsync(files, checkCancelled = () => {}, onProgress = () => {}) {
    const enc = new TextEncoder(), local = [], central = [];
    let offset = 0;
    for (let fileIndex = 0; fileIndex < files.length; fileIndex++) {
      checkCancelled();
      const file = files[fileIndex];
      const name = enc.encode(file.name);
      const data = file.data instanceof Uint8Array ? file.data : enc.encode(file.data);
      let crc = -1;
      // 分块计算 CRC，每块之后检查取消并 setTimeout(0) 让出线程
      const chunkSize = 1024 * 1024;
      for (let start = 0; start < data.length; start += chunkSize) {
        const end = Math.min(data.length, start + chunkSize);
        for (let i = start; i < end; i++) {
          crc ^= data[i];
          for (let k = 0; k < 8; k++) crc = (crc >>> 1) ^ (crc & 1 ? 0xEDB88320 : 0);
        }
        checkCancelled();
        // 让出事件循环，避免长时间占用主线程导致页面卡死
        await new Promise(resolve => setTimeout(resolve, 0));
      }
      crc = (crc ^ -1) >>> 0;
      const size = data.length;
      // 本地文件头（结构同 zipStore）
      const header = new Uint8Array([...u32(0x04034b50), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0), ...u32(crc), ...u32(size), ...u32(size), ...u16(name.length), ...u16(0), ...name]);
      local.push(header, data);
      // 中央目录条目（结构同 zipStore）
      const ch = new Uint8Array([...u32(0x02014b50), ...u16(20), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0), ...u32(crc), ...u32(size), ...u32(size), ...u16(name.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(offset), ...name]);
      central.push(ch);
      offset += header.length + data.length;
      onProgress(fileIndex + 1, files.length);
    }
    checkCancelled();
    const centralSize = central.reduce((n, x) => n + x.length, 0);
    // 中央目录结束记录（结构同 zipStore）
    const end = new Uint8Array([...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(files.length), ...u16(files.length), ...u32(centralSize), ...u32(offset), ...u16(0)]);
    return new Blob([...local, ...central, end], { type: 'application/zip' });
  }

  // 清洗文件名：替换非法字符、去掉末尾的点和空格、合并空白、限制 90 字符；
  // 并避开 Windows 保留名（CON、PRN、NUL、COM1 等）
  const cleanName = s => {
    let name = (s || platformInfo.fallback).replace(/[\\/:*?"<>|]/g, '_').replace(/[\. ]+$/g, '').replace(/\s+/g, ' ').trim().slice(0, 90) || platformInfo.fallback;
    if (/^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(name)) name = '_' + name;
    return name;
  };


  // 按平台依次尝试多个来源获取对话标题（页面元素 / 侧栏选中项 / document.title），取第一个有效值
  function getConversationTitle() {
    let candidates = [];
    if (platform === 'chatgpt') candidates = [
      document.querySelector('[data-testid="conversation-title"]')?.innerText,
      document.title?.replace(/\s*[-|–]\s*ChatGPT.*$/i, '').replace(/\s*\|\s*ChatGPT.*$/i, ''),
      document.querySelector('header h1')?.innerText
    ];
    if (platform === 'deepseek') candidates = [
      document.querySelector('[data-testid="chat-title"], [class*="chat-title"], header h1')?.innerText,
      document.querySelector('aside [aria-current="page"], aside [data-active="true"]')?.innerText,
      document.title?.replace(/\s*[-|–]\s*DeepSeek.*$/i, '').replace(/\s*\|\s*DeepSeek.*$/i, '')
    ];
    if (platform === 'claude') candidates = [
      document.querySelector('[data-testid="page-header"]')?.innerText,
      document.querySelector('[data-testid="chat-header"]')?.innerText,
      document.querySelector('main h1')?.innerText,
      document.title?.replace(/\s*[-|–]\s*Claude.*$/i, '').replace(/\s*\|\s*Claude.*$/i, '')
    ];
    // 只取首行；排除仅为平台名的无效标题；长度需小于 180；全部失败则用平台回退标题
    for (const candidate of candidates) {
      const value = (candidate || '').split('\n')[0].trim();
      if (value && !/^(chatgpt|deepseek|claude)(?:\s|$)/i.test(value) && value.length < 180) return value;
    }
    return platformInfo.fallback;
  }



  // 把文本作为文件下载：创建临时 Blob URL 和 <a> 触发点击，15 秒后释放 URL
  function downloadTextFile(name, content) {
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob), a = document.createElement('a');
    a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 15000);
  }

    // 对外暴露的方法
    return { cleanName, getConversationTitle, downloadTextFile, crc32, zipStore, zipStoreAsync };
  }
  // 挂到全局，供 content.js 取用
  globalThis.__MAIE_CREATE_EXPORTER__ = createExporter;
})();

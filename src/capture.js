// 开启 HTML 采集时，使用扫描时已经克隆的正文，避免再次查询已卸载的虚拟节点。
globalThis.__TK_CAPTURE_SAMPLES__ = (messages, converted, platform) => {
  const samples = messages.map((message, index) => ({
    number: index + 1,
    role: message.role,
    html: message.body.outerHTML,
    outerHtml: message.outerHtml ?? message.container?.outerHTML,
    markdown: converted.mdParts[index]
  }));
  return { name: 'tests/local/samples.json', data: JSON.stringify({ platform, samples }) };
};

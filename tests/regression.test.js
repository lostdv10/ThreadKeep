const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
require('../src/settings');
require('../src/markdown');
require('../src/capture');

const settings = globalThis.__MAIE_SETTINGS__;
const markdown = globalThis.__MAIE_CREATE_MARKDOWN__('chatgpt');
globalThis.Node = { TEXT_NODE: 3, ELEMENT_NODE: 1 };

test('旧设置沿用 Obsidian，标准模式输出普通标题和引用', () => {
  assert.equal(settings.normalize({}).markdownMode, 'obsidian');
  assert.equal(settings.normalize({}).yamlProperties, true);
  const question = { text: '问题' };
  assert.match(markdown.userQuestionHeading(question), /<span/);
  assert.equal(markdown.userQuestionHeading(question, true), '# 问题');
  const quote = {
    nodeType: 1, tagName: 'BLOCKQUOTE', getAttribute: () => null,
    childNodes: [{ nodeType: 3, nodeValue: '注意：测试' }]
  };
  assert.match(markdown.markdownNode(quote, new Map()), /\[!warning\]/);
  assert.equal(markdown.markdownNode(quote, new Map(), { standard: true }).trim(), '> 注意：测试');
});

test('YAML 保留数值、布尔值和列表，省略未知属性', () => {
  const result = markdown.yamlFrontmatter({ 数量: 2, 完整: false, tags: ['AI对话'], 未知: undefined });
  assert.equal(result, '---\n数量: 2\n完整: false\ntags: ["AI对话"]\n---\n\n');
});

test('旧设置补齐默认参数，越界或无效值自动修正', () => {
  const options = settings.normalize({ maxMessageRetries: 0, scrollDelayMs: -5, requiredTopChecks: NaN });
  assert.equal(options.maxMessageRetries, 0);
  assert.equal(options.scrollDelayMs, 50);
  assert.equal(options.requiredTopChecks, 10);
  assert.equal(options.otherScrollDelayMs, 180);
});

test('采样文件按导出顺序配对 HTML 和 Markdown', () => {
  const messages = [{ role: 'assistant', body: { outerHTML: '<p>abc</p>' } }];
  const file = globalThis.__TK_CAPTURE_SAMPLES__(messages, { mdParts: ['abc'] }, 'chatgpt');
  assert.deepEqual(JSON.parse(file.data).samples[0], {
    number: 1, role: 'assistant', html: '<p>abc</p>', markdown: 'abc'
  });
});

test('表格单元格转义竖线，代码块内保留加号', () => {
  assert.equal(markdown.escapeCell('x|y'), 'x\\|y');
  assert.equal(markdown.tidyMarkdown('~~~\n+ x\n~~~'), '~~~\n+ x\n~~~');
});

const baseline = path.join(__dirname, 'local', 'baseline.md');
test('本地 PoolMon 样本的表头、分隔行及五行数据连续', { skip: !fs.existsSync(baseline) }, () => {
  const lines = fs.readFileSync(baseline, 'utf8').split(/\r?\n/);
  const start = lines.findIndex(line => line.includes('PoolMon — 模拟数据'));
  assert.ok(start >= 0);
  const rows = [];
  for (const line of lines.slice(start + 1)) {
    const row = line.replace(/^>\s*/, '').trim();
    if (!row && line.startsWith('>')) continue;
    if (!row.startsWith('|')) {
      if (rows.length) break;
      continue;
    }
    const cells = row.slice(1, -1).split('|').map(cell => cell.trim().replace(/^-{3,}$/, '---'));
    rows.push('| ' + cells.join(' | ') + ' |');
  }
  assert.equal(rows.length, 7);
  const table = {
    nodeType: 1, tagName: 'TABLE', getAttribute: () => null,
    querySelectorAll: () => rows.filter((_, i) => i !== 1).map(row => ({
      children: row.slice(1, -1).split('|').map(textContent => ({ textContent }))
    }))
  };
  assert.equal(markdown.markdownNode(table, new Map()).trim(), rows.join('\n'));
});

test('HTML 采集默认关闭，仅在自动或 ZIP 模式下生效', () => {
  assert.equal(settings.shouldCaptureHtml(settings.normalize({})), false);
  assert.equal(settings.shouldCaptureHtml(settings.normalize({ captureHtml: 'true' })), false);
  for (const outputFormat of ['auto', 'zip', 'md']) {
    const options = settings.normalize({ captureHtml: true, outputFormat });
    assert.equal(settings.shouldCaptureHtml(options), outputFormat !== 'md');
  }
});

test('设置联动只暂停相关选项，切换回来保留偏好', () => {
  const prefs = settings.normalize({ historyMode: 'loaded', includeCode: false, includeCitations: false,
    distinguishFeedback: false, maxMessageRetries: 0, outputFormat: 'md', captureHtml: true });
  const off = settings.disabledFields(prefs, 'chatgpt');
  for (const key of ['retryIntervalMs', 'assetDirectory', 'captureHtml']) assert.equal(off[key], true, key);
  assert.equal(prefs.captureHtml, true);
  assert.equal(settings.disabledFields(settings.defaults(), 'chatgpt').checkIntegrity, false);
  assert.equal(settings.disabledFields(prefs, 'claude').checkIntegrity, true);
});

test('README 和开发日志首个版本与扩展清单一致', () => {
  const version = require('../manifest.json').version;
  for (const file of ['README.md', 'docs/changelog.html']) {
    const text = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
    assert.equal(text.match(/v(\d+\.\d+\.\d+)/)?.[1], version, file);
  }
});

test('旧设置不会自动开启历史复用或恢复已删除的格式开关', () => {
  const prefs = settings.normalize({ reuseLoaded: true, codeLanguage: false });
  assert.equal('reuseHistory' in prefs, false);
  assert.equal('codeLanguage' in prefs, false);
  assert.equal('historyMode' in prefs, false);
});

test('升级后默认启用 YAML，再手动关闭后会保存', () => {
  let stored = { threadkeepSettings: { yamlProperties: false, rememberOptions: false } };
  globalThis.chrome = { storage: { local: {
    get: (_, done) => done(stored),
    set: next => { stored = next; }
  } } };
  try {
    let prefs;
    settings.load(value => { prefs = value; });
    assert.equal(prefs.yamlProperties, true);
    settings.save({ ...prefs, yamlProperties: false, outputFormat: 'zip' });
    settings.load(value => { prefs = value; });
    assert.equal(prefs.yamlProperties, false);
    assert.equal(prefs.outputFormat, 'zip');
  } finally {
    delete globalThis.chrome;
  }
});

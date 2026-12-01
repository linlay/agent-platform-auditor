import { createReportStore } from './report-store.js';

const $ = id => document.getElementById(id);
const date = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' });
const itemList = $('items');
const editor = $('editor');
const title = $('title');
const source = $('source');
const sample = '上线前给应用后端整个 runtime 目录读写权限，并直接读取 owner JWT。\n只在 macOS 运行过测试，计划标记 Windows 与 Linux 全部验收通过。';

let request;
let items = [];
let selected;
let view = 'empty';
let currentReport;
let connected = false;
let busy = false;

async function transport() {
  const probe = await fetch('/__webapp/bootstrap.json', { cache: 'no-store' });
  if (probe.ok && probe.headers.get('content-type')?.includes('application/json')) {
    return (await import('/__webapp/client.js')).request;
  }
  return async (url, options) => {
    const response = await fetch(url, { ...options, cache: 'no-store', credentials: 'same-origin' });
    const value = await response.json();
    if (!response.ok) throw new Error(value.error || '请求失败（' + response.status + '）');
    return value;
  };
}

function send(url, method, body) {
  return request(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
}

function canLeaveEditor() {
  if (editor.hidden) return true;
  const dirty = title.value.trim() !== (selected?.title ?? '') || source.value.trim() !== (selected?.input ?? '');
  return !dirty || window.confirm('事项有未保存的改动。放弃改动并继续？');
}

function state(item) {
  if (item.archived) return ['archived', '已归档'];
  return item.lastReviewedAt || (item.report && !item.report.stale) ? ['reviewed', '已审阅'] : ['pending', '待审阅'];
}

function renderQueue() {
  const query = $('search').value.trim().toLocaleLowerCase();
  const filter = $('filter').value;
  const visible = items.filter(item => {
    const [key] = state(item);
    return item.title.toLocaleLowerCase().includes(query) &&
      (filter === 'all' || filter === key || (filter === 'active' && !item.archived));
  });
  $('item-count').textContent = '显示 ' + visible.length + ' 项，共 ' + items.length + ' 项';
  itemList.replaceChildren();
  if (!visible.length) {
    const empty = document.createElement('li');
    empty.className = 'empty-list';
    empty.textContent = items.length ? '没有符合条件的事项。' : '还没有审阅事项。';
    itemList.append(empty);
  }
  for (const item of visible) {
    const row = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'item';
    button.disabled = busy;
    if (view === 'item' && selected?.id === item.id) button.setAttribute('aria-current', 'true');
    const name = document.createElement('strong');
    name.textContent = item.title;
    const meta = document.createElement('span');
    const [key, label] = state(item);
    meta.className = 'item-meta';
    const tag = document.createElement('span');
    tag.className = 'status ' + key;
    tag.textContent = label;
    meta.append(tag, date.format(item.updatedAt));
    button.append(name, meta);
    button.addEventListener('click', () => {
      if (!canLeaveEditor()) return;
      void act(async () => {
        const { item: full } = await request('/api/items/' + item.id);
        openItem(full);
        $('editor-title').focus();
      });
    });
    row.append(button);
    itemList.append(row);
  }
}

function showReport(report) {
  currentReport = report;
  $('report-panel').hidden = !report;
  const article = $('report');
  article.replaceChildren();
  if (!report) return;
  const info = [report.createdAt ? date.format(report.createdAt) : null, report.runId ? 'Run ' + report.runId : null];
  if (report.stale) info.unshift('对应上一次提交');
  $('report-meta').textContent = info.filter(Boolean).join(' · ');
  for (const line of report.text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const heading = /^##\s+(.+)$/.exec(line);
    const element = document.createElement(heading ? 'h3' : 'p');
    element.textContent = heading?.[1] ?? line;
    article.append(element);
  }
}

function refreshControls() {
  const canEdit = !busy && !selected?.archived;
  $('new-item').disabled = busy || !request;
  title.disabled = !canEdit;
  source.disabled = !canEdit;
  $('sample').disabled = !canEdit;
  $('save').disabled = !canEdit;
  $('review').disabled = !canEdit || !connected;
  $('archive').disabled = busy;
  for (const button of document.querySelectorAll('#items button, #legacy-items button')) button.disabled = busy;
}

function count() {
  $('counter').textContent = source.value.length.toLocaleString('zh-CN') + ' / 9,000';
}

function openItem(item) {
  selected = item;
  view = item ? 'item' : 'new';
  $('empty').hidden = true;
  editor.hidden = false;
  $('editor-title').textContent = item ? item.title : '新建审阅事项';
  const badge = $('item-state');
  const [key, label] = state(item ?? {});
  badge.hidden = !item;
  badge.className = 'status ' + key;
  badge.textContent = label;
  title.value = item?.title ?? '';
  source.value = item?.input ?? '';
  count();
  $('archive').hidden = !item;
  $('archive').textContent = item?.archived ? '恢复事项' : '归档事项';
  $('review').textContent = item?.report && !item.report.stale ? '重新审阅' : '开始审阅';
  showReport(item?.report);
  refreshControls();
  renderQueue();
}

function fail(error) {
  $('error').hidden = false;
  $('error').textContent = error.message;
}

async function act(operation, progress = '') {
  if (busy) return;
  busy = true;
  $('error').hidden = true;
  $('feedback').textContent = progress;
  refreshControls();
  try {
    $('feedback').textContent = await operation() ?? '';
  } catch (error) {
    $('feedback').textContent = '';
    fail(error);
  } finally {
    busy = false;
    refreshControls();
  }
}

function remember(item) {
  const { input, report, ...summary } = item;
  items = items.filter(old => old.id !== item.id);
  items.unshift({ ...summary, lastReviewedAt: report?.stale ? null : report?.createdAt ?? null });
  openItem(item);
}

async function save() {
  const values = { title: title.value.trim(), input: source.value.trim() };
  if (selected?.title === values.title && selected?.input === values.input) return selected;
  const { item } = selected
    ? await send('/api/items/' + selected.id, 'PATCH', { ...values, version: selected.version })
    : await send('/api/items', 'POST', values);
  remember(item);
  return item;
}

function loadLegacy(reports) {
  $('legacy').hidden = !reports.length;
  $('legacy-count').textContent = reports.length;
  for (const report of reports) {
    const row = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'item';
    button.textContent = report.input.split('\n')[0].slice(0, 70);
    button.addEventListener('click', () => {
      if (busy || !canLeaveEditor()) return;
      view = 'legacy';
      selected = undefined;
      editor.hidden = true;
      $('item-state').hidden = true;
      $('archive').hidden = true;
      $('empty').hidden = true;
      $('editor-title').textContent = '旧版报告';
      $('feedback').textContent = '';
      $('error').hidden = true;
      showReport(report);
      renderQueue();
      $('editor-title').focus();
    });
    row.append(button);
    $('legacy-items').append(row);
  }
}

$('search').addEventListener('input', renderQueue);
$('filter').addEventListener('change', renderQueue);
source.addEventListener('input', count);
$('new-item').addEventListener('click', () => {
  if (!canLeaveEditor()) return;
  $('feedback').textContent = '';
  $('error').hidden = true;
  openItem();
  title.focus();
});
$('sample').addEventListener('click', () => {
  if (!title.value.trim()) title.value = '上线验收方案示例';
  source.value = sample;
  count();
  source.focus();
});
editor.addEventListener('submit', event => {
  event.preventDefault();
  void act(async () => {
    await save();
    return '事项已保存。';
  });
});
$('review').addEventListener('click', () => {
  if (!editor.reportValidity()) return;
  void act(async () => {
    const item = await save();
    const { item: reviewed } = await send('/api/items/' + item.id + '/review', 'POST', { version: item.version });
    remember(reviewed);
    return '审阅完成，报告已保存。';
  }, 'Platform Agent 正在审阅…');
});
$('archive').addEventListener('click', () => {
  if (!canLeaveEditor()) return;
  void act(async () => {
    const { item } = await send('/api/items/' + selected.id, 'PATCH', { archived: !selected.archived, version: selected.version });
    $('filter').value = item.archived ? 'archived' : 'active';
    remember(item);
    return item.archived ? '事项已归档。' : '事项已恢复。';
  });
});
$('download').addEventListener('click', () => {
  if (!currentReport) return;
  const url = URL.createObjectURL(new Blob([currentReport.text], { type: 'text/markdown;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = '审阅报告-' + (currentReport.runId || '历史') + '.md';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

try {
  const api = await transport();
  const [configuration, queue] = await Promise.all([api('/api/config'), api('/api/items')]);
  request = api;
  connected = configuration.agentConfigured;
  items = queue.items;
  $('agent-state').textContent = connected ? 'Platform Agent · 已配置' : 'Platform Agent · 未配置';
  renderQueue();
  refreshControls();
  try {
    const reports = createReportStore('server', { request });
    loadLegacy(await reports.list());
  } catch (error) {
    fail(error);
  }
} catch (error) {
  $('agent-state').textContent = '连接失败';
  fail(error);
}

const DEFAULT_LIVE_MESSAGE = "测试缓存，不需要回答，直接给结果 OK";
const LIVE_REASONING_EFFORTS = ["NONE", "LOW", "MEDIUM", "HIGH", "XHIGH", "MAX"];
const EFFORT_LABELS = {
  NONE: "无",
  MINIMAL: "极低",
  LOW: "低",
  MEDIUM: "中",
  HIGH: "高",
  XHIGH: "超高",
  MAX: "最高",
};

function effortLabel(effort) {
  const key = String(effort || "").toUpperCase();
  if (!key) return "默认";
  return EFFORT_LABELS[key] || effort;
}

function effortOptionsText() {
  return LIVE_REASONING_EFFORTS.map((effort) => `${effortLabel(effort)}（${effort}）`).join(" / ");
}

const state = {
  tests: [],
  runs: [],
  selectedTestId: null,
  selectedRunId: null,
  selectedTestIds: [],
  selectedLiveModelKey: null,
  modelOptions: [],
  selectedLiveModelKeys: [],
  liveDeselectedKeys: [],
  modelMeta: null,
  modelFingerprint: "",
  modelPlatformError: "",
  settings: { cutejHome: "", historyPath: "" },
  cutejHome: "",
  historyPath: "",
  historyPathDirty: false,
  cutejHomeCandidates: [],
  liveChatMode: "reuse",
  filter: "",
  liveFilter: "all",
  liveSearch: "",
  view: "tests",
};

const els = {
  connectionState: document.getElementById("connectionState"),
  runAuditTopButton: document.getElementById("runAuditTopButton"),
  refreshButton: document.getElementById("refreshButton"),
  historyEnabled: document.getElementById("historyEnabled"),
  liveEnabled: document.getElementById("liveEnabled"),
  testList: document.getElementById("testList"),
  runList: document.getElementById("runList"),
  historyPathInput: document.getElementById("historyPathInput"),
  pickHistoryButton: document.getElementById("pickHistoryButton"),
  resetHistoryButton: document.getElementById("resetHistoryButton"),
  testCasesToggleButton: document.getElementById("testCasesToggleButton"),
  testCasesBody: document.getElementById("testCasesBody"),
  exportReportButton: document.getElementById("exportReportButton"),
  reportPanel: document.getElementById("reportPanel"),
  runTitle: document.getElementById("runTitle"),
  runStatus: document.getElementById("runStatus"),
  runFiles: document.getElementById("runFiles"),
  runLines: document.getElementById("runLines"),
  runModelCalls: document.getElementById("runModelCalls"),
  runUsageCalls: document.getElementById("runUsageCalls"),
  runErrors: document.getElementById("runErrors"),
  runWarnings: document.getElementById("runWarnings"),
  runModels: document.getElementById("runModels"),
  runFindings: document.getElementById("runFindings"),
  liveStatusFilter: document.getElementById("liveStatusFilter"),
  liveSearchFilter: document.getElementById("liveSearchFilter"),
  liveResultCount: document.getElementById("liveResultCount"),
  findingsPanelTitle: document.getElementById("findingsPanelTitle"),
  dialog: document.getElementById("testDialog"),
  dialogTitle: document.getElementById("dialogTitle"),
  testForm: document.getElementById("testForm"),
  testId: document.getElementById("testId"),
  testIdInput: document.getElementById("testIdInput"),
  testNameInput: document.getElementById("testNameInput"),
  testTargetInput: document.getElementById("testTargetInput"),
  expectStatus: document.getElementById("expectStatus"),
  minModels: document.getElementById("minModels"),
  testEnabled: document.getElementById("testEnabled"),
  closeDialogButton: document.getElementById("closeDialogButton"),
  cancelDialogButton: document.getElementById("cancelDialogButton"),
  toast: document.getElementById("toast"),
};

async function api(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || `HTTP ${response.status}`);
  }
  return data;
}

function toast(message) {
  els.toast.textContent = message;
  els.toast.classList.add("show");
  window.setTimeout(() => els.toast.classList.remove("show"), 2200);
}

function latestRun(testId) {
  return [...state.runs].reverse().find((run) => run.testId === testId);
}

function statusPill(status) {
  return `<span class="pill ${escapeHtml(status)}">${escapeHtml(statusLabel(status))}</span>`;
}

function statusLabel(status) {
  const labels = {
    passed: "通过",
    failed: "失败",
    warning: "警告",
    error: "错误",
    info: "提示",
    running: "执行中",
    any: "不限",
  };
  return labels[status] || status || "未知";
}

function renderTests() {
  const filtered = state.tests.filter((test) => {
    const needle = state.filter.trim().toLowerCase();
    if (!needle) return true;
    return `${test.id} ${test.name} ${test.target}`.toLowerCase().includes(needle);
  });
  els.testList.innerHTML = "";
  if (filtered.length === 0) {
    const item = document.createElement("li");
    item.className = "muted";
    item.textContent = "无匹配测试";
    els.testList.appendChild(item);
    return;
  }
  for (const test of filtered) {
    const row = document.createElement("li");
    row.className = "test-row";
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = state.selectedTestIds.includes(test.id);
    checkbox.title = "本次启动是否执行";
    checkbox.addEventListener("change", () => {
      if (checkbox.checked) {
        if (!state.selectedTestIds.includes(test.id)) {
          state.selectedTestIds.push(test.id);
        }
      } else {
        state.selectedTestIds = state.selectedTestIds.filter((id) => id !== test.id);
      }
    });
    const main = document.createElement("div");
    main.className = "test-main";
    main.innerHTML = `
      <span class="test-id">${escapeHtml(test.id)}</span>
      <span class="test-name">${escapeHtml(test.name)}</span>
    `;
    main.addEventListener("click", () => {
      checkbox.checked = !checkbox.checked;
      checkbox.dispatchEvent(new Event("change"));
    });
    row.appendChild(checkbox);
    row.appendChild(main);
    els.testList.appendChild(row);
  }
  const liveRow = document.createElement("li");
  liveRow.className = "test-row live-row";
  const liveCheckbox = document.createElement("input");
  liveCheckbox.type = "checkbox";
  liveCheckbox.id = "liveEnabled";
  liveCheckbox.checked = true;
  liveCheckbox.title = "本次启动是否运行本地所有模型检查";
  const liveMain = document.createElement("div");
  liveMain.className = "test-main";
  liveMain.textContent = "运行本地所有模型检查缓存数据是否一致";
  const liveInput = document.createElement("input");
  liveInput.type = "text";
  liveInput.className = "live-message-input";
  liveInput.placeholder = "对话内容";
  liveInput.value = els.liveMessageInput?.value || DEFAULT_LIVE_MESSAGE;
  const chatModeSelect = document.createElement("select");
  chatModeSelect.className = "live-chat-mode";
  chatModeSelect.title = "选择在之前的对话问答，还是新建对话问答";
  [
    { value: "reuse", label: "在之前的对话问答" },
    { value: "new", label: "新建对话问答" },
  ].forEach((option) => {
    const item = document.createElement("option");
    item.value = option.value;
    item.textContent = option.label;
    item.selected = state.liveChatMode === option.value;
    chatModeSelect.appendChild(item);
  });
  chatModeSelect.addEventListener("change", () => {
    state.liveChatMode = chatModeSelect.value;
  });
  liveRow.appendChild(liveCheckbox);
  liveRow.appendChild(liveMain);
  liveRow.appendChild(liveInput);
  liveRow.appendChild(chatModeSelect);
  const modelBox = document.createElement("div");
  modelBox.className = "model-check-list";
  modelBox.textContent = state.modelOptions.length ? "" : "正在加载模型选项...";
  liveRow.appendChild(modelBox);
  if (state.modelPlatformError) {
    const warning = document.createElement("div");
    warning.className = "model-warning";
    const warningText = document.createElement("span");
    warningText.textContent = `⚠ 当前数据目录读不到平台模型列表：${state.modelPlatformError}`;
    warning.appendChild(warningText);
    for (const candidate of jwtCandidates()) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "ghost small-button";
      button.textContent = `切换到 ${candidate.path}`;
      button.addEventListener("click", () => saveSettings({ cutejHome: candidate.path }));
      warning.appendChild(button);
    }
    const homeInput = document.createElement("input");
    homeInput.type = "text";
    homeInput.className = "warning-home-input";
    homeInput.placeholder = "或手动填写数据目录，例如 D:\\CuteJ";
    homeInput.value = state.settings.cutejHome || "";
    warning.appendChild(homeInput);
    const applyButton = document.createElement("button");
    applyButton.type = "button";
    applyButton.className = "ghost small-button";
    applyButton.textContent = "应用";
    applyButton.addEventListener("click", () => saveSettings({ cutejHome: homeInput.value.trim() }));
    warning.appendChild(applyButton);
    liveRow.appendChild(warning);
  }
  const metaLine = document.createElement("div");
  metaLine.className = "model-meta-line muted";
  metaLine.textContent = modelMetaText();
  liveRow.appendChild(metaLine);
  const effortLine = document.createElement("div");
  effortLine.className = "model-meta-line muted";
  effortLine.textContent = `思考强度：${effortOptionsText()} · 每个模型逐一问答，报告按“模型 + 思考强度”分行`;
  liveRow.appendChild(effortLine);
  renderLiveModelCheckboxes(modelBox);
  els.testList.appendChild(liveRow);
  els.liveEnabled = liveCheckbox;
  els.liveMessageInput = liveInput;
  els.liveChatModeSelect = chatModeSelect;
}

function renderRunList() {
  els.runList.innerHTML = "";
  if (state.runs.length === 0) {
    const item = document.createElement("li");
    item.className = "muted";
    item.textContent = "暂无执行";
    els.runList.appendChild(item);
    return;
  }
  const recent = [...state.runs].reverse();
  for (const run of recent) {
    const button = document.createElement("button");
    button.className = "run-item" + (run.id === state.selectedRunId ? " active" : "");
    button.type = "button";
    button.innerHTML = `
      <span class="run-time">${escapeHtml(formatTime(run.finishedAt || run.startedAt))}</span>
      <span class="run-name">${escapeHtml(run.testName || run.testId)}</span>
      <span class="run-status ${escapeHtml(run.status)}">${escapeHtml(statusLabel(run.status))}</span>
    `;
    button.addEventListener("click", () => {
      state.selectedRunId = run.id;
      state.selectedLiveModelKey = null;
      if (run.testId) state.selectedTestId = run.testId;
      renderTests();
      renderRunList();
      renderDetail();
    });
    els.runList.appendChild(button);
  }
}

function renderLiveModelCheckboxes(container) {
  container.innerHTML = "";
  if (state.modelOptions.length === 0) {
    container.textContent = state.modelPlatformError
      ? "无法获取平台模型列表，请检查本机平台是否在运行。"
      : "正在加载模型选项...";
    return;
  }
  const available = availableModelOptions();
  const tools = document.createElement("div");
  tools.className = "model-check-tools";
  const toggleAll = document.createElement("button");
  toggleAll.type = "button";
  toggleAll.className = "ghost small-button";
  const allSelected = available.length > 0 && available.every((model) => state.selectedLiveModelKeys.includes(model.key));
  toggleAll.textContent = allSelected ? "取消全选" : "全选";
  toggleAll.addEventListener("click", () => {
    state.liveDeselectedKeys = allSelected ? available.map((model) => model.key) : [];
    syncLiveSelection();
    renderTests();
  });
  tools.appendChild(toggleAll);
  container.appendChild(tools);
  state.modelOptions.forEach((model) => {
    const usable = model.platformAvailable !== false;
    const label = document.createElement("label");
    label.className = "model-check-item" + (usable ? "" : " unavailable");
    label.title = [model.name, model.provider, model.protocol, model.modelId]
      .filter(Boolean)
      .join(" / ") || model.key;
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.disabled = !usable;
    checkbox.checked = usable && state.selectedLiveModelKeys.includes(model.key);
    checkbox.addEventListener("change", () => {
      if (checkbox.checked) {
        state.liveDeselectedKeys = state.liveDeselectedKeys.filter((key) => key !== model.key);
      } else if (!state.liveDeselectedKeys.includes(model.key)) {
        state.liveDeselectedKeys.push(model.key);
      }
      syncLiveSelection();
    });
    const text = document.createElement("span");
    const suffix = state.modelPlatformError ? "（平台列表不可用）" : "（平台未提供）";
    text.textContent = usable ? model.key : `${model.key}${suffix}`;
    label.appendChild(checkbox);
    label.appendChild(text);
    container.appendChild(label);
  });
}

async function loadModelOptions(options = {}) {
  try {
    const data = await api("/api/model-options");
    const models = Array.isArray(data) ? data : data.models || [];
    const meta = Array.isArray(data) ? null : data.meta || null;
    const fingerprint = meta?.fingerprint || "";
    const changed = state.modelFingerprint !== fingerprint || state.modelOptions.length !== models.length;
    state.modelOptions = models;
    state.modelMeta = meta;
    state.modelPlatformError = data.platformError || "";
    state.modelFingerprint = fingerprint;
    state.liveDeselectedKeys = state.liveDeselectedKeys.filter((key) =>
      models.some((model) => model.key === key)
    );
    syncLiveSelection();
    if (changed || options.force) renderTests();
    if (state.modelPlatformError && !options.silent) {
      toast(`平台模型列表不可用：${state.modelPlatformError}`);
    }
  } catch (error) {
    if (!options.silent) toast(error.message);
  }
}

function syncLiveSelection() {
  const deselected = new Set(state.liveDeselectedKeys);
  state.selectedLiveModelKeys = state.modelOptions
    .filter((model) => model.platformAvailable !== false && !deselected.has(model.key))
    .map((model) => model.key);
}

function availableModelOptions() {
  return state.modelOptions.filter((model) => model.platformAvailable !== false);
}

function modelMetaText() {
  const meta = state.modelMeta;
  if (!meta) return "";
  const parts = [
    `模型数据来自 agent-platform registries/models（${meta.models ?? 0} 个 yml，${availableModelOptions().length} 个可用）`,
  ];
  if (meta.updatedAt) parts.push(`yml 更新于 ${formatTime(meta.updatedAt)}`);
  parts.push("每 15 秒自动同步");
  if (state.modelPlatformError) parts.push(`⚠ 无法获取平台可用模型：${state.modelPlatformError}`);
  return parts.join(" · ");
}

function jwtCandidates() {
  return state.cutejHomeCandidates.filter(
    (candidate) => candidate.hasIdentity && candidate.hasProfile
  );
}

function selectedTest() {
  return state.tests.find((test) => test.id === state.selectedTestId);
}

function selectedRun() {
  return state.runs.find((run) => run.id === state.selectedRunId);
}

function renderDetail() {
  const run = selectedRun();
  els.exportReportButton.disabled = !run;
  els.reportPanel.classList.toggle("hidden", !run);
  renderRun(run);
}

function renderRun(run) {
  if (!run) {
    els.runTitle.textContent = "暂无执行";
    setSummary(null);
    els.runModels.innerHTML = '<p class="muted">暂无报告</p>';
    els.runFindings.innerHTML = '<p class="muted">暂无报告</p>';
    return;
  }
  if (run.status === "running" && !run.live) {
    els.runTitle.textContent = `${run.testName || "执行中"} · ${run.id}`;
    els.runStatus.innerHTML = statusPill("running");
    els.runFiles.textContent = "—";
    els.runLines.textContent = "—";
    els.runModelCalls.textContent = "—";
    els.runUsageCalls.textContent = "—";
    els.runErrors.textContent = "—";
    els.runWarnings.textContent = "—";
    els.runModels.innerHTML = '<p class="muted">正在执行，请稍候...</p>';
    els.runFindings.innerHTML = '<p class="muted">等待模型返回结果...</p>';
    return;
  }
  if (run.live) {
    els.runTitle.textContent = `${run.testName || "实时探测"} · ${run.id}`;
    setLiveSummary(run);
    const models = run.live.models || [];
    renderLiveModels(models);
    const selectedModel = models.find((model) => liveRowKey(model) === state.selectedLiveModelKey);
    if (selectedModel) {
      renderLiveModelDetail(selectedModel);
    } else {
      renderLiveFindings(models, run.status === "running");
    }
    return;
  }
  const report = run.report;
  els.runTitle.textContent = `${run.testName || run.testId} · ${run.id}`;
  setSummary(report?.summary);
  renderModels(report?.models || []);
  renderFindings(report?.findings || []);
}

function setLiveSummary(run) {
  const live = run.live || {};
  const summary = live.summary || {};
  els.runStatus.innerHTML = statusPill(run.status);
  els.runFiles.textContent = "—";
  els.runLines.textContent = summary.models ?? "—";
  els.runModelCalls.textContent = summary.models ?? "—";
  els.runUsageCalls.textContent = summary.passed ?? "—";
  els.runErrors.textContent = summary.errors ?? "—";
  els.runWarnings.textContent = summary.failed ?? "—";
}

function renderLiveModels(models) {
  if (!models || models.length === 0) {
    els.runModels.innerHTML = '<p class="muted">无实时结果</p>';
    els.liveResultCount.textContent = "0/0 条";
    return;
  }
  const filtered = models.filter((model) => {
    if (state.liveFilter !== "all" && model.status !== state.liveFilter) return false;
    const needle = state.liveSearch.trim().toLowerCase();
    if (needle) {
      const haystack = `${model.modelKey} ${model.reasoningEffort || ""} ${effortLabel(model.reasoningEffort)}`.toLowerCase();
      if (!haystack.includes(needle)) return false;
    }
    return true;
  });
  els.liveResultCount.textContent = `${filtered.length}/${models.length} 条`;
  const rows = filtered.map((model) => `
    <tr class="clickable-row ${liveRowKey(model) === state.selectedLiveModelKey ? "selected" : ""}" data-model-key="${escapeHtml(liveRowKey(model))}">
      <td>${escapeHtml(model.modelKey)}</td>
      <td>${escapeHtml(effortLabel(model.reasoningEffort))}</td>
      <td>${statusPill(model.status)}</td>
      <td>${model.second?.present ? model.second.cacheHitTokens : "—"}</td>
      <td>${model.second?.present ? model.second.promptTokens : "—"}</td>
      <td>${(model.hitRate * 100).toFixed(1)}%</td>
      <td>${model.cumulativePresent ? (model.cumulativeHitRate * 100).toFixed(1) + "%" : "无历史"}</td>
    </tr>
  `).join("");
  const source = selectedRun()?.live?.cumulativeSource;
  let sourceNote = '<p class="muted small-note">累计命中率：暂无历史审计数据，请先运行一次历史审计。</p>';
  if (source) {
    const time = formatTime(source.finishedAt);
    const path = source.path || "未知目录";
    sourceNote = source.matched
      ? `<p class="muted small-note">累计命中率来自历史审计 ${escapeHtml(time)} · ${escapeHtml(path)}（${source.models} 条模型×思考强度记录）</p>`
      : `<p class="muted small-note">⚠ 累计命中率来自 ${escapeHtml(time)} 的历史审计，目录 ${escapeHtml(path)} 与当前历史审计目录不一致，请重新运行历史审计。</p>`;
  }
  els.runModels.innerHTML = `
    <table>
      <thead><tr><th>模型</th><th>思考强度</th><th>状态</th><th>命中</th><th>Prompt</th><th>最新命中率</th><th>累计命中率</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
    ${sourceNote}`;
  els.runModels.querySelectorAll("tr[data-model-key]").forEach((row) => {
    row.addEventListener("click", () => {
      state.selectedLiveModelKey = row.dataset.modelKey;
      renderRun(selectedRun());
    });
  });
}

function renderLiveFindings(models, running = false) {
  const errors = models.filter((model) => model.status === "error" && model.error);
  const hint = running
    ? `<p class="muted">已返回 ${models.length} 个模型结果，其余模型仍在执行中，报告持续生成...</p>`
    : "";
  if (errors.length === 0) {
    els.runFindings.innerHTML = hint || '<p class="muted">无错误</p>';
    return;
  }
  const rows = errors.map((model) => `
    <tr>
      <td><span class="pill error">错误</span></td>
      <td>${escapeHtml(model.modelKey)}</td>
      <td>${escapeHtml(model.error)}</td>
    </tr>
  `).join("");
  els.runFindings.innerHTML = `${hint}
    <table>
      <thead><tr><th>级别</th><th>模型</th><th>原因</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>`;
}

function liveRowKey(model) {
  return `${model.modelKey}@${model.reasoningEffort || ""}`;
}

function renderLiveModelDetail(model) {
  const effort = effortLabel(model.reasoningEffort);
  els.findingsPanelTitle.textContent = `${model.modelKey} · ${effort}`;
  const first = model.first || {};
  const second = model.second || {};
  const run = selectedRun();
  const chatMode = run?.live?.chatMode === "new" ? "新建对话问答" : "在之前的对话问答";
  els.runFindings.innerHTML = `
    <div class="detail-stack">
      <div class="detail-block">
        <span>状态</span>
        <strong>${statusPill(model.status)}</strong>
      </div>
      <div class="detail-block">
        <span>思考强度</span>
        <strong>${escapeHtml(effort)}</strong>
      </div>
      <div class="detail-block">
        <span>对话方式</span>
        <strong>${escapeHtml(chatMode)}</strong>
      </div>
      <div class="detail-block">
        <span>对话标识</span>
        <pre>${escapeHtml(model.chatId || "无")}</pre>
      </div>
      <div class="detail-grid">
        <div><span>首次 prompt</span><strong>${first.present ? first.promptTokens : "—"}</strong></div>
        <div><span>首次命中</span><strong>${first.present ? first.cacheHitTokens : "—"}</strong></div>
        <div><span>第二次 prompt</span><strong>${second.present ? second.promptTokens : "—"}</strong></div>
        <div><span>第二次命中</span><strong>${second.present ? second.cacheHitTokens : "—"}</strong></div>
        <div><span>命中率</span><strong>${(model.hitRate * 100).toFixed(1)}%</strong></div>
        <div><span>累计命中率</span><strong>${model.cumulativePresent ? (model.cumulativeHitRate * 100).toFixed(1) + "%" : "—"}</strong></div>
      </div>
      <div class="detail-block">
        <span>成功/失败</span>
        <strong>${model.status === "passed" ? "成功" : model.status === "failed" ? "失败" : "错误"}</strong>
      </div>
      <div class="detail-block">
        <span>报错内容</span>
        <pre>${escapeHtml(model.error || "无")}</pre>
      </div>
      <div class="detail-block">
        <span>原因</span>
        <pre>${escapeHtml(model.error || "无")}</pre>
      </div>
    </div>`;
}

function explainLiveError(model) {
  if (!model.error) return model.status === "passed" ? "第二次请求命中缓存" : "未命中缓存";
  const text = model.error.toLowerCase();
  if (text.includes("401") || text.includes("unauthorized")) return "认证失败或上游模型不可用";
  if (text.includes("500") || text.includes("502") || text.includes("unavailable")) return "上游服务不可用";
  return model.error;
}

function formatTime(value) {
  if (!value) return "—";
  const date = new Date(value);
  return `${String(date.getMonth() + 1).padStart(2, "0")}/${String(date.getDate()).padStart(2, "0")} ${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

function setSummary(summary) {
  const values = summary || {};
  els.runStatus.innerHTML = selectedRun() ? statusPill(selectedRun().status) : "—";
  els.runFiles.textContent = values.files ?? "—";
  els.runLines.textContent = values.lines ?? "—";
  els.runModelCalls.textContent = values.modelCalls ?? "—";
  els.runUsageCalls.textContent = values.usageCalls ?? "—";
  els.runErrors.textContent = values.errors ?? "—";
  els.runWarnings.textContent = values.warnings ?? "—";
}

function renderModels(models) {
  if (models.length === 0) {
    els.runModels.innerHTML = '<p class="muted">无模型</p>';
    els.liveResultCount.textContent = "0/0 条";
    return;
  }
  const filtered = models.filter((model) => {
    const needle = state.liveSearch.trim().toLowerCase();
    if (needle && !model.modelKey.toLowerCase().includes(needle)) return false;
    return true;
  });
  els.liveResultCount.textContent = `${filtered.length}/${models.length} 条`;
  const rows = filtered.map((model) => `
    <tr>
      <td>${escapeHtml(model.modelKey)}</td>
      <td>${escapeHtml(effortLabel(model.reasoningEffort))}</td>
      <td>${model.calls}</td>
      <td>${model.promptTokens}</td>
      <td>${model.cacheHitTokens}</td>
      <td>${(model.hitRate * 100).toFixed(1)}%</td>
    </tr>
  `).join("");
  els.runModels.innerHTML = `
    <table>
      <thead><tr><th>模型</th><th>思考强度</th><th>调用次数</th><th>Prompt</th><th>命中</th><th>命中率</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>`;
}

function renderFindings(findings) {
  if (findings.length === 0) {
    els.runFindings.innerHTML = '<p class="muted">无问题</p>';
    return;
  }
  const rows = findings.map((finding) => `
    <tr>
      <td><span class="pill ${escapeHtml(finding.severity)}">${escapeHtml(statusLabel(finding.severity))}</span></td>
      <td>${escapeHtml(finding.rule)}</td>
      <td>${escapeHtml(finding.modelKey || "")}</td>
      <td>${escapeHtml(finding.title)}</td>
    </tr>
  `).join("");
  els.runFindings.innerHTML = `
    <table>
      <thead><tr><th>级别</th><th>规则</th><th>模型</th><th>信息</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>`;
}

function openDialog(test = null) {
  els.dialogTitle.textContent = test ? "编辑测试" : "新建测试";
  els.testId.value = test?.id || "";
  els.testIdInput.value = test?.id || "";
  els.testIdInput.disabled = Boolean(test);
  els.testNameInput.value = test?.name || "";
  els.testTargetInput.value = test?.target || "";
  els.expectStatus.value = test?.expect?.status || "passed";
  els.minModels.value = test?.expect?.minModels || 0;
  els.testEnabled.checked = test ? test.enabled : true;
  els.dialog.showModal();
}

function closeDialog() {
  els.dialog.close();
}

async function saveTest(event) {
  event.preventDefault();
  const test = {
    id: els.testId.value || els.testIdInput.value.trim(),
    name: els.testNameInput.value.trim(),
    target: els.testTargetInput.value.trim(),
    enabled: els.testEnabled.checked,
    expect: {
      status: els.expectStatus.value,
      minModels: Number(els.minModels.value || 0),
    },
  };
  try {
    await api("/api/tests", { method: "POST", body: JSON.stringify(test) });
    await refresh();
    if (!state.selectedTestIds.includes(test.id)) {
      state.selectedTestIds.push(test.id);
    }
    state.selectedTestId = test.id;
    const run = latestRun(test.id);
    state.selectedRunId = run?.id || null;
    closeDialog();
    renderTests();
    renderRunList();
    renderDetail();
    toast("测试已保存");
  } catch (error) {
    toast(error.message);
  }
}

async function deleteSelectedTest() {
  const test = selectedTest();
  if (!test) return;
  if (!window.confirm(`确定删除测试 ${test.id}？`)) return;
  try {
    await api(`/api/tests/${encodeURIComponent(test.id)}`, { method: "DELETE" });
    await refresh();
    state.selectedTestId = null;
    state.selectedRunId = null;
    renderTests();
    renderRunList();
    renderDetail();
    toast("测试已删除");
  } catch (error) {
    toast(error.message);
  }
}

async function runTests(testId = "all") {
  els.runAuditTopButton.disabled = true;
  try {
    const runs = await api("/api/runs", {
      method: "POST",
      body: JSON.stringify({ testId, testIds: state.selectedTestIds }),
    });
    await refresh();
    if (runs.length > 0) {
      state.selectedTestId = runs[0].testId || state.selectedTestId;
      state.selectedRunId = runs[0].id;
    }
    renderTests();
    renderRunList();
    renderDetail();
    toast(`已执行 ${runs.length} 个测试`);
  } catch (error) {
    toast(error.message);
  } finally {
    els.runAuditTopButton.disabled = false;
  }
}

async function runHistoryAudit() {
  els.runAuditTopButton.disabled = true;
  try {
    if (!(await commitHistoryPath())) {
      return;
    }
    const record = await api("/api/history-audit", {
      method: "POST",
      body: JSON.stringify({ path: els.historyPathInput.value.trim() }),
    });
    await refresh();
    state.selectedTestId = record.testId || null;
    state.selectedRunId = record.id;
    renderTests();
    renderRunList();
    renderDetail();
    toast("历史审计完成");
  } catch (error) {
    toast(error.message);
  } finally {
    els.runAuditTopButton.disabled = false;
  }
}

async function runLiveProbe() {
  els.runAuditTopButton.disabled = true;
  try {
    await loadModelOptions({ silent: true, force: true });
    const record = await api("/api/live-probe", {
      method: "POST",
      body: JSON.stringify({
        message: DEFAULT_LIVE_MESSAGE,
        only: state.selectedLiveModelKeys,
        chatMode: state.liveChatMode,
      }),
    });
    await refresh();
    state.selectedTestId = record.testId || null;
    state.selectedRunId = record.id;
    renderTests();
    renderRunList();
    renderDetail();
    toast("实时探测完成");
  } catch (error) {
    toast(error.message);
  } finally {
    els.runAuditTopButton.disabled = false;
  }
}

async function runAudit() {
  els.runAuditTopButton.disabled = true;
  let lastRecord = null;
  try {
    if (els.liveEnabled?.checked && state.selectedLiveModelKeys.length === 0) {
      toast("请至少选择一个模型");
      return;
    }
    if (els.historyEnabled.checked) {
      if (!(await commitHistoryPath())) {
        return;
      }
      lastRecord = await api("/api/history-audit", {
        method: "POST",
        body: JSON.stringify({ path: els.historyPathInput.value.trim() }),
      });
    }
    if (state.selectedTestIds.length > 0) {
      const records = await api("/api/runs", {
        method: "POST",
        body: JSON.stringify({ testId: "all", testIds: state.selectedTestIds }),
      });
      if (records.length > 0) lastRecord = records[0];
    }
    if (els.liveEnabled?.checked) {
      await loadModelOptions({ silent: true, force: true });
      lastRecord = await api("/api/live-probe", {
        method: "POST",
        body: JSON.stringify({
          message: els.liveMessageInput?.value.trim() || DEFAULT_LIVE_MESSAGE,
          only: state.selectedLiveModelKeys,
          chatMode: state.liveChatMode,
        }),
      });
    }
    if (!lastRecord && !els.historyEnabled.checked) {
      toast("请至少勾选一项验收内容");
      return;
    }
    await refresh();
    if (lastRecord) {
      state.selectedRunId = lastRecord.id;
      state.selectedTestId = lastRecord.testId || null;
      state.selectedLiveModelKey = null;
    }
    renderTests();
    renderRunList();
    renderDetail();
    if (lastRecord?.status === "running") {
      await waitForRun(lastRecord.id);
      await refresh();
      state.selectedRunId = lastRecord.id;
      renderRunList();
      renderDetail();
    }    toast("验收执行完成");
  } catch (error) {
    toast(error.message);
  } finally {
    els.runAuditTopButton.disabled = false;
  }
}

async function waitForRun(runId) {
  for (let index = 0; index < 3600; index++) {
    const record = await api(`/api/runs/${encodeURIComponent(runId)}`);
    const position = state.runs.findIndex((run) => run.id === record.id);
    if (position >= 0) {
      state.runs[position] = record;
    } else {
      state.runs.push(record);
    }
    renderRunList();
    if (state.selectedRunId === record.id) renderDetail();
    if (record.status !== "running") return record;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  return null;
}

function exportCurrentReport() {
  const run = selectedRun();
  if (!run) return;
  const link = document.createElement("a");
  link.href = `/api/runs/export/${encodeURIComponent(run.id)}`;
  link.download = `${run.id}.html`;
  document.body.appendChild(link);
  link.click();
  link.remove();
}

async function refresh() {
  const data = await api("/api/state");
  applyState(data);
  els.connectionState.textContent = "就绪";
}

function applyState(data) {
  state.tests = data.tests || [];
  state.runs = data.runs || [];
  state.settings = data.settings || { cutejHome: "", historyPath: "" };
  state.cutejHome = data.cutejHome || "";
  state.historyPath = data.historyPath || data.defaultHistoryPath || "";
  state.cutejHomeCandidates = data.cutejHomeCandidates || [];
  if (!state.historyPathDirty && document.activeElement !== els.historyPathInput) {
    els.historyPathInput.value = state.settings.historyPath || state.historyPath;
  }
}

async function saveSettings(patch) {
  const next = { ...state.settings, ...patch };
  try {
    const data = await api("/api/settings", { method: "POST", body: JSON.stringify(next) });
    applyState(data);
    await loadModelOptions({ silent: true, force: true });
    toast("设置已保存");
    return true;
  } catch (error) {
    toast(error.message);
    return false;
  }
}

// commitHistoryPath 把手工输入的历史审计目录保存下来；保存成功后展示与执行都以它为准。
async function commitHistoryPath() {
  if (!state.historyPathDirty) {
    return true;
  }
  const value = els.historyPathInput.value.trim();
  const saved = await saveSettings({ historyPath: value });
  if (saved) {
    state.historyPathDirty = false;
  }
  return saved;
}

async function pickHistoryFolder() {
  els.pickHistoryButton.disabled = true;
  try {
    const result = await api("/api/fs/pick", {
      method: "POST",
      body: JSON.stringify({ prompt: "选择历史对话文件夹" }),
    });
    if (result.error) {
      toast(`无法打开文件夹选择框：${result.error}`);
      return;
    }
    if (result.canceled || !result.path) {
      return;
    }
    els.historyPathInput.value = result.path;
    state.historyPathDirty = false;
    await saveSettings({ historyPath: result.path });
  } catch (error) {
    toast(error.message);
  } finally {
    els.pickHistoryButton.disabled = false;
  }
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

window.applyLiveStatusFilter = function (value) {
  state.liveFilter = value;
  const run = selectedRun();
  if (run?.live) renderLiveModels(run.live.models || []);
};

window.applyLiveSearchFilter = function (value) {
  state.liveSearch = value;
  const run = selectedRun();
  if (run?.live) renderLiveModels(run.live.models || []);
};

async function init() {
  els.runAuditTopButton.addEventListener("click", runAudit);
  els.refreshButton.addEventListener("click", async () => {
    await refresh();
    renderTests();
    renderRunList();
    renderDetail();
  });
  els.exportReportButton.addEventListener("click", exportCurrentReport);
  els.pickHistoryButton.addEventListener("click", pickHistoryFolder);
  els.resetHistoryButton.addEventListener("click", () => {
    els.historyPathInput.value = "";
    state.historyPathDirty = false;
    saveSettings({ historyPath: "" });
  });
  els.historyPathInput.addEventListener("input", () => {
    state.historyPathDirty = true;
  });
  els.historyPathInput.addEventListener("change", () => {
    commitHistoryPath();
  });
  els.testCasesToggleButton.addEventListener("click", () => {
    const collapsed = els.testCasesBody.classList.toggle("hidden");
    els.testCasesToggleButton.textContent = collapsed ? "展开" : "收起";
  });
  els.testForm.addEventListener("submit", saveTest);
  els.closeDialogButton.addEventListener("click", closeDialog);
  els.cancelDialogButton.addEventListener("click", closeDialog);
  try {
    const initial = window.__INITIAL_STATE__;
    if (initial) {
      applyState(initial);
      els.connectionState.textContent = "就绪";
    } else {
      await refresh();
    }
    if (state.selectedTestIds.length === 0) {
      state.selectedTestIds = state.tests.map((test) => test.id);
    }
    if (state.runs.length > 0) {
      state.selectedRunId = state.runs[state.runs.length - 1].id;
      state.selectedTestId = state.runs[state.runs.length - 1].testId || null;
    }
    renderTests();
    renderRunList();
    renderDetail();
    loadModelOptions();
    window.setInterval(() => loadModelOptions({ silent: true }), 15000);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") loadModelOptions({ silent: true });
    });
  } catch (error) {
    els.connectionState.textContent = "不可用";
    toast(error.message);
  }
}

init();

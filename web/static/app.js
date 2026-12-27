(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const state = {
    config: null,
    jobId: null,
    pollTimer: null,
    info: null,
    busy: false,
    desktop: false,
    desktopInfo: null,
    lastPayload: null,
  };

  const STATUS = {
    queued: ["待機中", "idle"],
    running: ["実行中", "running"],
    done: ["完了", "done"],
    partial: ["一部失敗", "partial"],
    error: ["エラー", "error"],
    cancelled: ["キャンセル", "idle"],
  };

  const EMPTY_LOG = "まだログはありません";
  const EMPTY_HISTORY = "過去の実行はまだありません";
  const START_LABEL = "ダウンロード開始";
  const INFO_LABEL = "情報取得";

  async function api(path, options = {}) {
    const response = await fetch(path, {
      headers: { "Content-Type": "application/json" },
      ...options,
    });
    let data = {};
    try {
      data = await response.json();
    } catch (_) {
      data = {};
    }
    if (!response.ok || data.ok === false) {
      throw new Error(data.error || `HTTP ${response.status}`);
    }
    return data;
  }

  function toast(message, isError = false) {
    const element = $("toast");
    element.textContent = message;
    element.classList.toggle("error", isError);
    element.classList.remove("hidden");
    window.clearTimeout(toast.timer);
    toast.timer = window.setTimeout(() => {
      element.classList.add("hidden");
    }, 4500);
  }

  function notify(title, body) {
    try {
      if ("Notification" in window && Notification.permission === "granted") {
        new Notification(title, { body });
      }
    } catch (_) {
      // 通知が使えなくても処理は継続する
    }
  }

  async function ensureNotificationPermission() {
    try {
      if ("Notification" in window && Notification.permission === "default") {
        await Notification.requestPermission();
      }
    } catch (_) {
      // 通知が使えなくても処理は継続する
    }
  }

  function setBadge(text, kind) {
    const badge = $("job-status");
    badge.textContent = text;
    badge.className = `badge ${kind}`;
  }

  function setServerBadge(text, kind) {
    const badge = $("server-status");
    badge.textContent = text;
    badge.className = `badge ${kind}`;
  }

  function setBusy(busy) {
    state.busy = busy;
    for (const id of ["start-button", "dry-run-button", "info-button"]) {
      $(id).disabled = busy;
    }
  }

  function setEmptyMessage(list, message) {
    const item = document.createElement("li");
    item.className = "empty";
    item.textContent = message;
    list.replaceChildren(item);
  }

  function setProgress(percent) {
    const value = Math.max(0, Math.min(100, Math.round(Number(percent) || 0)));
    const bar = $("progress-bar");
    bar.style.width = `${value}%`;
    bar.setAttribute("aria-valuenow", String(value));
    bar.setAttribute("aria-valuetext", `${value}%`);
    $("progress-percent").textContent = `${value}%`;
  }

  function setStartRunning(running) {
    const button = $("start-button");
    button.textContent = running ? "実行中…" : START_LABEL;
    const logo = document.querySelector(".logo");
    if (logo) logo.classList.toggle("spinning", running);
  }

  function setInfoLoading(loading) {
    $("info-button").textContent = loading ? "取得中…" : INFO_LABEL;
  }

  function fillSelect(element, values, labels, selected) {
    element.replaceChildren();
    for (const value of values || []) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = labels && labels[value] ? labels[value] : value;
      if (value === selected) option.selected = true;
      element.append(option);
    }
  }

  function applyConfig(data) {
    state.config = data;
    const cfg = data.config || {};
    fillSelect($("fmt"), data.formats, data.format_labels, cfg.format);
    fillSelect($("template"), data.templates, data.template_labels, cfg.template);
    fillSelect(
      $("normalize_mode"), data.normalize_modes,
      data.normalize_labels, cfg.normalize_mode
    );
    fillSelect(
      $("export_format"), data.export_formats,
      data.export_labels, cfg.export_format
    );
    $("template_string").value = cfg.template_string || "";
    $("loudness").value = cfg.loudness ?? -14;
    $("output").value = cfg.output || "./downloads";
    $("jobs").value = cfg.jobs ?? 1;
    $("normalize_jobs").value = cfg.normalize_jobs ?? 1;
    $("concurrent_fragments").value = cfg.concurrent_fragments ?? 1;
    $("audio_quality").value = cfg.audio_quality || "";
    $("keep_going").checked = Boolean(cfg.keep_going);
    $("force_normalize").checked = Boolean(cfg.force_normalize);
    $("embed_metadata").checked = Boolean(cfg.embed_metadata);
    $("embed_thumbnail").checked = Boolean(cfg.embed_thumbnail);
    $("zip").checked = Boolean(cfg.zip);
    $("config-path").textContent = data.config_path || "";
    $("fmt").dispatchEvent(new Event("change"));
  }

  async function loadConfig() {
    try {
      const data = await api("/api/config");
      applyConfig(data);
      setServerBadge("サーバー接続中", "done");
    } catch (error) {
      setServerBadge("接続エラー", "error");
      toast(`設定の読み込みに失敗しました: ${error.message}`, true);
    }
  }

  const RECENT_KEY = "ytm-playlist-dl.recent-urls";

  function loadRecentUrls() {
    const list = $("recent-urls");
    list.replaceChildren();
    let urls = [];
    try {
      urls = JSON.parse(localStorage.getItem(RECENT_KEY) || "[]");
    } catch (_) {
      urls = [];
    }
    for (const url of urls) {
      const option = document.createElement("option");
      option.value = url;
      list.append(option);
    }
  }

  function rememberUrl(url) {
    if (!url) return;
    let urls = [];
    try {
      urls = JSON.parse(localStorage.getItem(RECENT_KEY) || "[]");
    } catch (_) {
      urls = [];
    }
    urls = [url, ...urls.filter((item) => item !== url)].slice(0, 10);
    try {
      localStorage.setItem(RECENT_KEY, JSON.stringify(urls));
    } catch (_) {
      // localStorageが使えなくても致命的ではない
    }
    loadRecentUrls();
  }

  function setupDragAndDrop() {
    const form = $("download-form");
    form.addEventListener("dragover", (event) => {
      event.preventDefault();
      form.classList.add("dragging");
    });
    form.addEventListener("dragleave", () => form.classList.remove("dragging"));
    form.addEventListener("drop", (event) => {
      event.preventDefault();
      form.classList.remove("dragging");
      const text =
        event.dataTransfer.getData("text/uri-list") ||
        event.dataTransfer.getData("text/plain");
      const url = (text || "").split("\n")[0].trim();
      if (!url) return;
      $("url").value = url;
      rememberUrl(url);
      fetchInfo();
    });
  }

  async function checkDesktop() {    try {
      const data = await api("/api/desktop/info");
      state.desktop = Boolean(data.desktop);
      state.desktopInfo = data;
      $("desktop-badge").classList.toggle("hidden", !state.desktop);
      $("browse-output").classList.toggle("hidden", !state.desktop);
      $("update-button").classList.toggle(
        "hidden", !state.desktop || !data.updater_ready
      );
    } catch (_) {
      state.desktop = false;
    }
  }

  async function browseOutput() {
    if (!state.desktop) {
      toast("フォルダ選択はデスクトップ版でのみ利用できます", true);
      return;
    }
    try {
      const data = await api("/api/desktop/choose-directory", {
        method: "POST",
        body: JSON.stringify({ current: $("output").value.trim() }),
      });
      if (data.path) {
        $("output").value = data.path;
      }
    } catch (error) {
      toast(`フォルダ選択に失敗しました: ${error.message}`, true);
    }
  }

  async function openDesktopPath(path, reveal = false) {
    if (!state.desktop || !path) return;
    try {
      await api("/api/desktop/open", {
        method: "POST",
        body: JSON.stringify({ path, reveal }),
      });
    } catch (error) {
      toast(`開けませんでした: ${error.message}`, true);
    }
  }

  async function checkForUpdates() {
    if (!state.desktop) return;
    try {
      await api("/api/desktop/update", { method: "POST", body: "{}" });
      toast("更新を確認しています...");
    } catch (error) {
      toast(`更新確認に失敗しました: ${error.message}`, true);
    }
  }

  async function cancelJob() {
    if (!state.jobId) return;
    try {
      await api(`/api/jobs/${state.jobId}/cancel`, {
        method: "POST",
        body: "{}",
      });
      toast("キャンセルしました");
    } catch (error) {
      toast(`キャンセルに失敗しました: ${error.message}`, true);
    }
  }

  function updateJobActions(status) {
    const running = status === "running" || status === "queued";
    $("cancel-button").classList.toggle("hidden", !running);
    $("retry-button").classList.toggle(
      "hidden", running || !state.lastPayload
    );
  }

  function formatDateTime(seconds) {
    const date = new Date(Number(seconds) * 1000);
    if (!seconds || Number.isNaN(date.getTime())) return "";
    return date.toLocaleString("ja-JP", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  }

  function historyTime(label, seconds) {
    const wrap = document.createElement("span");
    wrap.className = "history-time";
    const caption = document.createElement("span");
    caption.className = "history-time-label";
    caption.textContent = label;
    const time = document.createElement("time");
    const date = new Date(Number(seconds) * 1000);
    time.dateTime = date.toISOString();
    time.textContent = formatDateTime(seconds);
    wrap.append(caption, time);
    return wrap;
  }

  function historyRow(job, trackNumber) {
    const item = document.createElement("li");
    item.className = "history-item";

    const top = document.createElement("div");
    top.className = "history-top";
    const index = document.createElement("span");
    index.className = "history-index";
    index.setAttribute("aria-hidden", "true");
    index.textContent = `A${String(trackNumber).padStart(2, "0")}`;
    const titleWrap = document.createElement("span");
    titleWrap.className = "history-title-wrap";
    const title = document.createElement("span");
    title.className = "history-title";
    const titleText = job.playlist || "タイトル未取得";
    title.textContent = titleText;
    title.title = titleText;
    const leader = document.createElement("span");
    leader.className = "history-leader";
    leader.setAttribute("aria-hidden", "true");
    titleWrap.append(title, leader);
    const status = document.createElement("span");
    status.className = `history-status status-${job.status || "unknown"}`;
    status.textContent = (STATUS[job.status] || [job.status || "不明"])[0];
    top.append(index, titleWrap, status);
    item.append(top);

    const meta = document.createElement("div");
    meta.className = "history-meta";
    if (formatDateTime(job.created_at)) {
      meta.append(historyTime("開始", job.created_at));
    }
    if (formatDateTime(job.finished_at)) {
      meta.append(historyTime("終了", job.finished_at));
    }
    if (meta.children.length) item.append(meta);
    return item;
  }

  async function loadHistory() {
    try {
      const data = await api("/api/jobs");
      const list = $("history-list");
      list.replaceChildren();
      let trackNumber = 0;
      for (const job of (data.jobs || []).slice(0, 12)) {
        if (!job.playlist && !job.finished_at) continue;
        trackNumber += 1;
        list.append(historyRow(job, trackNumber));
      }
      if (!list.children.length) setEmptyMessage(list, EMPTY_HISTORY);
    } catch (_) {
      // 履歴は補助情報なので失敗しても無視する
    }
  }

  function optionalInt(id) {
    const raw = $(id).value.trim();
    return raw ? Number(raw) : null;
  }

  function collectPayload() {
    return {
      url: $("url").value.trim(),
      fmt: $("fmt").value,
      template: $("template").value,
      template_string: $("template_string").value.trim() || null,
      loudness: Number($("loudness").value || -14),
      output: $("output").value.trim() || "./downloads",
      normalize_mode: $("normalize_mode").value,
      force_normalize: $("force_normalize").checked,
      start: optionalInt("start"),
      end: optionalInt("end"),
      keep_going: $("keep_going").checked,
      audio_quality: $("audio_quality").value.trim() || null,
      embed_metadata: $("embed_metadata").checked,
      embed_thumbnail: $("embed_thumbnail").checked,
      zip: $("zip").checked,
      export_format: $("export_format").value,
      jobs: Number($("jobs").value || 1),
      normalize_jobs: Number($("normalize_jobs").value || 1),
      concurrent_fragments: Number($("concurrent_fragments").value || 1),
      dry_run: false,
    };
  }

  function durationLabel(seconds) {
    if (!seconds || Number.isNaN(Number(seconds))) return "";
    const total = Math.round(Number(seconds));
    const minutes = Math.floor(total / 60);
    const rest = String(total % 60).padStart(2, "0");
    return `${minutes}:${rest}`;
  }

  function totalDurationLabel(seconds) {
    const total = Math.round(Number(seconds) || 0);
    if (total <= 0) return "";
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const rest = String(total % 60).padStart(2, "0");
    if (hours > 0) {
      return `${hours}:${String(minutes).padStart(2, "0")}:${rest}`;
    }
    return `${minutes}:${rest}`;
  }

  function renderInfo(info) {
    state.info = info;
    const entries = info.entries || [];
    $("playlist-title").textContent = info.title || "Unknown";
    let totalSeconds = 0;
    let timedEntries = 0;
    for (const entry of entries) {
      const seconds = Number(entry.duration);
      if (seconds > 0) {
        totalSeconds += seconds;
        timedEntries += 1;
      }
    }
    const count = Number(info.total || entries.length || 0);
    const allTimed = entries.length > 0 && timedEntries === entries.length;
    const duration = allTimed ? totalDurationLabel(totalSeconds) : "";
    $("playlist-count").textContent =
      duration ? `${count}曲 · ${duration}` : `${count}曲`;
    const list = $("track-list");
    list.replaceChildren();
    for (const entry of entries) {
      const row = document.createElement("div");
      row.className = "track";

      const number = document.createElement("span");
      number.className = "num";
      number.textContent = String(entry.index || "").padStart(2, "0");

      const title = document.createElement("span");
      title.className = "title";
      title.textContent = entry.title || "Unknown";
      title.title = entry.title || "Unknown";

      const duration = document.createElement("span");
      duration.className = "dur";
      duration.textContent = durationLabel(entry.duration);

      row.append(number, title, duration);
      list.append(row);
    }
    if (!entries.length) {
      const empty = document.createElement("div");
      empty.className = "track empty";
      empty.textContent = "曲は含まれていません";
      list.append(empty);
    }
    $("playlist-card").classList.remove("hidden");
  }

  async function fetchInfo() {
    const payload = collectPayload();
    if (!payload.url) {
      toast("プレイリストURLを入力してください", true);
      $("url").focus();
      return;
    }
    rememberUrl(payload.url);
    setBusy(true);
    setInfoLoading(true);
    setBadge("情報取得中", "running");
    try {
      const data = await api("/api/info", {
        method: "POST",
        body: JSON.stringify({ url: payload.url }),
      });
      renderInfo(data.info);
      setBadge("情報取得完了", "done");
      toast(`プレイリスト: ${data.info.title}（${data.info.total}曲）`);
    } catch (error) {
      setBadge("エラー", "error");
      toast(`情報取得に失敗しました: ${error.message}`, true);
    } finally {
      setInfoLoading(false);
      setBusy(false);
    }
  }

  function stopPolling() {
    if (state.pollTimer) {
      window.clearTimeout(state.pollTimer);
      state.pollTimer = null;
    }
  }

  async function startJob(dryRun) {
    if (state.busy) return;
    const payload = collectPayload();
    if (!payload.url) {
      toast("プレイリストURLを入力してください", true);
      $("url").focus();
      return;
    }
    payload.dry_run = dryRun;
    if (dryRun) payload.normalize_mode = "off";
    state.lastPayload = payload;
    rememberUrl(payload.url);

    stopPolling();
    state.jobId = null;
    setEmptyMessage($("log"), EMPTY_LOG);
    $("summary").classList.add("hidden");
    $("summary").replaceChildren();
    setProgress(0);
    $("progress-label").textContent = dryRun
      ? "ドライランを実行中..."
      : "ジョブを開始しています...";
    setBadge(dryRun ? "ドライラン" : "開始中", "running");
    setStartRunning(true);
    updateJobActions("running");
    setBusy(true);
    ensureNotificationPermission();

    try {
      const data = await api("/api/jobs", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      state.jobId = data.job.id;
      pollJob();
    } catch (error) {
      setBusy(false);
      setStartRunning(false);
      setBadge("エラー", "error");
      updateJobActions("error");
      $("progress-label").textContent = error.message;
      toast(`開始に失敗しました: ${error.message}`, true);
    }
  }

  function logLine(event) {
    const item = document.createElement("li");
    const time = document.createElement("time");
    const stamp = event.at ? new Date(event.at * 1000) : new Date();
    time.textContent = stamp.toLocaleTimeString("ja-JP", { hour12: false });
    const message = document.createElement("span");

    if (event.type === "download") {
      message.textContent =
        `[${event.index}/${event.total}] ダウンロード: ${event.title}`;
      message.className = "ok";
    } else if (event.type === "normalize") {
      const phase = event.phase === "analysing" ? "解析" : "正規化";
      message.textContent =
        `[${event.current}/${event.total}] ${phase}: ${event.label}`;
    } else if (event.type === "error") {
      message.textContent = event.message || "エラー";
      message.className = "error";
    } else {
      message.textContent = event.message || "";
    }
    item.append(time, message);
    return item;
  }

  function updateProgress(events) {
    let downloadEvent = null;
    let normalizeEvent = null;
    for (const event of events) {
      if (event.type === "download") downloadEvent = event;
      if (event.type === "normalize") normalizeEvent = event;
    }
    const event = normalizeEvent || downloadEvent;
    if (!event) return;
    const current = Number(event.index ?? event.current ?? 0);
    const total = Number(event.total || 0);
    const percent = total > 0 ? Math.min(100, (current / total) * 100) : 0;
    setProgress(percent);
    if (event.type === "download") {
      const details = [];
      if (event.speed) details.push(event.speed);
      if (event.eta) details.push(`残り ${event.eta}`);
      const suffix = details.length ? ` (${details.join(" · ")})` : "";
      $("progress-label").textContent =
        `${current}/${total} 曲目をダウンロード: ${event.title}${suffix}`;
    } else {
      const phase = event.phase === "analysing" ? "解析" : "正規化";
      $("progress-label").textContent =
        `${current}/${total} ${phase}: ${event.label}`;
    }
  }

  function summaryRow(label, value) {
    const row = document.createElement("div");
    row.className = "summary-row";
    const strong = document.createElement("strong");
    strong.className = "summary-label";
    strong.textContent = label;
    const span = document.createElement("span");
    span.className = "summary-value";
    if (value instanceof Node) {
      span.append(value);
    } else {
      span.textContent = value;
    }
    row.append(strong, span);
    return row;
  }

  function smallButton(label, onClick) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "ghost small";
    button.textContent = label;
    button.addEventListener("click", onClick);
    return button;
  }

  function renderSummary(job) {
    const box = $("summary");
    const result = job.result;
    box.replaceChildren();
    box.classList.remove("hidden", "warn", "error");

    if (job.status === "error") {
      box.classList.add("error");
      box.append(summaryRow("エラー", job.error || "不明なエラー"));
      return;
    }
    if (!result) {
      box.classList.add("hidden");
      return;
    }

    if (result.exit_code === 2) box.classList.add("warn");
    if (result.exit_code && result.exit_code !== 2) box.classList.add("error");

    box.append(summaryRow(
      "タイトル", result.info?.title || state.info?.title || "-"
    ));
    box.append(summaryRow("出力先", result.output_dir || "-"));
    if (state.desktop && result.output_dir) {
      box.append(summaryRow(
        "フォルダ",
        smallButton("出力フォルダを開く", () => {
          openDesktopPath(result.output_dir, false);
        })
      ));
    }
    box.append(summaryRow("保存曲数", String((result.files || []).length)));
    if (result.archive_path) {
      const archive = document.createElement("a");
      archive.href = `/api/jobs/${state.jobId}/archive`;
      archive.textContent = "ZIPをダウンロード";
      const archiveWrap = document.createElement("span");
      archiveWrap.append(archive);
      if (state.desktop) {
        archiveWrap.append(" ");
        archiveWrap.append(smallButton("ZIPを開く", () => {
          openDesktopPath(result.archive_path, true);
        }));
      }
      box.append(summaryRow("アーカイブ", archiveWrap));
    }
    if (result.export_path) {
      const exportLink = document.createElement("a");
      exportLink.href = `/api/jobs/${state.jobId}/export`;
      exportLink.textContent = "プレイリストをダウンロード";
      const exportWrap = document.createElement("span");
      exportWrap.append(exportLink);
      if (state.desktop) {
        exportWrap.append(" ");
        exportWrap.append(smallButton("開く", () => {
          openDesktopPath(result.export_path, true);
        }));
      }
      box.append(summaryRow("プレイリスト", exportWrap));
    }

    if (result.planned && result.planned.length) {
      box.append(summaryRow("予定曲数", String(result.planned.length)));
    }
    if (result.normalization) {
      const normalization = result.normalization;
      box.append(summaryRow(
        "音量処理",
        `${normalization.mode}: 実行 ${normalization.normalized.length} / `
        + `スキップ ${normalization.skipped.length} / `
        + `失敗 ${normalization.failed.length}`
      ));
    }
    const failed = (result.download?.failed || [])
      .concat(result.normalization?.failed || []);
    if (failed.length) {
      box.append(summaryRow("失敗", failed.slice(0, 8).join(" / ")));
    }
    if (state.jobId) {
      const link = document.createElement("a");
      link.href = `/api/jobs/${state.jobId}/report`;
      link.target = "_blank";
      link.rel = "noopener";
      link.textContent = "JSONレポートを開く";
      box.append(summaryRow("レポート", link));
    }
  }

  function renderJob(job) {
    const status = STATUS[job.status] || [job.status, "idle"];
    setBadge(status[0], status[1]);
    const events = job.events || [];
    const log = $("log");
    log.replaceChildren();
    for (const event of events.slice(-300)) {
      log.append(logLine(event));
    }
    if (!log.children.length) setEmptyMessage(log, EMPTY_LOG);
    log.scrollTop = log.scrollHeight;
    updateProgress(events);
    renderSummary(job);
    updateJobActions(job.status);

    if (job.status === "done") {
      setProgress(100);
      setStartRunning(false);
      $("progress-label").textContent = "完了しました";
      setBusy(false);
      stopPolling();
      loadHistory();
      toast("処理が完了しました");
      notify("ytm-playlist-dl", "ダウンロードが完了しました");
    } else if (job.status === "partial") {
      setProgress(100);
      setStartRunning(false);
      $("progress-label").textContent = "一部の曲でエラーが発生しました";
      setBusy(false);
      stopPolling();
      loadHistory();
      toast("一部の曲でエラーが発生しました", true);
      notify("ytm-playlist-dl", "一部の曲でエラーが発生しました");
    } else if (job.status === "error") {
      setStartRunning(false);
      $("progress-label").textContent = job.error || "エラー";
      setBusy(false);
      stopPolling();
      loadHistory();
      toast(`エラー: ${job.error || "不明なエラー"}`, true);
      notify("ytm-playlist-dl", job.error || "エラーが発生しました");
    } else if (job.status === "cancelled") {
      setStartRunning(false);
      $("progress-label").textContent = "キャンセルされました";
      setBusy(false);
      stopPolling();
      loadHistory();
      toast("キャンセルしました");
    }
  }

  async function pollJob() {
    if (!state.jobId) return;
    try {
      const data = await api(`/api/jobs/${state.jobId}`);
      renderJob(data.job);
      if (["done", "partial", "error", "cancelled"].includes(data.job.status)) {
        return;
      }
    } catch (error) {
      setBadge("エラー", "error");
      $("progress-label").textContent = error.message;
      setBusy(false);
      setStartRunning(false);
      updateJobActions("error");
      toast(`状況取得に失敗しました: ${error.message}`, true);
      return;
    }
    state.pollTimer = window.setTimeout(pollJob, 800);
  }

  async function saveConfig() {
    const payload = collectPayload();
    try {
      const data = await api("/api/config", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      toast(`設定を保存しました: ${data.path}`);
    } catch (error) {
      toast(`設定の保存に失敗しました: ${error.message}`, true);
    }
  }

  function bind() {
    setupDragAndDrop();
    $("download-form").addEventListener("submit", (event) => {
      event.preventDefault();
      startJob(false);
    });
    $("info-button").addEventListener("click", fetchInfo);
    $("dry-run-button").addEventListener("click", () => startJob(true));
    $("save-config-button").addEventListener("click", saveConfig);
    $("browse-output").addEventListener("click", browseOutput);
    $("update-button").addEventListener("click", checkForUpdates);
    $("cancel-button").addEventListener("click", cancelJob);
    $("retry-button").addEventListener("click", () => startJob(false));
    $("clear-log").addEventListener("click", () => setEmptyMessage($("log"), EMPTY_LOG));
    $("url").addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        fetchInfo();
      }
    });
    document.addEventListener("keydown", (event) => {
      const modifier = event.ctrlKey || event.metaKey;
      if (modifier && event.key === "Enter") {
        event.preventDefault();
        startJob(false);
      } else if (modifier && event.key.toLowerCase() === "i") {
        event.preventDefault();
        fetchInfo();
      } else if (event.key === "Escape") {
        $("toast").classList.add("hidden");
      }
    });
    $("fmt").addEventListener("change", () => {
      const mp3 = $("fmt").value === "mp3";
      $("audio_quality").disabled = !mp3;
      if (!mp3) $("audio_quality").value = "";
    });
  }

  window.addEventListener("DOMContentLoaded", async () => {
    bind();
    loadRecentUrls();
    await loadConfig();
    await checkDesktop();
    await loadHistory();
  });
})();

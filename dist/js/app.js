// Textkit main application: text tool, tabs, settings, theme, PiP and updates page.
import {
  countCharacters,
  countWithoutWhitespace,
  normalizeCleanupTypes,
  transformText,
} from "./text-utils.js?v=2.2.0";
import { initVoc } from "./voc.js?v=2.2.0";
import { PIP_MARKUP, PIP_STYLES } from "./pip-view.js?v=2.2.0";
(() => {
  "use strict";
  const $ = (s) => document.querySelector(s),
    $$ = (s) => [...document.querySelectorAll(s)];
  const limits = {
    free: null,
    character: 8000,
    scene: 1000,
    guide: 500,
    reply: 200,
  };
  const DEFAULT_MD_NAME = "캐릭터_프롬프트.md";
  const editor = $("#editor"),
    taskType = $("#taskType"),
    resultBox = $("#resultBox"),
    resultText = $("#resultText"),
    resultMeta = $("#resultMeta");
  const APP_VERSION = window.TEXTKIT_CONFIG.version;
  const pipSupported = "documentPictureInPicture" in window;
  function loadCleanupSelection() {
    const stored = localStorage.getItem("textkit.cleanupTools");
    if (stored === null) return new Set(["prompt"]);
    try {
      return new Set(normalizeCleanupTypes(JSON.parse(stored)));
    } catch {
      return new Set(normalizeCleanupTypes(stored));
    }
  }
  let selectedTools = loadCleanupSelection(),
    cleanupApplied = false,
    currentResult = "",
    sourceText = "",
    pipWindow = null,
    toastTimer,
    webpLoaded = false,
    metadataLoaded = false,
    docLoaded = false,
    docController = null,
    currentTab = "text";
  const chars = countCharacters;
  const withoutWhitespace = countWithoutWhitespace;
  const format = (n) => n.toLocaleString("ko-KR");
  const themeConfig = window.TEXTKIT_THEME;
  const state = {
    autosave: localStorage.getItem("textkit.autosave") === "true",
    theme: themeConfig.read(),
  };

  function appUrl(showUpdates = false, tab = "updates") {
    const url = new URL(location.href);
    url.searchParams.set("v", APP_VERSION);
    if (showUpdates) {
      url.searchParams.set("page", "updates");
      if (tab === "voc") url.searchParams.set("tab", "voc");
      else url.searchParams.delete("tab");
    } else {
      url.searchParams.delete("page");
      url.searchParams.delete("tab");
    }
    return `${url.pathname}${url.search}${url.hash}`;
  }
  function renderChangelog() {
    const list = $("#updatesList");
    window.TEXTKIT_CHANGELOG.forEach((entry) => {
      const card = document.createElement("article");
      card.className = "update-card";
      const head = document.createElement("div");
      head.className = "update-head";
      const title = document.createElement("h2");
      title.className = "update-version";
      title.textContent = `v${entry.version}`;
      head.append(title);
      if (entry.version === APP_VERSION) {
        const badge = document.createElement("span");
        badge.className = "current-version-badge";
        badge.textContent = "현재 버전";
        head.append(badge);
      }
      const date = document.createElement("time");
      date.className = "update-date";
      date.textContent = entry.date
        ? entry.date.replaceAll("-", ".")
        : "날짜 기록 없음";
      if (entry.date) date.dateTime = entry.date;
      head.append(date);
      const changes = document.createElement("ul");
      changes.className = "update-changes";
      entry.changes.forEach((change) => {
        const item = document.createElement("li");
        item.textContent = change;
        changes.append(item);
      });
      card.append(head, changes);
      list.append(card);
    });
  }
  function showPage(page, { replace = false } = {}) {
    const updates = page !== "app",
      voc = page === "voc",
      url = appUrl(updates, page);
    if (replace) history.replaceState({ page }, "", url);
    else history.pushState({ page }, "", url);
    $("#updatesPage").hidden = !updates;
    $(".tabs").hidden = updates;
    $$(".tab-panel").forEach(
      (panel) => (panel.hidden = updates || panel.id !== `${currentTab}Panel`),
    );
    $(".header-actions").hidden = updates;
    $(".footer").hidden = updates;
    $("#updatesContent").hidden = voc;
    $("#vocBoard").hidden = !voc;
    $("#updatesTab").setAttribute("aria-selected", String(!voc));
    $("#vocTab").setAttribute("aria-selected", String(voc));
    $("#vocButton").hidden = updates;
    vocController.setPanel(false);
    document.title = updates
      ? `${voc ? "VOC" : "업데이트 내역"} — Textkit`
      : "Textkit — 업무용 텍스트 유틸리티";
    if (updates) window.scrollTo({ top: 0, behavior: "auto" });
    if (voc) vocController.load();
  }
  function pageFromUrl() {
    const params = new URLSearchParams(location.search);
    return params.get("page") === "updates"
      ? params.get("tab") === "voc"
        ? "voc"
        : "updates"
      : "app";
  }
  const vocController = initVoc({
    config: window.TEXTKIT_VOC_CONFIG,
    onNavigate: (page) => showPage(page),
  });

  function updateCounts() {
    const n = chars(sourceText),
      no = withoutWhitespace(sourceText),
      limit = limits[taskType.value];
    $("#countAll").textContent = `${format(n)}자`;
    $("#countNoSpace").textContent = `${format(no)}자`;
    $("#limitBox").hidden = limit === null;
    if (limit !== null) {
      const diff = limit - n,
        over = diff < 0,
        pct = Math.min(100, (n / limit) * 100);
      $("#limitLabel").textContent = over
        ? `${format(-diff)}자 초과`
        : `${format(diff)}자 남음`;
      $("#limitLabel").classList.toggle("over", over);
      $("#progressBar").style.width = `${pct}%`;
      $("#progressBar").classList.toggle("over", over);
    }
    if (cleanupApplied) renderResult();
    if (state.autosave) localStorage.setItem("textkit.draft", sourceText);
    syncPip();
  }
  function renderResult() {
    currentResult = transformText([...selectedTools], sourceText, {
      find: $("#findText").value,
      replace: $("#replaceText").value,
    });
    resultText.textContent = currentResult;
    const delta = chars(sourceText) - chars(currentResult);
    resultMeta.textContent = `${format(chars(currentResult))}자 · ${delta > 0 ? `${format(delta)}자 감소` : delta < 0 ? `${format(-delta)}자 증가` : "변동 없음"}`;
  }
  function renderCleanupSelection() {
    $$("[data-tool]").forEach((button) => {
      const selected = selectedTools.has(button.dataset.tool);
      button.classList.toggle("active", selected);
      button.setAttribute("aria-pressed", String(selected));
    });
    $("#replaceBox").hidden = !selectedTools.has("replace");
    if (pipWindow && !pipWindow.closed)
      pipWindow.document
        .querySelectorAll("[data-pip-tool]")
        .forEach((button) => {
          const selected = selectedTools.has(button.dataset.pipTool);
          button.classList.toggle("active", selected);
          button.setAttribute("aria-pressed", String(selected));
        });
  }
  function selectTool(tool) {
    let next = new Set(selectedTools);
    if (tool === "prompt" || tool === "replace")
      next = next.has(tool) ? new Set() : new Set([tool]);
    else {
      next.delete("prompt");
      next.delete("replace");
      next.has(tool) ? next.delete(tool) : next.add(tool);
    }
    selectedTools = new Set(normalizeCleanupTypes([...next]));
    localStorage.setItem(
      "textkit.cleanupTools",
      JSON.stringify([...selectedTools]),
    );
    cleanupApplied = false;
    resultBox.hidden = true;
    renderCleanupSelection();
    syncPip();
  }
  function runCleanup() {
    renderResult();
    cleanupApplied = true;
    resultBox.hidden = false;
    resultBox.scrollIntoView({ behavior: "smooth", block: "nearest" });
    syncPip();
    notify("선택한 유형으로 공백을 정리했습니다.");
  }
  function applyResult() {
    if (!cleanupApplied) return;
    const applied = currentResult;
    cleanupApplied = false;
    resultBox.hidden = true;
    replaceEditorValue(applied);
    syncPip();
    notify("정리 결과를 원문에 적용했습니다. 실행 취소(Ctrl/⌘+Z)할 수 있어요.");
  }
  function replaceEditorValue(value) {
    editor.focus();
    editor.setSelectionRange(0, editor.value.length);
    if (!document.execCommand("insertText", false, value)) {
      editor.setRangeText(value, 0, editor.value.length, "end");
    }
    editor.dispatchEvent(new Event("input", { bubbles: true }));
  }
  function setSourceText(value, origin = null) {
    sourceText = value;
    if (origin !== editor && editor.value !== sourceText)
      editor.value = sourceText;
    const pe =
      pipWindow && !pipWindow.closed
        ? pipWindow.document.querySelector("#pipEditor")
        : null;
    if (pe && origin !== pe && pe.value !== sourceText) pe.value = sourceText;
    updateCounts();
  }
  function currentText() {
    return cleanupApplied ? currentResult : sourceText;
  }
  function notify(msg) {
    const t = $("#toast");
    t.textContent = msg;
    t.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove("show"), 2200);
  }
  async function ensureDocModule() {
    if (docLoaded) return docController;
    try {
      const module = await import(`./doc-md.js?v=${APP_VERSION}`);
      docController = module.initDocumentMd({ notify });
      docLoaded = true;
      return docController;
    } catch (error) {
      notify(
        ".md 파일 저장 모듈을 불러오지 못했습니다. localhost로 실행해 주세요.",
      );
      console.error(error);
      return null;
    }
  }
  async function switchTab(target) {
    currentTab = target;
    const tabs = {
      text: ["#textTab", "#textPanel"],
      webp: ["#webpTab", "#webpPanel"],
      metadata: ["#metadataTab", "#metadataPanel"],
      doc: ["#docTab", "#docPanel"],
    };
    Object.entries(tabs).forEach(([name, [tab, panel]]) => {
      const active = name === target;
      $(panel).hidden = !active;
      $(tab).classList.toggle("active", active);
      $(tab).setAttribute("aria-selected", String(active));
    });
    const pipUnavailable = target === "webp" || target === "metadata";
    $("#pipBtn").disabled = pipUnavailable || !pipSupported;
    $("#pipBtn").title =
      pipUnavailable
        ? "미니창은 공백 제거와 .md 파일 저장 탭에서 사용할 수 있습니다."
        : pipSupported
          ? "미니창 열기"
          : "이 브라우저에서는 Document PiP를 지원하지 않습니다.";
    if (target === "webp" && !webpLoaded) {
      try {
        const module = await import(`./webp-maker.js?v=${APP_VERSION}`);
        module.initWebPMaker({ notify });
        webpLoaded = true;
      } catch (error) {
        notify(
          "Animated WebP 모듈을 불러오지 못했습니다. localhost로 실행해 주세요.",
        );
        console.error(error);
      }
    }
    if (target === "metadata" && !metadataLoaded) {
      try {
        const module = await import(`./metadata-cleaner.js?v=${APP_VERSION}`);
        module.initMetadataCleaner({ notify });
        metadataLoaded = true;
      } catch (error) {
        notify(
          "이미지 메타데이터 제거 모듈을 불러오지 못했습니다. localhost로 실행해 주세요.",
        );
        console.error(error);
      }
    }
    if (target === "doc") await ensureDocModule();
  }
  async function copyText(text, button = $("#copyBtn")) {
    const doc = button.ownerDocument,
      win = doc.defaultView;
    let copied = false;
    try {
      await win.navigator.clipboard.writeText(text);
      copied = true;
    } catch {
      const ta = doc.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      doc.body.append(ta);
      ta.select();
      try {
        copied = doc.execCommand("copy");
      } catch {}
      ta.remove();
    }
    if (!copied) {
      notify("텍스트를 복사하지 못했습니다.");
      return;
    }
    button.classList.add("success");
    const span = button.querySelector("span");
    if (span) span.textContent = "복사 완료";
    setTimeout(() => {
      button.classList.remove("success");
      if (span) span.textContent = "텍스트 복사";
    }, 1600);
  }
  function safeMdName(name) {
    const base =
      name
        .trim()
        .replace(/(?:\.md)+$/i, "")
        .replace(/[\\/:*?"<>|]+/g, "")
        .slice(0, 80) || "캐릭터_프롬프트";
    return `${base}.md`;
  }
  function downloadMd(name, text) {
    const blob = new Blob([text], { type: "text/markdown;charset=utf-8" }),
      url = URL.createObjectURL(blob),
      a = document.createElement("a");
    a.href = url;
    a.download = safeMdName(name);
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function setSaveFeedback(button) {
    if (!button) return;
    const label = button.querySelector("[data-save-label]");
    if (!label) return;
    label.textContent = "저장 완료";
    button.style.color = "var(--green)";
    setTimeout(() => {
      label.textContent = ".md 파일로 저장";
      button.style.color = "";
    }, 1500);
  }
  async function requestMdSave(button = $("#saveBtn"), pickerWindow = window) {
    const pickerHost =
      typeof pickerWindow.showSaveFilePicker === "function"
        ? pickerWindow
        : window;
    if (typeof pickerHost.showSaveFilePicker !== "function") {
      $("#fileName").value = DEFAULT_MD_NAME.replace(/\.md$/i, "");
      $("#saveDialog").showModal();
      window.focus();
      return;
    }
    try {
      const handle = await pickerHost.showSaveFilePicker({
        suggestedName: DEFAULT_MD_NAME,
        types: [
          {
            description: "Markdown 문서",
            accept: { "text/markdown": [".md"] },
          },
        ],
        excludeAcceptAllOption: false,
      });
      const writable = await handle.createWritable();
      await writable.write(
        new Blob([currentText()], { type: "text/markdown;charset=utf-8" }),
      );
      await writable.close();
      notify("저장 완료");
      setSaveFeedback(button);
    } catch (error) {
      if (error?.name === "AbortError") return;
      const reason =
        error?.name === "NotAllowedError"
          ? "파일 저장 권한이 허용되지 않았습니다."
          : error?.message || "파일을 저장하지 못했습니다.";
      notify(`저장 실패: ${reason}`);
    }
  }
  function savePreferences() {
    localStorage.setItem("textkit.taskType", taskType.value);
    localStorage.setItem("textkit.autosave", String(state.autosave));
    localStorage.setItem(themeConfig.STORAGE_KEY, state.theme);
  }
  function renderTheme(theme) {
    document.documentElement.dataset.theme = theme;
    $('meta[name="theme-color"]').content = themeConfig.THEMES[theme].themeColor;
    $$("[data-theme-option]").forEach((button) => {
      const selected = button.dataset.themeOption === theme;
      button.setAttribute("aria-checked", String(selected));
      button.tabIndex = selected ? 0 : -1;
    });
    if (pipWindow && !pipWindow.closed)
      pipWindow.document.documentElement.dataset.theme = theme;
  }
  function applyTheme(theme, { persist = true } = {}) {
    theme = themeConfig.normalize(theme);
    state.theme = theme;
    renderTheme(theme);
    if (persist) savePreferences();
  }
  function syncPip() {
    if (!pipWindow || pipWindow.closed) return;
    const d = pipWindow.document,
      pe = d.querySelector("#pipEditor");
    d.documentElement.dataset.theme = state.theme;
    if (pe && pe.value !== sourceText) pe.value = sourceText;
    const original = sourceText,
      n = chars(original);
    d.querySelector("#pAll").textContent = `${format(n)}자`;
    d.querySelector("#pNo").textContent =
      `${format(withoutWhitespace(original))}자`;
    const pipResult = d.querySelector("#pResultBox");
    if (pipResult) {
      pipResult.hidden = !cleanupApplied;
      if (cleanupApplied) {
        d.querySelector("#pResultText").textContent = currentResult;
        d.querySelector("#pResultMeta").textContent = resultMeta.textContent;
      }
    }
    d.querySelectorAll("[data-pip-tool]").forEach((button) => {
      const selected = selectedTools.has(button.dataset.pipTool);
      button.classList.toggle("active", selected);
      button.setAttribute("aria-pressed", String(selected));
    });
  }
  async function openPip() {
    if (!("documentPictureInPicture" in window)) {
      notify("이 브라우저는 미니창을 지원하지 않습니다.");
      return;
    }
    if (pipWindow && !pipWindow.closed) {
      pipWindow.focus();
      return;
    }
    try {
      pipWindow = await window.documentPictureInPicture.requestWindow({
        width: currentTab === "doc" ? 620 : 520,
        height: currentTab === "doc" ? 800 : 720,
      });
      const d = pipWindow.document;
      const sharedStyles = [...document.styleSheets]
        .map((sheet) => {
          try {
            return [...sheet.cssRules].map((rule) => rule.cssText).join("\n");
          } catch {
            return "";
          }
        })
        .join("\n");
      d.documentElement.dataset.theme = state.theme;
      d.head.innerHTML = `<title>Textkit 미니창</title><style>${sharedStyles}
${PIP_STYLES}</style>`;
      d.body.innerHTML = PIP_MARKUP;
      const setPipTab = (target) => {
        const textActive = target === "text";
        d.querySelector("#pTextPanel").hidden = !textActive;
        d.querySelector("#pDocPanel").hidden = textActive;
        d.querySelector("#pTextTab").classList.toggle("active", textActive);
        d.querySelector("#pDocTab").classList.toggle("active", !textActive);
        d.querySelector("#pTextTab").setAttribute(
          "aria-selected",
          String(textActive),
        );
        d.querySelector("#pDocTab").setAttribute(
          "aria-selected",
          String(!textActive),
        );
      };
      d.querySelector("#pTextTab").addEventListener("click", () =>
        setPipTab("text"),
      );
      d.querySelector("#pDocTab").addEventListener("click", () =>
        setPipTab("doc"),
      );
      const pe = d.querySelector("#pipEditor");
      pe.value = sourceText;
      pe.addEventListener("input", () => setSourceText(pe.value, pe));
      d.querySelectorAll("[data-pip-tool]").forEach((button) =>
        button.addEventListener("click", () =>
          selectTool(button.dataset.pipTool),
        ),
      );
      d.querySelector("#pCleanup").addEventListener("click", () => {
        runCleanup();
        d.querySelector("#pResultBox").scrollIntoView({
          behavior: "smooth",
          block: "nearest",
        });
      });
      d.querySelector("#pCopy").addEventListener("click", () =>
        copyText(currentText(), d.querySelector("#pCopy")),
      );
      d.querySelector("#pSave").addEventListener("click", () =>
        requestMdSave(d.querySelector("#pSave"), pipWindow),
      );
      d.querySelector("#pResultCopy").addEventListener("click", () =>
        copyText(currentResult, d.querySelector("#pResultCopy")),
      );
      d.querySelector("#pResultApply").addEventListener("click", applyResult);
      const controller = await ensureDocModule();
      controller?.attachPipWindow(pipWindow);
      setPipTab(currentTab === "doc" ? "doc" : "text");
      pipWindow.addEventListener("pagehide", () => {
        pipWindow = null;
      });
      syncPip();
    } catch (e) {
      console.error(e);
      notify("미니창을 열 수 없습니다. 보안 연결 또는 권한을 확인해 주세요.");
    }
  }
  editor.addEventListener("input", () => setSourceText(editor.value, editor));
  taskType.addEventListener("change", () => {
    savePreferences();
    updateCounts();
  });
  $$("[data-tool]").forEach((b) =>
    b.addEventListener("click", () => selectTool(b.dataset.tool)),
  );
  ["findText", "replaceText"].forEach((id) =>
    $(`#${id}`).addEventListener("input", () => {
      if (selectedTools.has("replace") && cleanupApplied) renderResult();
    }),
  );
  $("#cleanupBtn").addEventListener("click", runCleanup);
  $("#applyBtn").addEventListener("click", applyResult);
  $("#resultCopyBtn").addEventListener("click", () =>
    copyText(currentResult, $("#resultCopyBtn")),
  );
  $("#copyBtn").addEventListener("click", () => copyText(currentText()));
  $("#clearTextBtn").addEventListener("click", () => {
    cleanupApplied = false;
    currentResult = "";
    resultBox.hidden = true;
    replaceEditorValue("");
    if (state.autosave) localStorage.removeItem("textkit.draft");
    notify("입력 내용을 모두 지웠습니다.");
  });
  $("#saveBtn").addEventListener("click", () => requestMdSave($("#saveBtn")));
  $("#saveForm").addEventListener("submit", (e) => {
    e.preventDefault();
    downloadMd($("#fileName").value, currentText());
    $("#saveDialog").close();
    notify("다운로드를 시작했습니다. 저장 위치는 브라우저 설정을 따릅니다.");
  });
  $("#settingsBtn").addEventListener("click", () =>
    $("#settingsDialog").showModal(),
  );
  $("#autosave").addEventListener("change", (e) => {
    state.autosave = e.target.checked;
    savePreferences();
    if (state.autosave) localStorage.setItem("textkit.draft", editor.value);
    else localStorage.removeItem("textkit.draft");
  });
  document
    .querySelectorAll("[data-theme-option]")
    .forEach((button) =>
      button.addEventListener("click", () =>
        applyTheme(button.dataset.themeOption),
      ),
    );
  // Radio-group keyboard pattern: arrow keys move and apply the selection.
  $(".theme-options").addEventListener("keydown", (event) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const options = $$("[data-theme-option]");
    const current = options.findIndex((button) => button.dataset.themeOption === state.theme);
    const next = options[(current + step + options.length) % options.length];
    applyTheme(next.dataset.themeOption);
    next.focus();
  });
  // Keep other open tabs in sync when the theme changes elsewhere.
  window.addEventListener("storage", (e) => {
    if (e.key === themeConfig.STORAGE_KEY) applyTheme(e.newValue, { persist: false });
  });
  $("#clearSaved").addEventListener("click", () => {
    localStorage.removeItem("textkit.draft");
    notify("저장된 입력 내용을 삭제했습니다.");
  });
  $$("[data-close]").forEach((b) =>
    b.addEventListener("click", () =>
      document.getElementById(b.dataset.close).close(),
    ),
  );
  $("#pipBtn").addEventListener("click", openPip);
  $("#textTab").addEventListener("click", () => switchTab("text"));
  $("#webpTab").addEventListener("click", () => switchTab("webp"));
  $("#metadataTab").addEventListener("click", () => switchTab("metadata"));
  $("#docTab").addEventListener("click", () => switchTab("doc"));
  taskType.value = localStorage.getItem("textkit.taskType") || "character";
  $("#autosave").checked = state.autosave;
  renderTheme(state.theme);
  if (state.autosave)
    editor.value = localStorage.getItem("textkit.draft") || "";
  sourceText = editor.value;
  renderCleanupSelection();
  $("#appVersion").textContent = `v${APP_VERSION}`;
  $("#appVersion").href = appUrl(true);
  $("#updatesBack").href = appUrl(false);
  $('meta[name="application-version"]').content = APP_VERSION;
  renderChangelog();
  $("#appVersion").addEventListener("click", (event) => {
    event.preventDefault();
    if (pageFromUrl() !== "updates") showPage("updates");
  });
  $("#updatesBack").addEventListener("click", (event) => {
    event.preventDefault();
    showPage("app");
  });
  $("#updatesTab").addEventListener("click", () => showPage("updates"));
  $("#vocTab").addEventListener("click", () => showPage("voc"));
  window.addEventListener("popstate", () =>
    showPage(pageFromUrl(), { replace: true }),
  );
  showPage(pageFromUrl(), { replace: true });
  if (!pipSupported) {
    $("#pipBtn").disabled = true;
    $("#pipBtn").title = "이 브라우저에서는 Document PiP를 지원하지 않습니다.";
  }
  function registerAppServiceWorker() {
    if (!("serviceWorker" in navigator) || location.protocol === "file:")
      return;
    const hadController = Boolean(navigator.serviceWorker.controller);
    let updateNotified = false;
    const announceUpdate = () => {
      if (hadController && !updateNotified) {
        updateNotified = true;
        notify("새 버전이 준비되었습니다. 페이지를 새로고침하면 적용됩니다.");
      }
    };
    navigator.serviceWorker
      .register("./sw.js", { scope: "./", updateViaCache: "none" })
      .then(async (registration) => {
        try {
          await registration.update();
        } catch (error) {
          console.warn("Service Worker 업데이트 확인 실패", error);
        }
        if (registration.waiting) announceUpdate();
        registration.addEventListener("updatefound", () => {
          const worker = registration.installing;
          if (worker)
            worker.addEventListener("statechange", () => {
              if (
                worker.state === "installed" &&
                navigator.serviceWorker.controller
              )
                announceUpdate();
            });
        });
        navigator.serviceWorker.addEventListener(
          "controllerchange",
          announceUpdate,
        );
      })
      .catch((error) => console.warn("Service Worker 등록 실패", error));
  }
  window.addEventListener("load", registerAppServiceWorker, { once: true });
  updateCounts();
})();

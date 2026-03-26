// ---- State ----
let currentFilenames = [];
let currentAppraisal = null;
let currentFiles = [];
let currentComment = "";
let isStreaming = false;

// History state
let historyItems = [];
let activeTagFilter = null;
let currentModalItem = null;
const PAGE_SIZE = 48;
let historyPage = 0;

const TAG_SUGGESTIONS = ["Skarn", "Pegmatite", "Hydrothermal", "Placer", "Carbonatite", "Porphyry", "Greisen", "Metamorphic", "Volcanic", "Sedimentary", "Calc-silicate", "Alluvial"];
const GRADE_ORDER = { "Collector": 4, "High": 3, "Medium": 2, "Low": 1, "": 0 };

// ---- DOM refs ----
const viewUpload     = document.getElementById("view-upload");
const viewResult     = document.getElementById("view-result");
const viewHistory    = document.getElementById("view-history");
const viewContact    = document.getElementById("view-contact");
const viewCollection = document.getElementById("view-collection");
const sidebar       = document.getElementById("sidebar");
const sidebarOverlay = document.getElementById("sidebar-overlay");
const btnHamburger  = document.getElementById("btn-hamburger");
const btnSidebarClose = document.getElementById("sidebar-close");
const btnHomeTitle  = document.getElementById("btn-home-title");
const fileInput     = document.getElementById("file-input");
const dropZone      = document.getElementById("drop-zone");
const dropPlaceholder = document.getElementById("drop-placeholder");
const previewImg    = document.getElementById("preview-img");
const btnAppraise   = document.getElementById("btn-appraise");
const btnLabel      = document.getElementById("btn-label");
const btnSpinner    = document.getElementById("btn-spinner");
const btnBack       = document.getElementById("btn-back");
const btnApprove    = document.getElementById("btn-approve");
const btnRevise     = document.getElementById("btn-revise");
const btnReject     = document.getElementById("btn-reject");
const revisionPanel = document.getElementById("revision-panel");
const revisionInput = document.getElementById("revision-input");
const revisionChars = document.getElementById("revision-chars");
const btnReappraise = document.getElementById("btn-reappraise");
const btnRevisionCancel = document.getElementById("btn-revision-cancel");
const btnNew        = document.getElementById("btn-new");
const btnRetry      = document.getElementById("btn-retry");
const btnErrorNew   = document.getElementById("btn-error-new");
const resultImages  = document.getElementById("result-images");
const appraisalOut  = document.getElementById("appraisal-output");
const resultActions = document.getElementById("result-actions");
const saveStatus    = document.getElementById("save-status");
const streamBadge   = document.getElementById("streaming-badge");
const resultLoading = document.getElementById("result-loading");
const resultError   = document.getElementById("result-error");
const resultErrorMsg = document.getElementById("result-error-msg");
const historyList   = document.getElementById("history-list");
const historySort   = document.getElementById("history-sort");
const tagFilterBar  = document.getElementById("tag-filter-bar");
const modalOverlay  = document.getElementById("modal-overlay");
const modalClose    = document.getElementById("modal-close");
const modalImages   = document.getElementById("modal-images");
const modalAppraisal = document.getElementById("modal-appraisal");
const modalTitle    = document.getElementById("modal-title");
const modalTagChips  = document.getElementById("modal-tag-chips");
const modalTagInput  = document.getElementById("modal-tag-input");
const modalTagAdd    = document.getElementById("modal-tag-add");
const modalTagSuggs  = document.getElementById("modal-tag-suggestions");
const postSaveActions    = document.getElementById("post-save-actions");
const btnAppraiseAnother = document.getElementById("btn-appraise-another");
const btnViewDatabase    = document.getElementById("btn-view-database");
const resultSpecimenRow  = document.getElementById("result-specimen-row");
const resultSpecimenId   = document.getElementById("result-specimen-id");
const specimenIdList     = document.getElementById("specimen-id-list");
const modalSpecimenId    = document.getElementById("modal-specimen-id");
const modalSpecimenSave  = document.getElementById("modal-specimen-save");
const uploadError   = document.getElementById("upload-error");
const uploadErrorMsg = document.getElementById("upload-error-msg");
const serverDot     = document.getElementById("server-status");
const toast         = document.getElementById("toast");
const userComment   = document.getElementById("user-comment");
const commentChars  = document.getElementById("comment-chars");
const resultComment = document.getElementById("result-comment");
const resultCommentText = document.getElementById("result-comment-text");
const modalComment  = document.getElementById("modal-comment");
const modalCommentText = document.getElementById("modal-comment-text");

// ---- Toast ----
let toastTimer = null;
function showToast(msg, type = "info", duration = 3500) {
  toast.textContent = msg;
  toast.className = `toast ${type}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.add("hidden"), duration);
}

// ---- Server health check ----
async function pingServer() {
  try {
    const res = await fetch("/api/appraisals", { signal: AbortSignal.timeout(4000) });
    serverDot.className = res.ok ? "server-status online" : "server-status offline";
    serverDot.title = res.ok ? "Server online" : "Server error";
  } catch {
    serverDot.className = "server-status offline";
    serverDot.title = "Server unreachable";
  }
}
pingServer();
setInterval(pingServer, 30000);
setActiveNav("home");

// ---- Comment character counter ----
userComment.addEventListener("input", () => {
  const len = userComment.value.length;
  commentChars.textContent = len;
  const countEl = commentChars.closest(".comment-count");
  countEl.classList.toggle("near-limit", len > 1800);
});

revisionInput.addEventListener("input", () => {
  const len = revisionInput.value.length;
  revisionChars.textContent = len;
  const countEl = revisionChars.closest(".comment-count");
  countEl.classList.toggle("near-limit", len > 1800);
});

// ---- Sidebar ----
function openSidebar() {
  sidebar.classList.add("open");
  sidebarOverlay.classList.add("visible");
  btnHamburger.classList.add("open");
  document.body.classList.add("sidebar-open");
}

function closeSidebar() {
  sidebar.classList.remove("open");
  sidebarOverlay.classList.remove("visible");
  btnHamburger.classList.remove("open");
  document.body.classList.remove("sidebar-open");
}

btnHamburger.addEventListener("click", openSidebar);
btnSidebarClose.addEventListener("click", closeSidebar);
sidebarOverlay.addEventListener("click", closeSidebar);

// ---- Navigation ----
function showView(view) {
  viewUpload.classList.add("hidden");
  viewResult.classList.add("hidden");
  viewHistory.classList.add("hidden");
  viewContact.classList.add("hidden");
  viewCollection.classList.add("hidden");
  view.classList.remove("hidden");
}

function setActiveNav(viewName) {
  document.querySelectorAll(".nav-item").forEach(btn => {
    btn.classList.toggle("active", btn.dataset.view === viewName);
  });
}

document.querySelectorAll(".nav-item").forEach(btn => {
  btn.addEventListener("click", () => {
    closeSidebar();
    const view = btn.dataset.view;
    if (view === "home" || view === "appraise") {
      resetToUpload();
      setActiveNav(view);
    } else if (view === "library") {
      activeTagFilter = null;
      activeSpecimenFilter = null;
      loadHistory();
      showView(viewHistory);
      setActiveNav("library");
    } else if (view === "collection") {
      loadSpecimens();
      showView(viewCollection);
      setActiveNav("collection");
    } else if (view === "contact") {
      showView(viewContact);
      setActiveNav("contact");
    }
  });
});

historySort.addEventListener("change", () => { historyPage = 0; loadHistory(); });
btnBack.addEventListener("click", () => { resetToUpload(); setActiveNav("home"); });
btnHomeTitle.addEventListener("click", () => { resetToUpload(); setActiveNav("home"); });

document.addEventListener("keydown", e => {
  if (e.key === "Escape" && sidebar.classList.contains("open")) closeSidebar();
});

// ---- Upload error helper ----
function setUploadError(msg) {
  if (msg) {
    uploadErrorMsg.textContent = msg;
    uploadError.classList.remove("hidden");
  } else {
    uploadError.classList.add("hidden");
  }
}

// ---- File handling ----
dropZone.addEventListener("click", (e) => {
  if (!e.target.closest(".change-photos-btn")) fileInput.click();
});
dropZone.addEventListener("dragover", (e) => { e.preventDefault(); dropZone.classList.add("drag-over"); });
dropZone.addEventListener("dragleave", () => dropZone.classList.remove("drag-over"));
dropZone.addEventListener("drop", (e) => {
  e.preventDefault();
  dropZone.classList.remove("drag-over");
  const files = [...e.dataTransfer.files].filter(f => f.type.startsWith("image/"));
  if (files.length) setFiles(files);
  else setUploadError("Only image files are accepted (JPG, PNG, WEBP, GIF).");
});

fileInput.addEventListener("change", () => {
  const files = [...fileInput.files].filter(f => f.type.startsWith("image/"));
  if (files.length) setFiles(files);
});

function setFiles(files) {
  // Validate sizes
  const tooBig = files.filter(f => f.size > 20 * 1024 * 1024);
  if (tooBig.length) {
    setUploadError(`${tooBig.map(f => f.name).join(", ")} exceed${tooBig.length === 1 ? "s" : ""} the 20 MB limit.`);
    return;
  }
  if (files.length > 10) {
    setUploadError("Maximum 10 photos per appraisal.");
    return;
  }
  setUploadError(null);

  currentFiles = files;
  previewImg.src = URL.createObjectURL(files[0]);
  previewImg.classList.remove("hidden");
  dropPlaceholder.classList.add("hidden");

  // Count badge
  let badge = dropZone.querySelector(".file-count-badge");
  if (files.length > 1) {
    if (!badge) { badge = document.createElement("div"); badge.className = "file-count-badge"; dropZone.appendChild(badge); }
    badge.textContent = `${files.length} photos`;
  } else if (badge) badge.remove();

  // "Change photos" button
  let changeBtn = dropZone.querySelector(".change-photos-btn");
  if (!changeBtn) {
    changeBtn = document.createElement("button");
    changeBtn.className = "change-photos-btn";
    changeBtn.textContent = "Change";
    changeBtn.addEventListener("click", () => fileInput.click());
    dropZone.appendChild(changeBtn);
  }

  btnAppraise.disabled = false;
}

// ---- Result view reset helpers ----
function showResultLoading() {
  resultLoading.classList.remove("hidden");
  resultError.classList.add("hidden");
  appraisalOut.classList.add("hidden");
  appraisalOut.textContent = "";
  revisionPanel.classList.add("hidden");
  revisionInput.value = "";
  revisionChars.textContent = "0";
  resultActions.classList.add("hidden");
  saveStatus.classList.add("hidden");
  postSaveActions.classList.add("hidden");
  btnApprove.disabled = false;
  btnApprove.textContent = "✓ Approve & Save";
  streamBadge.textContent = "● Live";
  streamBadge.className = "badge-live";
  streamBadge.classList.remove("hidden");
}

function showResultError(msg) {
  resultLoading.classList.add("hidden");
  resultError.classList.remove("hidden");
  resultErrorMsg.textContent = msg;
  appraisalOut.classList.add("hidden");
  streamBadge.classList.add("hidden");
  setAppraiseBtnIdle();
}

function showResultText() {
  resultLoading.classList.add("hidden");
  resultError.classList.add("hidden");
  appraisalOut.classList.remove("hidden");
}

function setAppraiseBtnIdle() {
  btnAppraise.disabled = currentFiles.length === 0;
  btnLabel.textContent = "Appraise";
  btnSpinner.classList.add("hidden");
  isStreaming = false;
}

// ---- Core appraise function (called by button + retry) ----
async function runAppraisal() {
  if (!currentFiles.length || isStreaming) return;
  isStreaming = true;

  btnAppraise.disabled = true;
  btnLabel.textContent = "Analyzing…";
  btnSpinner.classList.remove("hidden");

  // Build images for result panel
  resultImages.innerHTML = "";
  for (const file of currentFiles) {
    const img = document.createElement("img");
    img.src = URL.createObjectURL(file);
    img.alt = "Specimen";
    resultImages.appendChild(img);
  }

  showResultLoading();
  showView(viewResult);

  currentFilenames = [];
  currentAppraisal = "";
  currentComment = userComment.value.trim();

  // Show submitted comment on result panel
  if (currentComment) {
    resultCommentText.textContent = currentComment;
    resultComment.classList.remove("hidden");
  } else {
    resultComment.classList.add("hidden");
  }

  const formData = new FormData();
  for (const file of currentFiles) formData.append("images", file);
  formData.append("comment", currentComment);

  let firstToken = false;

  try {
    let response;
    try {
      response = await fetch("/api/appraise", {
        method: "POST",
        body: formData,
        signal: AbortSignal.timeout(120_000), // 2-min hard timeout
      });
    } catch (err) {
      if (err.name === "TimeoutError") throw new Error("The request timed out. The server may be under load — please try again.");
      throw new Error("Could not reach the server. Check that it is running and refresh the page.");
    }

    if (!response.ok) {
      let detail = "";
      try { const j = await response.json(); detail = j.error || ""; } catch {}
      throw new Error(`Server error ${response.status}${detail ? ": " + detail : ""}. Please try again.`);
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    while (true) {
      let chunk;
      try {
        chunk = await reader.read();
      } catch {
        throw new Error("Connection dropped while streaming. Please retry.");
      }
      const { done, value } = chunk;
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop();

      let eventType = null;
      for (const line of lines) {
        if (line.startsWith("event: ")) {
          eventType = line.slice(7).trim();
        } else if (line.startsWith("data: ")) {
          let data;
          try { data = JSON.parse(line.slice(6)); } catch { continue; }

          if (eventType === "meta") {
            currentFilenames = data.filenames || [];
          } else if (eventType === "text") {
            if (!firstToken) { firstToken = true; showResultText(); }
            currentAppraisal += data;
            appraisalOut.textContent = currentAppraisal;
            appraisalOut.scrollTop = appraisalOut.scrollHeight;
          } else if (eventType === "done") {
            currentAppraisal = data.appraisal || currentAppraisal;
            currentFilenames = data.filenames || currentFilenames;
            if (data.comment !== undefined) currentComment = data.comment;
          } else if (eventType === "error") {
            throw new Error(data.error || "Appraisal failed. Please try again.");
          }
          eventType = null;
        }
      }
    }

    // Streaming finished successfully
    streamBadge.textContent = "✓ Complete";
    streamBadge.classList.add("done");
    resultSpecimenRow.classList.remove("hidden");
    resultActions.classList.remove("hidden");
    populateSpecimenDatalist();
    setAppraiseBtnIdle();

  } catch (err) {
    showResultError(err.message || "An unexpected error occurred.");
    showToast(err.message, "error", 5000);
    // stay on result view so user can retry; setAppraiseBtnIdle called inside showResultError
  }
}

btnAppraise.addEventListener("click", runAppraisal);
btnRetry.addEventListener("click", runAppraisal);

// ---- Revise ----
btnRevise.addEventListener("click", () => {
  revisionPanel.classList.remove("hidden");
  revisionInput.focus();
  resultActions.classList.add("hidden");
});

btnRevisionCancel.addEventListener("click", () => {
  revisionPanel.classList.add("hidden");
  revisionInput.value = "";
  revisionChars.textContent = "0";
  resultActions.classList.remove("hidden");
});

btnReappraise.addEventListener("click", () => runReappraisal());

async function runReappraisal() {
  const correction = revisionInput.value.trim();
  if (!correction || !currentFilenames.length || !currentAppraisal) return;

  const prevAppraisal = currentAppraisal;
  currentAppraisal = "";
  showResultLoading();

  let firstToken = false;

  try {
    let response;
    try {
      response = await fetch("/api/reappraise", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          filenames: currentFilenames,
          originalAppraisal: prevAppraisal,
          correction,
          comment: currentComment,
        }),
        signal: AbortSignal.timeout(120_000),
      });
    } catch (err) {
      if (err.name === "TimeoutError") throw new Error("The request timed out. Please try again.");
      throw new Error("Could not reach the server. Check that it is running.");
    }

    if (!response.ok) {
      let detail = "";
      try { const j = await response.json(); detail = j.error || ""; } catch {}
      throw new Error(`Server error ${response.status}${detail ? ": " + detail : ""}. Please try again.`);
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    while (true) {
      let chunk;
      try { chunk = await reader.read(); } catch { throw new Error("Connection dropped while streaming. Please retry."); }
      const { done, value } = chunk;
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop();

      let eventType = null;
      for (const line of lines) {
        if (line.startsWith("event: ")) {
          eventType = line.slice(7).trim();
        } else if (line.startsWith("data: ")) {
          let data;
          try { data = JSON.parse(line.slice(6)); } catch { continue; }

          if (eventType === "meta") {
            currentFilenames = data.filenames || currentFilenames;
          } else if (eventType === "text") {
            if (!firstToken) { firstToken = true; showResultText(); }
            currentAppraisal += data;
            appraisalOut.textContent = currentAppraisal;
            appraisalOut.scrollTop = appraisalOut.scrollHeight;
          } else if (eventType === "done") {
            currentAppraisal = data.appraisal || currentAppraisal;
          } else if (eventType === "error") {
            throw new Error(data.error || "Re-appraisal failed. Please try again.");
          }
          eventType = null;
        }
      }
    }

    streamBadge.textContent = "✓ Complete";
    streamBadge.classList.add("done");
    resultActions.classList.remove("hidden");

  } catch (err) {
    showResultError(err.message || "An unexpected error occurred.");
    showToast(err.message, "error", 5000);
  }
}

// ---- Approve / Reject / New ----
btnApprove.addEventListener("click", async () => {
  if (!currentFilenames.length || !currentAppraisal) return;

  btnApprove.disabled = true;
  btnApprove.textContent = "Saving…";

  try {
    const res = await fetch("/api/save", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ filenames: currentFilenames, appraisal: currentAppraisal, comment: currentComment, specimen_id: resultSpecimenId.value.trim() }),
      signal: AbortSignal.timeout(10_000),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Save failed");

    saveStatus.textContent = "✓ Appraisal saved to database";
    saveStatus.className = "save-status success";
    saveStatus.classList.remove("hidden");
    resultActions.classList.add("hidden");
    postSaveActions.classList.remove("hidden");
    showToast("Appraisal saved!", "success");
  } catch (err) {
    const msg = err.name === "TimeoutError" ? "Save timed out — please retry." : (err.message || "Save failed.");
    saveStatus.textContent = `✗ ${msg}`;
    saveStatus.className = "save-status error";
    saveStatus.classList.remove("hidden");
    btnApprove.disabled = false;
    btnApprove.textContent = "✓ Approve & Save";
    showToast(msg, "error");
  }
});

function resetToUpload() {
  fileInput.value = "";
  currentFiles = [];
  currentFilenames = [];
  currentAppraisal = null;
  currentComment = "";
  userComment.value = "";
  commentChars.textContent = "0";
  revisionPanel.classList.add("hidden");
  revisionInput.value = "";
  revisionChars.textContent = "0";
  previewImg.classList.add("hidden");
  previewImg.src = "";
  dropPlaceholder.classList.remove("hidden");
  dropZone.querySelector(".file-count-badge")?.remove();
  dropZone.querySelector(".change-photos-btn")?.remove();
  btnAppraise.disabled = true;
  postSaveActions.classList.add("hidden");
  saveStatus.classList.add("hidden");
  resultSpecimenRow.classList.add("hidden");
  resultSpecimenId.value = "";
  setUploadError(null);
  showView(viewUpload);
}

btnReject.addEventListener("click", resetToUpload);
btnNew.addEventListener("click", resetToUpload);
btnErrorNew.addEventListener("click", resetToUpload);
btnAppraiseAnother.addEventListener("click", resetToUpload);
btnViewDatabase.addEventListener("click", () => { activeTagFilter = null; activeSpecimenFilter = null; loadHistory(); showView(viewHistory); setActiveNav("library"); });

// ---- History ----
function historySkeletons() {
  historyList.innerHTML = "";
  const frag = document.createDocumentFragment();
  for (let i = 0; i < 3; i++) {
    const sk = document.createElement("div");
    sk.className = "history-skeleton";
    sk.innerHTML = `
      <div class="skeleton-img skeleton-line"></div>
      <div class="skeleton-body">
        <div class="skeleton-line w60"></div>
        <div class="skeleton-line w80"></div>
        <div class="skeleton-line w50"></div>
      </div>`;
    frag.appendChild(sk);
  }
  historyList.appendChild(frag);
}

async function loadHistory() {
  historySkeletons();
  historyPage = 0;
  try {
    const params = new URLSearchParams({ sort: historySort.value });
    if (activeTagFilter)      params.set("tag",         activeTagFilter);
    if (activeSpecimenFilter) params.set("specimen_id", activeSpecimenFilter);
    const res = await fetch(`/api/appraisals?${params}`, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new Error(`Server returned ${res.status}`);
    historyItems = await res.json();
    buildTagFilterBar();
    renderHistory();
  } catch (err) {
    const msg = err.name === "TimeoutError" ? "Request timed out." : (err.message || "Unknown error.");
    const errEl = document.createElement("p");
    errEl.className = "empty-msg";
    errEl.textContent = `Failed to load history: ${msg}`;
    historyList.innerHTML = "";
    historyList.appendChild(errEl);
    showToast("Could not load history.", "error");
  }
}

function buildTagFilterBar() {
  // Build from all loaded items (metadata only, so this is cheap)
  const allTags = [...new Set(historyItems.flatMap(i => i.tags || []))].sort();
  tagFilterBar.innerHTML = "";
  if (!allTags.length) return;
  for (const tag of allTags) {
    const chip = document.createElement("button");
    chip.className = "filter-tag-chip" + (activeTagFilter === tag ? " active" : "");
    chip.textContent = tag;
    chip.addEventListener("click", () => {
      activeTagFilter = activeTagFilter === tag ? null : tag;
      loadHistory(); // reload with server-side tag filter
    });
    tagFilterBar.appendChild(chip);
  }
}

function renderHistory() {
  historyList.innerHTML = "";
  if (!historyItems.length) {
    const p = document.createElement("p");
    p.className = "empty-msg";
    p.textContent = activeTagFilter ? `No appraisals tagged "${activeTagFilter}".` : "No saved appraisals yet.";
    historyList.appendChild(p);
    return;
  }
  const visible = historyItems.slice(0, PAGE_SIZE * (historyPage + 1));
  for (const item of visible) historyList.appendChild(createHistoryCard(item));

  // "Show more" button
  if (visible.length < historyItems.length) {
    const btn = document.createElement("button");
    btn.className = "btn-show-more";
    btn.textContent = `Show more (${historyItems.length - visible.length} remaining)`;
    btn.addEventListener("click", () => { historyPage++; renderHistory(); });
    historyList.appendChild(btn);
  }
}

function createHistoryCard(item) {
  const card = document.createElement("div");
  card.className = "history-card";

  // ── image column ──────────────────────────────────────────────────────────
  const imgWrap = document.createElement("div");
  imgWrap.className = "card-img-wrap";

  const img = document.createElement("img");
  img.src = "/uploads/" + encodeURIComponent(item.image_filenames[0]);
  img.alt = "Specimen";
  img.loading = "lazy";
  img.onerror = () => { img.style.height = "60px"; img.style.opacity = "0.3"; };
  imgWrap.appendChild(img);

  const extra = item.image_filenames.length - 1;
  if (extra > 0) {
    const badge = document.createElement("span");
    badge.className = "card-img-count";
    badge.textContent = `+${extra}`;
    imgWrap.appendChild(badge);
  }

  // ── body ──────────────────────────────────────────────────────────────────
  const body = document.createElement("div");
  body.className = "history-card-body";

  const dateEl = document.createElement("div");
  dateEl.className = "date";
  dateEl.textContent = new Date(item.created_at).toLocaleString();
  body.appendChild(dateEl);

  // grade + value badges
  if (item.grade || item.value) {
    const meta = document.createElement("div");
    meta.className = "card-meta";
    if (item.grade) {
      const g = document.createElement("span");
      g.className = "card-grade grade-" + item.grade.toLowerCase();
      g.textContent = item.grade;
      meta.appendChild(g);
    }
    if (item.value) {
      const v = document.createElement("span");
      v.className = "card-value";
      v.textContent = item.value;
      meta.appendChild(v);
    }
    body.appendChild(meta);
  }

  const snippetEl = document.createElement("div");
  snippetEl.className = "snippet";
  snippetEl.textContent = (item.snippet || "").replace(/\n/g, " ") + "…";
  body.appendChild(snippetEl);

  // tag chips
  const tags = item.tags || [];
  if (tags.length) {
    const chipsRow = document.createElement("div");
    chipsRow.className = "card-tag-chips";
    for (const tag of tags) {
      const chip = document.createElement("span");
      chip.className = "tag-chip";
      chip.textContent = tag;
      chipsRow.appendChild(chip);
    }
    body.appendChild(chipsRow);
  }

  // ── footer ────────────────────────────────────────────────────────────────
  const footer = document.createElement("div");
  footer.className = "history-card-footer";
  const deleteBtn = document.createElement("button");
  deleteBtn.className = "btn-delete";
  deleteBtn.textContent = "Delete";
  footer.appendChild(deleteBtn);

  card.appendChild(imgWrap);
  card.appendChild(body);
  card.appendChild(footer);

  imgWrap.addEventListener("click", () => openModal(item));
  body.addEventListener("click",    () => openModal(item));

  card.querySelector(".btn-delete").addEventListener("click", async (e) => {
    e.stopPropagation();
    if (!confirm("Delete this appraisal?")) return;
    const btn = e.currentTarget;
    btn.textContent = "Deleting…";
    btn.disabled = true;
    try {
      const res = await fetch(`/api/appraisals/${item.id}`, {
        method: "DELETE",
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) throw new Error();
      historyItems = historyItems.filter(i => i.id !== item.id);
      buildTagFilterBar();
      renderHistory();
      showToast("Appraisal deleted.", "info");
    } catch {
      btn.textContent = "Delete";
      btn.disabled = false;
      showToast("Failed to delete. Try again.", "error");
    }
  });

  return card;
}

function renderModalTagChips() {
  modalTagChips.innerHTML = "";
  for (const tag of currentModalItem.tags || []) {
    const chip = document.createElement("span");
    chip.className = "tag-chip removable";
    chip.textContent = tag;
    const x = document.createElement("button");
    x.className = "tag-remove";
    x.textContent = "×";
    x.setAttribute("aria-label", `Remove tag ${tag}`);
    x.addEventListener("click", () => removeModalTag(tag));
    chip.appendChild(x);
    modalTagChips.appendChild(chip);
  }
}

function renderModalTagSuggestions() {
  modalTagSuggs.innerHTML = "";
  const existing = new Set((currentModalItem.tags || []).map(t => t.toLowerCase()));
  for (const s of TAG_SUGGESTIONS) {
    if (existing.has(s.toLowerCase())) continue;
    const btn = document.createElement("button");
    btn.className = "tag-suggestion";
    btn.textContent = "+ " + s;
    btn.addEventListener("click", () => addModalTag(s));
    modalTagSuggs.appendChild(btn);
  }
}

async function saveModalTags() {
  try {
    const res = await fetch(`/api/appraisals/${currentModalItem.id}/tags`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tags: currentModalItem.tags }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) throw new Error();
    // sync historyItems
    const idx = historyItems.findIndex(i => i.id === currentModalItem.id);
    if (idx !== -1) historyItems[idx].tags = [...currentModalItem.tags];
    buildTagFilterBar();
    renderHistory();
  } catch {
    showToast("Failed to save tags.", "error");
  }
}

function addModalTag(tag) {
  const trimmed = tag.trim().slice(0, 50);
  if (!trimmed) return;
  if ((currentModalItem.tags || []).some(t => t.toLowerCase() === trimmed.toLowerCase())) return;
  currentModalItem.tags = [...(currentModalItem.tags || []), trimmed];
  renderModalTagChips();
  renderModalTagSuggestions();
  saveModalTags();
}

function removeModalTag(tag) {
  currentModalItem.tags = (currentModalItem.tags || []).filter(t => t !== tag);
  renderModalTagChips();
  renderModalTagSuggestions();
  saveModalTags();
}

async function openModal(item) {
  currentModalItem = { ...item, tags: [...(item.tags || [])] };
  modalTitle.textContent = `Appraisal — ${new Date(item.created_at).toLocaleString()}`;
  modalImages.innerHTML = "";
  for (const fn of item.image_filenames) {
    const img = document.createElement("img");
    img.src = `/uploads/${fn}`;
    img.alt = "Specimen";
    img.onerror = () => { img.style.opacity = "0.3"; img.style.height = "60px"; };
    modalImages.appendChild(img);
  }
  if (item.user_comment) {
    modalCommentText.textContent = item.user_comment;
    modalComment.classList.remove("hidden");
  } else {
    modalComment.classList.add("hidden");
  }
  renderModalTagChips();
  renderModalTagSuggestions();
  modalTagInput.value = "";
  modalSpecimenId.value = item.specimen_id || "";
  populateSpecimenDatalist();
  modalAppraisal.textContent = "Loading…";
  modalOverlay.classList.remove("hidden");

  try {
    const res = await fetch(`/api/appraisals/${item.id}`, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new Error();
    const full = await res.json();
    modalAppraisal.textContent = full.appraisal_text;
  } catch {
    modalAppraisal.textContent = "(Failed to load appraisal text.)";
  }
}

modalTagAdd.addEventListener("click", () => {
  addModalTag(modalTagInput.value);
  modalTagInput.value = "";
});
modalTagInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") { e.preventDefault(); addModalTag(modalTagInput.value); modalTagInput.value = ""; }
});

modalClose.addEventListener("click", () => modalOverlay.classList.add("hidden"));
modalOverlay.addEventListener("click", e => { if (e.target === modalOverlay) modalOverlay.classList.add("hidden"); });
document.addEventListener("keydown", e => {
  if (e.key === "Escape") {
    modalOverlay.classList.add("hidden");
    specimenModalOverlay.classList.add("hidden");
  }
});

// ---- Specimen datalist (shared by result view + modal) ----
async function populateSpecimenDatalist() {
  if (specimenIdList.children.length) return; // already populated
  try {
    const res = await fetch("/api/specimens?sort=id-asc", { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return;
    const items = await res.json();
    for (const s of items) {
      if (!s.specimen_id) continue;
      const opt = document.createElement("option");
      opt.value = s.specimen_id;
      opt.label = s.mineral ? `${s.specimen_id} — ${s.mineral}` : s.specimen_id;
      specimenIdList.appendChild(opt);
    }
  } catch { /* non-critical */ }
}

// Save specimen_id from history modal
async function saveModalSpecimenId() {
  if (!currentModalItem) return;
  const val = modalSpecimenId.value.trim().slice(0, 50);
  try {
    const res = await fetch(`/api/appraisals/${currentModalItem.id}/specimen_id`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ specimen_id: val }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) throw new Error();
    currentModalItem.specimen_id = val;
    const idx = historyItems.findIndex(i => i.id === currentModalItem.id);
    if (idx !== -1) historyItems[idx].specimen_id = val;
    showToast(val ? `Linked to ${val}` : "Specimen link cleared.", "success");
    // Invalidate datalist so it refreshes next time
    specimenIdList.innerHTML = "";
  } catch {
    showToast("Failed to save specimen link.", "error");
  }
}

modalSpecimenSave.addEventListener("click", saveModalSpecimenId);
modalSpecimenId.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); saveModalSpecimenId(); } });

// ---- Collection ----
let specimensData = [];
let editingSpecimenId = null;
let activeSpecimenFilter = null;

const specimenTbody          = document.getElementById("specimen-tbody");
const specimenEmpty          = document.getElementById("specimen-empty");
const specimenSearch         = document.getElementById("specimen-search");
const specimenSort           = document.getElementById("specimen-sort");
const btnAddSpecimen         = document.getElementById("btn-add-specimen");
const btnCollectionBack      = document.getElementById("btn-collection-back");
const specimenModalOverlay   = document.getElementById("specimen-modal-overlay");
const specimenModalTitle     = document.getElementById("specimen-modal-title");
const specimenModalClose     = document.getElementById("specimen-modal-close");
const specimenSaveBtn        = document.getElementById("specimen-save");
const specimenCancelBtn      = document.getElementById("specimen-cancel");
const specimenDeleteBtn      = document.getElementById("specimen-delete");

const sFields = {
  specimen_id:        document.getElementById("sf-specimen-id"),
  mineral:            document.getElementById("sf-mineral"),
  locality:           document.getElementById("sf-locality"),
  dimensions:         document.getElementById("sf-dimensions"),
  weight:             document.getElementById("sf-weight"),
  acquisition_source: document.getElementById("sf-acquisition-source"),
  acquisition_date:   document.getElementById("sf-acquisition-date"),
  purchase_price:     document.getElementById("sf-purchase-price"),
  estimated_value:    document.getElementById("sf-estimated-value"),
  condition:          document.getElementById("sf-condition"),
  treatment:          document.getElementById("sf-treatment"),
  uv_reaction:        document.getElementById("sf-uv-reaction"),
  notes:              document.getElementById("sf-notes"),
};

async function loadSpecimens() {
  const params = new URLSearchParams({ sort: specimenSort.value });
  const q = specimenSearch.value.trim();
  if (q) params.set("q", q);
  try {
    const res = await fetch(`/api/specimens?${params}`, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new Error();
    specimensData = await res.json();
    renderSpecimens();
  } catch {
    showToast("Failed to load collection.", "error");
  }
}

function renderSpecimens() {
  specimenTbody.innerHTML = "";
  if (!specimensData.length) {
    specimenEmpty.classList.remove("hidden");
    return;
  }
  specimenEmpty.classList.add("hidden");
  for (const s of specimensData) {
    const tr = document.createElement("tr");
    tr.className = "specimen-row";
    const cellValues = [
      s.specimen_id, s.mineral, s.locality, s.dimensions, s.weight,
      s.acquisition_date, s.purchase_price, s.estimated_value, s.condition,
    ];
    for (const val of cellValues) {
      const td = document.createElement("td");
      td.textContent = val || "—";
      tr.appendChild(td);
    }

    // Appraisal count
    const tdCount = document.createElement("td");
    if (s.appraisal_count > 0 && s.specimen_id) {
      const badge = document.createElement("button");
      badge.className = "appraisal-count-badge";
      badge.textContent = s.appraisal_count;
      badge.title = `View ${s.appraisal_count} appraisal${s.appraisal_count !== 1 ? "s" : ""}`;
      badge.addEventListener("click", (e) => {
        e.stopPropagation();
        activeSpecimenFilter = s.specimen_id;
        activeTagFilter = null;
        loadHistory();
        showView(viewHistory);
        setActiveNav("library");
      });
      tdCount.appendChild(badge);
    } else {
      tdCount.textContent = "—";
    }
    tr.appendChild(tdCount);

    const tdBtn = document.createElement("td");
    const editBtn = document.createElement("button");
    editBtn.className = "btn-ghost btn-sm";
    editBtn.textContent = "Edit";
    editBtn.addEventListener("click", (e) => { e.stopPropagation(); openSpecimenModal(s); });
    tdBtn.appendChild(editBtn);
    tr.appendChild(tdBtn);
    tr.addEventListener("click", () => openSpecimenModal(s));
    specimenTbody.appendChild(tr);
  }
}

function openSpecimenModal(specimen = null) {
  editingSpecimenId = specimen ? specimen.id : null;
  specimenModalTitle.textContent = specimen ? "Edit Specimen" : "Add Specimen";
  specimenDeleteBtn.classList.toggle("hidden", !specimen);
  for (const [key, el] of Object.entries(sFields)) {
    if (el) el.value = specimen ? (specimen[key] ?? "") : "";
  }
  specimenModalOverlay.classList.remove("hidden");
  sFields.mineral.focus();
}

function closeSpecimenModal() {
  specimenModalOverlay.classList.add("hidden");
  editingSpecimenId = null;
}

async function saveSpecimen() {
  const body = {};
  for (const [key, el] of Object.entries(sFields)) {
    body[key] = el ? el.value : "";
  }
  const url    = editingSpecimenId ? `/api/specimens/${editingSpecimenId}` : "/api/specimens";
  const method = editingSpecimenId ? "PUT" : "POST";
  try {
    const res = await fetch(url, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) throw new Error();
    closeSpecimenModal();
    loadSpecimens();
    showToast(editingSpecimenId ? "Specimen updated." : "Specimen added.", "success");
  } catch {
    showToast("Failed to save specimen.", "error");
  }
}

async function deleteSpecimen() {
  if (!editingSpecimenId) return;
  if (!confirm("Delete this specimen from the collection?")) return;
  try {
    const res = await fetch(`/api/specimens/${editingSpecimenId}`, {
      method: "DELETE",
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) throw new Error();
    closeSpecimenModal();
    loadSpecimens();
    showToast("Specimen deleted.", "info");
  } catch {
    showToast("Failed to delete specimen.", "error");
  }
}

specimenSort.addEventListener("change", loadSpecimens);
let specimenSearchTimer = null;
specimenSearch.addEventListener("input", () => {
  clearTimeout(specimenSearchTimer);
  specimenSearchTimer = setTimeout(loadSpecimens, 300);
});
btnAddSpecimen.addEventListener("click", () => openSpecimenModal());
btnCollectionBack.addEventListener("click", () => { resetToUpload(); setActiveNav("home"); });
specimenModalClose.addEventListener("click", closeSpecimenModal);
specimenCancelBtn.addEventListener("click", closeSpecimenModal);
specimenSaveBtn.addEventListener("click", saveSpecimen);
specimenDeleteBtn.addEventListener("click", deleteSpecimen);
specimenModalOverlay.addEventListener("click", e => { if (e.target === specimenModalOverlay) closeSpecimenModal(); });

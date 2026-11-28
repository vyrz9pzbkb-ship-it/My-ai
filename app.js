// My AI — a free chat that runs entirely in the browser with WebLLM.
import * as webllm from "https://esm.run/@mlc-ai/web-llm@0.2.88";

// Models offered in the selector. Sizes are approximate download sizes.
const MODEL_CHOICES = [
  { id: "Llama-3.2-1B-Instruct-q4f16_1-MLC", name: "Llama 3.2 1B", label: "Fast", size: "~1 GB" },
  { id: "Phi-3.5-mini-instruct-q4f16_1-MLC", name: "Phi 3.5 mini", label: "Balanced", size: "~2 GB" },
  { id: "Qwen2.5-Math-1.5B-Instruct-q4f16_1-MLC", name: "Qwen 2.5 Math 1.5B", label: "Math helper", size: "~1 GB" },
  { id: "Qwen2.5-7B-Instruct-q4f16_1-MLC", name: "Qwen 2.5 7B", label: "Smartest, needs a good GPU", size: "~5 GB" },
];
const STORAGE_KEY = "myai.model";
const SYSTEM_PROMPT =
  "You are a friendly, concise and helpful assistant. Answer clearly. " +
  "If you are not sure about something, say so.";

const $ = (id) => document.getElementById(id);
const els = {
  status: $("status"),
  model: $("model"),
  intro: $("intro"),
  introModel: $("intro-model"),
  introSize: $("intro-size"),
  load: $("load"),
  loader: $("loader"),
  loaderTitle: $("loader-title"),
  progress: $("progress"),
  progressBar: $("progress-bar"),
  progressPct: $("progress-pct"),
  progressText: $("progress-text"),
  unsupported: $("unsupported"),
  unsupportedDetail: $("unsupported-detail"),
  chat: $("chat"),
  messages: $("messages"),
  form: $("composer"),
  input: $("input"),
  send: $("send"),
  stop: $("stop"),
  newChat: $("new-chat"),
};

let engine = null;
let loadedModelId = null;
let loading = false;
let busy = false;
let history = [];

// ---------- Model list (validated against WebLLM's prebuilt config) ----------
const knownIds = new Set(webllm.prebuiltAppConfig.model_list.map((m) => m.model_id));

// If an ID isn't in this WebLLM version, pick the closest valid one:
// same family + quantization, preferring the one whose name shares the longest prefix.
function closestValidId(id) {
  if (knownIds.has(id)) return id;
  const quant = id.match(/-(q\w+?-MLC)$/)?.[1] ?? "q4f16_1-MLC";
  const family = id.split("-")[0];
  const candidates = [...knownIds].filter((k) => k.endsWith(quant) && k.startsWith(family));
  const pool = candidates.length ? candidates : [...knownIds].filter((k) => k.endsWith(quant));
  let best = null, bestScore = -1;
  for (const k of pool) {
    let n = 0;
    while (n < k.length && n < id.length && k[n] === id[n]) n++;
    if (n > bestScore) { best = k; bestScore = n; }
  }
  console.warn(`Model ${id} not found in WebLLM's prebuiltAppConfig; using ${best} instead.`);
  return best;
}

const MODELS = MODEL_CHOICES
  .map((m) => ({ ...m, id: closestValidId(m.id) }))
  .filter((m, i, arr) => m.id && arr.findIndex((x) => x.id === m.id) === i);
const DEFAULT_MODEL = MODELS[0].id;
const modelInfo = (id) => MODELS.find((m) => m.id === id) || MODELS[0];

function readSavedModel() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved && MODELS.some((m) => m.id === saved)) return saved;
  } catch {}
  return DEFAULT_MODEL;
}
function saveModel(id) {
  try { localStorage.setItem(STORAGE_KEY, id); } catch {}
}

function populateSelect(selected) {
  els.model.replaceChildren(
    ...MODELS.map((m) => {
      const opt = document.createElement("option");
      opt.value = m.id;
      opt.textContent = `${m.name} · ${m.label} (${m.size})`;
      opt.selected = m.id === selected;
      return opt;
    })
  );
  updateIntro(selected);
}

function updateIntro(id) {
  const m = modelInfo(id);
  els.introModel.textContent = m.name;
  els.introSize.textContent = m.size;
}

// ---------- WebGPU support ----------
async function checkWebGPU() {
  if (!("gpu" in navigator)) return "WebGPU isn't exposed by this browser.";
  try {
    const adapter = await navigator.gpu.requestAdapter();
    if (!adapter) return "No compatible GPU adapter was found.";
  } catch (e) {
    return "WebGPU failed to start: " + (e?.message || e);
  }
  return null;
}

function showUnsupported(detail) {
  els.intro.hidden = true;
  els.unsupported.hidden = false;
  els.model.disabled = true;
  els.unsupportedDetail.textContent = detail ? "Details: " + detail : "";
  els.status.textContent = "WebGPU not available";
  els.input.placeholder = "This browser doesn't support WebGPU";
}

// ---------- Model loading ----------
function setProgress(fraction, text) {
  const pct = Math.max(0, Math.min(100, Math.round(fraction * 100)));
  els.progressBar.style.width = pct + "%";
  els.progress.setAttribute("aria-valuenow", String(pct));
  els.progressPct.textContent = pct + "%";
  if (text) {
    els.progressText.textContent = text;
    els.progressText.title = text;
  }
}

function setChatEnabled(enabled) {
  els.input.disabled = !enabled;
  els.send.disabled = !enabled;
  els.newChat.disabled = !enabled;
  els.input.placeholder = enabled ? "Message My AI…" : "Loading model…";
}

async function loadEngine(id) {
  const onProgress = (report) => setProgress(report.progress ?? 0, report.text);
  if (!engine) {
    engine = await webllm.CreateMLCEngine(id, { initProgressCallback: onProgress });
  } else {
    engine.setInitProgressCallback(onProgress);
    await engine.reload(id);
  }
  loadedModelId = id;
}

function friendlyError(err) {
  const msg = String(err?.message || err || "");
  if (/memory|OOM|allocate|buffer size|maxStorageBufferBindingSize/i.test(msg))
    return "it looks like your device doesn't have enough GPU memory for it";
  if (/fetch|network|Failed to fetch|NetworkError/i.test(msg))
    return "the download was interrupted – check your connection";
  if (/quota|storage/i.test(msg))
    return "your browser ran out of storage space for the model";
  return "something went wrong while loading it";
}

// Load (or switch to) a model, with progress UI and fallback to the default model.
async function selectModel(id) {
  if (loading) return;
  if (id === loadedModelId) return;
  loading = true;
  if (busy) { try { await engine?.interruptGenerate(); } catch {} }

  const info = modelInfo(id);
  const switching = loadedModelId !== null;
  els.intro.hidden = true;
  els.loader.hidden = false;
  els.loaderTitle.textContent = `Loading ${info.name} (${info.size})…`;
  els.model.disabled = true;
  els.load.disabled = true;
  setChatEnabled(false);
  els.status.textContent = `Loading ${info.name}…`;
  setProgress(0, "Starting…");
  els.chat.scrollTop = 0;

  let ok = false;
  try {
    await loadEngine(id);
    ok = true;
  } catch (err) {
    console.error(err);
    const fallback = modelInfo(DEFAULT_MODEL);
    if (id !== DEFAULT_MODEL) {
      addMessage("error", `Sorry, ${info.name} couldn't be loaded – ${friendlyError(err)}. Switching to ${fallback.name} instead.`);
      els.loaderTitle.textContent = `Loading ${fallback.name} (${fallback.size})…`;
      setProgress(0, "Starting…");
      try {
        await loadEngine(DEFAULT_MODEL);
        id = DEFAULT_MODEL;
        ok = true;
      } catch (err2) {
        console.error(err2);
        addMessage("error", `${fallback.name} couldn't be loaded either – ${friendlyError(err2)}. Please reload the page to try again.`);
      }
    } else {
      addMessage("error", `Sorry, ${info.name} couldn't be loaded – ${friendlyError(err)}. Please try again.`);
    }
  }

  loading = false;
  els.loader.hidden = true;
  els.model.disabled = false;

  if (!ok) {
    loadedModelId = null;
    engine = null; // start fresh next time
    els.model.value = id;
    els.intro.hidden = false;
    els.load.disabled = false;
    els.load.textContent = "Try again";
    els.status.textContent = "Model not loaded";
    return;
  }

  saveModel(id);
  els.model.value = id;
  const loaded = modelInfo(id);
  els.status.textContent = `${loaded.name} · on-device`;
  setChatEnabled(true);
  resetConversation(
    switching
      ? `Switched to ${loaded.name}. Starting a fresh chat.`
      : `Hi! I'm ${loaded.name}, running right here in your browser. What would you like to talk about?`,
    switching
  );
  els.input.focus();
}

// ---------- Chat UI ----------
function addMessage(role, text = "") {
  const div = document.createElement("div");
  div.className = "msg " + role;
  div.textContent = text;
  els.messages.appendChild(div);
  scrollToBottom();
  return div;
}

function scrollToBottom() {
  els.chat.scrollTop = els.chat.scrollHeight;
}

function resetConversation(greeting, asNotice = false) {
  history = [{ role: "system", content: SYSTEM_PROMPT }];
  // Keep any error notices from a failed load visible above the new chat.
  [...els.messages.children].forEach((c) => { if (!c.classList.contains("error")) c.remove(); });
  if (greeting) addMessage(asNotice ? "notice" : "assistant", greeting);
}

function setBusy(value) {
  busy = value;
  els.send.hidden = value;
  els.stop.hidden = !value;
  els.newChat.disabled = value || !loadedModelId;
}

async function sendMessage(text) {
  if (!engine || !loadedModelId || busy || loading) return;
  addMessage("user", text);
  history.push({ role: "user", content: text });

  const bubble = addMessage("assistant");
  bubble.classList.add("typing");
  setBusy(true);

  let reply = "";
  try {
    const stream = await engine.chat.completions.create({
      messages: history,
      stream: true,
      temperature: 0.7,
      max_tokens: 1024,
    });
    for await (const chunk of stream) {
      const delta = chunk.choices[0]?.delta?.content || "";
      if (delta) {
        reply += delta;
        bubble.textContent = reply;
        scrollToBottom();
      }
    }
  } catch (err) {
    console.error(err);
    addMessage("error", "Something went wrong: " + (err?.message || err));
  } finally {
    bubble.classList.remove("typing");
    if (!reply.trim()) bubble.textContent = reply || "…";
    history.push({ role: "assistant", content: reply });
    setBusy(false);
    if (!loading) els.input.focus();
  }
}

function autoResize() {
  els.input.style.height = "auto";
  els.input.style.height = Math.min(els.input.scrollHeight, 160) + "px";
}

// ---------- Events ----------
els.load.addEventListener("click", () => selectModel(els.model.value));

els.model.addEventListener("change", () => {
  const id = els.model.value;
  updateIntro(id);
  if (loadedModelId) selectModel(id); // already chatting: switch now
  else saveModel(id);                 // not loaded yet: just remember the choice
});

els.form.addEventListener("submit", (e) => {
  e.preventDefault();
  const text = els.input.value.trim();
  if (!text || busy) return;
  els.input.value = "";
  autoResize();
  sendMessage(text);
});

els.input.addEventListener("input", autoResize);
els.input.addEventListener("keydown", (e) => {
  // Enter sends, Shift+Enter adds a new line (skip while composing with an IME).
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    els.form.requestSubmit();
  }
});

els.stop.addEventListener("click", () => engine?.interruptGenerate());

els.newChat.addEventListener("click", async () => {
  if (busy || loading) return;
  try { await engine?.resetChat(); } catch {}
  els.messages.replaceChildren();
  resetConversation("New chat started. How can I help?");
  els.input.focus();
});

// ---------- Startup ----------
(async () => {
  const initial = readSavedModel();
  populateSelect(initial);

  const problem = await checkWebGPU();
  if (problem) {
    showUnsupported(problem);
    return;
  }
  // If the chosen model is already cached from a previous visit, start loading right away.
  try {
    if (await webllm.hasModelInCache(initial)) selectModel(initial);
  } catch {}
})();

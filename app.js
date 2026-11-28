// My AI — a free chat that runs entirely in the browser with WebLLM.
import * as webllm from "https://esm.run/@mlc-ai/web-llm@0.2.88";

const MODEL_ID = "Llama-3.2-1B-Instruct-q4f16_1-MLC";
const SYSTEM_PROMPT =
  "You are a friendly, concise and helpful assistant. Answer clearly. " +
  "If you are not sure about something, say so.";

const $ = (id) => document.getElementById(id);
const els = {
  status: $("status"),
  intro: $("intro"),
  load: $("load"),
  progressWrap: $("progress-wrap"),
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
let busy = false;
let history = [{ role: "system", content: SYSTEM_PROMPT }];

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

async function loadModel() {
  els.load.disabled = true;
  els.load.textContent = "Loading…";
  els.progressWrap.hidden = false;
  els.status.textContent = "Downloading model…";
  setProgress(0, "Starting…");

  try {
    engine = await webllm.CreateMLCEngine(MODEL_ID, {
      initProgressCallback: (report) => setProgress(report.progress ?? 0, report.text),
    });
  } catch (err) {
    console.error(err);
    els.load.disabled = false;
    els.load.textContent = "Try again";
    els.status.textContent = "Failed to load model";
    setProgress(0, "Error: " + (err?.message || err));
    return;
  }

  setProgress(1, "Ready!");
  els.intro.hidden = true;
  els.status.textContent = "Llama 3.2 1B · on-device";
  els.input.disabled = false;
  els.send.disabled = false;
  els.newChat.disabled = false;
  els.input.placeholder = "Message My AI…";
  addMessage("assistant", "Hi! I'm running right here in your browser. What would you like to talk about?");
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

function setBusy(value) {
  busy = value;
  els.send.hidden = value;
  els.stop.hidden = !value;
  els.newChat.disabled = value;
}

async function sendMessage(text) {
  if (!engine || busy) return;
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
    els.input.focus();
  }
}

function autoResize() {
  els.input.style.height = "auto";
  els.input.style.height = Math.min(els.input.scrollHeight, 160) + "px";
}

// ---------- Events ----------
els.load.addEventListener("click", loadModel);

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
  if (busy) return;
  history = [{ role: "system", content: SYSTEM_PROMPT }];
  els.messages.replaceChildren();
  try { await engine?.resetChat(); } catch {}
  addMessage("assistant", "New chat started. How can I help?");
  els.input.focus();
});

// ---------- Startup ----------
(async () => {
  const problem = await checkWebGPU();
  if (problem) {
    showUnsupported(problem);
    return;
  }
  // If the model is already cached from a previous visit, start loading right away.
  try {
    if (await webllm.hasModelInCache(MODEL_ID)) loadModel();
  } catch {}
})();

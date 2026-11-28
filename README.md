# My AI

A free AI chat website that runs **entirely in your browser** using [WebLLM](https://github.com/mlc-ai/web-llm).
No API keys, no server, no build step.

- Model: `Llama-3.2-1B-Instruct-q4f16_1-MLC` (~0.9 GB, downloaded once and cached by the browser)
- Requires a browser with **WebGPU** (recent Chrome/Edge, Chrome on Android, Safari 26+)

## Files

- `index.html` – page markup
- `style.css` – mobile-friendly styles (light & dark)
- `app.js` – loads WebLLM from a CDN, shows download progress, streams replies

## Deploy on GitHub Pages

Settings → Pages → *Deploy from a branch* → `main` / `(root)`.

## Run locally

Any static server works, e.g.:

```bash
python3 -m http.server 8000
```

Then open http://localhost:8000.

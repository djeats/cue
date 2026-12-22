# Project: cue

Open-source Electron overlay: screen, mic and system audio go to an LLM (OpenAI, Anthropic or Gemini; bring your own key). Workspace map: `../CLAUDE.md`.

## Tech stack
- Electron 33.2.1, plain CommonJS JavaScript. No TypeScript, no bundler, no frontend framework.
- Node >=22.12 (`engines`). Runtime deps: `@anthropic-ai/sdk`, `openai`, `@google/genai`, `ws`, `lucide-static`.
- Packaging: `electron-builder` with `electron-builder.cjs` (not the `package.json` build field).
- License GPL-3.0-or-later.

## Commands
- `npm install` then `npm start` - run from source (`electron .`).
- `npm test` - `node --test test/*.test.js` (6 files: applink, llm, profile-context, prompts, resume-context, wav).
- `npm run dist:mac` / `npm run dist:win` - build a zip; `npm run pack` - unpacked dir build.
- No lint or format script exists.
- `verify.js` is an ad-hoc string-order check on `renderer/renderer.js`, not part of `npm test`.

## Layout
- `main.js` - main process: window, IPC, capture, content protection.
- `preload.js` - the only renderer bridge (`window.cue`).
- `renderer/` - UI (`index.html`, `renderer.js`, `styles.css`, audio worklets, `icons.js`).
- `src/` - main-process modules: `llm.js` (providers), `prompts.js`, `stt*.js` + `vad.js` (speech), `store.js`, `screen.js`, `*-context.js` (resume, profile, interview), `applink*.js`.
- `vendor/app-link/` - vendored code; see `VENDORED.md` there before editing.
- `scripts/` - postinstall (`rename-electron.js`) and icon helper. `test/` - `node:test` files.
- `dist/` - build output (gitignored).

## Conventions
- CommonJS `require`, no ESM. Small single-purpose modules in `src/`.
- Renderer talks to main only through preload IPC. Keep `contextIsolation: true` and `nodeIntegration: false`.
- Settings use a plain JSON file via `src/store.js`. It avoids native modules so `npm install` stays clean; do not add native deps.
- Tests use `node:test` and sit next to the pure logic (prompts, context builders, wav). Add one when you change those.
- Commits are short imperative or `fix:`/`feat:`/`docs:` style. CI (`.github/workflows/ci.yml`) runs tests on Node 18/20/22.

## Boundaries
- Never commit or read `cue-data.json` (userData): it holds API keys and the user's resume and interview prep. `.env*` is gitignored.
- Never log API keys or resume text.
- `setContentProtection` only works on Windows build >=19041 (guarded in `main.js`). Keep the guard. Screen hiding is best-effort and the README says so; do not claim it is guaranteed.
- Ask first before touching signing/notarization in `electron-builder.cjs`, `release.yml`, or version bumps: CI publishes releases.
- `.github/workflows/publik-patch-agent.yml` is an automated patch-agent workflow; ask before editing it.
- Do not edit `vendor/app-link/` or `dist/` by hand.
- Permission grants (mic, screen) reset after a rebuild; this is expected, not a bug.

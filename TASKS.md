# Delivery checklist

- [x] Phase 0 · Strict TypeScript, pnpm workspace, shared contracts, mock, esbuild and Vite.
- [x] Phase 1 · Registry, CLI probes, process limits, Codex JSONL and manual reviewer handoff.
- [ ] Phase 1 · Verify live runtime versions, Linux sandbox support, custom CLI configuration and optional SecretStorage-backed API keys. Current authentication uses the CLI.
- [x] Phase 2 · Sequential implementation, Git snapshot, accepted fixes, bounded review, approval, cancellation and interrupted state.
- [ ] Phase 2 · Configurable workflows, richer roles and detection of concurrent edits during writes.
- [x] Phase 3 · Activity Bar, task composer, agent profiles, logs, review, approval and settings.
- [ ] Phase 3 · Verify complete webview interaction in a desktop host. VSCodium server activated the view. CDN access blocked the embedded webview. Chromium exercised the bundled form separately.
- [x] Phase 4 · 14 deterministic tests, typecheck, lint, build, CI definition, VSIX packaging and install on VSCodium server.
- [ ] Phase 4 · Run the official Electron host suite when editor downloads are reachable. Validate Intel Monterey and live provider compatibility separately.

# Scroll

Offline-first PDF-to-Reel reader monorepo (Web, Android, iOS). Strict two-color black & white monochrome UI (`#000000` / `#FFFFFF`) with vertical `FlatList` paging.

## Repository Layout
- `frontend/` (`@scroll/mobile`) — Expo SDK 58 (RN 0.88.2, New Arch, Hermes, Web PWA), Expo Router (`/`, `/library`, `/convert`, `/saved`, `/settings`, `/reader/[id]`), Unistyles 3.9.1, Legend-State 2.1.15, `IndexedDB` (web) / `expo-sqlite` (mobile), PDF.js Web Worker integration
- `backend/` (`@scroll/api`) — Hono 5 + Drizzle ORM 0.45.4 on Cloudflare Workers (API scaffold)
- `engines/reel-core/` (`@scroll/reel-core`) — Pure TypeScript reflow, region-based layout, block, chunker, and pagination engine (zero RN/Node/DOM/Drizzle imports)
- `shared/contracts/` (`@scroll/contracts`) — Pure TypeScript + Zod 4 schemas and PDF security/resource limits
- `fixtures/pdf-corpus/` — Deterministic synthetic PDF regression corpus (24 fixtures; PDF binaries gitignored)

## Commands
```powershell
pnpm install
pnpm -r typecheck
pnpm -r test
pnpm --filter @scroll/mobile web          # Builds PDF worker + live browser preview at http://localhost:8081
pnpm --filter @scroll/mobile export:web   # Static web export + stamped SW
node frontend/scripts/generate-pdf-corpus.mjs
node frontend/scripts/test-browser-e2e.mjs
```

## Android Release Build Notes (Windows)
- Set `GRADLE_USER_HOME` (e.g., `E:\Gradle033`) to keep Gradle caches off `C:\`.
- RN 0.88.2 / Expo 58 uses Gradle `9.4.1`, `compileSdk 37`, `buildTools 37.0.0`, `ndk 27.1.12297006`.
```powershell
cd frontend\android
$env:ORG_GRADLE_PROJECT_reactNativeArchitectures = 'arm64-v8a'
.\gradlew.bat :app:assembleRelease --no-daemon
```

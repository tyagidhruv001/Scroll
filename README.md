# Scroll

Offline-first PDF-to-Reel reader monorepo (Android, iOS, Web). Strict two-color black & white monochrome UI (`#000000` / `#FFFFFF`) with vertical `FlatList` paging locked from T0-2 benchmarks.

## Workspace Layout
- `apps/mobile` — Expo SDK 58 (RN 0.88.2, New Arch, Hermes, CNG/Dev Client), Expo Router (`/` Library, `/reader/[id]` Reels Reader, `/settings` Settings), Unistyles 3.9.1, Legend-State 2.1.15 (ephemeral UI state only), `expo-sqlite` (mobile) / `IndexedDB` (web)
- `apps/api` — Hono 5 + Drizzle ORM 0.45.4 on Cloudflare Workers (Stage 2 backend scaffold)
- `packages/contracts` — Pure TypeScript + Zod 4 schemas (no RN/Node/Drizzle imports)
- `packages/reel-core` — Pure TypeScript reflow engine core (no RN/Node/DOM/Drizzle imports)
- `fixtures/pdf-corpus` — Local PDF test corpus placeholder (PDF binaries are gitignored)

## Commands
```powershell
pnpm install
pnpm -r typecheck
pnpm -r test
pnpm --filter @scroll/mobile web          # Live browser preview at http://localhost:8081
pnpm --filter @scroll/mobile export:web   # Static web export check
```

## Android Release Build Notes (Windows)
- `apps/mobile/plugins/withWindowsCmake.js` automatically configures CMake `4.4.5` (`ninja 1.13.0` + `-DCMAKE_POLICY_VERSION_MINIMUM=3.5`) during `expo prebuild --clean` to avoid AGP's default CMake `3.22.1` / Ninja `1.10.2` 260-char path failure.
- Set `GRADLE_USER_HOME` (e.g., `E:\gradle033`) to keep Gradle caches off `C:\`.
```powershell
cd apps\mobile
npx expo prebuild --platform android --clean
cd android
$env:ORG_GRADLE_PROJECT_reactNativeArchitectures = 'arm64-v8a'
$env:ORG_GRADLE_PROJECT_ndkVersion = '29.0.13846066'
$env:ORG_GRADLE_PROJECT_buildToolsVersion = '36.0.0'
.\gradlew.bat assembleRelease --no-daemon
```

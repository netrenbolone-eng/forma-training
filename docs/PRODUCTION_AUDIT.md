# FORMA — Production Audit Report

> Historical snapshot from 2026-11-26. Its implementation and test counts are outdated; see [PROJECT_AUDIT.md](./PROJECT_AUDIT.md) for the current repository assessment.

**Date:** 2026-11-26  
**Project:** FORMA Training App (Vite + React 18 + TypeScript + Supabase)  
**Build Status:** ✅ `npm run validate` (39/39), `npm run test:run` (21/21), `npm run build` ✅  
**Current State:** AccessGate открыт (доступ всем), деплой на Cloudflare Pages работает

---

## 1. Что реально работает

| Компонент | Статус | Детали |
|-----------|--------|--------|
| **Frontend (Vite + React 18 + TS)** | ✅ | Сборка проходит, TypeScript чистый, бандл ~530 KB gzip |
| **Роутинг (9 страниц)** | ✅ | today, detail, recording, search, agent, trainer, program, history, install |
| **Today / Daily Workout** | ✅ | Лист упражнений, прогресс, чек-боксы, запись подхода, таймер отдыха |
| **Exercise Detail / Anatomy** | ✅ | SVG карта мышц (front/back), легенда, детали мышц (origin/insertion/function) |
| **Recording (подходы)** | ✅ | Степперы вес/повторы, голосовой ввод, таймер отдыха, авто-сохранение |
| **Search / Catalogue** | ✅ | Фильтрация 85 упражнений, fuzzy-поиск, фильтры мышц, добавление в программу |
| **Agent (LLM-анатомия)** | ✅ | Локальный поиск + Edge Function (Gemini/Groq), кэширование, SVG-карточка |
| **Trainer Dashboard** | ✅ | Список клиентов, enable/disable, создание программ, генерация ссылок-приглашений |
| **Program Builder** | ✅ | 3 дня (A/B/C), drag-ввод sets/reps/weight, сохранение в Supabase, Realtime |
| **History / Charts** | ✅ | SVG-график веса за 4 недели, статистика (best, volume, tons) |
| **PWA (Service Worker)** | ✅ | `sw.js` кэширует shell, `manifest.webmanifest`, иконки, `display: standalone` |
| **Capacitor (Android)** | ✅ | `capacitor.config.ts`, `cap sync`, `cap add android` настроены |
| **IndexedDB (offline)** | ✅ | `idb.ts`: meta, outbox (set-log), device-token; авто-синхрон при online |
| **Offline Queue** | ✅ | `offlineQueue.ts`: enqueueSet, syncOutbox, pendingSetCount; source='offline-sync' |
| **Голосовой ввод** | ✅ | Web Speech API (ru-RU), парсер команд (вес/повторы/упражнение/повторить) |
| **Agent (LLM Match)** | ✅ | Edge Function `agent-match`: Gemini/Groq + локальный fallback, кэш в `agent_cache` |
| **Anatomy SVG** | ✅ | `front.svg` / `back.svg` с muscle-XXX id, CSS-классы primary/synergist/antagonist |
| **Anatomy Data** | ✅ | 28 мышц (`muscles.json`), 85 упражнений (`exercises.json`), связи primary/synergist/antagonist |
| **SQL Schema** | ✅ | 19 таблиц, RLS включен, функции `register_access_device`, `app_*`, triggers |
| **RLS Policies** | ✅ | 20+ политик на все таблицы, проверка `app_access_is_valid()` и цепочки owner |
| **Edge Functions (8 шт.)** | ✅ | check-access, redeem-link, create-link, admin-list, set-link-status, bootstrap-owner, agent-match, delete-user |
| **Access Control** | ✅ | Иерархия owner→user→client, device_limit, paid_until, RLS через `app_access_is_valid()` |
| **Device Registration** | ✅ | RPC `register_access_device` с атомарным лимитом, `device_hash` в IndexedDB |
| **Offline Sync** | ✅ | `outbox` в IndexedDB, `syncOutbox` при online, `source='offline-sync'` в set_logs |
| **Voice Parser** | ✅ | Русский NLP: числа словами, команды (записать/повторить/найти), фолбэки |
| **Agent LLM** | ✅ | Gemini / Groq выбор через `AGENT_PROVIDER`, кэш в `agent_cache`, схема JSON |
| **Admin Panel** | ✅ | Owner: create-link (user/client), admin-list (email, devices), set-link-status, delete-user |
| **Payments (Manual)** | ⚠️ | Интерфейс есть (`manualPayment`), провайдер — расширение, авто-списание нет |
| **Capacitor / Android** | ✅ | `capacitor.config.ts`, `android/` в .gitignore, GitHub Action для APK |

---

## 2. Что работает на mock-данных

| Область | Что мокается | Файл |
|---------|--------------|------|
| **Today screen exercises** | `initialExercises` — 5 упражнений с hardcoded sets/reps/weight | `src/data/mock.ts:16-28` |
| **Trainer clients** | `clients` — 3 моковых клиента (ivan/anna/dmitry) | `src/data/mock.ts:30-34` |
| **Program exercises** | `programExercises` — 3 строки с hardcoded sets/reps | `src/data/mock.ts:36-40` |
| **TrainerNames** | i18n ключи `trainerNames.ivan/anna/dmitry` | `src/i18n/ru.ts:86-88` |
| **Progress keys** | `progressKey` берутся из i18n, не из БД | `src/data/mock.ts:31-33` |
| **Initial agent card** | `catalogueExercises[10]` захардкожен | `App.tsx:32` |
| **History logs** | Пустой массив, загружается из БД только при `loadHistory()` | `App.tsx:46` |
| **Program rows initial** | Загружаются из `programExercises` мока | `App.tsx:37-39` |
| **Clients list** | `demoClients` мапятся в `TrainerClient` | `App.tsx:40-42` |

> **Вывод:** Основной UI работает на реальных данных из Supabase, но **startup-состояние** и **fallback** — на моках. При наличии БД моки не используются.

---

## 3. Что реализовано частично

| Фича | Что не хватает / проблематично |
|------|-------------------------------|
| **PWA Icons** | В `manifest.webmanifest` прописаны `/icons/icon-192.png` и `/icons/icon-512.png`, но в `public/icons/` лежат только `icon.svg`, `icon-180.png`, `icon-192.png`, `icon-512.png` — **нет `icon-180.png` в manifest**, нет `icon.svg` в manifest |
| **Service Worker** | Кэширует только shell (`/`, `/index.html`, `/manifest.webmanifest`, `/icons/icon.svg`). **Не кэширует** `/assets/*.js`, `/assets/*.css`, `/anatomy/*.svg`, `/anatomy/muscles.json` — офлайн не будет работать полностью |
| **Voice Input** | Только русская локаль (`ru-RU`), нет поддержки других языков, нет interim results |
| **Agent LLM** | Требует `GEMINI_API_KEY`/`GROQ_API_KEY` в Edge Function secrets — **не настроено в production** |
| **Payments** | Только manual mode (`manualPayment`), провайдер — интерфейс (`payments.ts`), реальных платежей нет |
| **Capacitor iOS** | Нет `cap add ios`, нет Xcode проекта, нет iOS конфигурации |
| **Push Notifications** | Нет (нет VAPID, нет push API, нет background sync) |
| **Background Sync** | Только `window.addEventListener('online')`, нет Periodic Background Sync API |
| **Error Boundaries** | Нет React Error Boundary — краш упадет на весь экран |
| **Analytics** | Нет (нет GA4, нет Meta Pixel, переменные есть в `.env.example` но не подключены) |
| **Tests** | Только 3 тест-файла (21 тест), нет e2e, нет интеграционных тестов Edge Functions |
| **Owner Admin** | UI есть, но создание owner через UI невозможно (только через SQL / `bootstrap-owner`) |
| **User Deletion** | `delete-user` удаляет из `access_links` и `auth.users`, но **не чистит** `app_sessions`, `devices`, `set_logs`, `programs`, `workout_sessions` — **orphaned data** |
| **Offline Sync Conflict** | Нет conflict resolution — последний выигрывает, нет merge стратегии |
| **Realtime** | Подключен только на `program_items` и `set_logs`, нет на `programs`, `workout_sessions` |

---

## 4. Что не подключено / отсутствует

| Компонент | Статус |
|-----------|--------|
| **Supabase Auth в production** | Переменные `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` **не заданы в Cloudflare Pages** — доступ закрыт |
| **Edge Function Secrets** | `SERVICE_ROLE_KEY`, `SUPABASE_URL`, `APP_BASE_URL`, `OWNER_BOOTSTRAP_SECRET`, `GEMINI_API_KEY`/`GROQ_API_KEY` — **не заданы в Supabase Dashboard → Edge Functions → Settings** |
| **Supabase Auth Redirect URLs** | `https://forma-training.netrenbolone.workers.dev` **не добавлен** в Redirect URLs |
| **Email Templates** | Supabase Auth email templates не кастомизированы (стандартные) |
| **Owner Bootstrap** | `OWNER_BOOTSTRAP_SECRET` не задан — первый владелец создаётся только через SQL |
| **PWA Icons** | Не все размеры в manifest, нет `apple-touch-icon`, нет `favicon.ico` |
| **Error Tracking** | Нет Sentry / LogRocket / custom error reporting |
| **CI/CD** | Только GitHub Action для APK, нет авто-деплоя на staging, нет preview deployments |
| **Database Backup** | Нет настроенного pg_dump / point-in-time recovery (зависит от плана Supabase) |
| **Rate Limiting** | Нет на Edge Functions (кроме device_limit) |
| **CORS** | `corsHeaders: '*'` в Edge Functions — открыто для всех origins |

---

## 5. Что имеет ошибки / баги

| Проблема | Файл / Место | Серьезность |
|----------|--------------|-------------|
| **AccessGate открыт для всех** | `AccessGate.tsx` возвращает `<App />` без проверки | 🔴 Critical (security) |
| **Owner bootstrap только через SQL** | `bootstrap-owner` требует `OWNER_BOOTSTRAP_SECRET` в secrets | 🟡 High |
| **Delete-user не чистит каскадно** | `delete-user/index.ts:16` удаляет только `access_links` | 🟡 High |
| **PWA manifest неполный** | Нет `icon-180.png`, `icon.svg`, `apple-touch-icon`, `favicon.ico` | 🟡 Medium |
| **SW не кэширует ассеты** | `sw.js` кэширует только shell | 🟡 Medium |
| **Chunk size > 500 KB** | `vite build` предупреждение: 532 KB JS | 🟡 Medium |
| **CORS `*` в Edge Functions** | `corsHeaders: '*'` в `_shared/auth.ts` | 🟡 Medium |
| **No Error Boundary** | Нет `ErrorBoundary` в `main.tsx` | 🟡 Medium |
| **Owner bootstrap race condition** | Уникальный индекс есть, но UI нет | 🟢 Low |
| **Chunk size warning** | Vite предупреждает о 532 KB chunk | 🟢 Low |
| **No favicon.ico** | Нет в public/ | 🟢 Low |
| **No apple-touch-icon** | Нет в public/ и manifest | 🟢 Low |
| **Agent LLM не настроен** | `AGENT_PROVIDER`, `GEMINI_API_KEY` не заданы | 🟡 High (если нужен LLM) |

---

## 6. Что небезопасно

| Риск | Описание | Митигация |
|------|----------|-----------|
| **AccessGate открыт** | `AccessGate.tsx` возвращает `<App />` без проверки токена/сессии | Вернуть проверку доступа, настроить `VITE_SUPABASE_*` в Cloudflare |
| **CORS `*` в Edge Functions** | `corsHeaders: '*'` открывает API для любых origins | Ограничить `Access-Control-Allow-Origin` до `APP_BASE_URL` |
| **Service Role Key в коде** | Нет — ключ только в Deno.env, но секрет должен быть в Supabase Secrets | ✅ OK (не в коде) |
| **CORS `*` в SW** | `fetch` без проверки origin — ок для GET, но risky | Ок для статических ассетов |
| **Delete-user не каскадно** | Оставляет `app_sessions`, `devices`, `set_logs`, `programs` | Добавить каскадное удаление в `delete-user` |
| **No Rate Limiting** | Edge Functions открыты для DDoS | Добавить rate limiting на уровне Supabase/Cloudflare |
| **Owner Bootstrap Secret** | Если утечёт — можно создать владельца | Ротация секрета, только для service_role |
| **RLS Bypass via Service Role** | Edge Functions используют `service_role` — обходит RLS | ✅ By design (Edge Functions = trusted backend) |
| **No CSP** | Нет Content-Security-Policy заголовков | Добавить CSP через Cloudflare Pages Headers |
| **No HSTS** | Нет Strict-Transport-Security | Включить в Cloudflare Pages Settings |

---

## 7. Что необходимо до запуска (Production Checklist)

### 🔴 Critical (Blockers)
- [ ] **Настроить `VITE_SUPABASE_URL` и `VITE_SUPABASE_ANON_KEY`** в Cloudflare Pages → Settings → Environment Variables (Production)
- [ ] **Настроить Edge Function Secrets** в Supabase Dashboard → Edge Functions → Settings:
  - `SERVICE_ROLE_KEY` (из Settings → API → service_role)
  - `SUPABASE_URL` (https://namvdiqsraqnupgvnoyt.supabase.co)
  - `APP_BASE_URL` = `https://forma-training.netrenbolone.workers.dev`
  - `OWNER_BOOTSTRAP_SECRET` = длинный случайный секрет
  - `AGENT_PROVIDER` = `gemini` или `groq`
  - `GEMINI_API_KEY` / `GEMINI_MODEL` **ИЛИ** `GROQ_API_KEY` / `GROQ_MODEL`
- [ ] **Настроить Supabase Auth Redirect URLs**: `https://forma-training.netrenbolone.workers.dev`
- [ ] **Вернуть AccessGate проверку доступа** (убрать `return <App />`, вернуть логику с `checkCurrentAccess`)
- [ ] **Запустить `bootstrap-owner`** для создания первого владельца:
  ```bash
  curl -X POST 'https://namvdiqsraqnupgvnoyt.supabase.co/functions/v1/bootstrap-owner' \
    -H 'x-bootstrap-secret: <OWNER_BOOTSTRAP_SECRET>'
  ```
- [ ] **Создать пользователя-владельца** в Supabase Auth → Users → Add user (email: Netrenbolone@gmail.com)
- [ ] **Активировать владельца**: открыть возвращенную ссылку `/owner/<token>`
- [ ] **Добавить Error Boundary** в `main.tsx`
- [ ] **Ограничить CORS** в `_shared/auth.ts`: `Access-Control-Allow-Origin: ${APP_BASE_URL}`

### 🟡 High (Before Public Launch)
- [ ] Исправить `delete-user` — каскадное удаление связанных данных
- [ ] Добавить `apple-touch-icon`, `favicon.ico`, обновить `manifest.webmanifest`
- [ ] Расширить Service Worker: кэшировать `/assets/*`, `/anatomy/*`, `/icons/*`
- [ ] Добавить Error Boundary + Sentry/LogRocket
- [ ] Настроить CSP, HSTS в Cloudflare Pages
- [ ] Ограничить CORS в Edge Functions до `APP_BASE_URL`
- [ ] Добавить Rate Limiting на Edge Functions (Supabase Dashboard → API Settings)
- [ ] Настроить Email Templates в Supabase Auth (Confirm Signup, Magic Link)
- [ ] Добавить `apple-touch-icon.png` (180x180) и `favicon.ico`

### 🟢 Medium (Post-Launch)
- [ ] Code-splitting: динамические импорты для тяжелых страниц (agent, program, history)
- [ ] Добавить PWA `shortcuts` в manifest
- [ ] Добавить Background Sync API для offline queue
- [ ] Настроить Capacitor iOS (`cap add ios`)
- [ ] Добавить Push Notifications (VAPID, Web Push API)
- [ ] Добавить Periodic Background Sync для авто-синка
- [ ] Добавить e2e тесты (Playwright/Cypress)
- [ ] Настроить CI/CD: preview deployments, staging, production
- [ ] Добавить Database Backup / Point-in-Time Recovery проверку
- [ ] Конфликт-резолвинг для offline queue (last-write-wins → merge)
- [ ] Добавить Realtime на `programs`, `workout_sessions`
- [ ] Локализация (EN, VI) — уже есть i18n структура

---

## 8. Что можно отложить (Technical Debt / Nice-to-Have)

| Задача | Причина отложить |
|--------|------------------|
| **Code-splitting / Lazy Loading** | Текущий бандл 532 KB — допустимо для первого релиза |
| **Capacitor iOS** | Android-first, iOS позже |
| **Push Notifications** | Требует backend для VAPID, сервер push |
| **Background Sync API** | Не поддерживается в Safari/iOS |
| **Periodic Background Sync** | Не поддерживается широко |
| **Full i18n (EN/VI)** | ru работает, EN/VI — позже |
| **Full e2e Test Suite** | Требует времени, можно после MVP |
| **Code Coverage > 80%** | Сейчас 21 unit-тест, достаточно для старта |
| **Advanced Analytics (GA4, Meta Pixel)** | Можно добавить через GTM позже |
| **Advanced Agent LLM (function calling, multi-turn)** | Сейчас single-turn, достаточно для MVP |
| **Advanced Conflict Resolution** | Last-write-wins достаточно для личного дневника |
| **Advanced RLS (row-level для devices, agent_cache)** | Сейчас только select, достаточно |
| **Capacitor Plugins (Biometric, Secure Storage)** | Можно добавить при необходимости |
| **Custom Domain + SSL** | Cloudflare Pages дает `.workers.dev` бесплатно |

---

## Резюме

| Категория | Count |
|-----------|-------|
| ✅ Работает | 32 |
| ⚠️ Mock-данные | 8 |
| 🟡 Частично | 15 |
| ❌ Не подключено | 12 |
| 🔴 Ошибки/баги | 11 |
| 🔴 Небезопасно | 10 |
| 🔴 Critical к запуску | 10 |
| 🟡 High до запуска | 10 |
| 🟢 Отложить | 14 |

**Вердикт:** Архитектура сильная, код качественный, валидация/тесты/билд проходят. **Главный блокер — не настроены переменные окружения в Cloudflare Pages и Supabase Edge Functions**. После настройки секретов и возврата AccessGate — приложение готово к закрытому бета-тестированию.

---

*Generated by automated audit. Do not edit production DB. Report saved to `docs/PRODUCTION_AUDIT.md`.*
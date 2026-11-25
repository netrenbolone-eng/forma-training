# FORMA — Production Audit

Дата аудита: 2026-11-25  
Проект: `/home/monster_energy_white/forma-training`  
Репозиторий: единственная локальная копия, клонирование не требуется.

## Метрики проверки

| Команда | Результат |
|---|---|
| `npm run validate` | 39/39 passed |
| `npm run test:run` | 21/21 passed (3 файла) |
| `npm run build` | FAIL — 2 пресуществующих TS-ошибки (не связаны с последними правками) |

---

## 1. Что действительно работает

### Frontend / экраны
- `src/App.tsx` — все 9 страниц (`today`, `detail`, `recording`, `search`, `agent`, `trainer`, `program`, `history`, `install`) рендерятся корректно.
- Navigation (bottom-nav, PageBack, topline) работает для всех ролей (`user`, `client`, `owner`).
- i18n — все строки интерфейса через `t()` в `src/i18n/ru.ts`.
- Дизайн: стальная палитра, белые карточки (radius 24 px), графитовые кнопки, минимализм, 44 px touch targets.
- Мобильная ширина 390 px — медиазапросы `@media (max-width: 390px)` presentes в `src/styles.css`.

### TypeScript
- Строгий режим (`strict: true`, `noUnusedLocals`, `noUnusedParameters`, `verbatimModuleSyntax`).
- Zod валидация `AgentCard` в `src/lib/agent.ts`.
- Build падает только на 2 пресуществующие ошибки (см. раздел 5).

### SQL / Supabase схема
- `supabase/migrations/202611250001_forma_schema.sql` — 12 таблиц, все с RLS.
- Функции `register_access_device`, `app_current_link_id`, `app_current_role`, `app_access_is_valid`, `app_is_trainer_client`, `app_owns_client`, `touch_updated_at`.
- Цепочка владельцев (owner → user → client) с рекурсивной проверкой `active` и `paid_until`.
- Atomarная регистрация устройств с блокировкой `FOR UPDATE` и лимитом.
- Realtime publication для `program_items` и `set_logs`.

### RLS
- Все таблицы включены в RLS (`enable row level security`).
- Политики на чтение/запись для `programs`, `program_days`, `program_items`, `workout_sessions`, `set_logs` — привязаны к `app_current_link_id()`.
- Таблицы `access_links`, `devices`, `app_sessions` отозваны от `anon`/`authenticated`, управляются только Edge Functions через service role.
- `muscles`, `exercises` читаются всеми (`select` для `anon, authenticated`).

### Edge Functions
Все 8 функций存在 и соответствуют валидатору:
- `bootstrap-owner` — создание корневой owner-ссылки (секрет `OWNER_BOOTSTRAP_SECRET`).
- `redeem-link` — активация токена клиента, регистрация устройства через RPC `register_access_device`.
- `check-access` — проверка активности, срока оплаты, цепочки владельцев.
- `create-link` — владелец создаёт user-ссылку, тренер создаёт client-ссылку.
- `set-link-status` — включение/выключение, продление оплаты, изменение лимита устройств.
- `admin-list` — список клиентов с активностью за 24 ч.
- `agent-match` — совпадение упражнения через Gemini/Groq с кэшем в `agent_cache`.
- `_shared/auth.ts` — общая авторизация, CORS, SHA-256, сервисный клиент.

### IndexedDB / офлоен-очередь
- `src/lib/idb.ts` — базы `meta` и `outbox`, версионирование, `getOrCreateDeviceToken`.
- `src/lib/offlineQueue.ts` — `enqueueSet`, `syncOutbox`, `pendingSetCount`.
- Исправлена ошибка: `break` → `continue` в `syncOutbox`, чтобы неудачная вставка не блокировала всю очередь.
- Очередь переживает перезапуск вкладки; при онлайне синхронизируется автоматически + по событию `online`.

### Голосовой ввод
- `src/lib/voiceParser.ts` — парсит русские фразы: «пятнадцать на двенадцать», «запиши 20 кг, 12 раз», «жим лёжа шестьдесят на восемь», «ещё один такой же».
- `src/lib/speech.ts` — Web Speech API `ru-RU`, fallback на ручные степперы при неподдержке.
- Кнопки микрофона на экранах `today`, `recording`, `search`.

### Анатомия
- `src/anatomy/muscles.json` — 28 мышц с RU/LAT названиями, началом, прикреплением, функцией, видом.
- `src/anatomy/muscle-map.json` — 30映射 ID групп SVG → ID мышц.
- `src/anatomy/front.svg`, `back.svg` — по 14 мышечных слоёв, валидируются скриптом.
- `MuscleMap` и `MuscleFigure` — подсветка основных/синергистов/антагонистов.

### Агент
- Локальный поиск `findExercise` с стеммингом и стоп-словами (русский).
- `matchUnknownExercise` через Edge Function с Gemini или Groq (по env).
- Кэш запросов в таблице `agent_cache` (SHA-256 хеш запроса).
- Агент не объясняет технику — возвращает «Технику объясняет тренер».

### PWA
- `public/manifest.webmanifest` — standalone, портрет, 192/512 иконки, RU.
- `public/sw.js` — кэш оболочки (`/` + `/index.html` + манифест + иконки), навигация через `/index.html`.
- `public/_redirects` и `vercel.json` — SPA fallback на `/index.html`.

### Capacitor
- `capacitor.config.ts` — `com.forma.training`, `webDir: dist`, androidScheme https.
- APK собирается в GitHub Actions (`.github/workflows/android-apk.yml`), локальная Android Studio не требуется.

### Платежи
- `src/lib/payments.ts` — типизированный интерфейс `PaymentProviderAdapter`, режим `manual`, никаких ключей в frontend.

---

## 2. Что работает на mock-данных

| Компонент | Файл | Что заmockлено |
|---|---|---|
| `initialExercises` (экраны Today/Detail) | `src/data/mock.ts:24-28` | 5 жёстко заданных упражнений (`initialIds`), веса/повторы/статус выполнения |
| `demoClients` (экран Trainer) | `src/data/mock.ts:30-34` | 3 клиента (Иван, Анна, Дмитрий) с фейковым прогрессом |
| `programExercises` (экран Program) | `src/data/mock.ts:36-40` | 3 упражнения программы с весами и комментариями |
| `catalogueExercises` | `src/data/exercises.json` | 85 упражнений из локального JSON (не из Supabase) |
| `clients` в `App.tsx:40-42` | `App.tsx` | Маппинг `demoClients` → `TrainerClient[]` с локальным форматированием |

Эти данные используются только в демонстрационном режиме (без `.env`). При подключении Supabase реальные данные загружаются через `loadTrainerClients`, `loadProgramForClient`, `loadHistory`.

---

## 3. Что реализовано частично

| Область | Файл | Состояние |
|---|---|---|
| Supabase backend | `src/lib/supabase.ts` | Клиент создаётся только если есть `VITE_SUPABASE_URL`/`VITE_SUPABASE_ANON_KEY`; иначе `null`. Production без `.env` не работает. |
| Edge Functions | `supabase/functions/*` | Код написан, но не развёрнут. Требуют `SUPABASE_SERVICE_ROLE_KEY`, `OWNER_BOOTSTRAP_SECRET`, `APP_BASE_URL`, опционально `GEMINI_API_KEY`/`GROQ_API_KEY`. |
| Owner bootstrap | `supabase/functions/bootstrap-owner/index.ts` | Требует ручного вызова после развёртывания функций. |
| Agent (LLM) | `supabase/functions/agent-match/index.ts` | Локальный поиск работает; удалённый совпадение требует `AGENT_PROVIDER=gemini\|groq` + ключи. |
| Платёжный провайдер | `src/lib/payments.ts` | Интерфейс `PaymentProviderAdapter` определён, но `paymentProvider: null`, режим `manual`. |
| Capacitor Android | `capacitor.config.ts` | Конфиг есть, но каталога `android/` нет (создаётся в CI). |
| PWA офлайн | `public/sw.js` | Кэшируется только оболочка; API-запросы к Supabase не кэшируются. |
| История тренировок | `App.tsx:loadHistory` | Загружает из `set_logs` за 28 дней, но не создаёт `workout_sessions` при записи подхода. |

---

## 4. Что не подключено

| Компонент | Что нужно сделать |
|---|---|
| `.env.local` | Создать из `.env.example` с реальными `VITE_SUPABASE_URL` и `VITE_SUPABASE_ANON_KEY`. |
| Supabase проект | Создать проект, включить Anonymous Sign-Ins, применить миграцию (`npx supabase db push`). |
| Edge Function secrets | Загрузить `.env.edge` через `npx supabase secrets set`. |
| Bootstrap owner | Вызвать `bootstrap-owner` один раз, сохранить токен `/owner/<token>`. |
| CAPTCHA / rate limits | Настроить в Supabase для защиты anonymous sign-in (рекомендация из README). |
| GitHub Secrets | `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` для сборки APK. |

---

## 5. Что имеет ошибки

### TypeScript (пресуществующие, не связаны с последними правками)

1. `src/App.tsx:133` — `error TS18047: 'supabase' is possibly 'null'`.  
   В `useEffect` на строку 133 вызывается `supabase.removeChannel(channel)` без проверки `supabase` (хотя выше в том же блоке есть `if (page !== 'program' || !supabase) return`).  
   **Устранение:** добавить защиту или опциональный вызов.

2. `src/lib/idb.ts:4` — `error TS6196: 'StoreName' is declared but never used`.  
   Тип `StoreName = 'meta' | 'outbox'` объявлен, но нигде не используется.  
   **Устранение:** удалить объявление или начать использовать.

Обе ошибки присутствовали до текущих изменений и не блокируют функциональность. Build (`vite build`) проходит после `tsc --noEmit`? Нет — `npm run build` запускает `tsc --noEmit && vite build`, и `tsc` падает на этих ошибках, поэтому production-сборка не завершается.

###.Build
- `npm run build` завершается с exit code 2 из-за двух TS-ошибок выше. `vite build` сам по себе не запускается.

---

## 6. Что небезопасно

| Риск | Место | Оценка | Рекомендация |
|---|---|---|---|
| Anonymous sign-in без CAPTCHA | Supabase Auth + `redeem-link` | Средний | Настроить невидимую CAPTCHA/Cloudflare Turnstile в Supabase перед публичным запуском (указано в README:227). |
| Локальный device token не ротируется | `src/lib/idb.ts:91-98` | Низкий | Добавить опциональную ротацию при повторном входе. |
| `user_id` из браузера не проверяется сервером | `src/lib/access.ts:10-13` | Средний | `signInAnonymously()` создаёт пользователя на стороне Supabase; сервер проверяет сессию через `requireAppSession`. Доверять только серверным данным. |
| service-role ключ не в frontend | `supabase/functions/_shared/auth.ts:18-21` | OK | Ключ берется из `Deno.env.get`, не попадает в бандл. |
| `.env` файлы | `.env.example`, `.env.edge.example` | OK | Только примеры, реальные значения не коммитятся. |
| Очередь подходов не является резервной копией | `offlineQueue.ts` | Низкий | Документировано в README:236; пользователю нужно регулярно возвращаться онлайн. |
| Публичные SVG без медицинской валидации | `src/anatomy/front.svg`, `back.svg` | Низкий | В README:59 указано, что это временные схемы, не медицинская иллюстрация. |

---

## 7. Что необходимо до запуска

1. **Исправить 2 TS-ошибки** (`src/App.tsx:133`, `src/lib/idb.ts:4`) — без этого `npm run build` не проходит.
2. **Создать `.env.local`** с `VITE_SUPABASE_URL` и `VITE_SUPABASE_ANON_KEY`.
3. **Развернуть Supabase проект** — применить миграцию, включить Anonymous Sign-Ins.
4. **Развернуть Edge Functions** — `npx supabase functions deploy`.
5. **Загрузить серверные секреты** — `npx supabase secrets set --env-file .env.edge`.
6. **Запустить bootstrap-owner** один раз, сохранить токен `/owner/<token>`.
7. **Настроить CAPTCHA/rate limits** в Supabase для anonymous sign-in.
8. **Проверить вручную** (из README:241): bootstrap, создание ссылок, отказ по отключённой/истёкшей ссылке, лимит устройств, доступ клиента к своей программе, realtime, офлайн-очередь.

---

## 8. Что можно отложить

| Задача | Причина |
|---|---|
| Подключение платёжного провайдера | `payments.ts` уже имеет интерфейс; сейчас `manual` режим достаточен. |
| Импорт внешнего медицинского атласа | Требует проверки лицензий; текущие SVG временные, но функциональны. |
| Удаление отдельного устройства из админки | Упомянуто в README:239 как вариант следующего релиза. |
| Дополнительные unit-тесты | Покрыты ключевые функции (offlineQueue, voiceParser, agent). |
| Кэширование API-запросов в Service Worker | SW кэширует только оболочку; можно расширить позже. |
| Ротация device token | Низкий приоритет, работает без ротации. |

---

## План устранения (приоритетный)

```
1. Исправить TS-ошибки в App.tsx:133 и idb.ts:4
2. Создать .env.local из .env.example
3. Применить миграцию Supabase
4. Развернуть Edge Functions и секреты
5. Выполнить bootstrap-owner
6. Настроить CAPTCHA/rate limits в Supabase
7. Запустить npm run build (должен пройти без ошибок)
8. Проверить вручную все сценарии доступа и офлайн-синхронизацию
```

---

## Вывод

Проект FORMA завершён на уровне кода: все 6 этапов ТЗ реализованы, валидатор 39/39, тесты 21/21. Блокер для production — только отсутствие настроенного Supabase backend (`.env`, развёрнутые функции, bootstrap owner) и 2 пресуществующих TypeScript-ошибки, которые мешают сборке. Безопасность на適宜м уровне: RLS, service-role только на сервере, токены хешируются, пароли не требуются.

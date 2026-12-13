# Деплой SpeakMock

Схема: **клиент — Vercel**, **API — Render** (Frankfurt), **база — MongoDB Atlas**.
Браузер ходит только на домен Vercel; запросы `/api/*` Vercel пересылает на Render
(`vercel.json` → `rewrites`), поэтому клиент и API на одном домене и CORS почти не нужен.

Секреты не хранятся в репозитории: их вводят в панелях Render.

## 0. Atlas: доступ с Render

У Render Free нет постоянного IP, поэтому Atlas должен пускать с любого адреса.

1. cloud.mongodb.com → проект → **Network Access**.
2. Если нет `0.0.0.0/0` → **Add IP Address** → **Allow access from anywhere** → Confirm.
   Защита остаётся за счёт логина и пароля в строке подключения.

## 1. Render: сервер

1. dashboard.render.com → **New** → **Blueprint**.
2. Подключить GitHub (если ещё не подключён) → выбрать репозиторий `speakmock`.
3. Render прочитает `render.yaml` и покажет сервис `speakmock-api`. **Blueprint Name**: любое, например `speakmock`.
4. Ввести секреты (Render спрашивает их только при первом создании):

   | Переменная               | Откуда взять                                                                                            |
   | ------------------------ | ------------------------------------------------------------------------------------------------------- |
   | `OPENROUTER_API_KEY`     | openrouter.ai → **Keys** → Create Key. Лучше отдельный ключ с лимитом, например $10                     |
   | `MONGODB_URI`            | та же строка, что в `server/.env` (или Atlas → **Connect** → **Drivers**)                               |
   | `ADMIN_TOKEN`            | любая длинная случайная строка, см. команду ниже                                                        |
   | `ALLOWED_ORIGINS`        | домен Vercel, например `https://speakmock.vercel.app`. Пока он не известен, впиши этот; потом поправишь |
   | `KEEP_USER_IDS`          | из `server/.env`, или пусто                                                                             |
   | `DEV_UNLIMITED_USER_IDS` | из `server/.env` (твой id без дневного лимита), или пусто                                               |

   Сгенерировать `ADMIN_TOKEN` (PowerShell):

   ```powershell
   $b = New-Object byte[] 32; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); ($b | % { $_.ToString('x2') }) -join ''
   ```

5. **Apply**. Сборка занимает 3–5 минут. Дождись статуса **Live**.
6. Проверка: открой `https://speakmock-api.onrender.com/api/health`. Должно прийти `{"ok":true,...}`.
   - Если Render дал другой адрес (имя занято, например `speakmock-api-xxxx.onrender.com`), замени адрес в `vercel.json` → `rewrites` → `destination` и закоммить.

Остальные переменные (модели, лимиты, `DAILY_BUDGET_USD`, `AUDIO_RETENTION_DAYS`, `AUDIO_DIR`) уже прописаны в `render.yaml`.
Чтобы поменять переменную потом: сервис → **Environment** → Edit → **Save, rebuild and deploy**.

## 2. Vercel: клиент

1. vercel.com/new → **Import Git Repository** → выбрать `speakmock` → **Import**.
2. Настройки проекта:
   - **Project Name**: `speakmock` (отсюда домен `speakmock.vercel.app`).
   - **Root Directory**: оставить `./` (корень репозитория, там `vercel.json`).
   - **Framework**, **Build** и **Output** подхватятся из `vercel.json`. Ничего не менять.
   - **Environment Variables**: не нужны.
3. **Deploy** (1–2 минуты).
4. Посмотри домен в **Project → Domains**. Если он не `https://speakmock.vercel.app`, впиши его в Render → `ALLOWED_ORIGINS` → Save.
   Для превью-деплоев можно добавить через запятую `https://speakmock-*.vercel.app`.

## 3. Проверка

1. `https://<домен>.vercel.app/api/health` → `{"ok":true}`. Этот ответ уже идёт через Vercel на Render.
2. Главная открывается. Кнопки **Privacy** и неизвестный адрес (`/xyz`) показывают свои страницы.
3. Пройти короткий тест (Quick, Part 1):
   - экзаменатор говорит, значит озвучка работает;
   - ответы записываются;
   - на Results сначала появляется разбор, потом баллы.
4. Админ-статистика (PowerShell; токен подставить свой):

   ```powershell
   curl.exe -s -H "X-Admin-Token: <ADMIN_TOKEN>" https://<домен>.vercel.app/api/admin/stats
   ```

   В ответе `yourIp` должен совпадать с твоим IP. Если там адрес Vercel, поправь `TRUST_PROXY`: в `forwardedFor` видна цепочка, нужно число адресов после твоего.

5. Render → сервис → **Logs**: строки `[stt] ... done` и `[score] ... done` без ошибок.

## Что надо знать про Render Free

- Сервер засыпает через 15 минут без запросов. Первый запрос после сна ждёт около минуты.
- Диск временный: `AUDIO_DIR=/tmp/uploads`. После перезапуска или сна записи ответов пропадают.
  Транскрипты и баллы остаются в Atlas. На Results кнопка прослушивания покажет **Recording no longer available**.
- Незавершённые распознавания и оценки подхватываются при старте сервера из базы.
  Если запись пропала до распознавания, ответ помечается как не распознанный, а тест оценивается по остальным ответам.

## Переход на Starter + диск

Записи будут переживать перезапуски, и сервер перестанет засыпать. Стоимость: $7 в месяц за Starter и $0.25 в месяц за 1 ГБ диска.

1. В `render.yaml`:
   - `plan: free` → `plan: 0.5c-512mb` (это Starter);
   - раскомментировать блок `disk:` (`mountPath: /var/data`, `sizeGB: 1`);
   - `AUDIO_DIR` заменить на `/var/data/uploads` (закомментированный вариант уже ниже).
2. Закоммитить и запушить. Render → Blueprint → **Sync** (или подхватит сам).
3. Учти: с диском нет деплоя без простоя (сервер перезапускается на 20–30 секунд), и диск нельзя уменьшить.

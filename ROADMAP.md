# SpeakMock — IELTS Speaking Mock Test

Веб-приложение для пробного IELTS Speaking: 3 части как на реальном экзамене, голос экзаменатора, запись ответов, оценка по 4 критериям с разбором ошибок.

> Этот файл — главный план проекта. Перед каждым этапом читай его целиком, делай ТОЛЬКО текущий этап, в конце отмечай выполненное `[x]`.
> Дизайн-референс: папка `design-reference/` (см. её README). Дизайн утверждён — повторяй его точно.

---

## Стек (дешёвый)

| Слой | Технология |
|---|---|
| Frontend | React 18 + TypeScript + Vite, React Router, Zustand (состояние), CSS Modules или обычный CSS с токенами |
| Backend | Node.js + Express + TypeScript |
| БД | MongoDB (Atlas free tier) + Mongoose |
| Распознавание речи (STT) | OpenRouter → `openai/whisper-large-v3-turbo` (только Groq; DeepInfra — если Groq недоступен после всех попыток), `response_format=verbose_json`, `timestamp_granularities=["word","segment"]` |
| LLM (оценка + Part 3) | OpenRouter → `deepseek/deepseek-v4.1-flash` (DeepSeek Flash) |
| Озвучка экзаменатора | Заранее озвученные mp3 (OpenRouter → `microsoft/mai-voice-2.1`, Harry / Emily); фолбэк `speechSynthesis` |
| Произношение | MVP: оценка по уверенности Whisper (avg logprob сегментов) и по местам, похожим на ошибки распознавания; пометка Estimated. Позже — Azure Pronunciation Assessment |

**Правило:** все провайдеры (STT, LLM, TTS) — за интерфейсами в `server/src/providers/`. Смена модели = правка конфига, а не кода.

STT, LLM и TTS — через OpenRouter, один ключ. Ключи только в `server/.env`: `OPENROUTER_API_KEY`, `MONGODB_URI`, `STT_MODEL=openai/whisper-large-v3-turbo`, `STT_PROVIDERS=groq`, `STT_FALLBACK_PROVIDERS=deepinfra`, `STT_PRICE_PER_SEC=0.000011`, `LLM_MODEL=deepseek/deepseek-v4.1-flash`, `LLM_FALLBACK_MODEL=deepseek/deepseek-v4-flash`, `LLM_PROVIDERS=fireworks,deepinfra,together`, `MAX_TESTS_PER_DAY=5` (не действует при `npm run dev`), `DEV_UNLIMITED_USER_IDS`.

## Структура репозитория

```
/client          React-приложение
  /src/screens     Start, Part1, Part2Prep, Part2Speak, Part3, Results, History
  /src/components  Header, PartStepper, MicButton, Waveform, Timer, CueCard, SettingsModal…
  /src/engine      стейт-машина теста, таймеры
  /src/audio       микрофон, запись, VAD, уровни
  /src/data        банк вопросов (JSON)
/server
  /src/routes      tests, answers, followup, score
  /src/providers   stt/openrouter.ts, llm/openrouter.ts
  /src/scoring     metrics, pronunciation, prompt, score, runner, quotes, rounding, descriptors.md
  /src/models      Mongoose-схемы
/shared          общие TypeScript-типы (Question, Answer, TestSession, ScoreResult)
/design-reference
ROADMAP.md
```

## Дизайн-токены (из утверждённого дизайна)

- Фон `#F6F6F3`, поверхность `#FFFFFF`, граница `#E3E3DE`, граница инпутов `#D5D5CF`
- Текст `#15171C`, вторичный `#5D6069`, третичный `#3A3D45`
- Акцент `#2448D8` (hover `#1A36A8`), акцент-светлый `#E9EDFC`
- Запись `#D92D20`, запись-светлый `#FDECEA`, текст записи `#B42318`
- Успех `#177245`; заметки Part 2: фон `#FFFBEB`, граница `#F1E3B0`
- Подсветка ошибок: грамматика `#FDE2DF`, лексика `#FFF0C2`, филлеры `#E4E4E0`
- Шрифты: Inter (текст), Space Grotesk (заголовки, цифры таймеров, баллы)
- Радиусы: 10–12px (кнопки/инпуты), 14–22px (карточки), 999px (пилюли)
- Иконки: inline stroke SVG (или lucide-react), без эмодзи
- Кнопки ≥ 44px высотой, `:focus-visible` у всех интерактивных элементов

---

## Правила экзамена (бизнес-логика)

| Часть | Длительность | Логика |
|---|---|---|
| Part 1 | 2–3 мин (Quick) / 4–5 мин (Full exam) | Вводный блок: имя, «Do you work, or are you a student?» (в Full ещё «откуда вы»). Ветка по транскрипту ответа без LLM: student/study/school/university/college → тема studies, work/job/company/office → job; не распознали или нет ответа за 3 с → studies. Quick: 2 вопроса по этой теме + 2 по одной общей (6 вопросов). Full: 2 + две общие темы по 4 вопроса (13). «Why?» не в счёт. Мягкий лимит ответа 45 с (после — экзаменатор переходит дальше). Можно 1 раз попросить повторить вопрос |
| Part 2 | 1 мин подготовка + до 2 мин речь | Карточка + заметки. Подготовку можно закончить раньше. Запись стартует сама после 1:00. Жёсткая остановка на 2:00. Минимум желательно 1:00 |
| Part 3 | 3–5 мин | Quick: 5 вопросов (3 + 2 по двум подтемам, уточнения не в счёт); Full: все вопросы подтем, пока не выйдет время. Связаны с темой Part 2. Мягкий лимит ответа 90 с. После 4:30 новые вопросы не задаются |

**Оценка:** 4 критерия (Fluency & Coherence, Lexical Resource, Grammatical Range & Accuracy, Pronunciation) — **каждый целым баллом 0–9**. Итог = среднее, **округлённое до 0.5, четверти вверх** (5.25 → 5.5, 5.75 → 6): `Math.round(avg * 2) / 2`.
⚠ В дизайне результатов у критериев стоят дробные баллы (6.5, 6.0) — в реализации только целые.

---

## Функции (полный список)

**Тест**
- Режимы: полный тест / только Part 1 / только Part 2 / только Part 3
- Выбор темы Part 2 (или случайная), без повторов тем из истории
- Экзаменатор озвучивает каждый вопрос; кнопка «Repeat question» (1 раз на вопрос, Part 1 и 3)
- Режим «Practice» (текст вопроса виден, есть пауза) / «Exam» (текст скрыт, без паузы)
- Микрофон: нажал — говоришь, нажал — закончил. Пробел — то же самое
- Автостоп по тишине (VAD): после 4 с тишины ответ завершается (вкл/выкл в настройках)
- Индикатор «мы вас не слышим», если 5 с после старта нет звука
- Таймер части в шапке, прогресс вопросов внизу, степпер Part 1/2/3
- Part 2: круговой таймер подготовки, заметки (автосохранение), кнопка «I'm ready»
- Выход с подтверждением; восстановление прерванного теста после перезагрузки

**Аудио и настройки (модалка из шапки, шестерёнка)**
- Выбор микрофона (`enumerateDevices`), горячая смена устройства
- Тест микрофона с индикатором уровня (на старте и в настройках)
- Качество записи: Standard (16 кГц, моно, Opus 32 кбит/с) / High (48 кГц, моно, Opus 64 кбит/с)
- Голос экзаменатора (из доступных англ. голосов браузера: UK/US/AU), скорость речи 0.85 / 1.0 / 1.15, громкость
- Показывать текст вопросов, автостоп по тишине, горячие клавиши вкл/выкл
- Все настройки сохраняются в localStorage

**Результаты**
- Общий балл + 4 критерия (целые) с полоской и комментарием
- Метрики речи: время речи, слов в минуту, длинные паузы (2 с+), слова-паразиты
- Ответы по вкладкам Part 1/2/3: прослушать запись, транскрипт с подсветкой ошибок (грамматика/лексика/филлеры), разбор, «Band 7+ version»
- Повторить тест; скачать отчёт (печать страницы в PDF через `window.print` + print-стили)

**История**
- Список прошлых попыток (дата, режим, итоговый балл)
- График прогресса по критериям
- Анонимный пользователь: `userId` (UUID) в localStorage, без регистрации

**Защита бюджета**
- Лимит тестов в день на `userId` + IP (`MAX_TESTS_PER_DAY`)
- Лог стоимости каждого теста (секунды аудио, токены) в БД

---

## Этапы

### Этап 0 — Подготовка проекта
- [x] Монорепо `client/`, `server/`, `shared/`; общий `tsconfig`, ESLint + Prettier
- [x] Vite + React + TS, React Router, Zustand; Express + TS (tsx/nodemon)
- [x] Подключить шрифты, файл токенов `client/src/styles/tokens.css`
- [x] `.env.example`, скрипты `dev` (клиент и сервер одной командой через `concurrently`)
- **Готово, когда:** `npm run dev` поднимает пустой клиент и `/api/health` на сервере.

### Этап 1 — Интерфейс по дизайну (статично)
- [x] Компоненты: `Header`, `PartStepper`, `MicButton` (idle/recording), `Waveform`, `TimerRing`, `TimerPill`, `CueCard`, `NotesBox`, `ProgressDots`, `CriterionCard`, `MetricTile`, `AnswerCard`, `Tabs`, `Button`
- [x] 6 экранов точно по `design-reference/` на моковых данных: Start, Part1, Part2Prep, Part2Speak, Part3, Results
- [x] Адаптив: на ширине < 768px колонки складываются, степпер сокращается до «Part 1 · 2 · 3»
- **Готово, когда:** все экраны выглядят как дизайн, между ними можно пройти по кнопкам.

### Этап 2 — Аудио-ядро
- [x] `useMicrophone`: запрос разрешения, список устройств, выбор, реакция на `devicechange`
- [x] Экран «доступ к микрофону запрещён» с инструкцией
- [x] Индикатор уровня (AnalyserNode) — реальный, на Start и в настройках
- [x] `useRecorder`: MediaRecorder, пресеты качества, 1 ответ = 1 Blob, длительность
- [x] VAD по громкости (порог + 4 с тишины), детект «нет звука 5 с»
- [x] Живая волна `Waveform` из AnalyserNode
- [x] `SettingsModal` со всеми настройками; хранение в localStorage
- **Готово, когда:** можно выбрать микрофон, записать ответ и прослушать его.

### Этап 3 — Движок теста (без сервера)
- [x] Банк вопросов `client/src/data/questions.json`: 30 тем Part 1 (по 4 вопроса), 47 карточек Part 2, к каждой — 2 подтемы Part 3 по 3–4 вопроса (темы преподавателя, с декабря 2026)
- [x] Стейт-машина: `start → p1 → p2prep → p2speak → p3 → processing → results` (+ одиночные режимы)
- [x] Таймеры и лимиты по правилам экзамена; экзаменатор через speechSynthesis (голос, скорость, громкость из настроек)
- [x] Repeat question, пробел, автостоп, заметки Part 2, «I'm ready»
- [x] Сохранение прогресса и записей в IndexedDB; восстановление после перезагрузки; подтверждение выхода
- [x] Results пока показывает только записи и длительности
- **Готово, когда:** полный тест проходится от начала до конца как настоящий экзамен.

### Этап 3.5 — Голос экзаменатора
- [x] Все реплики (банк, скрипт, 25 уточнений Part 3) озвучены заранее двумя голосами (MAI-Voice-2.1 через OpenRouter: Harry / Emily) → `client/public/audio` + manifest; `npm run tts:build -w server` дозвучивает только новые/изменённые реплики
- [x] Экзаменатор играет mp3 (предзагрузка, скорость с сохранением тона); фолбэк — speechSynthesis, затем текст + Continue; выбор Male/Female в настройках
- **Готово, когда:** экзаменатор звучит как человек, и у каждой реплики есть аудио (тест manifest).

### Этап 4 — Сервер и распознавание
- [x] Mongoose-модели: `TestSession`, `Answer`, `UsageLog`
- [x] `POST /api/tests` (создать сессию, проверить лимит), `POST /api/tests/:id/answers` (multer, аудио + метаданные вопроса)
- [x] Провайдер `stt/openrouter.ts` (Whisper turbo, Groq → DeepInfra): verbose_json, таймстемпы слов, `prompt` с филлерами («Um, uh, er, well, I mean…»), чтобы они не вырезались
- [x] Клиент отправляет каждый ответ сразу после записи; очередь с повтором при ошибке сети
- [x] Хранить транскрипт, слова с таймингами, logprob; аудио — на диске/облаке (в MVP можно локально)
- Замер: `no_speech_prob` у Groq turbo всегда 0 (тишину ловим по фразам), `avg_logprob` один на окно ~30 с, а не на слово — учесть в `pronunciation.ts` (Этап 5)
- **Готово, когда:** после теста в БД лежат транскрипты всех ответов.

### Этап 5 — Оценка
- [x] Доработки Этапа 4: `speechMs` из VAD (меньше 400 мс — `empty` без вызова STT), `stt.fillersReliable` (только Groq), лимит тестов не действует при `npm run dev`
- [x] `scoring/descriptors.md`: официальные дескрипторы с ielts.org, только для промпта
- [x] `scoring/metrics.ts`: время речи, WPM (без филлеров), паузы > 2 с и > 1 с внутри фразы, филлеры на 100 слов, повторы и самоисправления, средняя длина ответа по частям
- [x] `scoring/pronunciation.ts`: уверенность распознавания + места, где LLM видит ошибку распознавания; целый балл в пределах ±1 от среднего FC/LR/GRA, `estimated: true`
- [x] `scoring/prompt.ts`, `score.ts`: вызов A (критерии, 2 прогона, при разнице > 1 — третий и медиана), вызов B (разбор по частям); zod, проверка цитат, 1 повтор, запасная модель; `PROMPT_VERSION`
- [x] Провайдер `llm/openrouter.ts`: temperature 0, `json_object`, таймаут 60 с; дескрипторы в начале промпта (кеш)
- [x] `rounding.ts`: итог до 0.5, четверти вверх; юнит-тесты
- [x] Оценка запускается сама после finish, когда все ответы распознаны (`ScoreResult`); `POST /:id/score` — повтор после сбоя; `POST /:id/rescore` — только в dev
- [x] Results на реальных данных: шаги обработки, баллы, метрики, подсветка ошибок, «Not enough speech to score»
- [x] Лог стоимости LLM в UsageLog
- **Готово, когда:** после Part 3 через ≤ 30 с появляется полный разбор.

### Этап 6 — Живой Part 3
- [x] Правки Этапа 5: разбор делится на ошибки (`mistakes`) и «верно, но можно сильнее» (`upgrades`); порог речи по режиму (full 90 с, Part 1 — 40, Part 2 — 45, Part 3 — 60); пометка «Based on Part N only»
- [x] Короткие реплики («Okay.», «Right.», «I see.», «Why?»…) озвучены; `tts:build` обрезает тишину по краям
- [x] Part 1: «Why?» / «Why not?» после ответа короче 6 с речи, если у вопроса есть `whyFollowup`; максимум 2 за часть, решает клиент
- [x] `POST /api/tests/:id/followup` `{answerId}` → `{action: "followup"|"next", followupId}` — LLM не пишет уточнение сама, а выбирает id из списка (`server/src/followup/list.ts` = `client/src/engine/followups.ts`, совпадение проверяет тест)
- [x] Максимум 1 уточнение на вопрос; не после 4:30
- [x] Пока ждём ответ — экзаменатор говорит «Okay.» / «Right.» / «I see.»; через 4 с без решения: речь < 15 с → «Can you tell me a bit more?», иначе следующий вопрос
- [x] Уточнение — отдельный Answer (`questionId: "followup:<id>"`, `parentQuestionId`), на Results — под своим вопросом
- Замер (Atlas ≈ 0,4 с на запрос): от конца ответа до уточнения или следующего вопроса 1,9–2,4 с; уточнения стоят ≈ $0.0003 за тест
- **Готово, когда:** Part 3 ощущается как разговор, задержка не заметна.

### Этап 7 — История и прогресс
- [x] Анонимный `userId`; `GET /api/history` (список попыток и повторяющиеся ошибки), `GET /api/history/used-topics`
- [x] Записи с сервера: `GET /api/tests/:id/answers/:answerId/audio` (Range, только владельцу)
- [x] Удаление: `DELETE /api/tests/:id`, `DELETE /api/me`. Дневной лимит после удаления не сбрасывается (`SpentTest`, живёт 24 ч); журнал расходов остаётся
- [x] У каждой ошибки `tag` из фиксированного списка; топ-3 повторяющихся по последним 5 полным тестам (без LLM)
- [x] Экран History: последний и лучший итог, график по 4 критериям (Recharts), повторяющиеся ошибки, список попыток, удаление всех данных
- [x] `/results/:sessionId` — старые результаты; дельта к прошлому полному тесту; удаление попытки
- [x] План теста не повторяет темы Part 1 и карточки Part 2; когда всё пройдено — начиная с самых давних
- [x] Без сервера уточнения Part 3 чередуются: «Can you tell me a bit more?», «Why do you think that is?», «Can you give me an example?»
- [x] `TestSession.isDev` и `npm run db:purge-dev -w server` (`--mark id,id` — пометить старые). Пользователи из `KEEP_USER_IDS` не помечаются и не удаляются
- **Готово, когда:** видно прогресс между попытками.

### Этап 8a — Калибровка, полировка, защита
- [x] Part 1: вопрос «work or student» и ветка job/studies по транскрипту (без LLM, 3 с ожидания)
- [x] Длина теста на Start: Quick · ~10 min / Full exam · 11–14 min, хранится в настройках
- [x] `npm run db:rescore-keep`: переоценка тестов KEEP_USER_IDS (только оценка, транскрипты не трогает)
- [x] Скрипт `server/scripts/calibrate.ts` + `calibration-export.ts`: папка `calibration/` (в .gitignore), MAE, смещение, halo; 13 публичных кейсов (ielts.org, ielts-blog) + тест из БД
- [x] Промпт оценки: каждый критерий отдельно, сначала доказательства, потом балл; без занижения сильных (PROMPT_VERSION 2026-12-12.2)
- [x] Download report: печатная версия Results (window.print, print CSS, все части, дата)
- [x] 404, title/description, favicon, OG-картинка, страница /privacy (ссылки в футере Start и настройках)
- [x] Код-сплиттинг экранов (History/Recharts отдельно), аудио экзаменатора по ходу теста
- [x] Доступность: фокус в forced-colors, контраст токенов, aria у новых экранов
- [x] express-rate-limit (общий + строже на /tests, /answers, /followup, /transcript), zod на все входы
- [x] Дневной предохранитель DAILY_BUDGET_USD (503 + сообщение на Start), GET /api/status
- [x] Автоудаление аудио старше AUDIO_RETENTION_DAYS (при старте и раз в сутки), 410 на удалённую запись
- [x] GET /api/admin/stats (X-Admin-Token)
- [x] Калибровка, раунд 2: anchors (3 эталона ielts.org в промпте оценки) и holdout (MAE только по нему); оценка на deepseek-v4-pro (MAE 0.85 → 0.65, ~$0.012 за полный тест), уточнения Part 3 на Flash (FOLLOWUP_MODEL)
- [x] Оценка на Pro: только ZDR-провайдеры (data_collection deny), баллы (вызов A) на Pro, разбор ответов (B) на Flash параллельно (SCORING_FEEDBACK_MODEL); разбор на Results появляется раньше баллов; точная оценка с десятыми против halo, вызов A без рассуждений (LLM_REASONING=off: ~10 с до баллов, ~$0.008 за тест; PROMPT_VERSION 2026-12-12.5)
- [x] Тест сестры: переоценён в Atlas (6/6/5/6 → 6), в holdout как "stale" — TRF 6.5 двухлетней давности, сейчас сама оценивает себя на 5.5–6; MAE показывается и без него

### Этап 8b — Деплой
- [x] Деплой: клиент — Vercel (`vercel.json`: сборка client/, SPA-фолбэк, /api/* → Render, кеш), сервер — Render Free, Frankfurt (`render.yaml` Blueprint), БД — существующий Atlas. Инструкция — DEPLOY.md
- [x] Сервер к деплою: ALLOWED_ORIGINS (CORS, шаблоны с *), TRUST_PROXY (Vercel + Render = 2), AUDIO_DIR (/tmp/uploads на Free), 410 «Recording no longer available» и для пропавшего с диска файла; незавершённые распознавания и оценки подхватываются при старте (stt.resume, scorer.resume)
- [x] OG-картинка с абсолютным URL (SITE_URL или домен Vercel при сборке)
- [x] Живые URL: https://speakmock-dun.vercel.app (клиент), https://speakmock-api.onrender.com (API). Проверено 2026-12-13: /api/health и /api/status через Vercel, главная, /privacy, SPA-фолбэк, озвучка, кеш-заголовки, OG с абсолютным URL, создание теста, загрузка ответа → распознан за ~3 с, запись обратно (Range, no-store), загрузка 8 МБ через rewrite Vercel, CORS (свой домен — да, чужой — нет)
- [x] Админ-статистика по ADMIN_TOKEN на живом сервере (без токена — 404). Цепочка прокси: Vercel → Cloudflare → балансировщик Render, поэтому TRUST_PROXY=4 (с 2 все пользователи делили один лимит по IP Cloudflare); `yourIp` = IP пользователя. Прямые запросы на onrender.com могут подделать X-Forwarded-For (обходят только лимиты по IP; дневной бюджет действует)
- **Starter + диск:** в `render.yaml` `plan: 0.5c-512mb`, раскомментировать `disk` (/var/data, 1 ГБ) и `AUDIO_DIR=/var/data/uploads`, запушить (подробно — DEPLOY.md, «Переход на Starter + диск»)
- **Готово, когда:** приложение открыто по ссылке и выдерживает реальных пользователей.

### Потом (вне MVP)
Лендинг, регистрация, оплата · Azure Pronunciation Assessment · тёмная тема · мобильное приложение · ElevenLabs-голос экзаменатора · сравнение с прошлой попыткой по каждому вопросу.

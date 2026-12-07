# Подписка и Endpoints Composer Layout

Переключатель **Общее → OpenAI-compatible inference** выбирает источник
генерации подсказок. Свежая настройка OFF: форма свёрнута, используется
сохранённый вход Codex через ChatGPT на основной машине. Названия и
коммиты настраиваются в Settings → AI services.
Модель подписки для подсказок сохраняется и управляется существующим CLI.
ON раскрывает Configuration → Endpoints из openai-inference 0.4.1. Ядро bb,
внешний плагин и зависимости не меняются.

## Контракт

KV `ai-connection` хранит `enabled`, `codex.model`, список `endpoints`,
`suggestionEndpoint` и UUID `revision`. Endpoint содержит ID, URL, Model и key
metadata: None, Variable `${NAME}` или Literal `set`. Сохранённого literal key
в KV, публичных RPC/CLI outputs нет. Старое single-connection значение
мигрирует в endpoint с нейтральным ID `endpoint`; явно выбранный LiteLLM
сохраняет ON. URL, модель, ссылка на переменную, модель подписки, включение и
задержка подсказок сохраняются. Миграция не читает настройки чужого плагина.

При ON регистрируется один AI service с названием `Composer Layout` и ID
`subscription`; ID сохранён, но означает только выбранный endpoint. Подсказки
и service используют `suggestionEndpoint`. ON не меняет сохранённый выбор задач.
Перед ON→OFF публичный SDK читает актуальные selections и последовательно
переводит `thread-title` и `commit-message` в `automatic`, каждую только при
`mode=service, pluginId=composer-layout`. Тот же helper очищает устаревший выбор
при startup OFF. Чужой service, Off и Automatic сохраняются отдельно для каждой
задачи; voice не меняется. Затем service удаляется из
registry и dropdown; сохранённые callbacks отклоняют вызовы. Automatic разрешает
core: при ON он может использовать Composer без записи явного выбора.
Ошибка чтения/подтверждения selection прерывает OFF до записи config. Первая задача
может быть уже переключена при ошибке второй; SDK setter также может записать выбор
до ошибки ответа. Сообщение предупреждает о возможном изменении части выбора и
предлагает проверить AI services. Если после успешного reset не сохранился config,
ошибка сообщает: сброшенный выбор остаётся в Automatic, inference — ON; перед
повтором нужно проверить AI services. Rollback выбора и повторов нет.
Пустой, удалённый или невалидный endpoint приводит к ошибке; другой
endpoint или источник не подставляется.
Слой совместимости для прежних неопубликованных service IDs отсутствует.

Форма перенесена из `EndpointsSettings.tsx`, `EndpointCard.tsx`, `controls.tsx`,
`model.ts` и `use-saved.ts` оригинала. Порядок JSX, Tailwind-классы, размеры,
рамки, readonly ID, Save/Cancel, Remove/Keep, Key set/Replace и Add Endpoint
сохранены. Адаптированы импорты, RPC и локализация. Подписи EN соответствуют
оригиналу. В подсказках при OFF строки источника нет, при ON показан только
пользовательский ID, без модели или названия провайдера; выбор расположен здесь
и не меняет скопированную форму.

## Ключи и генерация

None не разрешает и не отправляет ключ. Variable и ссылки URL разрешаются
только host-процессом основной машины; развёрнутый URL повторно проверяется.
Literal хранится по механизму оригинальных `keys.ts` и `private-file.ts` в
`context.experimental_paths.dataDir/keys.json`: атомарная замена, mode 0600,
привязка ID+URL. На Windows фактический доступ зависит от наследуемого ACL
каталога; mode 0600 не считается гарантией Windows ACL. При ошибке чтения
файл не перезаписывается. Изменение URL без нового значения, None/Variable
или удаление endpoint удаляет сохранённый ключ. Возвращается только `set`.

Общий host-генератор обслуживает все три задачи. Один
`POST <url>/chat/completions` с
`{model,messages:[{role:"user",content:prompt}],stream:false,max_tokens:1024}`,
без retries, negotiation и redirects. Ответ требует строку content и
`finish_reason:"stop"`. Ошибки не возвращают тело сервера, секреты или сырые
transport errors. Сохраняются HTTP status и безопасные машинные коды (например,
`ECONNREFUSED`), без произвольного error.message. Host передаёт машинный код
известной ошибки; server переводит его через `locale.ts` на язык Composer.
Смена языка очищает старую ошибку Test, отменяет текущую работу и пересоздаёт
service: registry уведомляет core, сбрасывается кеш status. Codex сохраняет
ChatGPT auth, проверки токена и Responses SSE.
Prompt ограничен 64 000 символами, ответ — 16 000 символами и 2 MiB данных,
таймаут — 60 секунд, host RPC — 65 секунд. Отмена вызывающей стороны доходит
до fetch. Только подсказки нормализуют пробелы и ограничивают текст 180 символами.

Новые настройки меняют revision и отменяют работу. Server и frontend отбрасывают
устаревшие результаты; финальная проверка revision выполняется после последнего
await чтения активности. Сохраняются SQL-дедупликация по событию завершения и
остальные условия обычной подсказки.

## Проверки и границы

Поведенческие тесты покрывают миграцию, OFF/ON в services и подсказках, точную
идентичность endpoint, отсутствие подстановки источника, три режима ключа,
удаление и замену Literal, границы данных, безопасные outputs/errors, одиночный
POST, отмену, Codex auth/SSE, dedup и гонку на финальном чтении активности.
Host проверяется harness установленного SDK; сервер — настоящим `node:sqlite`.
Команды: `npm test`, `npm run typecheck`, `bb plugin build`, `git diff --check`.

Status подтверждает локальную конфигурацию/авторизацию, без HTTP к модели.
Визуальная приёмка настоящей формы, live ACL, gateway и подписка проверяются
координатором после контролируемого reload. Разработчик не меняет live-конфиг
и окно bb. Лицензия перенесённых частей — MIT; уведомление находится в
`THIRD_PARTY_NOTICES.md`.

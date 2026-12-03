# Мультимедиа AppImage

В 1.52.2 AppImage содержала ядро GStreamer 1.20.3 без собственного набора
плагинов. В Ubuntu 26.04 с системными плагинами 1.28.2 это вызывает ошибку
`undefined symbol: _gst_value_unique_list_type` при сканировании плагинов.
Исходная AppImage не проходит проверку комплектации мультимедиа.

Включена `bundleMediaFramework`: ядро, плагины и scanner собираются из одних
исходников на Ubuntu 22.04. Hook AppRun изолирует пути плагинов от системных.
В пакет входят base/good/bad/libav, nice и PulseAudio для звука, Opus, VP8 и WebRTC.

`check-linux-media.sh` извлекает настоящий пакет и использует его hook.
Проверка загружает требуемые фабрики и проверяет, что плагины взяты из AppImage.
Публикация desktop-feed блокируется до успешной проверки на Ubuntu 22.04,
24.04 и 26.04. Локальная проверка:

```sh
bash .github/scripts/check-linux-media.sh /path/to/SEP-Chat.AppImage
```

Для компиляции диагностического probe нужны C-компилятор, pkg-config и
libgstreamer1.0-dev. Это зависимости проверки, не обычной установки AppImage.

Полное падение WebKitWebProcess под Hyprland/Wayland локально не воспроизведено.
Старт исходного приложения под Xvfb не завершился SIGABRT за 25 секунд.
Исправление устраняет подтверждённое смешивание ABI; поведение серого экрана
на исходном окружении требует повторной проверки пользователем.

Сборка 1.53.1 прошла проверку загрузки всех восьми требуемых фабрик из
AppImage на Ubuntu 22.04, 24.04 и 26.04 в Desktop Builds 44306357273.

Видимое имя — «СЭП Чат». Linux productName сохраняет `SEP Chat`, чтобы Debian/
RPM имели допустимый прежний идентификатор `sep-chat`. Имя в `.desktop`
переведено отдельным шаблоном; бинарник и каталог данных остаются прежними.
Имена файлов GitHub Releases также сохраняют ASCII для стабильных ссылок.

## WebRTC в Linux WebView

В штатных Ubuntu-пакетах WebKitGTK 2.50.4 и 2.52.6 отсутствует собранный
WebRTC backend. Наличие `webrtcbin` в AppImage и даже значение
`enable-webrtc=true` сами по себе не предоставляют странице `RTCPeerConnection`.
Linux-задача собирает WebKitGTK 2.52.6, GStreamer 1.28.9 и librice 0.4.3 на
Ubuntu 22.04. WebKitGTK включает `ENABLE_WEB_RTC`, `USE_GSTREAMER_WEBRTC`
и `USE_LIBRICE`. В этой связке ICE использует NetworkProcess, а WebProcess
сохраняет изоляцию Bubblewrap. Сборка проверяет SHA-256 исходных архивов
и кешируется по содержимому сценариев сборки. WebKit, JavaScriptCore, плагины
GStreamer и дочерние процессы устанавливаются в стандартные пути CI до
компоновки AppImage.

DEB и RPM содержат тот же извлечённый runtime AppImage. При запуске и
автозапуске Rust-entrypoint передаёт управление его AppRun до инициализации
GTK. Это сохраняет одинаковые WebKit, плагины и пути дочерних процессов,
не полагаясь на наличие WebRTC в системной библиотеке. Identifier и
пользовательский каталог данных не меняются.

До запуска AppRun entrypoint передаёт `APPDIR` с каталогом runtime: hooks
GStreamer используют его для выбора упакованных плагинов и scanner.

Основное окно явно включает эту настройку сразу после создания WebView;
она также включает MediaStream. Движок звонка остаётся в основном окне,
а дочернее окно отображает интерфейс и вызывает его действия.
Разрешения на микрофон и камеру по-прежнему проверяются отдельно.

`desktop_linux_webrtc` создаёт настоящее основное окно через тот же
`create_main_window`, показывает дочернее окно и устанавливает локальное
WebRTC-соединение. Проверяются data channel и получение RTP-пакетов
синтетического аудио. Production-серверы и физические устройства тест
не использует; профиль имеет отдельный identifier.

CI использует только локальную пару WebRTC, без LiveKit, SDK/SFU и production-соединений.

```sh
pulseaudio --start --exit-idle-time=-1
xvfb-run -a cargo test --manifest-path src-tauri/Cargo.toml --test desktop_linux_webrtc --locked
```

Нужны Linux-зависимости Tauri, GStreamer (включая nice/Opus/WebRTC), Xvfb,
xauth и PulseAudio с null sink на headless-машине. Эта проверка выполняется
в Linux-задаче Desktop Builds до
публикации установщиков и update-feed. Проверка плагинов AppImage на
Ubuntu 22.04/24.04/26.04 также сохраняется.
В матрице выполняется и нативный тест: вместо production-бинарника в
извлечённый runtime помещается QA-бинарник с синтетическими участниками.
Проверяется вход через основной executable установленного DEB/RPM и
повторный вход через executable внутри runtime.

## Отдельная публикация Linux

В `Release` параметр `desktop_scope=linux` запускает `Desktop Builds` только
для Linux. Для ручного запуска `Desktop Builds` используется `platforms=linux`.
Подписанные AppImage/DEB/RPM публикуются в обычном релизе `vX.Y.Z`, а манифест —
в `desktop-linux-stable/latest.json` (для beta — `desktop-linux-beta/latest.json`).
Linux-пакет этой сборки использует этот же отдельный канал обновлений.

Общий `desktop-stable/latest.json` и пакеты Windows/macOS не меняются.
Первую Linux-сборку из отдельного канала устанавливают вручную по ссылке на релиз;
клиенты общего канала сами на неё не переходят. После установки обновления Linux
будут проверяться в отдельном канале. Для возврата в общий канал нужна установка
обычной сборки. Идентификатор приложения и пользовательские данные сохраняются.

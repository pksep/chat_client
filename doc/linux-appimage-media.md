# Мультимедиа AppImage

В 1.52.2 AppImage содержала ядро GStreamer 1.20.3 без собственного набора
плагинов. В Ubuntu 26.04 с системными плагинами 1.28.2 это вызывает ошибку
`undefined symbol: _gst_value_unique_list_type` при сканировании плагинов.
Исходная AppImage не проходит проверку комплектации мультимедиа.

Включена `bundleMediaFramework`: ядро, плагины и scanner собираются из одной
Ubuntu 22.04. Hook AppRun изолирует пути плагинов от системных. Устанавливаются
base/good/bad/libav, nice и PulseAudio; нужны звук, Opus, VP8 и WebRTC.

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
Linux-задача пересобирает исходники того же Ubuntu-пакета с
`ENABLE_WEB_RTC=ON` и `USE_GSTREAMER_WEBRTC=ON`, сохраняя исходный код и патчи
дистрибутива. Результат кешируется по версии исходного пакета; новая
security-версия получает отдельную сборку. WebKit, JavaScriptCore и дочерние
процессы устанавливаются в стандартные пути CI до компоновки AppImage.

Основное окно явно включает эту настройку сразу после создания WebView;
она также включает MediaStream. Движок звонка остаётся в основном окне,
а дочернее окно отображает интерфейс и вызывает его действия.
Разрешения на микрофон и камеру по-прежнему проверяются отдельно.

`desktop_linux_webrtc` создаёт настоящее основное окно через тот же
`create_main_window`, открывает дочернее окно и устанавливает локальное
WebRTC-соединение. Проверяются data channel и получение RTP-пакетов
синтетического аудио. Production-серверы и физические устройства тест
не использует; профиль имеет отдельный identifier.

```sh
pulseaudio --start --exit-idle-time=-1
xvfb-run -a cargo test --manifest-path src-tauri/Cargo.toml --test desktop_linux_webrtc --locked
```

Нужны Linux-зависимости Tauri, GStreamer (включая nice/Opus/WebRTC), Xvfb,
xauth и PulseAudio с null sink на headless-машине. Эта проверка выполняется
в Linux-задаче Desktop Builds до
публикации установщиков и update-feed. Проверка плагинов AppImage на
Ubuntu 22.04/24.04/26.04 также сохраняется.

Отдельный workflow `Linux call runtime` проверяет компонент и нативное окно
на `main`, без публикации установщиков и update-feed.

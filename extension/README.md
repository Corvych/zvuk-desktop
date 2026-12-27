# Zvuk Desktop Bridge (Браузерное расширение)

Браузерный компаньон для [Zvuk Desktop](https://github.com/Corvych/zvuk-desktop). Перехватывает шеринговые ссылки на `zvuk.com` (треки, альбомы, артисты, плейлисты) и открывает их в нативном десктопном приложении.

## Возможности

- **Мягкое неоновое изумрудное свечение** сверху экрана при открытии ссылок `zvuk.com`.
- **Анимированный отсчет 3... 2... 1** в стиле караоке-перебивок `Zvuk Desktop`.
- **Отмена в 1 нажатие клавиши `Esc`** или кликом по кнопке «Отмена».
- **Настраиваемые режимы перехода:**
  - ⏱ **Через 3 секунды** (по умолчанию, с возможностью отмены).
  - ⚡ **Переход сразу** (мгновенное открытие без ожидания).
  - 👆 **Через подтверждение** (ручной клик на баннер «Перейти»).
- **Контекстное меню браузера:** правый клик по любой ссылке на `zvuk.com` $\rightarrow$ *«Открыть в Zvuk Desktop»*.
- **Поддержка протоколов:** `zvuk://`, `zvuk-desktop://`, `sberzvuk://`.
- **Полная изоляция стилей:** через Shadow DOM, ничего не ломает верстку сайта Звука.

---

## Разработка

Запуск в режиме горячей перезагрузки (HMR):

```bash
# Из корня репозитория:
npm run ext:dev             # Для Chromium (Chrome, Edge, Brave, Яндекс)
npm run ext:dev:firefox     # Для Firefox

# Или из папки extension/:
cd extension
npm run dev
```

---

## Сборка для публикации и установки

```bash
# Сборка папок расширения (.output/chrome-mv3, .output/firefox-mv2)
npm run ext:build
npm run ext:build:firefox

# Создание готовых .zip архивов для загрузки в магазины:
npm run ext:zip
```

Архивы появятся в `extension/.output/`:
- `zvuk-desktop-extension-1.0.0-chrome.zip` (Chrome Web Store / Edge Addons)
- `zvuk-desktop-extension-1.0.0-firefox.zip` (Firefox Add-ons)
- `zvuk-desktop-extension-1.0.0-sources.zip` (исходный код для ревью в Mozilla)

---

## Как установить локально для тестирования

### В Chromium (Chrome, Edge, Brave, Яндекс)
1. Откройте `chrome://extensions/`
2. Включите переключатель **«Режим разработчика»** (Developer mode) в правом верхнем углу.
3. Нажмите **«Загрузить распакованное расширение»** (Load unpacked).
4. Выберите папку `extension/.output/chrome-mv3`.

### В Firefox
1. Откройте `about:debugging#/runtime/this-firefox`
2. Нажмите **«Загрузить временное дополнение...»** (Load Temporary Add-on).
3. Выберите файл `manifest.json` в папке `extension/.output/firefox-mv2`.

# Архитектура и механика учета статистики прослушиваний в сервисе «Звук»

Данный документ описывает результаты реверс-инжиниринга механизмов трекинга времени воспроизведения, формирования персональной статистики пользователя («Статистика», «Итоги года»), серверной агрегации и спецификации GraphQL API сервиса «Звук».

---

## 1. Общая архитектурная схема

Учет времени прослушивания построен по модели потоковой передачи событий (Clickstream / Event-driven telemetry) с последующей серверной агрегацией в хранилище данных (DWH / BigData):

```mermaid
flowchart TD
    subgraph Client["Клиент (Android / iOS / Web / Smart Speakers)"]
        Player["ExoPlayer / Аудиоплеер"] -->|События воспроизведения| Analytics["Analytics V4 Tracker"]
        Analytics -->|HTTP / JSON| Collector["Серверный коллектор (sc.zvuk.com/metrics/)"]
        SQLite["SQLite (played_state, listened_state)"] <-->|Офлайн-прогресс книг и подкастов| Player
    end

    subgraph Backend["Серверная инфраструктура «Звука»"]
        Collector --> Kafka["Kafka / Потоковая очередь"]
        Kafka --> Aggregator["BigData Aggregator / DWH"]
        Aggregator --> ProfileDB["Профили userStatistics"]
        ProfileDB --> GraphQL["GraphQL API (getPersonalStatistics, getListeningStats)"]
    end

    GraphQL -->|userStatistics| UI["Экран статистики / In-App Stories «Итоги года»"]
```

---

## 2. Клиентский сбор телеметрии (Player Telemetry & Analytics V4)

Вся активность плеера протоколируется аналитическим пакетом `com.zvuk.analytics.v4`. Время формируется на основе сопоставления меток старта и остановки.

### 2.1. Инициализация и старт стрима

При запуске воспроизведения генерируются события:
* `AnalyticsPlaySessionStartEventBody`:
  * `playSessionId: String` — сквозной идентификатор сессии воспроизведения;
  * `srcId: String` — ID источника (плейлист, альбом, артист, рекомендательная волна);
  * `srcType: AnalyticsSrcTypeV4` — тип источника (`WAVE`, `PLAYLIST`, `RELEASE`, `SEARCH` и др.).
* `AnalyticsPlayStartInitEventBody`:
  * `startPos: Int` — стартовая позиция в миллисекундах (`0` для нового трека, $>0$ при возобновлении после паузы или смены позиции);
  * `trackDuration: Integer` — полная длительность аудиозаписи;
  * `trackSpeed: Float` — коэффициент скорости воспроизведения ($1.0$, $1.25$, $1.5$, $2.0$);
  * `startReason: AnalyticsPlayStartReasonV4` — причина запуска (`AUTO`, `USER_SELECT` и т.д.).
* `AnalyticsPlayStartEventBody`:
  * `quality: AnalyticsQualityTypeV4` — качество потока (`AUTO`, `HQ`, `HIFI`);
  * `isStream: Boolean` — онлайн-стрим или воспроизведение из кэша/загрузок;
  * `cdnCache: AnalyticsCdnCacheTypeV4` — состояние кэширования на узлах CDN.

### 2.2. Завершение и прерывание стрима

При любой паузе, смене дорожки, перемотке или закрытии приложения отправляется событие фиксации:
* `AnalyticsPlayStopEventBody`:
  * `endPos: Int` — конечная позиция воспроизведения в миллисекундах;
  * `trackSpeed: Float` — скорость на момент остановки;
  * `stopReason: AnalyticsPlayStopReasonV4`:
    * `STOP_END` — трек успешно доиграл до конца;
    * `PAUSE` — пользователь поставил трек на паузу;
    * `NEXT` / `PREV` — переключение на следующий / предыдущий трек;
    * `SEEK` (`STOP_SEEK_MINUS_15`, `STOP_SEEK_PLUS_30`) — перемотка дорожки;
    * `STOP` — закрытие плеера или приложения;
    * `ERROR` (`AnalyticsPlayErrorEventBody`) — сбой воспроизведения или обрыв сети.

### 2.3. Формула чистого времени

Сервер рассчитывает фактически затраченное время пользователя ($\Delta t$) с учетом множителя скорости:
$$\Delta t = \frac{\text{endPos} - \text{startPos}}{\text{trackSpeed}}$$

### 2.4. Где и как передается платформа при отправке телеметрии

Платформа клиента идентифицируется не одним полем внутри самого события трека, а передается сразу на **трех уровнях**:

#### 1. В метаданных общего конверта событий (Sber Clickstream Metadata)
Плеер «Звука» упаковывает аналитические события через библиотеку экосистемной аналитики Сбера (**Sber Clickstream / SBA** — `platform.mobile.clickstream`), которая отправляет батчи на коллектор `https://sc.zvuk.com/metrics/ecosystem/zvuk/`. 

Каждый запрос содержит общий объект метаданных:
* **`ClickstreamMeta`**:
  * `appPlatform: String` — системный идентификатор платформы (`android`, `ios`, `web`, `smart_speaker` / `staros`);
  * `appName: String` / `appPackageName: String` — имя приложения (например, `ru.zvuk`, `sberdevices_sound`, `zvuk_web`);
  * `appDistributor: String` — магазин приложений (`google_play`, `rustore`, `huawei_appgallery`);
  * `appVersion: String`, `appBuild: String` — версия и номер сборки клиента.
* **`ClickstreamProfile`**:
  * `devicePlatform: String` / `deviceOsType: String` — тип ОС устройства;
  * `deviceManufacturer: String` / `deviceModel: String` — производитель и модель устройства (например, `SberDevices SberBoom`, `Xiaomi`, `Apple iPhone`);
  * `deviceId: String` — постоянный идентификатор устройства.

#### 2. В сетевых HTTP-заголовках запроса (OkHttp Interceptors)
Каждый сетевой вызов аналитики и API содержит специализированные заголовки экосистемы Сбера:
* `X-SDK-Platform: android` (или `ios`, `staros`, `web`);
* `X-SDK-Platform-Version: <версия_ОС>`;
* `X-SDK-TargetOS: android`;
* `X-Device-Id: <UUID>`;
* `X-App-Version`, `X-App-Build`, `X-App-Instance`;
* `User-Agent` с сигнатурой клиента и ОС.

#### 3. В контексте среды воспроизведения (`UiContext` / `CarApp` / `SberCast`)
* **Автомобильный режим (`AUTO`)**: при воспроизведении через Android Auto / Apple CarPlay модуль `AndroidAutoModule` передает специфичный `UiContext` и признак `car_app`;
* **Умные устройства (`DEVICES`)**: умные колонки SberBoom, SberBox и устройства StarOS запускают собственный аудиоплеер с прошивкой SberDevices, который отправляет события с `devicePlatform = smart_speaker` / `sberdevices` напрямую или через протокол SberCast;
* **Видеосервис Okko (`OKKO`)**: при прослушивании музыки через Okko события отправляются через интеграционный модуль Okko с меткой `appPlatform: okko`.

На стороне BigData бэкенда все эти сырые идентификаторы приводятся к единому значению поля `app` в схеме `userStatistics`: `APP`, `DEVICES`, `WEB`, `AUTO`, `OKKO` (или суммарно `ALL`).

---

## 3. Правила зачета и пороги прослушивания

### 3.1. Музыкальные треки (Royalty & Scrobble Threshold)
* **Порог зачета (30 секунд)**: Для того чтобы воспроизведение трека засчиталось в статистику артиста, чарты и историю прослушиваний (а также для начисления роялти правообладателям), необходимо прослушать минимум **30 секунд** трека (или более 50% длительности, если трек короче 30 секунд).
* **Скипы (пропуски)**: Воспроизведение длительностью менее 30 секунд трактуется рекомендательной системой («Сила Звука») как негативный сигнал (скип), однако само количество затраченных секунд суммируется в общий таймлайн потраченного времени пользователя.

### 3.2. Аудиокниги и подкасты
Для разговорного контента используется локальная SQLite база данных и облачная синхронизация прогресса:
* Таблицы:
  * `audiobook_chapter_played_state (_id INTEGER PRIMARY KEY, time_in_seconds INTEGER)`
  * `podcast_episode_played_state (_id INTEGER PRIMARY KEY, time_in_seconds INTEGER)`
  * `played_state_sync_info (_id INTEGER, type INTEGER, is_fully_played INTEGER)`
* Флаг **`isFullyPlayed`** выставляется сервером и клиентом при преодолении порога в $\sim 90\text{--}95\%$ от хронометража эпизода.

---

## 4. Измерения и фильтрация статистики

Серверная модель агрегации (`userStatistics`) поддерживает срезы по трем осям:

### 4.1. Периоды (`PersonalStatisticsPeriod`)
* `WEEK` — текущая календарная неделя;
* `MONTH` — календарный месяц;
* `YEAR` — календарный год (основа витрины «Итоги года»).

### 4.2. Платформы (`PersonalStatisticsPlatform`)
Благодаря экосистеме Сбера учет ведется сквозным образом для учетной записи (Сбер ID) с разделением по источникам:
* `ALL` — все платформы пользователя суммарно;
* `APP` — мобильное приложение на смартфоне (Android / iOS);
* `DEVICES` — умные устройства SberDevices (колонки SberBoom, SberBox, приставки);
* `WEB` — веб-версия сервиса (zvuk.com);
* `AUTO` — автомобильные мультимедиа (Android Auto, Apple CarPlay, СберАвто);
* `OKKO` — музыкальный раздел в приложении онлайн-кинотеатра Okko.

### 4.3. Типы аудиоконтента
* `MUSIC` — музыкальные дорожки;
* `PODCAST` — эпизоды подкастов;
* `AUDIOBOOK` — главы аудиокниг.

---

## 5. Спецификация серверного API (GraphQL)

Клиент загружает готовую статистику через GraphQL API.

### 5.1. Полная персональная статистика (`getPersonalStatistics`)

```graphql
query getPersonalStatistics($ids: ID!) {
    profiles(ids: [$ids]) {
        image {
            src
        }
        userStatistics {
            segment {
                title
                subtitle
            }
            updateDatetime
            statistics {
                period
                data {
                    app
                    listeningStats {
                        contentType
                        listeningTime
                    }
                    topArtistsStats {
                        topArtist {
                            artist {
                                __typename
                                ...ArtistGqlFragment
                            }
                            listeningTime
                        }
                    }
                    topTracksStats {
                        track {
                            __typename
                            ...TrackGqlFragment
                        }
                        listeningTime
                    }
                    topGenresStats {
                        genre {
                            id
                            name
                            rname
                        }
                        playlistId
                        listeningTime
                    }
                }
            }
        }
    }
}
```

### 5.2. Легковесный запрос статистики (`getListeningStats`)

Используется для быстрого обновления виджетов и карточек:

```graphql
query getListeningStats($ids: ID!) {
    profiles(ids: [$ids]) {
        userStatistics {
            updateDatetime
            statistics {
                period
                data {
                    app
                    listeningStats {
                        listeningTime
                    }
                    topTracksStats {
                        listeningTime
                        track {
                            release {
                                image {
                                    ...ImageInfoGqlFragment
                                }
                            }
                        }
                    }
                    topArtistsStats {
                        topArtist {
                            listeningTime
                            artist {
                                image {
                                    ...ImageInfoGqlFragment
                                }
                            }
                        }
                        topTracks {
                            listeningTime
                            track {
                                release {
                                    image {
                                        ...ImageInfoGqlFragment
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}
```

### 5.3. Описание полей ответа
* `listeningTime`: суммарное накопленное время прослушивания (в минутах / секундах);
* `segment`: поведенческий сегмент пользователя, рассчитанный алгоритмами рекомендаций (например, «Исследователь», «Меломан»);
* `topArtistsStats` / `topTracksStats`: ранжированный по убыванию `listeningTime` перечень артистов и треков;
* `topGenresStats`: доли жанров и персональный сгенерированный плейлист жанрового портрета (`playlistId`);
* `updateDatetime`: временная метка последнего пересчета витрины DWH.

---

## 6. Механики визуализации и геймификации в приложении

На основе данных `userStatistics` интерфейс приложения формирует:

1. **Главный счетчик времени (`TotalListenedListModel`)**:
   * Текстовый шаблон: `«В %1$s прослушано %2$s минут аудиоконтента»`.
   * Модель данных `TotalListenedInfo(type, totalListenedInMinutes)`.
2. **Линейная диаграмма (`LinearRowDiagram`)**:
   * Наглядная разбивка полосой пропорций времени между музыкой, подкастами и аудиокнигами.
3. **Серии прослушиваний (`PersonalStatisticsStreaksInfo` / Стрики)**:
   * Фиксация непрерывных дней («Стрик: X дней подряд в Звуке»). Стрик продолжается, если за сутки зафиксирована хотя бы одна сессия прослушивания.
4. **Интерактивные истории «Итоги года» (`UserStatisticsDataSource`)**:
   * Полноэкранные In-App Stories с анимацией годового хронометража, топ-трека, главного артиста и музыкального возраста.

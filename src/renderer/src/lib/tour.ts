/**
 * Экскурсия по новым функциям.
 *
 * В экскурсию попадают только крупные функции версии — список задаётся вручную.
 * Мелкие правки остаются в «Что нового». Каждый шаг сам открывает раздел,
 * переключает внутреннюю вкладку (если она нужна), прокручивает к настройке и
 * подсвечивает её. Цель шага — значение атрибута data-tour на карточке или
 * строке настройки. Интерфейс при этом не блокируется.
 *
 * Два вида экскурсий:
 *  - «Знакомство» (INTRO_TOUR) — для новой установки: проход по всему меню;
 *  - «Что нового в <версия>» (TOURS) — только для обновившихся.
 * Что показать при запуске, решает feature-tour.tsx (новая установка или
 * обновление — по install:state из main). Повторно обе открываются на
 * странице «Информация». «Что нового» также доступно из истории версий.
 */

import { VELVET_URL } from '@renderer/components/velvet-recommendation'
import { useUiState } from '@renderer/lib/appearance/ui-state'

export interface TourStep {
  /** Маршрут страницы. */
  route: string
  /** Внутренняя вкладка страницы. */
  tab?: string
  /** Значение атрибута data-tour у подсвечиваемого элемента. */
  target: string
  title: string
  text: string
  nickPreview?: boolean
  /** Шаг только для одной системы. */
  only?: 'win32' | 'darwin' | 'linux'
  /** Необязательная кнопка-ссылка под текстом шага. Открывается только https (через shell:openExternal). */
  link?: { label: string; url: string }
}

export interface Tour {
  /** Для «Что нового» — версия; для знакомства — INTRO_ID. */
  version: string
  kind?: 'intro' | 'whatsnew'
  title: string
  steps: TourStep[]
}

export const INTRO_ID = 'intro'

const searchStep: TourStep = {
  route: '/home', target: 'app-search', title: 'Поиск по программе',
  text: 'Поиск теперь над «Главной». Откройте его здесь или нажмите Ctrl+K. Введите, например, «DNS». Выберите результат, чтобы перейти прямо к настройке.'
}
const widgetStep: TourStep = {
  route: '/home', target: 'home-widgets', title: 'Своя главная',
  text: 'Тяните за заголовок, чтобы переместить карточку, и за край, чтобы изменить размер. Направляющие помогут выровнять края. Зажмите Alt для свободного перемещения. Расширьте «Сценарии», чтобы увидеть действия.'
}
const liteStep: TourStep = {
  route: '/home', target: 'lite-options', title: 'Лёгкий режим',
  text: 'Через шестерёнку настройте меню отдельно для обычного и лёгкого режимов. У лёгкого режима свои виджеты. Здесь можно вернуть «Награды», проверку сайтов, график или фон.'
}
const dnsCheckStep: TourStep = {
  route: '/dns', tab: 'ai', target: 'dns-ai-check', title: 'Проверка сервисов по DNS',
  text: 'Выберите сервисы или добавьте свой сайт. LAZEYKA запомнит список. Нажмите «Проверить», чтобы сравнить ответы сайтов через разные DNS.'
}
const rescueStep: TourStep = {
  route: '/home', target: 'home-rescue', title: 'Если пропал доступ',
  text: 'Проверьте соединение и выберите, что исправить. Для изменений Windows нужно подтверждение. Если применили несколько исправлений вместе, нажмите «Отменить группу», чтобы вернуть прежние настройки.'
}
const backupsStep: TourStep = {
  route: '/settings', tab: 'backup', target: 'settings-update-backups', title: 'Вернуться к рабочим настройкам',
  text: 'Включите создание копии перед обновлением. По умолчанию хранятся три последние копии. Перед восстановлением можно сравнить их с текущими настройками.'
}
const logsStep: TourStep = {
  route: '/logs', target: 'logs-hero', title: 'Логи и отчёт',
  text: 'Выберите источник, например «Локальная сеть». В техническом режиме видна каждая запись. Логи пишутся и в трее. В «Поддержке» можно приложить до 2000 строк.'
}
const donorStep: TourStep = {
  route: '/rewards', target: 'rewards-card', title: 'Соберите свою коллекцию наград', nickPreview: true,
  text: 'Можно поддержать проект частями. После перевода нажмите «Я отправил пожертвование» в «Поддержке». Когда автор подтвердит нужную сумму, вы откроете достижения и личную карточку с нашивками. Планируем добавлять новые коллекции и варианты оформления. Все функции программы остаются бесплатными.'
}


/**
 * Знакомство для новой установки: проходит по всему меню по порядку. Шаги
 * разделов подсвечивают пункт меню (data-tour="nav-<ключ>" у пунктов бокового
 * меню), а сам раздел при этом открывается — видно и где он, и как выглядит.
 */
export const INTRO_TOUR: Tour = {
  version: INTRO_ID,
  kind: 'intro',
  title: 'Знакомство с LAZEYKA',
  steps: [
    {
      route: '/home',
      target: 'nav-home',
      title: 'Добро пожаловать в LAZEYKA',
      text: 'Покажем основные кнопки и разделы вашего меню. Экскурсию можно пропустить и пройти позже.'
    },
    {
      route: '/home',
      target: 'home-status',
      title: 'Главная',
      text: 'Здесь видно, что сейчас включено. «Включить всё» запускает Zapret, Telegram и VPN одной кнопкой.'
    },
    {
      route: '/home',
      target: 'home-services',
      title: 'Что сейчас открывается',
      text: 'Наведите на сервис, чтобы увидеть, какие адреса ответили. Если ответили не все, посмотрите подробности перед сменой настроек.'
    },
    rescueStep,
    widgetStep,
    liteStep,
    searchStep,
    {
      route: '/zapret',
      target: 'nav-zapret',
      title: 'Zapret',
      text: 'Здесь можно проверить доступность YouTube и Discord. Автоподбор сравнит несколько вариантов и сохранит текущую стратегию, если улучшения нет.'
    },
    {
      route: '/telegram',
      target: 'nav-telegram',
      title: 'Telegram',
      text: 'Помогает, если Telegram плохо грузит фото и видео. Включается одной кнопкой, в Telegram прокси добавляется по ссылке.'
    },
    {
      route: '/dns',
      target: 'nav-dns',
      title: 'DNS',
      text: 'Другой DNS-сервер, если провайдер подменяет адреса сайтов. Прежний можно вернуть одной кнопкой.'
    },
    {
      route: '/incy',
      tab: 'servers',
      target: 'nav-incy',
      title: 'INCY: VPN',
      text: 'VPN работает по подписке — ссылке от VPN-сервиса. Её получают в Telegram-боте сервиса («Получить подписку») и вставляют на вкладке «Сервера».',
      link: { label: 'Рекомендация автора: Velvet', url: VELVET_URL }
    },
    {
      route: '/exitlag',
      target: 'nav-exitlag',
      title: 'ExitLag',
      text: 'Режим VPN для игр: через сервер идут только выбранные игры и программы, остальное — напрямую.'
    },
    {
      route: '/prematch',
      target: 'nav-prematch',
      title: 'Перед каткой',
      text: 'Проверка сети за полминуты до матча: пинг, потери, Wi-Fi. Подскажет, где проблема — дома или дальше.'
    },
    {
      route: '/optimizer',
      target: 'nav-optimizer',
      title: 'Оптимизатор',
      text: 'Сравнивает пинг до игрового сервера напрямую и через каждый ваш VPN-сервер, чтобы выбрать лучший путь.'
    },
    {
      route: '/tweaks',
      target: 'nav-tweaks',
      title: 'Твики',
      text: 'Настройки сети системы, которые убирают лишние задержки и скачки пинга в играх. Всё возвращается одной кнопкой.'
    },
    {
      route: '/streamer',
      target: 'nav-streamer',
      title: 'Стример',
      text: 'Прячет IP, названия серверов и ссылки, чтобы зрители их не увидели. Здесь же кнопки для Stream Deck.'
    },
    {
      route: '/diagnostics',
      target: 'nav-diagnostics',
      title: 'Диагностика',
      text: 'Если сайт не открывается: проверка сайта, утечки IP и DNS, задержка под нагрузкой. Покажет, в чём дело.'
    },
    {
      route: '/lan',
      target: 'nav-lan',
      title: 'Локальная сеть',
      text: 'Пульт на телефоне по QR-коду, прокси для устройств и точка доступа Wi-Fi на Windows. Раздел выключен по умолчанию.'
    },
    {
      route: '/scenarios',
      target: 'nav-scenarios',
      title: 'Сценарии',
      text: 'Выберите действия и запускайте их по кнопке, горячей клавише или при открытии игры. Уже работающие службы сохранят подключение.'
    },
    {
      route: '/appearance',
      target: 'nav-appearance',
      title: 'Оформление',
      text: 'Темы, цвета и вид интерфейса. Можно поставить тему из галереи или собрать свою.'
    },
    {
      route: '/settings',
      target: 'nav-settings',
      title: 'Настройки',
      text: 'Запуск вместе с системой, горячие клавиши, звуки, мини-окно поверх игры, резервная копия настроек.'
    },
    backupsStep,
    logsStep,
    {
      route: '/support',
      target: 'nav-support',
      title: 'Связь с автором',
      text: 'Прямо из программы: отчёт о проблеме, идея новой функции, своя тема в галерею. Ответ автора придёт сюда и колокольчиком в шапке.'
    },
    {
      route: '/about',
      target: 'about-learning',
      title: 'Пройти снова',
      text: 'Это знакомство можно повторить в любой момент: «Информация» → «Знакомство с программой».'
    },
    donorStep
  ]
}

/** От новых к старым. Первая — та, что показывается после обновления. */
export const TOURS: Tour[] = [
  {
    version: '2.1.1',
    kind: 'whatsnew',
    title: 'Что нового в LAZEYKA 2.1.1',
    steps: [
      {
        ...widgetStep, title: 'Больше места — больше деталей',
        text: 'Исправили ошибки с оформлением ника и сохранением кода установки. Виджеты теперь подстраиваются под ширину. Растяните «Сценарии», чтобы увидеть действия, или «Скорость интернета» — для отдачи и пинга. В меню ширины можно переместить кнопки.'
      },
      {
        ...logsStep, target: 'logs-history', title: 'Найдите причину сбоя',
        text: 'В «Истории» доступны до 2 000 записей, даже после перезапуска. Выберите «Ошибки» и раскройте событие, чтобы увидеть, что происходило до и после него. Повторы Telegram собраны в сводки.'
      },
      {
        ...donorStep, title: 'Своя нашивка в LAZEYKA',
        text: 'Нравится LAZEYKA? Поддержите разработку и откройте достижения и личную карточку. Выберите нашивку и значки для ника. Можно поддерживать частями. После перевода нажмите «Я отправил пожертвование». Все сетевые функции бесплатны.'
      }
    ]
  },
  {
    version: '2.1.0',
    kind: 'whatsnew',
    title: 'Что нового в LAZEYKA 2.1.0',
    steps: [
      searchStep,
      {
        route: '/home', target: 'hub-bell', title: 'Уведомления и ответы',
        text: 'Здесь собраны сообщения о работе служб и ответы из поддержки. Повторяющиеся предупреждения объединяются. В опросах на главной можно ответить один раз. Ваш выбор видит только автор.'
      },
      widgetStep,
      liteStep,
      {
        route: '/home', target: 'home-services', title: 'Какие сервисы отвечают',
        text: 'Наведите на GitHub или Supercell, чтобы увидеть ответы отдельных адресов. У GitHub сайт и скачивание проверяются отдельно.'
      },
      rescueStep,
      dnsCheckStep,
      {
        route: '/zapret', tab: 'strategies', target: 'zapret-autopick', only: 'win32',
        title: 'Подбор стратегии Zapret',
        text: 'Нажмите на оценку, чтобы увидеть ответы YouTube и Discord. В Zapret 2 подбор перепроверяет улучшения. Можно потребовать, чтобы открывались главная Twitch и магазин Steam. Проверка не охватывает трансляции и игровые серверы.'
      },
      {
        route: '/zapret', tab: 'settings', target: 'zapret-blockcheck', only: 'win32',
        title: 'Blockcheck 2',
        text: 'Автоподбор может сам вызвать Blockcheck 2 для проблемных адресов. Нажмите «Открыть», чтобы запустить проверку вручную или загрузить её журнал.'
      },
      {
        route: '/zapret', tab: 'settings', target: 'zapret-game-filter', only: 'win32',
        title: 'Игры и Game Filter',
        text: 'Ручной выбор сохраняется при перезапуске. Если с режимом «Оба» игра не подключается, сравните с «TCP» или «Выкл». Игровой режим может менять фильтр на время игры.'
      },
      {
        route: '/zapret', tab: 'settings', target: 'zapret-linux-service', only: 'linux',
        title: 'Служба Zapret в Linux',
        text: 'LAZEYKA выбирает способ управления службой для systemd или SysVinit. После закрытия окна служба продолжит работать. Остановить её можно кнопкой питания в Zapret.'
      },
      {
        route: '/incy', tab: 'servers', target: 'incy-import',
        title: 'Подписки и ядра VPN',
        text: 'Обновили поддержку Xray и sing-box-lx. Для совместимых узлов LX параметры берутся из подписки. Их можно изменить в «Настройки → Параметры sing-box-lx». При замере скорости отдельного узла вы также увидите, сколько из 10 запросов UDP получили ответ.'
      },
      {
        route: '/incy', tab: 'settings', target: 'incy-tun-address', only: 'win32',
        title: 'Адреса VPN-адаптера',
        text: 'При отключённом IPv6 туннель автоматически использует IPv4. Режим адаптера можно выбрать отдельно от предпочтений DNS.'
      },
      {
        route: '/incy', tab: 'settings', target: 'incy-autodiagnostic',
        title: 'Диагностика VPN',
        text: 'После подключения LAZEYKA проверяет доступность HTTPS через локальный прокси. Здесь можно отключить проверку.'
      },
      {
        route: '/diagnostics', tab: 'site', target: 'diag-tabs', title: 'Диагностика сети',
        text: 'В «Сайтах» видно, где остановилась загрузка и каким маршрутом шёл запрос, если его удалось определить. В Bufferbloat сравните задержку в покое и под нагрузкой.'
      },
      {
        route: '/prematch', tab: 'check', target: 'prematch-tabs', title: 'Связь перед матчем',
        text: 'Проверьте пинг, его разброс и долю запросов без ответа. Сравните результаты для роутера и внешнего сервера, чтобы понять, на каком участке искать проблему.'
      },
      {
        route: '/optimizer', tab: 'nodes', target: 'optimizer-console', title: 'Маршрут до сервера игры',
        text: 'Сравните соединение напрямую и через VPN. Смотрите на число ответов и стабильность задержки. Если сервер не отвечает на пробы, надёжно выбрать маршрут по ним нельзя.'
      },
      {
        route: '/lan', tab: 'share', target: 'lan-tabs', title: 'YouTube на телефоне',
        text: 'На вкладке «По порту» при включённом прокси можно проверить YouTube через ПК. Откройте ролик на телефоне и сравните запросы устройства с проверкой компьютера. У них может отличаться DNS.'
      },
      {
        route: '/scenarios', target: 'scenario-new', title: 'Запуск по игре или программе',
        text: 'Выберите приложение и нужные службы. При запуске уже работающие службы не перезапустятся. Чтобы остальные продолжили работу после игры, включите «Оставить включёнными после выхода». В INCY можно задать маршрут для приложения.'
      },
      logsStep,
      backupsStep,
      donorStep
    ]
  },
  {
    version: '2.0.3',
    kind: 'whatsnew',
    title: 'Что нового в LAZEYKA 2.0.3',
    steps: [
      {
        route: '/home',
        target: 'weather-shortcut',
        title: 'Погода одним нажатием',
        text: 'Тумблер со снежинкой находится между пожертвованиями и уведомлениями. Он включает и выключает выбранную погоду на любой странице.'
      },
      {
        route: '/appearance',
        tab: 'weather',
        target: 'weather-settings',
        title: 'Где будет идти снег',
        text: 'Откройте «Оформление» → «Погода». Выберите эффект, его плотность и прозрачность. На Windows можно выбрать всё пространство экрана или только окно LAZEYKA.'
      },
      {
        route: '/appearance',
        tab: 'weather',
        target: 'weather-holidays',
        title: 'Ёлка и праздничные эффекты',
        text: 'Галочка «Новый год» добавляет ёлку и подарки к снегопаду. В LAZEYKA ёлка стоит в боковом меню. В полноэкранном режиме она появляется на рабочем столе Windows.'
      },
      {
        route: '/appearance',
        tab: 'weather',
        target: 'weather-accumulation',
        title: 'Накопление и игра в снежки',
        text: 'Выберите, где оседает снег. Ниже настраиваются таяние и реакция на курсор. На Windows здесь же можно включить снеговика и бросать в него снежки на рабочем столе.'
      },
      {
        route: '/diagnostics',
        tab: 'bufferbloat',
        target: 'diag-bufferbloat',
        title: 'Задержка под нагрузкой',
        text: 'Bufferbloat измеряет задержку без нагрузки, при скачивании и при отдаче. После теста видны оценка от A+ до F, цифры и советы по результату.'
      },
      {
        route: '/zapret',
        tab: 'strategies',
        target: 'zapret-update',
        only: 'win32',
        title: 'Стабильный Zapret 2',
        text: 'История сборок открывается из шапки Zapret. В стабильной сборке Flowseal появился режим YouTube WS.'
      },
      {
        route: '/zapret',
        tab: 'builder',
        target: 'zapret-tabs',
        only: 'win32',
        title: 'Конструктор Zapret 2',
        text: 'С установленным Zapret 2 можно взять профиль за основу, изменить параметры Lua-действий, проверить результат и сохранить свою стратегию.'
      },
      {
        route: '/zapret',
        tab: 'strategies',
        target: 'zapret-autopick',
        only: 'win32',
        title: 'Диагностика и автоподбор Zapret',
        text: 'Zapret 2 показывает диагностику, подбор и перепроверку в отдельном окне. Обе версии сравнивают результат с текущей стратегией и сохраняют её, если улучшение не подтвердилось.'
      },
      {
        route: '/incy',
        tab: 'settings',
        target: 'incy-core-versions',
        only: 'win32',
        title: 'Версии sing-box и Xray',
        text: 'В «Ядрах подключения» можно выбрать версию, обновиться или откатиться. Скачивание можно отменить, совместимость проверяется перед заменой.'
      },
      {
        route: '/support',
        tab: 'report',
        target: 'support-write',
        title: 'Отчёты с версиями ядер',
        text: 'Диагностический отчёт теперь показывает версии sing-box и Xray. Ответ автора приходит в уведомления в шапке приложения.'
      }
    ]
  },
  {
    version: '2.0.0',
    kind: 'whatsnew',
    title: 'Что нового в LAZEYKA 2.0',
    steps: [
      {
        route: '/zapret',
        tab: 'strategies',
        target: 'zapret-catalog',
        title: 'Zapret: всё на одном экране',
        text: 'В каталоге можно найти стратегию, проверить её, сравнить результаты и выбрать подходящую для своей сети.'
      },
      {
        route: '/zapret',
        tab: 'strategies',
        target: 'zapret-autopick',
        only: 'win32',
        title: 'Автоподбор стратегии',
        text: 'Программа сама поймёт, что именно блокирует провайдер, и проверит несколько подходящих приёмов, а не все подряд. Обычно до минуты-двух.'
      },
      {
        route: '/zapret',
        tab: 'builder',
        target: 'zapret-builder-family',
        only: 'win32',
        title: 'Конструктор стратегий',
        text: 'Соберите свою стратегию из понятных блоков, проверьте её на Discord, YouTube и Google и сохраните под своим названием.'
      },
      {
        route: '/prematch',
        target: 'prematch-goal',
        title: 'Перед каткой',
        text: 'Проверка сети за полминуты до матча: пинг, потери, Wi-Fi. Программа скажет, можно ли играть, а после игры покажет отчёт.'
      },
      {
        route: '/optimizer',
        tab: 'valve',
        target: 'valve-regions',
        title: 'Оптимизатор переехал',
        text: 'Всё игровое теперь в группе «Игры». Здесь лежат оптимизатор маршрута, регионы Valve и трассировка.'
      },
      {
        route: '/tweaks',
        target: 'tweaks-adapter',
        title: 'Твики',
        text: 'Настройки системы, которые убирают лишние задержки и скачки пинга. У каждой написано, что она делает. Всё возвращается одной кнопкой.'
      },
      {
        route: '/streamer',
        target: 'streamer-mode',
        title: 'Режим стримера',
        text: 'Размывает IP, названия серверов и ссылки подписок, чтобы зрители их не увидели. Включается сам, когда запущен OBS.'
      },
      {
        route: '/settings',
        tab: 'discord',
        target: 'discord-status',
        title: 'Статус в Discord',
        text: 'Строка «Играет в LAZEYKA» в вашем профиле Discord. Включается переключателем в «Настройках» и сразу пропадает при выключении.'
      },
      {
        route: '/streamer',
        tab: 'deck',
        target: 'streamdeck',
        title: 'Кнопки для стрим-пульта',
        text: 'Кнопки Stream Deck, Fifine и других пультов включают VPN, Zapret и ваши сценарии. Всё это на вкладке «Стрим-пульт» страницы «Стример».'
      },
      {
        route: '/diagnostics',
        tab: 'site',
        target: 'diag-site-check',
        title: 'Проверка сайтов',
        text: 'Посмотрите, открылась ли страница, на каком этапе произошёл сбой и отвечает ли сайт через INCY. Повторите проверку того же адреса, чтобы сравнить результаты.'
      },
      {
        route: '/diagnostics',
        tab: 'leak',
        target: 'diag-leak',
        title: 'Утечки IP и DNS',
        text: 'Показывает, что видит сеть снаружи при включённом обходе или VPN, и подсказывает, где есть утечка.'
      },
      {
        route: '/lan',
        tab: 'remote',
        target: 'lan-remote',
        title: 'Пульт с телефона',
        text: 'Сканируйте QR-код, чтобы управлять службами, переключать узлы и запускать сценарии с телефона. В пульте можно проверить, идёт ли браузер через ПК.'
      },
      {
        route: '/lan',
        tab: 'share',
        target: 'lan-share',
        title: 'Раздача на устройства',
        text: 'Укажите адрес и порт прокси на нужном устройстве. Здесь же можно проверить YouTube через прокси. Для общего маршрута через ПК нужна настройка шлюза.'
      },
      {
        route: '/home',
        target: 'home-services',
        title: 'Что сейчас работает',
        text: 'Наведите на плитку, чтобы увидеть ответы проверенных адресов. Если одна проверка не прошла, остальные функции сервиса могут работать.'
      },
      dnsCheckStep,
      {
        route: '/incy',
        tab: 'stats',
        target: 'incy-connections',
        title: 'Соединения INCY',
        text: 'Какая программа куда подключается. Любой сайт можно отправить через VPN или напрямую.'
      },
      {
        route: '/incy',
        tab: 'settings',
        target: 'incy-chain',
        title: 'Цепочка узлов',
        text: 'Выберите вход и выход. Рядом с узлами виден пинг. INCY проверяет пару перед применением и показывает, на каком этапе произошёл сбой.'
      },
      {
        route: '/incy',
        tab: 'settings',
        target: 'incy-killswitch-reset',
        title: 'Сброс Kill Switch',
        text: 'Снимает блокировку трафика, если после сбоя интернет остался закрытым. Нажмите, если интернета нет, а VPN не подключён.'
      },
      {
        route: '/incy',
        tab: 'settings',
        target: 'incy-excluded-routes',
        title: 'Исключённые маршруты',
        text: 'Подсети из списка идут напрямую, мимо туннеля: принтер, рабочая сеть, игровой сервер. Только для режима TUN.'
      },
      {
        route: '/incy',
        tab: 'settings',
        target: 'incy-secure-dns',
        title: 'Защищённый DNS для адреса сервера',
        text: 'Помогает, если провайдер подменяет адреса VPN-серверов. Адрес сервера ищется через защищённый DNS.'
      },
      {
        route: '/incy',
        tab: 'settings',
        target: 'incy-verbose-log',
        title: 'Подробный лог ядра',
        text: 'Нужен для диагностики. Включайте на время поиска проблемы и выключайте: лог быстро растёт.'
      },
      {
        route: '/settings',
        tab: 'sounds',
        target: 'sound-volume',
        title: 'Громкость звуков',
        text: 'Карточка «Звуки» в «Настройках»: общая громкость, сценарии и горячие клавиши, сигнал о лагах. На звук игры и Discord не влияет.'
      },
      {
        route: '/settings',
        tab: 'overlay',
        target: 'mini-window',
        title: 'Мини-окно поверх игры',
        text: 'Маленькое окно с переключателями, которое не мешает игре. Включается в «Настройках», карточка «Мини-окно поверх игры».'
      },
      {
        route: '/settings',
        tab: 'overlay',
        target: 'mini-window-modes',
        title: 'Индикатор поверх игры',
        text: 'Режим «Индикатор»: только зелёные точки включённых функций, без кнопок. Закреплённый индикатор пропускает клики сквозь себя.'
      },
      {
        route: '/appearance',
        tab: 'themes',
        target: 'theme-gallery',
        title: 'Галерея тем',
        text: 'Темы других пользователей ставятся одним нажатием, а своей можно поделиться. Каждая тема проходит проверку перед публикацией.'
      },
      {
        route: '/support',
        target: 'support-report',
        title: 'Связь с автором прямо из программы',
        text: 'Отчёт о проблеме (программа сама соберёт его и скроет IP и ссылки), идея новой функции — всё отправляется отсюда, без Telegram и почты.'
      },
      {
        route: '/support',
        target: 'hub-bell',
        title: 'Ответы автора',
        text: 'Нажмите на колокольчик, чтобы увидеть ответы на отчёты и идеи, решения по темам и объявления автора.'
      },
      {
        route: '/support',
        target: 'support-donate',
        title: 'Сбор на развитие',
        text: 'Теперь у проекта есть сборы с понятной целью: полоска показывает, сколько собрано, а ники поддержавших попадают на стену благодарностей — со стилем за уровень поддержки.'
      }
    ]
  }
]

export const TOUR_EVENT = 'lazeyka:tour'
const SEEN_KEY = 'lazeyka.tour.seen'

export function latestTour(): Tour | null {
  return TOURS[0] ?? null
}

export function tourFor(version: string): Tour | null {
  if (version === INTRO_ID) return INTRO_TOUR
  return TOURS.find((t) => t.version === version) ?? null
}

export function seenTourVersion(): string | null {
  try {
    return localStorage.getItem(SEEN_KEY)
  } catch {
    return null
  }
}

export function markTourSeen(version: string): void {
  try {
    const seen = seenTourVersion()
    if (seen && versionAtLeast(seen, version)) return
    localStorage.setItem(SEEN_KEY, version)
  } catch {
    /* хранилище недоступно — экскурсия просто покажется ещё раз */
  }
}

/** Запустить экскурсию «Что нового» (по умолчанию — самую свежую). */
export function startTour(version?: string): void {
  window.dispatchEvent(new CustomEvent(TOUR_EVENT, { detail: { version } }))
}

/** Запустить «Знакомство». */
export function startIntroTour(): void {
  startTour(INTRO_ID)
}

const ONBOARDING_KEY = 'lazeyka.onboarding.done'

export function isOnboardingDone(): boolean {
  try {
    return localStorage.getItem(ONBOARDING_KEY) === '1'
  } catch {
    return false
  }
}

export function markOnboardingDone(): void {
  try {
    localStorage.setItem(ONBOARDING_KEY, '1')
  } catch {
    /* хранилище недоступно */
  }
}

/**
 * Одноразовые подсказки, которые пропадают после первого показа или по
 * крестику. «Сбросить подсказки» удаляет эти отметки, и подсказки появятся
 * снова. Рекомендация Velvet сюда намеренно не входит.
 */
const ONE_TIME_HINT_KEYS = [
  'lazeyka.appearance.calloutSeen',
  'lazeyka.appearance.coachSeen',
  'lazeyka.appearance.hintDismissed'
]

/** Есть ли что сбрасывать. */
export function hasDismissedHints(): boolean {
  try {
    return ONE_TIME_HINT_KEYS.some((k) => localStorage.getItem(k) !== null)
  } catch {
    return false
  }
}

export function resetHints(): void {
  useUiState.getState().showCoach()
  try {
    for (const k of ONE_TIME_HINT_KEYS) localStorage.removeItem(k)
  } catch {
    /* noop */
  }
}

export type StartupTour = 'intro' | 'whatsnew' | null

/**
 * Что показать при запуске (чистая функция, проверяется скриптом).
 * fresh — main сообщил о чистой установке (null — не удалось узнать).
 */
export function decideStartupTour(opts: {
  fresh: boolean | null
  onboardingDone: boolean
  seenVersion: string | null
  latestVersion: string | null
  appVersion: string
}): StartupTour {
  const { fresh, onboardingDone, seenVersion, latestVersion, appVersion } = opts
  // Новичок: чистая установка, знакомство ещё не проходил и экскурсий не видел.
  if (fresh === true && !onboardingDone && seenVersion === null) return 'intro'
  if (!latestVersion || (seenVersion && versionAtLeast(seenVersion, latestVersion))) return null
  // Экскурсия от будущей версии (сборка разработчика) не показывается.
  if (appVersion && !versionAtLeast(appVersion, latestVersion)) return null
  return 'whatsnew'
}

/** Сравнение версий вида 1.2.10 — без учёта суффиксов. */
export function versionAtLeast(current: string, wanted: string): boolean {
  const a = current.split(/[.-]/).map((x) => parseInt(x, 10) || 0)
  const b = wanted.split(/[.-]/).map((x) => parseInt(x, 10) || 0)
  for (let i = 0; i < 3; i++) {
    if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0)
  }
  return true
}

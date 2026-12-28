(function (root, factory) {
  var api = factory();
  root.TextToMe = Object.assign(root.TextToMe || {}, api);
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var THEME_ORDER = ['midnight', 'ivory', 'neon', 'sunset', 'ocean', 'mono'];
  var LAYOUT_ORDER = ['story', 'mockup', 'square', 'post', 'wide', 'split'];
  var LAYOUT_SIZES = {
    story: [1080, 1920],
    mockup: [1080, 1920],
    square: [1080, 1080],
    post: [1080, 1350],
    wide: [1920, 1080],
    split: [1920, 1080]
  };

  var THEMES = {
    midnight: {
      name: { ru: 'Полночь', en: 'Midnight' },
      desc: { ru: 'Тёмное стекло и фиолетовое свечение', en: 'Dark glass with a violet glow' },
      swatch: {
        bg: 'radial-gradient(circle at 82% 0%, #3d2c9c 0%, transparent 56%), linear-gradient(160deg,#070714,#11112b)',
        panel: 'rgba(12,12,28,.82)', panelBorder: 'rgba(255,255,255,.16)',
        inBg: 'rgba(255,255,255,.12)', inInk: '#f4f1ff',
        outBg: 'linear-gradient(135deg,#7a5cff,#b45cff)', outInk: '#ffffff',
        accent: '#a78cff', title: '#ffffff', muted: '#aaa5d8'
      }
    },
    ivory: {
      name: { ru: 'Слоновая кость', en: 'Ivory' },
      desc: { ru: 'Тёплая бумага и журнальная типографика', en: 'Warm paper and editorial typography' },
      swatch: {
        bg: 'linear-gradient(135deg,#f3eadb,#f8f2e7)',
        panel: '#fffdf8', panelBorder: 'rgba(74,52,26,.16)',
        inBg: '#f1ebe1', inInk: '#2c2a24',
        outBg: 'linear-gradient(135deg,#55765a,#3d5c44)', outInk: '#ffffff',
        accent: '#b36a48', title: '#28241d', muted: '#8a7f70'
      }
    },
    neon: {
      name: { ru: 'Неон', en: 'Neon' },
      desc: { ru: 'Киберпанк, лайм и неоновая сетка', en: 'Cyberpunk lime and a glowing grid' },
      swatch: {
        bg: 'linear-gradient(rgba(198,255,74,.08) 1px, transparent 1px), linear-gradient(90deg, rgba(198,255,74,.08) 1px, transparent 1px), #040605',
        panel: 'rgba(5,10,8,.9)', panelBorder: 'rgba(198,255,74,.55)',
        inBg: 'rgba(94,242,255,.12)', inInk: '#dffaff',
        outBg: '#c6ff4a', outInk: '#08120a',
        accent: '#c6ff4a', title: '#f4ffe1', muted: '#92a68c'
      }
    },
    sunset: {
      name: { ru: 'Закат', en: 'Sunset' },
      desc: { ru: 'Персиковый закат и мягкие формы', en: 'Peach sunset and soft shapes' },
      swatch: {
        bg: 'radial-gradient(circle at 85% 5%, #ffe08a 0%, transparent 45%), linear-gradient(135deg,#ffd0a8,#ffb0a0 45%,#f28bb9)',
        panel: 'rgba(255,250,246,.92)', panelBorder: 'rgba(255,255,255,.7)',
        inBg: '#ffe9df', inInk: '#3a1f2b',
        outBg: 'linear-gradient(135deg,#ff6b52,#ff3f7e)', outInk: '#ffffff',
        accent: '#ff4f7a', title: '#3a2030', muted: '#8f6573'
      }
    },
    ocean: {
      name: { ru: 'Океан', en: 'Ocean' },
      desc: { ru: 'Глубина синего и бирюзовое стекло', en: 'Deep blue with turquoise glass' },
      swatch: {
        bg: 'radial-gradient(circle at 85% 0%, rgba(70,220,255,.4), transparent 55%), linear-gradient(155deg,#052433,#0a4963 55%,#06293a)',
        panel: 'rgba(9,45,61,.78)', panelBorder: 'rgba(255,255,255,.2)',
        inBg: 'rgba(255,255,255,.16)', inInk: '#f2ffff',
        outBg: 'linear-gradient(135deg,#44e8d0,#37b7ff)', outInk: '#02222b',
        accent: '#6cf2df', title: '#f2ffff', muted: '#a1c8d2'
      }
    },
    mono: {
      name: { ru: 'Монохром', en: 'Mono' },
      desc: { ru: 'Брутальный минимализм: чёрное на белом', en: 'Bold minimalism in black and white' },
      swatch: {
        bg: 'linear-gradient(135deg,#f3f1e9,#e9e5da)',
        panel: '#fbfaf6', panelBorder: '#111111',
        inBg: '#f4f2eb', inInk: '#111111',
        outBg: '#111111', outInk: '#ffffff',
        accent: '#111111', title: '#111111', muted: '#6b675e'
      }
    }
  };

  var LAYOUTS = {
    story: {
      name: { ru: 'Сторис', en: 'Story' }, aspect: '9:16',
      desc: { ru: 'Полноэкранный вертикальный чат для Reels и Shorts', en: 'Full-screen vertical chat for Reels and Shorts' }
    },
    mockup: {
      name: { ru: 'Телефон', en: 'Phone' }, aspect: '9:16',
      desc: { ru: 'Чат в макете смартфона на выразительном фоне', en: 'A phone mockup with the chat on a bold backdrop' }
    },
    square: {
      name: { ru: 'Квадрат', en: 'Square' }, aspect: '1:1',
      desc: { ru: 'Компактная карточка чата для ленты', en: 'A compact chat card for the feed' }
    },
    post: {
      name: { ru: 'Пост', en: 'Post' }, aspect: '4:5',
      desc: { ru: 'Портретный формат с крупным журнальным заголовком', en: 'Portrait post with a bold editorial headline' }
    },
    wide: {
      name: { ru: 'Широкий', en: 'Wide' }, aspect: '16:9',
      desc: { ru: 'Десктопный чат и карточка пары слева', en: 'Desktop chat with the pair’s card on the left' }
    },
    split: {
      name: { ru: 'Сплит', en: 'Split' }, aspect: '16:9',
      desc: { ru: 'Два участника по бокам, чат в центре', en: 'Both people on the sides, the chat in the middle' }
    }
  };

  var SAMPLES = {
    ru: {
      title: 'Год с того самого дня',
      text: 'Аня: Ты уже спишь?\nМаксим: Нет, а что?\nАня: Просто спросила\nАня: Сегодня ровно год, как мы познакомились [2 мин]\nМаксим: Я помню [2 мин]\nМаксим: Поэтому до сих пор не сплю [30 сек]\nАня: И что ты предлагаешь?\nМаксим: Выходи на балкон [3 мин]'
    },
    en: {
      title: 'A year since that night',
      text: 'Mia: Are you still awake?\nLeo: Yeah, why?\nMia: Just checking :)\nMia: It’s been exactly a year since we met [2 min]\nLeo: I remember [2 min]\nLeo: That’s why I’m still up [30 sec]\nMia: So what do you suggest?\nLeo: Come out to the balcony [3 min]'
    }
  };

  function ruPlural(n, one, few, many) {
    var m10 = n % 10, m100 = n % 100;
    if (m10 === 1 && m100 !== 11) return one;
    if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
    return many;
  }
  function enPlural(n, one, many) { return n === 1 ? one : many; }

  var I18N = {
    ru: {
      'brand.tag': 'студия чат-видео',
      'lang.label': 'Язык интерфейса',
      'tabs.script': 'Сценарий',
      'tabs.timing': 'Время',
      'tabs.style': 'Стиль',
      'tabs.export': 'Экспорт',
      'tabs.aria': 'Разделы редактора',
      'help.button': 'Как это работает',
      'common.close': 'Закрыть',
      'common.cancel': 'Отмена',
      'common.start': 'старт',
      'common.output': 'Готовые файлы сохраняются в папку {path}',
      'script.title': 'Текст переписки',
      'script.sub': 'Вставьте диалог — сцена и тайминг соберутся сами',
      'script.dropzone': 'Перетащите .txt или нажмите, чтобы выбрать',
      'script.upload': 'Загрузить .txt',
      'script.example': 'Пример',
      'script.clear': 'Очистить',
      'script.placeholder': 'Аня: Привет!\nМаксим: Привет! [2 мин]\nАня: Как дела?',
      'script.recognized': 'Распознано',
      'script.errorTitle': 'Не получилось разобрать текст',
      'script.formatTitle': 'Формат переписки',
      'script.formatHelp': '<strong>Одна строка — одно сообщение:</strong> <code>Имя: текст</code>. В конце строки можно указать паузу перед этим сообщением: <code>[2 мин]</code> или <code>[45 сек]</code>. Без указания ставится 30 секунд.<br>Строка без двоеточия продолжает предыдущее сообщение. Единицы: <code>сек</code>, <code>мин</code>, <code>ч</code>.',
      'script.fileError': 'Не удалось прочитать файл',
      'script.fileTooBig': 'Файл слишком большой: максимум 512 КБ.',
      'script.confirmExample': 'Заменить текущий текст примером?',
      'script.confirmClear': 'Очистить текст переписки?',
      'script.uploadAria': 'Загрузить текстовый файл с перепиской',
      'script.sampleNote': 'Пример на русском',
      'count.messages': function (v) {
        var n = v.n;
        return n + ' ' + ruPlural(n, 'сообщение', 'сообщения', 'сообщений');
      },
      'count.participants': function (v) {
        var n = v.n;
        return n + ' ' + ruPlural(n, 'участник', 'участника', 'участников');
      },
      'parse.lineNoColon': 'Строка {line}: не хватает «Имя:».',
      'parse.emptyMessage': 'Строка {line}: пустое сообщение.',
      'parse.noMessages': 'Не найдено сообщений. Напишите хотя бы две строки вида «Имя: текст».',
      'parse.oneSpeaker': 'Нужны реплики двух участников. Сейчас найден только {name}.',
      'parse.tooManySpeakers': 'Поддерживаются только два участника. Найдены: {names}.',
      'parse.tooManyMessages': 'Слишком много сообщений: максимум {max}.',
      'parse.messageTooLong': 'Строка {line}: сообщение длиннее {max} символов.',
      'timing.title': 'Тайминги',
      'timing.sub': 'У каждого сообщения — своя пауза и время на часах',
      'timing.start': 'Начало переписки',
      'timing.startAria': 'Время начала переписки',
      'timing.speed': 'Темп видео',
      'timing.totalChat': 'В переписке',
      'timing.totalVideo': 'Длительность ролика',
      'timing.note': 'Время и паузы видны в переписке. На экране долгие ожидания сжимаются, чтобы ролик не длился часы.',
      'timing.messages': 'Сообщения',
      'timing.delayFirst': 'старт',
      'timing.delayAria': 'Пауза перед сообщением {n}',
      'timing.unitSec': 'сек',
      'timing.unitMin': 'мин',
      'timing.unitHour': 'ч',
      'timing.side': 'Справа пишет',
      'timing.sideAria': 'Кто пишет справа в чате',
      'style.title': 'Оформление',
      'style.sub': 'Тема чата, формат видео и заголовок',
      'style.theme': 'Тема чата',
      'style.layout': 'Формат видео',
      'style.headline': 'Заголовок в кадре',
      'style.headlinePlaceholder': 'Например: Он ответил через три часа',
      'style.headlineHint': 'До 80 символов. Если оставить пустым, подставим имена участников.',
      'style.showTime': 'Показывать время в сообщениях',
      'style.side': 'Стороны чата',
      'style.sideHint': 'Кто из участников окажется справа, как «вы» в мессенджере.',
      'style.themeAria': 'Тема {name}',
      'style.layoutAria': 'Формат {name}, {aspect}',
      'export.title': 'Экспорт',
      'export.sub': 'Соберите один ролик или сразу набор вариантов',
      'export.what': 'Что собрать',
      'export.presetCurrent': 'Только выбранный',
      'export.presetCurrentDesc': '{theme} · {layout}',
      'export.presetLayouts': 'Все 6 форматов',
      'export.presetLayoutsDesc': 'Одна тема — шесть форматов',
      'export.presetThemes': 'Все 6 тем',
      'export.presetThemesDesc': 'Один формат — шесть тем',
      'export.presetAll': 'Полный набор',
      'export.presetAllDesc': '36 видео: все темы и форматы',
      'export.render': 'Запустить рендер',
      'export.note': 'Рендер идёт локально. Можно закрыть вкладку — сервер продолжит работу, но прогресс будет виден после возвращения.',
      'export.history': 'История рендеров',
      'export.empty': 'Пока пусто. Соберите первый ролик — он появится здесь.',
      'export.jobTitle': 'Рендер {id}',
      'export.jobCount': '{done} из {total} готово',
      'export.current': '{theme} · {layout} — {percent}%',
      'export.cancel': 'Отменить',
      'export.downloadZip': 'Скачать всё ZIP',
      'export.watch': 'Смотреть',
      'export.download': 'Скачать MP4',
      'export.failed': 'Не удалось',
      'export.size': 'Размер',
      'export.errorGeneric': 'Ошибка рендера',
      'export.zipping': 'Собираем архив…',
      'export.zipError': 'Не удалось собрать архив',
      'status.queued': 'В очереди',
      'status.rendering': 'Рендерим',
      'status.done': 'Готово',
      'status.error': 'Ошибка',
      'status.cancelled': 'Отменено',
      'status.partial': 'Частично готово',
      'preview.title': 'Предпросмотр',
      'preview.replay': 'Воспроизвести сначала',
      'preview.play': 'Воспроизвести',
      'preview.pause': 'Пауза',
      'preview.scrub': 'Позиция в видео',
      'preview.badge': 'в реальном времени',
      'footer.summary': '{theme} · {layout}',
      'footer.duration': 'Ролик {duration}',
      'footer.render': 'Собрать видео',
      'footer.parseError': 'Исправьте текст переписки во вкладке «Сценарий»',
      'footer.rendering': 'Рендер уже идёт',
      'footer.quality': '1080p · 30 fps',
      'help.title': 'Как это работает',
      'help.step1Title': 'Вставьте переписку',
      'help.step1': 'Формат простой: <code>Имя: текст</code>. В конце строки можно указать паузу — <code>[2 мин]</code>. Без неё поставим 30 секунд.',
      'help.step2Title': 'Настройте время',
      'help.step2': 'Во вкладке «Время» у каждого сообщения своя задержка и время на часах. В кадре они показываются, а долгие паузы сжимаются, чтобы ролик не длился часы.',
      'help.step3Title': 'Выберите оформление',
      'help.step3': 'Шесть тем и шесть форматов: от вертикального сторис и макета телефона до широкого сплита. Заголовок и стороны чата настраиваются там же.',
      'help.step4Title': 'Соберите видео',
      'help.step4': 'Нажмите «Собрать видео» для одного ролика или откройте «Экспорт» и выберите сразу 6 форматов, 6 тем или полный набор из 36.',
      'help.note': 'Всё происходит локально: Chrome рисует кадры, ffmpeg собирает MP4. Готовые файлы лежат в папке outputs.',
      'help.ok': 'Понятно',
      'video.close': 'Закрыть видео',
      'health.title': 'Не хватает компонентов для рендера',
      'health.missingChrome': 'Не найден Google Chrome или Chromium. Установите браузер или укажите путь в переменной TEXTTOME_CHROME.',
      'health.missingFfmpeg': 'Не найден ffmpeg. Установите его командой sudo dnf install ffmpeg.',
      'health.missingEncoder': 'В ffmpeg нет H.264-энкодера. Установите ffmpeg с libx264 или пакет openh264.',
      'health.detail': 'Предпросмотр и редактор работают, но сборка видео пока недоступна.',
      'toast.started': 'Рендер запущен',
      'toast.startError': 'Не удалось запустить рендер',
      'toast.network': 'Сервер недоступен. Проверьте, что приложение запущено.',
      'toast.jobDone': 'Ролики готовы — можно скачивать.',
      'toast.jobPartial': 'Рендер завершён: часть роликов не удалась.',
      'toast.jobError': 'Рендер завершён с ошибкой.',
      'toast.cancelled': 'Рендер отменён.',
      'toast.copied': 'Скопировано',
      'scene.today': 'Сегодня',
      'scene.online': 'в сети',
      'scene.typing': 'печатает…',
      'scene.composer': 'Сообщение…',
      'scene.eyebrow': 'Переписка',
      'scene.messagesCount': 'Сообщений: {n}',
      'scene.messagesShort': 'Сообщений',
      'scene.inChat': 'В переписке',
      'scene.videoLength': 'В ролике'
    },
    en: {
      'brand.tag': 'chat video studio',
      'lang.label': 'Interface language',
      'tabs.script': 'Script',
      'tabs.timing': 'Timing',
      'tabs.style': 'Style',
      'tabs.export': 'Export',
      'tabs.aria': 'Editor sections',
      'help.button': 'How it works',
      'common.close': 'Close',
      'common.cancel': 'Cancel',
      'common.start': 'start',
      'common.output': 'Finished files are saved to the {path} folder',
      'script.title': 'Chat transcript',
      'script.sub': 'Paste a conversation — the scene and timing come together automatically',
      'script.dropzone': 'Drop a .txt here or click to browse',
      'script.upload': 'Upload .txt',
      'script.example': 'Example',
      'script.clear': 'Clear',
      'script.placeholder': 'Mia: Hey!\nLeo: Hey! [2 min]\nMia: How are you?',
      'script.recognized': 'Parsed',
      'script.errorTitle': 'Couldn’t parse this text',
      'script.formatTitle': 'Transcript format',
      'script.formatHelp': '<strong>One line per message:</strong> <code>Name: text</code>. Add a pause before that message at the end of the line: <code>[2 min]</code> or <code>[45 sec]</code>. If omitted, 30 seconds is used.<br>A line without a colon continues the previous message. Units: <code>sec</code>, <code>min</code>, <code>hr</code>.',
      'script.fileError': 'Couldn’t read the file',
      'script.fileTooBig': 'The file is too large: 512 KB max.',
      'script.confirmExample': 'Replace the current text with the example?',
      'script.confirmClear': 'Clear the transcript?',
      'script.uploadAria': 'Upload a transcript text file',
      'script.sampleNote': 'English example',
      'count.messages': function (v) {
        var n = v.n;
        return n + ' ' + enPlural(n, 'message', 'messages');
      },
      'count.participants': function (v) {
        var n = v.n;
        return n + ' ' + enPlural(n, 'participant', 'participants');
      },
      'parse.lineNoColon': 'Line {line}: missing “Name:”.',
      'parse.emptyMessage': 'Line {line}: empty message.',
      'parse.noMessages': 'No messages found. Add at least two lines like “Name: text”.',
      'parse.oneSpeaker': 'Messages from two participants are required. Only {name} was found.',
      'parse.tooManySpeakers': 'Only two participants are supported. Found: {names}.',
      'parse.tooManyMessages': 'Too many messages: {max} max.',
      'parse.messageTooLong': 'Line {line}: message is longer than {max} characters.',
      'timing.title': 'Timing',
      'timing.sub': 'Every message gets its own pause and clock time',
      'timing.start': 'Conversation starts',
      'timing.startAria': 'Conversation start time',
      'timing.speed': 'Video pace',
      'timing.totalChat': 'In chat',
      'timing.totalVideo': 'Video length',
      'timing.note': 'Times and pauses are shown in the chat. Long waits are compressed on screen so the video doesn’t run for hours.',
      'timing.messages': 'Messages',
      'timing.delayFirst': 'start',
      'timing.delayAria': 'Pause before message {n}',
      'timing.unitSec': 'sec',
      'timing.unitMin': 'min',
      'timing.unitHour': 'hr',
      'timing.side': 'Right side',
      'timing.sideAria': 'Who sends messages on the right',
      'style.title': 'Look & feel',
      'style.sub': 'Chat theme, video format, and headline',
      'style.theme': 'Chat theme',
      'style.layout': 'Video format',
      'style.headline': 'On-screen headline',
      'style.headlinePlaceholder': 'For example: He replied three hours later',
      'style.headlineHint': 'Up to 80 characters. Leave empty to use the participants’ names.',
      'style.showTime': 'Show timestamps inside messages',
      'style.side': 'Chat sides',
      'style.sideHint': 'Which participant appears on the right, like “you” in a messenger.',
      'style.themeAria': 'Theme {name}',
      'style.layoutAria': 'Format {name}, {aspect}',
      'export.title': 'Export',
      'export.sub': 'Render one clip or a whole set of variants',
      'export.what': 'What to render',
      'export.presetCurrent': 'Current setup only',
      'export.presetCurrentDesc': '{theme} · {layout}',
      'export.presetLayouts': 'All 6 formats',
      'export.presetLayoutsDesc': 'One theme — six formats',
      'export.presetThemes': 'All 6 themes',
      'export.presetThemesDesc': 'One format — six themes',
      'export.presetAll': 'Full set',
      'export.presetAllDesc': '36 videos: every theme and format',
      'export.render': 'Start rendering',
      'export.note': 'Rendering happens locally. You can close the tab and the server keeps working, but progress will appear when you come back.',
      'export.history': 'Render history',
      'export.empty': 'Nothing here yet. Render your first clip and it will show up.',
      'export.jobTitle': 'Render {id}',
      'export.jobCount': '{done} of {total} done',
      'export.current': '{theme} · {layout} — {percent}%',
      'export.cancel': 'Cancel',
      'export.downloadZip': 'Download all as ZIP',
      'export.watch': 'Watch',
      'export.download': 'Download MP4',
      'export.failed': 'Failed',
      'export.size': 'Size',
      'export.errorGeneric': 'Render failed',
      'export.zipping': 'Packing the archive…',
      'export.zipError': 'Couldn’t build the archive',
      'status.queued': 'Queued',
      'status.rendering': 'Rendering',
      'status.done': 'Done',
      'status.error': 'Error',
      'status.cancelled': 'Cancelled',
      'status.partial': 'Partially done',
      'preview.title': 'Preview',
      'preview.replay': 'Replay from start',
      'preview.play': 'Play',
      'preview.pause': 'Pause',
      'preview.scrub': 'Video position',
      'preview.badge': 'real time',
      'footer.summary': '{theme} · {layout}',
      'footer.duration': 'Clip {duration}',
      'footer.render': 'Render video',
      'footer.parseError': 'Fix the transcript in the “Script” tab',
      'footer.rendering': 'Rendering in progress',
      'footer.quality': '1080p · 30 fps',
      'help.title': 'How it works',
      'help.step1Title': 'Paste the conversation',
      'help.step1': 'The format is simple: <code>Name: text</code>. Add a pause at the end of a line — <code>[2 min]</code>. Without it, 30 seconds is used.',
      'help.step2Title': 'Set the timing',
      'help.step2': 'In the “Timing” tab, every message has its own delay and clock time. Both show in the video, while long waits are compressed so the clip doesn’t run for hours.',
      'help.step3Title': 'Pick a look',
      'help.step3': 'Six themes and six formats, from a full-screen story and phone mockup to a wide split. The headline and chat sides are set there too.',
      'help.step4Title': 'Render the video',
      'help.step4': 'Hit “Render video” for a single clip, or open “Export” and choose 6 formats, 6 themes, or the full set of 36 at once.',
      'help.note': 'Everything runs locally: Chrome paints the frames and ffmpeg builds the MP4. Finished files live in the outputs folder.',
      'help.ok': 'Got it',
      'video.close': 'Close video',
      'health.title': 'Missing components for rendering',
      'health.missingChrome': 'Google Chrome or Chromium was not found. Install a browser or set its path in TEXTTOME_CHROME.',
      'health.missingFfmpeg': 'ffmpeg was not found. Install it with sudo dnf install ffmpeg.',
      'health.missingEncoder': 'ffmpeg has no H.264 encoder. Install ffmpeg with libx264 or the openh264 package.',
      'health.detail': 'The editor and preview still work, but video rendering is unavailable.',
      'toast.started': 'Rendering started',
      'toast.startError': 'Couldn’t start rendering',
      'toast.network': 'The server is unreachable. Check that the app is running.',
      'toast.jobDone': 'Videos are ready to download.',
      'toast.jobPartial': 'Render finished: some clips failed.',
      'toast.jobError': 'Render finished with an error.',
      'toast.cancelled': 'Render cancelled.',
      'toast.copied': 'Copied',
      'scene.today': 'Today',
      'scene.online': 'online',
      'scene.typing': 'typing…',
      'scene.composer': 'Message…',
      'scene.eyebrow': 'Chat story',
      'scene.messagesCount': 'Messages: {n}',
      'scene.messagesShort': 'Messages',
      'scene.inChat': 'In chat',
      'scene.videoLength': 'Video'
    }
  };

  function t(lang, key, vars) {
    var table = I18N[lang] || I18N.ru;
    var v = table[key];
    if (v === undefined) v = I18N.en[key] !== undefined ? I18N.en[key] : key;
    if (typeof v === 'function') return v(vars || {});
    if (typeof v === 'string' && vars) {
      v = v.replace(/\{(\w+)\}/g, function (m, k) {
        return vars[k] !== undefined ? String(vars[k]) : m;
      });
    }
    return v;
  }

  return {
    THEME_ORDER: THEME_ORDER,
    LAYOUT_ORDER: LAYOUT_ORDER,
    LAYOUT_SIZES: LAYOUT_SIZES,
    THEMES: THEMES,
    LAYOUTS: LAYOUTS,
    SAMPLES: SAMPLES,
    I18N: I18N,
    t: t
  };
});

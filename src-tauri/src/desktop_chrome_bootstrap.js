(() => {
  const readyEvent = 'sep-chat:desktop-titlebar-ready';
  const chromeClass = 'chat-desktop-custom-chrome';
  let header;
  let style;
  let ready = false;
  let observer;
  const action = command => {
    const api = window.__TAURI_INTERNALS__;
    return api
      ?.invoke(`plugin:window|${command}`, {
        label: api.metadata.currentWindow.label
      })
      .catch(() => undefined);
  };
  const mount = () => {
    if (ready || header || !document.body) return;
    let dark = matchMedia('(prefers-color-scheme: dark)').matches;
    try {
      const saved = localStorage.getItem('erp-theme-color-scheme');
      if (saved) dark = saved === 'theme-dark';
    } catch {
      /* Хедер работает и без доступа к хранилищу. */
    }
    style = document.createElement('style');
    style.textContent = `
      html.${chromeClass} { --desktop-content-top: var(--desktop-titlebar-height, 36px) }
      #desktop-chrome-bootstrap {
        position:fixed; inset:0 0 auto; z-index:100011; height:var(--desktop-content-top);
        box-sizing:border-box; display:flex; align-items:center;
        padding:0 4px 0 14px; gap:8px; user-select:none;
        color:var(--text-primary,${dark ? '#f4f5f8' : '#212531'});
        background:var(--surface-main-modal,${dark ? '#212531' : '#ffffff'});
        border-bottom:1px solid var(--border-table,${dark ? '#3d4356' : '#e1e4eb'});
        font:600 12px system-ui,sans-serif;
      }
      #desktop-chrome-bootstrap[hidden] { display:none }
      #desktop-chrome-bootstrap img { width:20px; height:20px; pointer-events:none }
      #desktop-chrome-bootstrap nav { display:flex; gap:2px; margin-left:auto }
      #desktop-chrome-bootstrap button {
        display:grid; place-items:center; box-sizing:border-box;
        width:38px; height:28px; padding:0; border:0; border-radius:7px;
        background:transparent; color:inherit; cursor:pointer;
      }
      #desktop-chrome-bootstrap button:hover { background:#7f879b26 }
      #desktop-chrome-bootstrap button:focus-visible { outline:2px solid #78a8ff }
      #desktop-chrome-bootstrap button:last-child:hover { background:#e54657; color:white }
      #desktop-chrome-bootstrap svg { width:18px; height:18px; fill:none; stroke:currentColor; stroke-width:1.4 }
    `;
    header = document.createElement('header');
    header.id = 'desktop-chrome-bootstrap';
    header.setAttribute('data-testid', 'DesktopTitleBarBootstrap');
    header.innerHTML =
      '<img src="/images/favicon.ico" alt=""><span>СЭП Чат</span><nav aria-label="Управление окном"></nav>';
    const controls = [
      ['minimize', 'Свернуть', '<path d="M5 10h10"/>'],
      [
        'toggle_maximize',
        'Развернуть или восстановить размер',
        '<rect x="5" y="5" width="10" height="10" rx="1.5"/>'
      ],
      ['close', 'Закрыть окно', '<path d="m6 6 8 8M14 6l-8 8"/>']
    ];
    for (const [command, label, icon] of controls) {
      const button = document.createElement('button');
      button.type = 'button';
      button.setAttribute('aria-label', label);
      button.title = label;
      button.innerHTML = `<svg viewBox="0 0 20 20" aria-hidden="true">${icon}</svg>`;
      button.addEventListener('click', () => void action(command));
      header.querySelector('nav').append(button);
    }
    header.addEventListener('mousedown', event => {
      if (
        event.button === 0 &&
        event.detail === 1 &&
        !event.target.closest('button')
      )
        void action('start_dragging');
    });
    header.addEventListener('dblclick', event => {
      if (!event.target.closest('button')) void action('toggle_maximize');
    });
    document.documentElement.classList.add(chromeClass);
    document.body.prepend(style, header);
    observer?.disconnect();
    action('is_fullscreen')?.then(fullscreen => {
      if (ready || typeof fullscreen !== 'boolean') return;
      header.hidden = fullscreen;
      document.documentElement.classList.toggle(chromeClass, !fullscreen);
    });
  };
  window.addEventListener(
    readyEvent,
    () => {
      ready = true;
      observer?.disconnect();
      header?.remove();
      style?.remove();
    },
    { once: true }
  );
  observer = new MutationObserver(mount);
  observer.observe(document, { childList: true, subtree: true });
  mount();
})();

(() => {
  const ITENS = [
    {id: 'central', rotulo: 'Central', svg: '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M3 10l9-7 9 7v11h-6v-7H9v7H3z"/></svg>'},
    {id: 'controle', rotulo: 'Controle', svg: '<svg aria-hidden="true" viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><circle cx="12" cy="12" r="8"/><path d="M12 1v4M12 19v4M1 12h4M19 12h4"/></svg>'},
    {id: 'dia', rotulo: 'Dia', svg: '<svg aria-hidden="true" viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>'},
    {id: 'site', rotulo: 'Site', svg: '<svg aria-hidden="true" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M8 9v11"/></svg>'},
    {id: 'carro', rotulo: 'Carro', svg: '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4 16v-4l2-5h12l2 5v4z"/><circle cx="8" cy="17" r="2"/><circle cx="16" cy="17" r="2"/></svg>'},
    {id: 'voz', rotulo: 'Voz', svg: '<svg aria-hidden="true" viewBox="0 0 24 24"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>'},
  ];

  const atual = location.pathname === '/' ? 'central' : location.pathname.slice(1).replace(/\.html$/, '');
  const nav = document.createElement('nav');
  nav.className = 'vidro';
  nav.setAttribute('aria-label', 'Seções');
  for (const item of ITENS) {
    const link = document.createElement('a');
    link.className = 'nav';
    link.href = '/' + item.id + '.html';
    link.innerHTML = item.svg + item.rotulo;
    if (item.id === atual) link.setAttribute('aria-current', 'page');
    nav.append(link);
  }
  document.currentScript.replaceWith(nav);
})();

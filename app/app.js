/* Conta Carta: interface única, exclusivamente ligada à API SQLite. */
(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const f = (value) => new Intl.NumberFormat('pt-MZ').format(value || 0);
  const percentage = (value) => new Intl.NumberFormat('pt-MZ', { maximumFractionDigits: 1 }).format(value);
  const { orderKey, fromIsoDay, midnight, validDay, validFilterYear, instant, timestamp, today: nowDate, firstOfMonth, monthRange } = window.ContaCartaDates;
  const state = {
    role: null, dashboard: null, delegations: [], records: null, editing: null,
    map: null, activeMap: '', view: 'dashboard', updating: false, requestId: 0, pcaFilter: null,
  };
  const KINDS = {
    pending: { title: 'Cartas por produzir', hint: 'Quantidade consultada manualmente no INCAPE. Cada criação ou actualização estabelece uma nova base; apenas a produção registada depois é descontada e não pode ultrapassar esse saldo.', primary: 'Cartas por produzir' },
    production: { title: 'Produção por máquina', hint: 'Indica produzidas, rejeitadas pela máquina e reprovadas definitivamente no QC. Aprovadas = produzidas − reprovadas no QC; a rejeição da máquina não é descontada novamente.', primary: 'Cartas produzidas', secondary: 'Rejeitadas pela máquina' },
    quality: { title: 'QC antigo', hint: 'Correcção de um registo antigo de QC separado. Nos novos registos, preenche o QC juntamente com a produção.', primary: 'Aprovadas no QC', secondary: 'Reprovadas no QC' },
    dispatch: { title: 'Cartas despachadas', hint: 'Quantidade total enviada para esta delegação nessa data. O despacho não pode ultrapassar as cartas aprovadas no QC até essa data, descontando os despachos já registados.', primary: 'Cartas despachadas' },
  };

  function el(tag, attributes = {}, children = []) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(attributes)) {
      if (key === 'text') node.textContent = String(value);
      else if (key === 'class') node.className = value;
      else node.setAttribute(key, String(value));
    }
    for (const child of (Array.isArray(children) ? children : [children])) {
      if (child !== null && child !== undefined && child !== '') node.append(child);
    }
    return node;
  }
  const SVG_NS = 'http://www.w3.org/2000/svg';
  function svgEl(tag, attributes = {}, children = []) {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [key, value] of Object.entries(attributes)) {
      if (key === 'text') node.textContent = String(value);
      else node.setAttribute(key, String(value));
    }
    for (const child of (Array.isArray(children) ? children : [children])) node.append(child);
    return node;
  }
  const cell = (value, numeric = false) => el('td', { text: value, class: numeric ? 'num' : '' });
  let noticeTimer = null;
  function announce(message, error = false) {
    if (noticeTimer !== null) clearTimeout(noticeTimer);
    noticeTimer = null;
    const node = $('notice');
    node.hidden = !message;
    node.classList.toggle('error', error);
    node.textContent = message || '';
  }
  function announceSaved() {
    if (state.role !== 'fabrica') return announce('');
    announce('Registo guardado.');
    noticeTimer = setTimeout(() => {
      noticeTimer = null;
      if (state.role === 'fabrica' && $('notice').textContent === 'Registo guardado.') announce('');
    }, 4000);
  }
  async function api(url, options = {}, isCurrent = () => true) {
    const response = await fetch(url, {
      cache: 'no-store', credentials: 'same-origin',
      ...options,
      headers: { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...options.headers },
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      if (response.status === 401 && state.role && isCurrent()) showLogin('A sessão expirou. Entre novamente.');
      throw new Error(data.error || 'Não foi possível contactar o servidor.');
    }
    return data;
  }
  const payload = (method, data) => ({ method, body: JSON.stringify(data) });
  const stock = window.ContaCartaStock?.({ $, el, api, payload, announce, today: nowDate });
  function readableTime(value) { return value ? value.slice(0, 16) : 'Sem registos'; }
  function freshness(value) {
    if (!value) return 'Ainda sem actualização';
    const minutes = Math.max(0, Math.floor((Date.now() - instant(value)) / 60000));
    const ago = minutes < 1 ? 'há menos de 1 minuto' : minutes < 60 ? `há ${minutes} min` : minutes < 1440 ? `há ${Math.floor(minutes / 60)} h` : `há ${Math.floor(minutes / 1440)} dias`;
    return `Actualizado ${ago} · ${readableTime(value)}`;
  }
  const options = (select, items, placeholder) => {
    select.replaceChildren(...(placeholder ? [el('option', { value: '', text: placeholder })] : []),
      ...items.map(([value, label]) => el('option', { value, text: label })));
  };
  function setMenu(open) {
    const toggle = $('menuToggle');
    const label = open ? 'Recolher a barra lateral' : 'Abrir a barra lateral';
    $('application').classList.toggle('is-collapsed', !open);
    toggle.setAttribute('aria-expanded', String(open));
    toggle.setAttribute('aria-label', label);
    toggle.title = label;
  }
  const slideshow = window.ContaCartaSlideshow.create({
    fade: (out) => $('application').classList.toggle('tv-fading', out),
    render: (row, position, total, phase) => {
      $('application').classList.toggle('tv-map-slide', phase === 'delegation');
      $('application').classList.toggle('tv-machine-slide', phase === 'machines' && state.role !== 'pca');
      $('application').classList.toggle('tv-stock-slide', phase === 'machines' && state.role === 'pca');
      $('application').classList.toggle('tv-chart-slide', phase === 'chart');
      state.map?.spotlight(row?.code);
      if (!row) return;
      $('tvProvinceStep').textContent = `Mapa de Moçambique · ${position} de ${total}`;
      $('tvProvinceName').textContent = row.code === 'MAP-C' ? 'Cidade de Maputo' : row.region;
      $('tvSeat').textContent = `Delegação: ${row.name}`;
      const indicator = $('mapMetric').value;
      $('tvFigures').replaceChildren(...Object.entries(window.ContaCartaMap.INDICATORS).map(([key, { label }]) => {
        const amount = row[key] == null ? '—' : f(row[key]);
        return el('div', { class: key === indicator ? 'tv-metric-active' : '' }, [
          el('dt', { text: label }), el('dd', { text: amount, style: `--value-length:${amount.length}` }),
        ]);
      }));
      $('tvSnapshot').textContent = row.pendingDate ? `Última consulta INCAPE: ${row.pendingDate}` : 'Sem consulta INCAPE até ao fim do período';
    },
  });
  $('view-dashboard').style.setProperty('--slide-fade', `${window.ContaCartaSlideshow.FADE_MS}ms`);
  async function setTvMode(on) {
    const app = $('application');
    app.classList.toggle('tv-mode', on);
    $('mozambiqueMap').inert = on;
    if (on) slideshow.start(Number($('tvPace').value)); else slideshow.stop();
    $('tvToggle').setAttribute('aria-pressed', String(on));
    $('tvLabel').textContent = on ? 'Sair do modo TV' : 'Modo TV';
    // A apresentação também funciona quando o navegador não autoriza o ecrã inteiro.
    try {
      if (on) {
        window.scrollTo(0, 0);
        if (document.fullscreenEnabled && !document.fullscreenElement) await app.requestFullscreen();
      }
      // A sessão ou o modo TV podem ter terminado enquanto se aguardava o navegador.
      if (!app.classList.contains('tv-mode') && document.fullscreenElement === app) await document.exitFullscreen();
    } catch { /* Mantém a apresentação na janela. */ }
  }
  function updateRole(role) {
    announce('');
    if (state.role !== role) {
      state.requestId += 1;
      state.updating = false;
      state.dashboard = null;
      $('kpiGrid').replaceChildren();
      $('pcaStockGrid').replaceChildren();
      $('periodCaption').textContent = '';
      state.pcaFilter = role === 'pca' ? { view: 'overview' } : null;
      $('filterType').value = role === 'pca' ? 'overview' : 'month';
      const today = nowDate();
      $('filterMonth').value = today.slice(3);
      $('filterYear').value = today.slice(6);
      $('filterStart').value = firstOfMonth(today);
      $('filterEnd').value = today;
    }
    state.role = role;
    $('pcaOverviewOption').hidden = role !== 'pca';
    $('pcaOverviewOption').disabled = role !== 'pca';
    $('view-dashboard').classList.toggle('pca-dashboard', role === 'pca');
    $('tvMachinePanel').hidden = role === 'pca';
    $('tvStockPanel').hidden = role !== 'pca';
    updateFilterFields();
    $('loginScreen').hidden = true;
    $('application').hidden = false;
    $('activeRole').textContent = role === 'pca' ? 'PCA · Leitura' : 'Fábrica · Edição';
    document.querySelectorAll('.staff-only').forEach((node) => { node.hidden = role !== 'fabrica'; });
    stock?.reset(role);
    showView('dashboard');
  }
  function showLogin(message = '') {
    setTvMode(false);
    slideshow.setRows([]);
    $('tvPace').value = '5';
    setMenu(true);
    if ($('calendarDialog').open) $('calendarDialog').close();
    state.role = null;
    state.requestId += 1;
    state.updating = false;
    state.pcaFilter = null;
    stock?.reset(null);
    state.records = null;
    state.dashboard = null;
    $('loginScreen').hidden = false;
    $('application').hidden = true;
    $('loginPassword').value = '';
    $('loginMessage').textContent = message;
  }
  function showView(name) {
    if (!state.role) return;
    if (state.role === 'pca' && name !== 'dashboard') return;
    if (name !== 'dashboard' && $('application').classList.contains('tv-mode')) setTvMode(false);
    state.view = name;
    $('tvToggle').hidden = name !== 'dashboard';
    for (const view of ['dashboard', 'entry', 'history', 'stock']) $('view-' + view).hidden = view !== name;
    document.querySelectorAll('[data-view]').forEach((button) => {
      const active = button.dataset.view === name;
      button.classList.toggle('active', active);
      if (active) button.setAttribute('aria-current', 'page'); else button.removeAttribute('aria-current');
    });
    const titles = { stock: ['Stocks', 'Consulta e gestão do armazém'], dashboard: ['Visão geral', 'Indicadores por período e delegação'], entry: ['Introduzir dados', 'Registo das quantidades recolhidas na fábrica e no INCAPE'], history: ['Histórico e correcções', 'Consulta, edição e auditoria dos registos'] };
    $('viewTitle').textContent = titles[name][0];
    $('viewDescription').textContent = titles[name][1];
    if (name === 'history') loadEntries();
    if (name === 'stock') stock?.load();
    if (name === 'entry') $('entryDate').focus();
  }

  function dateRange(start, end) {
    if (!validDay(start) || !validDay(end)) throw new Error('Data inválida. Use dd/mm/aaaa.');
    if (orderKey(start) > orderKey(end)) throw new Error('A data inicial deve ser anterior ou igual à final.');
    return { start, end };
  }
  function datesForFilter() {
    const mode = $('filterType').value;
    if (mode === 'overview' && state.role === 'pca') return { view: 'overview' };
    if (mode === 'month') return monthRange($('filterMonth').value);
    if (mode === 'year') {
      const year = $('filterYear').value;
      if (!validFilterYear(year)) throw new Error('Indique um ano de 2000 a 2200 (aaaa).');
      return { start: '01/01/' + year, end: '31/12/' + year };
    }
    return dateRange($('filterStart').value, $('filterEnd').value);
  }
  function updateFilterFields() {
    const mode = $('filterType').value;
    for (const [id, type] of [['monthWrap', 'month'], ['yearWrap', 'year'], ['startWrap', 'range'], ['endWrap', 'range']]) {
      const wrap = $(id);
      wrap.hidden = type !== mode;
      for (const field of wrap.querySelectorAll('input,button')) field.disabled = wrap.hidden;
    }
  }
  async function refreshDashboard({ applyFilter = false } = {}) {
    if (!state.role || (state.updating && !(applyFilter && state.role === 'pca'))) return;
    // Na TV, actualiza o período que está no ecrã, não as edições ainda por aplicar no formulário oculto.
    const presenting = $('application').classList.contains('tv-mode');
    let range;
    try {
      range = state.role === 'pca'
        ? (applyFilter ? datesForFilter() : state.pcaFilter || { view: 'overview' })
        : presenting && state.dashboard ? { start: state.dashboard.start, end: state.dashboard.end } : datesForFilter();
    } catch (error) { announce(error.message, true); return; }
    state.updating = true;
    const seq = ++state.requestId;
    const role = state.role;
    $('connectionStatus').textContent = '● A actualizar…';
    try {
      const dashboard = await api('/api/dashboard?' + new URLSearchParams(range), {}, () => seq === state.requestId && state.role === role);
      if (seq !== state.requestId || state.role !== role) return;
      state.dashboard = dashboard;
      if (role === 'pca') state.pcaFilter = { ...range };
      $('connectionStatus').textContent = '● Dados sincronizados';
      if (presenting && $('connectionStatus').classList.contains('offline')) announce('');
      $('connectionStatus').classList.remove('offline');
      $('periodCaption').textContent = dashboardCaption(dashboard);
      renderDashboard();
    } catch (error) {
      if (seq !== state.requestId || state.role !== role) return;
      $('connectionStatus').textContent = '● Sem ligação';
      $('connectionStatus').classList.add('offline');
      announce(error.message, true);
    } finally { if (seq === state.requestId) state.updating = false; }
  }

  function monthName(date) {
    const name = new Intl.DateTimeFormat('pt-PT', { month: 'long', timeZone: 'UTC' }).format(midnight(date));
    return name[0].toUpperCase() + name.slice(1);
  }
  function dashboardCaption(data) {
    if (state.role !== 'pca' || !data.pca) return `Período: ${data.start} — ${data.end}`;
    if (data.pca.mode === 'filtered') return `Período: ${data.start} — ${data.end} · Saldos até ${data.pca.ready.asOf}`;
    return `Resumo actual · Produção e reprovações: ${data.pca.produced.end.slice(6)} · QC: ${monthName(data.pca.approved.end)} de ${data.pca.approved.end.slice(6)} · Gráfico e mapa: ${data.start} — ${data.end}`;
  }
  function pcaIndicatorTitle(label, metric, mode, annual = false) {
    const { start, end } = metric;
    const year = end.slice(6);
    if ((mode === 'overview' && annual) || (start === '01/01/' + year && end === '31/12/' + year)) return `${label} em ${year}`;
    if (start.slice(3) === end.slice(3)) return `${label} em ${monthName(end)}${mode === 'filtered' ? ' de ' + year : ''}`;
    return `${label} no período`;
  }
  function dashboardCards(data) {
    const t = data.totals;
    const pending = ['Por produzir', t.pending, `Último INCAPE · ${t.pendingCoverage} de ${t.delegations} delegações`, 'pending', ''];
    if (state.role !== 'pca' || !data.pca) return [
      pending,
      ['Produzidas', t.produced, 'Total impresso nas duas máquinas', 'production', ''],
      ['Rej. máquina', t.machineRejected, 'Incluídas nas produzidas', 'production', 'is-red'],
      ['Aprovadas no QC', t.qcApproved, 'Verificadas e aprovadas', 'quality', 'is-green'],
      ['Reprovadas no QC', t.qcRejected, 'Chumbadas no controlo de qualidade', 'quality', 'is-red'],
      ['Despachadas', t.dispatched, 'Enviadas às delegações', 'dispatch', 'is-green'],
    ];
    const p = data.pca;
    const indicator = (label, metric, hint, colour, annual = false) => [
      pcaIndicatorTitle(label, metric, p.mode, annual), metric.value, hint, 'quality', colour,
      metric.updatedAt, `${metric.start} — ${metric.end}`,
    ];
    return [
      [...pending, data.updatedAt.pending, `Até ${p.ready.asOf}`],
      indicator('Produzidas', p.produced, 'Total impresso nas duas máquinas', '', true),
      indicator('Reprovadas', p.rejected, 'Reprovações definitivas no QC', 'is-red', true),
      indicator('Aprovadas', p.approved, 'Verificadas e aprovadas no QC', 'is-green'),
      indicator('Reprovadas', p.qcRejected, 'Reprovações definitivas no QC', 'is-red'),
      ['Prontas para envio', p.ready.value, 'Aprovadas acumuladas − despachadas acumuladas', 'ready', p.ready.value < 0 ? 'is-red' : 'is-green', p.ready.updatedAt, `Saldo até ${p.ready.asOf}`],
    ];
  }
  function renderKpis(data) {
    const t = data.totals;
    $('kpiGrid').classList.toggle('pca-kpis', state.role === 'pca' && !!data.pca);
    $('kpiGrid').replaceChildren(...dashboardCards(data).map(([title, value, hint, kind, colour, updatedAt, periodLabel]) => {
      const amount = kind === 'pending' && !t.pendingCoverage ? '—' : f(value);
      return el('article', { class: 'card kpi ' + colour }, [
        el('span', { class: 'label', text: title }),
        el('strong', { text: amount, style: `--value-length:${amount.length}` }),
        el('p', { class: 'hint', text: hint }),
        periodLabel ? el('p', { class: 'kpi-period', text: periodLabel }) : null,
        el('span', { class: 'freshness', text: freshness(updatedAt === undefined ? data.updatedAt[kind] : updatedAt) }),
      ]);
    }));
  }
  const TONER_COLOURS = { yellow: 'Amarelo', magenta: 'Magenta', cyan: 'Ciano', black: 'Preto', unknown: 'Cor não indicada' };
  function pcaStockGroups(data) {
    const items = (data.pca?.stock || []).filter((item) => item.available > 0);
    const latest = (rows, key) => rows.reduce((value, row) => validDay(row[key]) && (!value || orderKey(row[key]) > orderKey(value)) ? row[key] : value, null);
    const definitions = [
      ['blank', 'Cartões em branco', 'Cartão em branco'], ['toners', 'Toners', 'Toner'],
      ['packaging', 'Caixas de papel', 'Papel'], ['printingPaper', 'Papel para impressão', 'Papel'],
    ];
    return definitions.map(([key, title, category]) => {
      const selected = items.filter((item) => item.group === key);
      if (key === 'toners') {
        const colours = Object.keys(TONER_COLOURS);
        selected.sort((a, b) => colours.indexOf(Object.hasOwn(TONER_COLOURS, a.colour) ? a.colour : 'unknown') - colours.indexOf(Object.hasOwn(TONER_COLOURS, b.colour) ? b.colour : 'unknown') || a.name.localeCompare(b.name, 'pt'));
      }
      return { key, title, category, items: selected, lastSupplied: latest(selected, 'lastSupplied'), lastUsed: latest(selected, 'lastUsed') };
    }).filter((group) => group.items.length);
  }
  function pcaStockRow(item, toner) {
    const colour = Object.hasOwn(TONER_COLOURS, item.colour) ? item.colour : 'unknown';
    return el('div', { class: 'pca-stock-row' + (toner ? ' pca-toner-row pca-toner-' + colour : '') }, [
      el('div', { class: 'pca-stock-row-name' }, [
        toner ? el('span', { class: 'pca-stock-colour' }, [
          el('i', { class: 'toner-swatch toner-' + colour, 'aria-hidden': 'true' }),
          el('strong', { text: TONER_COLOURS[colour] }),
        ]) : el('strong', { text: item.name }),
      ]),
      el('div', { class: 'pca-stock-row-quantity' }, [el('strong', { text: f(item.available) }), el('span', { text: window.ContaCartaStockCatalogue.unitLabel(item.unit, item.available) })]),
    ]);
  }
  function renderPcaStock(data) {
    if (state.role !== 'pca') return;
    const summary = data.pca || {};
    const groups = pcaStockGroups(data);
    $('pcaStockUpdate').textContent = freshness(summary.stockUpdatedAt);
    $('pcaStockAsOf').textContent = `Saldo actual · ${readableTime(summary.stockAsOf || data.generatedAt)} (hora de Maputo)`;
    $('pcaStockGrid').replaceChildren(...groups.map((group) => {
      const detailed = group.key === 'toners' || group.items.length > 1;
      const item = group.items[0];
      return el('article', { class: 'pca-stock-card pca-stock-' + group.key }, [
        el('h3', { text: group.title }),
        el('p', { class: 'pca-stock-category', text: `Categoria: ${group.category}` }),
        detailed ? el('div', { class: 'pca-stock-list' }, group.items.map((row) => pcaStockRow(row, group.key === 'toners'))) : el('div', { class: 'pca-stock-single' }, [
          el('p', { class: 'pca-stock-name', text: item.name }),
          el('p', { class: 'pca-stock-label', text: 'Disponível' }),
          el('div', { class: 'pca-stock-quantity' }, [
            el('strong', { text: f(item.available), style: `--value-length:${f(item.available).length}` }), el('span', { text: window.ContaCartaStockCatalogue.unitLabel(item.unit, item.available) }),
          ]),
        ]),
        el('dl', { class: 'pca-stock-dates' }, [
          ['Último abastecimento', group.lastSupplied], ['Última utilização', group.lastUsed],
        ].map(([label, value]) => el('div', {}, [el('dt', { text: label }), el('dd', { text: value || 'Não registado' })]))),
      ]);
    }));
    $('pcaStockEmpty').hidden = groups.length > 0;
    $('pcaStockGrid').hidden = groups.length === 0;
  }
  function renderDashboard() {
    const data = state.dashboard;
    if (!data) return;
    const t = data.totals, updated = data.updatedAt;
    renderKpis(data);
    renderPcaStock(data);
    $('machineUpdate').textContent = freshness(updated.production);
    $('chartUpdate').textContent = `Produção: ${readableTime(updated.production)} · Despacho: ${readableTime(updated.dispatch)}`;
    $('machineGrid').replaceChildren(...data.machines.map((machine) => el('article', { class: 'machine' }, [
      el('h3', { text: 'Máquina ' + machine.machine }),
      el('dl', {}, [
        ['Produzidas', machine.produced], ['Rej. máquina', machine.rejected],
        ['QC aprovadas', machine.qcApproved], ['QC reprovadas', machine.qcRejected],
      ].map(([label, value]) => el('div', {}, [
        el('dt', { text: label }), el('dd', { text: f(value), class: label.includes('Rej.') || label.includes('reprovadas') ? 'bad' : '' }),
      ]))),
    ])));
    const withoutMachineApproved = t.qcApproved - data.machines.reduce((total, machine) => total + machine.qcApproved, 0);
    const withoutMachineRejected = t.qcRejected - data.machines.reduce((total, machine) => total + machine.qcRejected, 0);
    const yieldValue = qcYield(t.qcApproved, t.qcRejected);
    $('qcYield').textContent = yieldValue === null ? '—' : percentage(yieldValue) + '%';
    $('qcGeneral').textContent = `QC sem máquina identificada: ${f(withoutMachineApproved)} aprovadas e ${f(withoutMachineRejected)} reprovadas. Estas quantidades constam dos totais gerais.`;
    renderChart();
    renderMap();
  }

  function renderChart() {
    const data = state.dashboard;
    const start = midnight(data.start), end = midnight(data.end);
    const monthly = end - start > 61 * 86400000;
    const slots = new Map();
    const slotKey = (date) => monthly ? date.slice(3) : date;
    const cursor = new Date(start);
    if (monthly) cursor.setUTCDate(1);
    while (cursor.getTime() <= end) {
      slots.set(slotKey(fromIsoDay(cursor.toISOString())), { produced: 0, dispatched: 0 });
      if (monthly) cursor.setUTCMonth(cursor.getUTCMonth() + 1);
      else cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
    for (const row of data.series) {
      const key = slotKey(row.date);
      if (!slots.has(key)) continue;
      slots.get(key).produced += row.produced;
      slots.get(key).dispatched += row.dispatched;
    }
    const rows = [...slots].map(([key, values]) => ({ key, ...values }));
    const scale = chartScale(Math.max(0, ...rows.flatMap((row) => [row.produced, row.dispatched])));
    const type = $('chartType').value === 'line' ? 'line' : 'bar';
    const width = 960, height = 360;
    const frame = { left: 78, right: 22, top: 22, bottom: 64 };
    const innerWidth = width - frame.left - frame.right;
    const innerHeight = height - frame.top - frame.bottom;
    const slotWidth = innerWidth / Math.max(1, rows.length);
    const xAt = (index) => frame.left + slotWidth * (index + .5);
    const yAt = (value) => frame.top + innerHeight * (1 - value / scale.max);
    const nodes = [];
    for (let index = 0; index <= scale.intervals; index += 1) {
      const value = scale.step * index;
      const y = yAt(value);
      nodes.push(svgEl('line', { class: 'chart-grid-line', x1: frame.left, y1: y, x2: width - frame.right, y2: y }));
      nodes.push(svgEl('text', { class: 'chart-y-label', x: frame.left - 10, y: y + 4, 'text-anchor': 'end', text: f(value) }));
    }
    nodes.push(svgEl('line', { class: 'chart-axis', x1: frame.left, y1: frame.top, x2: frame.left, y2: height - frame.bottom }));
    nodes.push(svgEl('line', { class: 'chart-axis', x1: frame.left, y1: height - frame.bottom, x2: width - frame.right, y2: height - frame.bottom }));
    const labelEvery = Math.max(1, Math.ceil(rows.length / 14));
    rows.forEach((row, index) => {
      if (index % labelEvery !== 0 && index !== rows.length - 1) return;
      const label = monthly ? row.key : row.key.slice(0, 5);
      nodes.push(svgEl('text', { class: 'chart-x-label', x: xAt(index), y: height - frame.bottom + 20, 'text-anchor': 'middle', text: label }));
    });
    const nonZeroValues = rows.flatMap((row) => [row.produced, row.dispatched]).filter((value) => value > 0);
    const showValues = rows.length <= 12 || nonZeroValues.length <= 12;
    const series = [['produced', 'production', 'produzidas'], ['dispatched', 'dispatch', 'despachadas']];
    if (type === 'line') {
      for (const [field, className, label] of series) {
        const points = rows.map((row, index) => `${xAt(index)},${yAt(row[field])}`).join(' ');
        nodes.push(svgEl('polyline', { class: `chart-line ${className}`, points }));
        rows.forEach((row, index) => {
          const x = xAt(index), y = yAt(row[field]);
          const point = svgEl('circle', { class: `chart-point ${className}`, cx: x, cy: y, r: 4 }, [
            svgEl('title', { text: `${row.key}: ${f(row[field])} ${label}` }),
          ]);
          nodes.push(point);
          if (showValues && row[field] > 0) nodes.push(svgEl('text', {
            class: `chart-value ${className}`, x, y: y + (field === 'produced' ? -9 : 17),
            'text-anchor': 'middle', text: f(row[field]),
          }));
        });
      }
    } else {
      const barWidth = Math.max(5, Math.min(22, slotWidth * .43));
      rows.forEach((row, index) => {
        const centre = xAt(index);
        series.forEach(([field, className, label], seriesIndex) => {
          const x = centre + (seriesIndex ? 1 : -1) * barWidth * .55 - barWidth / 2;
          const y = yAt(row[field]), barHeight = height - frame.bottom - y;
          nodes.push(svgEl('rect', {
            class: `chart-bar ${className}`, x, y, width: barWidth, height: Math.max(0, barHeight), rx: 2,
          }, [svgEl('title', { text: `${row.key}: ${f(row[field])} ${label}` })]));
          if (showValues && row[field] > 0) nodes.push(svgEl('text', {
            class: `chart-value ${className}`, x: x + barWidth / 2, y: Math.max(frame.top + 9, y - 5),
            'text-anchor': 'middle', text: f(row[field]),
          }));
        });
      });
    }
    nodes.push(svgEl('text', {
      class: 'chart-axis-title', x: frame.left + innerWidth / 2, y: height - 7,
      'text-anchor': 'middle', text: monthly ? 'Mês' : 'Dia',
    }));
    nodes.push(svgEl('text', {
      class: 'chart-axis-title', x: 17, y: frame.top + innerHeight / 2,
      'text-anchor': 'middle', transform: `rotate(-90 17 ${frame.top + innerHeight / 2})`, text: 'Quantidade',
    }));
    const chart = svgEl('svg', {
      class: 'chart-svg', viewBox: `0 0 ${width} ${height}`, preserveAspectRatio: 'xMidYMid meet', 'aria-hidden': 'true',
    }, nodes);
    const host = $('productionChart');
    host.setAttribute('aria-label', `Gráfico de ${type === 'line' ? 'linhas' : 'barras'}. Eixo horizontal: ${monthly ? 'mês' : 'dia'}. Eixo vertical: quantidade.`);
    host.replaceChildren(chart);
  }

  function chartScale(maxValue, intervals = 4) {
    const raw = Math.max(intervals, maxValue) / intervals;
    const power = 10 ** Math.floor(Math.log10(raw));
    const fraction = raw / power;
    const nice = fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 2.5 ? 2.5 : fraction <= 3 ? 3 : fraction <= 5 ? 5 : 10;
    const step = nice * power;
    return { intervals, step, max: step * intervals };
  }

  function qcYield(approved, rejected) {
    const total = approved + rejected;
    return total > 0 ? approved / total * 100 : null;
  }

  function pickDelegation(code) {
    state.activeMap = state.activeMap === code ? '' : code;
    renderMap();
  }
  async function loadMap() {
    try {
      const response = await fetch('/mocambique.svg');
      if (!response.ok) throw new Error('Não foi possível abrir o mapa.');
      state.map = window.ContaCartaMap.create($('mozambiqueMap'), await response.text(), {
        el, fmt: f, onPick: pickDelegation,
      });
      renderMap();
    } catch {
      $('mozambiqueMap').textContent = 'Mapa indisponível; consulte a tabela de delegações.';
    }
  }
  function renderMap() {
    if (!state.dashboard) return;
    $('mapUpdate').textContent = `INCAPE: ${readableTime(state.dashboard.updatedAt.pending)} · Produção: ${readableTime(state.dashboard.updatedAt.production)} · QC: ${readableTime(state.dashboard.updatedAt.quality)} · Despacho: ${readableTime(state.dashboard.updatedAt.dispatch)}`;
    const view = window.ContaCartaMap?.quantityView(state.dashboard.delegations, $('mapMetric').value) ?? { rows: state.dashboard.delegations };
    const rows = view.rows;
    const selected = rows.find((row) => row.code === state.activeMap);
    state.map?.paint(view, selected?.code);
    slideshow.setRows(state.map ? rows : []);
    $('clearMap').disabled = !selected;
    $('delegationTitle').textContent = selected ? `Em destaque: ${selected.name}` : 'Todas as delegações';
    $('delegationCount').textContent = rows.length === 1 ? '1 delegação' : `${rows.length} delegações`;
    const body = $('delegationRows');
    const focused = body.contains(document.activeElement) && document.activeElement.dataset.delegation;
    body.replaceChildren(...rows.map((place) => {
      const tr = el('tr', { class: place === selected ? 'map-picked' : '', title: place.pendingDate ? `INCAPE de ${place.pendingDate}; ${freshness(place.pendingUpdatedAt)}` : 'Sem consulta INCAPE' });
      const seat = el('button', {
        class: 'map-seat', type: 'button', 'data-delegation': place.code,
        'aria-pressed': String(place === selected), 'aria-controls': 'delegationRows mozambiqueMap',
      }, [el('i', { class: 'map-swatch', style: place.fill ? `background-color:${place.fill}` : '', 'aria-hidden': 'true' }),
        el('span', {}, [el('strong', { text: place.name }), el('small', { text: place.region ?? place.province })])]);
      tr.append(el('th', { scope: 'row' }, [seat]), cell(place.pending === null ? '—' : f(place.pending), true), cell(f(place.produced), true), cell(f(place.qcApproved), true), cell(f(place.dispatched), true));
      return tr;
    }));
    const sum = (field) => rows.reduce((total, row) => total + (row[field] ?? 0), 0);
    const coverage = rows.filter((row) => row.pending != null).length;
    const pending = cell(coverage ? f(sum('pending')) : '—', true);
    pending.title = `Consulta INCAPE em ${coverage} de ${rows.length} delegações`;
    $('delegationTotal').replaceChildren(el('th', { scope: 'row', text: 'Total' }), pending,
      ...['produced', 'qcApproved', 'dispatched'].map((field) => cell(f(sum(field)), true)));
    if (focused) [...body.querySelectorAll('button')].find((node) => node.dataset.delegation === focused)?.focus({ preventScroll: true });
  }

  function fillDelegations() {
    options($('entryDelegation'), state.delegations.map((item) => [item.code, item.name + ' · ' + item.province]), 'Escolher delegação');
  }
  function updateEntryForm() {
    const type = $('entryType').value;
    const config = KINDS[type];
    $('entryMachineWrap').hidden = type !== 'production' && type !== 'quality';
    $('entryMachine').querySelector('[value="0"]').hidden = type === 'production';
    if (type === 'production' && $('entryMachine').value === '0') $('entryMachine').value = '1';
    $('secondaryWrap').hidden = !config.secondary;
    $('entrySecondary').disabled = !config.secondary;
    $('entryQcWrap').hidden = type !== 'production';
    $('entryApprovedWrap').hidden = type !== 'production';
    $('entryQcRejected').disabled = type !== 'production';
    $('entryQcRejected').required = type === 'production';
    $('entryPrimary').parentElement.firstChild.textContent = config.primary;
    $('secondaryLabel').textContent = config.secondary || '';
    $('entryHint').textContent = config.hint;
    $('dailyTip').textContent = type === 'pending' ? KINDS.pending.hint : type === 'dispatch' ? KINDS.dispatch.hint : config.hint;
    updateProductionPreview();
  }
  function updateProductionPreview() {
    $('entryQcRejected').setCustomValidity('');
    if ($('entryType').value !== 'production') { $('entryApproved').value = ''; return; }
    const produced = $('entryPrimary').value, rejected = $('entryQcRejected').value;
    const valid = /^\d+$/.test(produced) && /^\d+$/.test(rejected);
    if (valid && Number(rejected) > Number(produced)) {
      $('entryQcRejected').setCustomValidity('As reprovadas no QC não podem exceder as produzidas.');
    }
    $('entryApproved').value = valid && Number(rejected) <= Number(produced) ? String(Number(produced) - Number(rejected)) : '';
  }
  function setEntryDate(value) {
    const input = $('entryDate');
    input.value = value;
    input.dispatchEvent(new Event('input'));
  }
  function resetEntry(keepSelection = false) {
    const previous = keepSelection ? {
      type: $('entryType').value, date: $('entryDate').value, machine: $('entryMachine').value,
    } : null;
    state.editing = null;
    $('entryForm').reset();
    $('legacyQualityOption').hidden = true;
    $('legacyQualityOption').disabled = true;
    $('entryType').value = previous?.type && previous.type !== 'quality' ? previous.type : 'pending';
    setEntryDate(validDay(previous?.date) ? previous.date : nowDate());
    $('entryDelegation').value = '';
    $('entryPrimary').value = '';
    $('entrySecondary').value = '';
    $('entryQcRejected').value = '';
    $('entryMachine').value = previous?.machine || '1';
    $('formTitle').textContent = 'Novo registo';
    $('editState').textContent = '';
    updateEntryForm();
  }
  function editEntry(kind, row) {
    showView('entry');
    $('legacyQualityOption').hidden = kind !== 'quality';
    $('legacyQualityOption').disabled = kind !== 'quality';
    $('entryType').value = kind;
    setEntryDate(row.date);
    $('entryDelegation').value = row.delegationCode;
    $('entryMachine').value = String(row.machine ?? '1');
    updateEntryForm();
    const config = { pending: ['quantity'], production: ['produced', 'rejected'], quality: ['approved', 'rejected'], dispatch: ['quantity'] }[kind];
    $('entryPrimary').value = String(row[config[0]]);
    $('entrySecondary').value = config[1] ? String(row[config[1]]) : '';
    $('entryQcRejected').value = kind === 'production' && row.qcRejected != null ? String(row.qcRejected) : '';
    updateProductionPreview();
    state.editing = { kind, ...row };
    $('formTitle').textContent = 'Corrigir registo';
    $('editState').textContent = `Revisão ${row.revision} · ${readableTime(row.updatedAt)}`;
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  function entryPayload() {
    const kind = $('entryType').value;
    const data = { date: $('entryDate').value, delegationCode: $('entryDelegation').value, revision: state.editing?.revision ?? null };
    if (kind === 'production' || kind === 'quality') data.machine = Number($('entryMachine').value);
    const value = (id) => {
      const raw = $(id).value;
      return raw !== '' && /^\d+$/.test(raw) ? Number(raw) : NaN;
    };
    if (kind === 'pending' || kind === 'dispatch') data.quantity = value('entryPrimary');
    if (kind === 'production') { data.produced = value('entryPrimary'); data.rejected = value('entrySecondary'); data.qcRejected = value('entryQcRejected'); }
    if (kind === 'quality') { data.approved = value('entryPrimary'); data.rejected = value('entrySecondary'); }
    return { kind, data };
  }
  async function saveEntry(event) {
    event.preventDefault();
    const { kind, data } = entryPayload();
    if (!validDay(data.date)) return announce('Data do registo inválida. Use dd/mm/aaaa.', true);
    if (state.editing && (kind !== state.editing.kind || data.date !== state.editing.date ||
      data.delegationCode !== state.editing.delegationCode ||
      ((kind === 'production' || kind === 'quality') && data.machine !== state.editing.machine))) {
      announce('Ao corrigir um registo não altere a sua data, delegação ou máquina. Crie outro registo e elimine o incorrecto.', true);
      return;
    }
    try {
      await api('/api/entries/' + kind, payload('PUT', data));
      resetEntry(true);
      announceSaved();
      await Promise.all([refreshDashboard(), loadEntries()]);
    } catch (error) { announce(error.message, true); }
  }

  function historyQuery() {
    return dateRange($('historyStart').value, $('historyEnd').value);
  }
  async function loadEntries() {
    if (state.role !== 'fabrica') return;
    try {
      const { start, end } = historyQuery();
      state.records = await api('/api/entries?' + new URLSearchParams({ start, end }));
      if (state.view === 'history') renderHistory();
    } catch (error) { announce(error.message, true); }
  }
  function renderHistory() {
    const kind = $('historyType').value;
    const rows = state.records?.[kind] || [];
    const quantityFields = kind === 'production' ? [['produced', 'Produzidas'], ['rejected', 'Rej. máquina'], ['qcRejected', 'Reprovadas QC'], ['qcApproved', 'Aprovadas']]
      : kind === 'quality' ? [['approved', 'QC aprovadas'], ['rejected', 'QC reprovadas']] : [['quantity', 'Quantidade']];
    const headers = [['Data', 'history-date'], ['Delegação', 'history-delegation'],
      ...(['production', 'quality'].includes(kind) ? [['Máquina', 'history-machine']] : []),
      ...quantityFields.map(([, label]) => [label, 'num history-quantity']),
      ['Actualizado', 'history-updated'], ['Acções', 'history-actions']];
    $('historyHead').replaceChildren(el('tr', {}, headers.map(([label, className]) => el('th', { text: label, scope: 'col', class: className }))));
    const formatQuantity = new Intl.NumberFormat('pt-PT', { useGrouping: 'always', maximumFractionDigits: 0 });
    const names = new Map(state.delegations.map((item) => [item.code, item.name]));
    $('historyRows').replaceChildren(...rows.map((row) => {
      const actions = el('div', { class: 'action-group' });
      const edit = el('button', { class: 'btn btn-quiet', type: 'button', text: 'Corrigir' });
      edit.addEventListener('click', () => editEntry(kind, row));
      const remove = el('button', { class: 'btn btn-danger', type: 'button', text: 'Eliminar' });
      remove.addEventListener('click', async () => {
        if (!window.confirm(`Eliminar o registo de ${names.get(row.delegationCode)} de ${row.date}? Esta acção ficará na auditoria.`)) return;
        try {
          await api('/api/entries/' + kind, payload('DELETE', {
            date: row.date, delegationCode: row.delegationCode, machine: row.machine, revision: row.revision,
          }));
          announce('Registo eliminado e alteração guardada para auditoria.');
          await Promise.all([loadEntries(), refreshDashboard()]);
        } catch (error) { announce(error.message, true); }
      });
      actions.append(edit, remove);
      const tr = el('tr');
      tr.append(el('td', { class: 'history-date', text: row.date }), el('td', { class: 'history-delegation', text: names.get(row.delegationCode) || row.delegationCode }));
      if (kind === 'production' || kind === 'quality') tr.append(el('td', { class: 'history-machine', text: row.machine ? 'Máquina ' + row.machine : 'Geral' }));
      for (const [field] of quantityFields) {
        const colour = field === 'rejected' || field === 'qcRejected' ? ' history-rejected' : field === 'approved' || field === 'qcApproved' ? ' history-approved' : '';
        tr.append(el('td', { class: 'num history-quantity' + colour, text: row[field] == null ? '—' : formatQuantity.format(row[field]) }));
      }
      const updated = readableTime(row.updatedAt).split(' ');
      tr.append(el('td', { class: 'history-updated' }, [el('span', { text: updated[0] }), ...(updated[1] ? [el('small', { text: updated[1] })] : [])]), el('td', { class: 'history-actions' }, actions));
      return tr;
    }));
    $('historyEmpty').hidden = Boolean(rows.length);
  }
  function exportCsv() {
    const kind = $('historyType').value;
    const rows = state.records?.[kind] || [];
    if (!rows.length) return announce('Não existem registos a exportar.', true);
    const cols = Object.keys(rows[0]);
    const escape = (value) => '"' + String(value ?? '').replaceAll('"', '""') + '"';
    const body = '\uFEFF' + [cols.join(';'), ...rows.map((row) => cols.map((col) => escape(row[col])).join(';'))].join('\r\n');
    const link = el('a', { href: URL.createObjectURL(new Blob([body], { type: 'text/csv;charset=utf-8' })), download: `conta-carta-${kind}-${nowDate().replaceAll('/', '-')}.csv` });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }

  async function initializeData(role) {
    updateRole(role);
    const [delegations] = await Promise.all([api('/api/delegations'), refreshDashboard()]);
    state.delegations = delegations;
    fillDelegations();
    if (role === 'fabrica') await loadEntries();
    if (!state.map) await loadMap();
  }
  async function boot() {
    const today = nowDate();
    $('filterMonth').value = today.slice(3);
    $('filterYear').value = today.slice(6);
    $('filterStart').value = firstOfMonth(today);
    $('filterEnd').value = today;
    $('historyStart').value = firstOfMonth(today);
    $('historyEnd').value = today;
    $('entryDate').value = today;
    if (window.ContaCartaMap) {
      options($('mapMetric'), Object.entries(window.ContaCartaMap.INDICATORS).map(([key, { label }]) => [key, label]));
    } else $('mapMetric').disabled = true;
    window.ContaCartaCalendar({ $, el });
    updateFilterFields();
    updateEntryForm();
    try {
      const session = await api('/api/session');
      if (session.role) await initializeData(session.role);
      else {
        const setup = await api('/api/setup-status');
        showLogin(setup.ready ? '' : 'Antes de entrar, configure as contas no terminal: npm run setup');
      }
    } catch (error) { showLogin('Não foi possível abrir o servidor. Inicie a aplicação com npm start. ' + error.message); }
  }

  $('loginForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    $('loginMessage').textContent = '';
    try {
      const result = await api('/api/login', payload('POST', { role: $('loginRole').value, password: $('loginPassword').value }));
      await initializeData(result.role);
    } catch (error) { $('loginMessage').textContent = error.message; }
  });
  $('logoutButton').addEventListener('click', async () => {
    try { await api('/api/logout', payload('POST', {})); }
    catch (error) { announce(error.message, true); }
    showLogin();
  });
  document.querySelectorAll('[data-view]').forEach((button) => button.addEventListener('click', () => showView(button.dataset.view)));
  $('filterType').addEventListener('change', updateFilterFields);
  $('filterForm').addEventListener('submit', (event) => { event.preventDefault(); announce(''); refreshDashboard({ applyFilter: true }); });
  window.addEventListener('beforeprint', () => {
    $('printStamp').textContent = `Impresso em ${readableTime(timestamp())} (hora de Maputo)`;
  });
  $('menuToggle').addEventListener('click', () => setMenu($('application').classList.contains('is-collapsed')));
  $('tvToggle').addEventListener('click', () => setTvMode(!$('application').classList.contains('tv-mode')));
  $('tvPace').addEventListener('change', () => slideshow.setSeconds(Number($('tvPace').value)));
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && $('application').classList.contains('tv-mode')) setTvMode(false);
  });
  document.addEventListener('fullscreenchange', () => {
    if (!document.fullscreenElement && $('application').classList.contains('tv-mode')) setTvMode(false);
  });
  $('printDashboard').addEventListener('click', () => window.print());
  $('refreshButton').addEventListener('click', () => { refreshDashboard(); if (state.view === 'history') loadEntries(); if (state.view === 'stock') stock?.load(); });
  $('delegationRows').addEventListener('click', (event) => {
    const seat = event.target.closest('button[data-delegation]');
    if (seat) pickDelegation(seat.dataset.delegation);
  });
  $('mapMetric').addEventListener('change', renderMap);
  $('chartType').addEventListener('change', renderChart);
  $('clearMap').addEventListener('click', () => pickDelegation(''));
  $('entryType').addEventListener('change', () => {
    state.editing = null;
    $('legacyQualityOption').hidden = true;
    $('legacyQualityOption').disabled = true;
    if ($('entryType').value === 'quality') $('entryType').value = 'production';
    $('formTitle').textContent = 'Novo registo'; $('editState').textContent = '';
    updateEntryForm();
  });
  $('entryPrimary').addEventListener('input', updateProductionPreview);
  $('entryQcRejected').addEventListener('input', updateProductionPreview);
  $('resetEntry').addEventListener('click', () => resetEntry(true));
  $('entryForm').addEventListener('submit', saveEntry);
  $('historyForm').addEventListener('submit', (event) => { event.preventDefault(); announce(''); loadEntries(); });
  $('historyType').addEventListener('change', renderHistory);
  $('exportCsv').addEventListener('click', exportCsv);
  document.addEventListener('visibilitychange', () => {
    slideshow.setVisible(!document.hidden);
    if (!document.hidden && state.role) { refreshDashboard(); if (state.view === 'stock') stock?.load(); }
  });
  setInterval(() => { if (state.role) { if (!document.hidden) { refreshDashboard(); if (state.view === 'stock') stock?.load(); } else if (state.dashboard) renderDashboard(); } }, 60_000);
  boot();
})();

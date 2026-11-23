'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function screen() {
  const nodes = new Map(), requests = [], responses = [];
  const makeNode = (tag = 'div') => {
    const classes = new Set();
    return {
      tag, value: '', textContent: '', hidden: false, disabled: false, children: [], attributes: {},
      style: { setProperty() {} }, dataset: {},
      classList: {
        contains: (name) => classes.has(name),
        add: (name) => classes.add(name), remove: (name) => classes.delete(name),
        toggle(name, force) { const on = force === undefined ? !classes.has(name) : force; if (on) classes.add(name); else classes.delete(name); return on; },
      },
      append(...items) { this.children.push(...items); },
      replaceChildren(...items) { this.children = items; },
      setAttribute(name, value) { this.attributes[name] = value; },
      removeAttribute(name) { delete this.attributes[name]; },
      addEventListener() {}, contains() { return false; }, focus() {}, querySelectorAll() { return this.children; },
    };
  };
  const $ = (id) => { if (!nodes.has(id)) nodes.set(id, makeNode()); return nodes.get(id); };
  for (const name of ['monthWrap', 'yearWrap', 'startWrap', 'endWrap']) $(name).append(makeNode('input'), makeNode('button'));
  const now = Date.parse('2026-11-23T10:00:00+02:00');
  class FixedDate extends Date { constructor(...args) { super(...(args.length ? args : [now])); } static now() { return now; } }
  const context = {
    window: {
      ContaCartaDates: require('../app/components/dates'),
      ContaCartaSlideshow: { FADE_MS: 0, create: () => ({ stop() {}, start() {}, setRows() {}, setSeconds() {}, setVisible() {} }) },
      addEventListener() {}, scrollTo() {},
    },
    document: { getElementById: $, createElement: makeNode, createElementNS: (_, tag) => makeNode(tag), querySelectorAll: () => [], addEventListener() {} },
    Intl, Date: FixedDate, Number, Map, URLSearchParams,
    setInterval() {}, setTimeout() {}, clearTimeout() {},
    async fetch(url) {
      requests.push(url);
      const reply = responses.shift();
      if (reply instanceof Error) throw reply;
      if (typeof reply === 'function') return reply();
      return { ok: true, status: 200, json: async () => reply };
    },
  };
  vm.createContext(context);
  const source = fs.readFileSync(path.join(__dirname, '../app/app.js'), 'utf8').replace('  boot();',
    '  window.testPca = { state, updateRole, showLogin, datesForFilter, updateFilterFields, refreshDashboard, dashboardCards, renderKpis, dashboardCaption };');
  vm.runInContext(source, context);
  return { $, flow: context.window.testPca, requests, responses };
}

const metric = (value, start, end, updatedAt) => ({ value, start, end, updatedAt });
function overview(year = '2026', month = '11', day = '23') {
  const asOf = `${day}/${month}/${year}`;
  return {
    start: `01/${month}/${year}`, end: asOf,
    totals: { pending: 1200, pendingCoverage: 2, delegations: 11, produced: 60, machineRejected: 9, qcApproved: 55, qcRejected: 5, dispatched: 20 },
    updatedAt: { pending: `${asOf} 08:00:00.000`, production: `${asOf} 09:00:00.000`, quality: `${asOf} 09:00:00.000`, dispatch: `${asOf} 09:30:00.000` },
    machines: [], delegations: [], series: [],
    pca: {
      mode: 'overview',
      produced: metric(300, `01/01/${year}`, asOf, `${asOf} 08:00:00.000`),
      rejected: metric(25, `01/01/${year}`, asOf, `${asOf} 07:00:00.000`),
      approved: metric(55, `01/${month}/${year}`, asOf, `${asOf} 06:00:00.000`),
      qcRejected: metric(5, `01/${month}/${year}`, asOf, `${asOf} 05:00:00.000`),
      ready: { value: 180, asOf, updatedAt: `${asOf} 04:00:00.000` },
    },
  };
}
function filtered(start, end) {
  const data = overview();
  data.start = start; data.end = end; data.pca.mode = 'filtered';
  for (const key of ['produced', 'rejected', 'approved', 'qcRejected']) Object.assign(data.pca[key], { start, end });
  data.pca.ready.asOf = end;
  return data;
}
const json = (value) => JSON.parse(JSON.stringify(value));
const descendants = (node) => [node, ...node.children.flatMap(descendants)];
const byClass = (node, className) => descendants(node).filter((child) => child.className?.split(' ').includes(className));

test('PCA inicia no resumo actual; Fábrica mantém o mês e não recebe a opção exclusiva', () => {
  const { $, flow } = screen();
  flow.updateRole('pca');
  assert.equal($('filterType').value, 'overview');
  assert.equal($('pcaOverviewOption').hidden, false);
  assert.equal($('pcaOverviewOption').disabled, false);
  assert.deepEqual(json(flow.datesForFilter()), { view: 'overview' });
  for (const id of ['monthWrap', 'yearWrap', 'startWrap', 'endWrap']) {
    assert.equal($(id).hidden, true);
    assert.ok($(id).children.every((node) => node.disabled));
  }
  flow.updateRole('fabrica');
  $('filterMonth').value = '11/2026';
  assert.equal($('filterType').value, 'month');
  assert.equal($('pcaOverviewOption').hidden, true);
  assert.equal($('pcaOverviewOption').disabled, true);
  assert.equal($('monthWrap').hidden, false);
  assert.ok($('monthWrap').children.every((node) => !node.disabled));
  assert.deepEqual(json(flow.datesForFilter()), { start: '01/11/2026', end: '30/11/2026' });
});

test('os seis indicadores PCA distinguem fluxos anuais, mensais e o saldo anterior por enviar', () => {
  const { flow } = screen();
  flow.updateRole('pca');
  const cards = flow.dashboardCards(overview());
  assert.deepEqual(json(cards.map((card) => [card[0], card[1]])), [
    ['Por produzir', 1200], ['Produzidas em 2026', 300], ['Reprovadas em 2026', 25],
    ['Aprovadas em Novembro', 55], ['Reprovadas em Novembro', 5], ['Prontas para envio', 180],
  ]);
  assert.match(cards[2][2], /definitivas no QC/);
  assert.equal(cards[2][4], 'is-red');
  assert.equal(cards[4][4], 'is-red');
  assert.match(cards[5][2], /acumuladas/);
  assert.equal(cards[1][6], '01/01/2026 — 23/11/2026');
  assert.equal(cards[3][6], '01/11/2026 — 23/11/2026');
  assert.match(flow.dashboardCaption(overview()), /Produção e reprovações: 2026.*QC: Novembro de 2026/);
});

test('os títulos PCA acompanham Janeiro e um novo ano sem guardar o calendário anterior', () => {
  const { flow } = screen();
  flow.updateRole('pca');
  const cards = flow.dashboardCards(overview('2027', '01', '02'));
  assert.equal(cards[1][0], 'Produzidas em 2027');
  assert.equal(cards[2][0], 'Reprovadas em 2027');
  assert.equal(cards[3][0], 'Aprovadas em Janeiro');
  assert.equal(cards[4][0], 'Reprovadas em Janeiro');
});

test('um filtro mensal, anual ou livre identifica o intervalo dos quatro fluxos PCA', () => {
  const { flow } = screen();
  flow.updateRole('pca');
  let data = filtered('01/10/2025', '31/10/2025');
  let cards = flow.dashboardCards(data);
  assert.deepEqual(json(cards.slice(1, 5).map((card) => card[0])), [
    'Produzidas em Outubro de 2025', 'Reprovadas em Outubro de 2025', 'Aprovadas em Outubro de 2025', 'Reprovadas em Outubro de 2025',
  ]);
  assert.match(flow.dashboardCaption(data), /Período: 01\/10\/2025 — 31\/10\/2025 · Saldos até 31\/10\/2025/);
  cards = flow.dashboardCards(filtered('01/01/2025', '31/12/2025'));
  assert.ok(cards.slice(1, 5).every((card) => card[0].endsWith('em 2025')));
  cards = flow.dashboardCards(filtered('10/10/2025', '03/11/2025'));
  assert.ok(cards.slice(1, 5).every((card) => card[0].endsWith('no período')));
  assert.ok(cards.slice(1, 5).every((card) => card[6] === '10/10/2025 — 03/11/2025'));
  assert.equal(cards[5][6], 'Saldo até 03/11/2025');
});

test('os cartões renderizados conservam actualização própria, datas explícitas e zero no QC vazio', () => {
  const { $, flow } = screen();
  flow.updateRole('pca');
  const data = overview();
  data.pca.approved.value = 0;
  data.pca.approved.updatedAt = null;
  flow.renderKpis(data);
  const cards = $('kpiGrid').children;
  assert.equal(cards.length, 6);
  assert.equal($('kpiGrid').classList.contains('pca-kpis'), true);
  assert.match(byClass(cards[1], 'freshness')[0].textContent, /há 2 h.*23\/11\/2026 08:00/);
  assert.match(byClass(cards[2], 'freshness')[0].textContent, /há 3 h.*23\/11\/2026 07:00/);
  assert.equal(byClass(cards[3], 'freshness')[0].textContent, 'Ainda sem actualização');
  assert.equal(cards[3].children.find((node) => node.tag === 'strong').textContent, '0');
  assert.equal(byClass(cards[3], 'kpi-period')[0].textContent, '01/11/2026 — 23/11/2026');
  data.pca.ready.value = -12;
  flow.renderKpis(data);
  assert.match($('kpiGrid').children[5].className, /is-red/);
  assert.equal($('kpiGrid').children[5].children.find((node) => node.tag === 'strong').textContent, '-12');
});

test('Fábrica mantém os indicadores, os valores e as datas originais mesmo se existir uma resposta PCA', () => {
  const { $, flow } = screen();
  flow.updateRole('fabrica');
  const data = overview();
  assert.deepEqual(json(flow.dashboardCards(data).map((card) => [card[0], card[1]])), [
    ['Por produzir', 1200], ['Produzidas', 60], ['Rej. máquina', 9],
    ['Aprovadas no QC', 55], ['Reprovadas no QC', 5], ['Despachadas', 20],
  ]);
  flow.renderKpis(data);
  assert.equal($('kpiGrid').classList.contains('pca-kpis'), false);
  assert.equal(byClass($('kpiGrid'), 'kpi-period').length, 0);
  assert.equal(flow.dashboardCaption(data), 'Período: 01/11/2026 — 23/11/2026');
  assert.match(byClass($('kpiGrid').children[1], 'freshness')[0].textContent, /23\/11\/2026 09:00/);
});

test('actualização automática e TV repetem o filtro aplicado PCA e ignoram edições ainda não aplicadas', async () => {
  const { $, flow, requests, responses } = screen();
  flow.updateRole('pca');
  responses.push(overview());
  await flow.refreshDashboard();
  assert.equal(requests[0], '/api/dashboard?view=overview');
  $('filterType').value = 'month'; $('filterMonth').value = '10/2025';
  responses.push(overview());
  await flow.refreshDashboard();
  assert.equal(requests[1], '/api/dashboard?view=overview');
  responses.push(filtered('01/10/2025', '31/10/2025'));
  await flow.refreshDashboard({ applyFilter: true });
  assert.deepEqual(json(flow.state.pcaFilter), { start: '01/10/2025', end: '31/10/2025' });
  $('filterMonth').value = '02/2024';
  $('application').classList.add('tv-mode');
  responses.push(filtered('01/10/2025', '31/10/2025'));
  await flow.refreshDashboard();
  assert.equal(requests[3], requests[2]);
  assert.match($('periodCaption').textContent, /01\/10\/2025 — 31\/10\/2025/);
  assert.equal(flow.state.updating, false);
});

test('regressar ao resumo PCA mantém a consulta dinâmica após a mudança de ano', async () => {
  const { $, flow, requests, responses } = screen();
  flow.updateRole('pca');
  $('filterType').value = 'overview';
  responses.push(overview('2026', '12', '31'));
  await flow.refreshDashboard({ applyFilter: true });
  responses.push(overview('2027', '01', '01'));
  await flow.refreshDashboard();
  assert.ok(requests.every((url) => url === '/api/dashboard?view=overview'));
  assert.deepEqual(json(flow.state.pcaFilter), { view: 'overview' });
  assert.equal(flow.dashboardCards(flow.state.dashboard)[1][0], 'Produzidas em 2027');
});

test('um erro ao aplicar filtro PCA preserva o painel e recupera usando o último intervalo aplicado', async () => {
  const { $, flow, requests, responses } = screen();
  flow.updateRole('pca');
  const original = overview();
  responses.push(original); await flow.refreshDashboard();
  const caption = $('periodCaption').textContent;
  $('filterType').value = 'range'; $('filterStart').value = '01/04/2025'; $('filterEnd').value = '03/04/2025';
  responses.push(new Error('Sem rede'));
  await flow.refreshDashboard({ applyFilter: true });
  assert.equal(flow.state.dashboard, original);
  assert.deepEqual(json(flow.state.pcaFilter), { view: 'overview' });
  assert.equal($('periodCaption').textContent, caption);
  assert.equal($('connectionStatus').classList.contains('offline'), true);
  responses.push(original); await flow.refreshDashboard();
  assert.equal(requests.at(-1), '/api/dashboard?view=overview');
  assert.equal($('connectionStatus').classList.contains('offline'), false);
});

test('datas inválidas não enviam pedidos nem substituem o filtro aplicado PCA', async () => {
  const { $, flow, requests } = screen();
  flow.updateRole('pca');
  $('filterType').value = 'range'; $('filterStart').value = '31/02/2026'; $('filterEnd').value = '03/03/2026';
  await flow.refreshDashboard({ applyFilter: true });
  assert.equal(requests.length, 0);
  assert.match($('notice').textContent, /Data inválida/);
  assert.deepEqual(json(flow.state.pcaFilter), { view: 'overview' });
});

test('a resposta pendente PCA não reaparece depois de mudar para a Fábrica', async () => {
  const { flow, responses } = screen();
  let finish;
  flow.updateRole('pca');
  responses.push(() => new Promise((resolve) => { finish = resolve; }));
  const pending = flow.refreshDashboard();
  flow.updateRole('fabrica');
  finish({ ok: true, status: 200, json: async () => overview() });
  await pending;
  assert.equal(flow.state.role, 'fabrica');
  assert.equal(flow.state.dashboard, null);
  assert.equal(flow.state.pcaFilter, null);
  assert.equal(flow.state.updating, false);
});

test('um pedido PCA terminado após sair da sessão não reconstitui o painel', async () => {
  const { flow, responses } = screen();
  let finish;
  flow.updateRole('pca');
  responses.push(() => new Promise((resolve) => { finish = resolve; }));
  const pending = flow.refreshDashboard();
  flow.showLogin();
  finish({ ok: true, status: 200, json: async () => overview() });
  await pending;
  assert.equal(flow.state.role, null);
  assert.equal(flow.state.dashboard, null);
  assert.equal(flow.state.pcaFilter, null);
});

test('um erro 401 de um pedido PCA antigo não encerra a nova sessão da Fábrica', async () => {
  const { $, flow, responses } = screen();
  let finish;
  flow.updateRole('pca');
  responses.push(() => new Promise((resolve) => { finish = resolve; }));
  const oldRequest = flow.refreshDashboard();
  flow.updateRole('fabrica');
  const factory = overview();
  delete factory.pca;
  responses.push(factory);
  await flow.refreshDashboard();
  finish({ ok: false, status: 401, json: async () => ({ error: 'A sessão anterior expirou.' }) });
  await oldRequest;
  assert.equal(flow.state.role, 'fabrica');
  assert.equal(flow.state.dashboard, factory);
  assert.equal($('application').hidden, false);
  assert.equal($('loginScreen').hidden, true);
  assert.equal($('notice').hidden, true);
  assert.equal(flow.state.updating, false);
});

test('Aplicar no PCA substitui a consulta em curso e só conserva o filtro mais recente', async () => {
  const { $, flow, requests, responses } = screen();
  let finishFirst, finishLast;
  flow.updateRole('pca');
  responses.push(() => new Promise((resolve) => { finishFirst = resolve; }));
  const first = flow.refreshDashboard();
  $('filterType').value = 'month'; $('filterMonth').value = '09/2025';
  responses.push(() => new Promise((resolve) => { finishLast = resolve; }));
  const last = flow.refreshDashboard({ applyFilter: true });
  assert.equal(requests.length, 2);
  assert.match(requests[1], /start=01%2F09%2F2025&end=30%2F09%2F2025/);
  const newest = filtered('01/09/2025', '30/09/2025');
  finishLast({ ok: true, status: 200, json: async () => newest });
  await last;
  finishFirst({ ok: true, status: 200, json: async () => overview() });
  await first;
  assert.equal(flow.state.dashboard, newest);
  assert.deepEqual(json(flow.state.pcaFilter), { start: '01/09/2025', end: '30/09/2025' });
  assert.match($('periodCaption').textContent, /01\/09\/2025 — 30\/09\/2025/);
  assert.equal(flow.state.updating, false);
});

test('um 401 da consulta substituída não cancela o filtro PCA ainda a carregar', async () => {
  const { $, flow, responses } = screen();
  let finishFirst, finishLast;
  flow.updateRole('pca');
  responses.push(() => new Promise((resolve) => { finishFirst = resolve; }));
  const first = flow.refreshDashboard();
  $('filterType').value = 'year'; $('filterYear').value = '2025';
  responses.push(() => new Promise((resolve) => { finishLast = resolve; }));
  const last = flow.refreshDashboard({ applyFilter: true });
  finishFirst({ ok: false, status: 401, json: async () => ({ error: 'Sessão antiga expirada.' }) });
  await first;
  assert.equal(flow.state.role, 'pca');
  assert.equal(flow.state.updating, true);
  assert.equal($('loginScreen').hidden, true);
  assert.equal($('notice').hidden, true);
  const newest = filtered('01/01/2025', '31/12/2025');
  finishLast({ ok: true, status: 200, json: async () => newest });
  await last;
  assert.equal(flow.state.dashboard, newest);
  assert.deepEqual(json(flow.state.pcaFilter), { start: '01/01/2025', end: '31/12/2025' });
  assert.equal(flow.state.updating, false);
});

test('mudar de perfil repõe as datas actuais e limita o estilo dos novos indicadores ao PCA', (context) => {
  context.mock.method(Date, 'now', () => Date.parse('2026-11-23T08:00:00Z'));
  const { $, flow } = screen();
  flow.updateRole('pca');
  assert.equal($('view-dashboard').classList.contains('pca-dashboard'), true);
  $('filterType').value = 'range'; $('filterMonth').value = '01/2020'; $('filterYear').value = '2020';
  $('filterStart').value = '01/01/2020'; $('filterEnd').value = '31/01/2020';
  flow.updateRole('fabrica');
  assert.equal($('view-dashboard').classList.contains('pca-dashboard'), false);
  assert.equal($('filterType').value, 'month');
  assert.equal($('filterMonth').value, '11/2026');
  assert.equal($('filterYear').value, '2026');
  assert.equal($('filterStart').value, '01/11/2026');
  assert.equal($('filterEnd').value, '23/11/2026');
  assert.deepEqual(json(flow.datesForFilter()), { start: '01/11/2026', end: '30/11/2026' });
});

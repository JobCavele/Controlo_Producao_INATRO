'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function screen() {
  const nodes = new Map(), requests = [], responses = [];
  let slideshow;
  function makeNode(tag = 'div') {
    const classes = new Set();
    return {
      tag, value: '', textContent: '', hidden: false, disabled: false, children: [], attributes: {}, dataset: {},
      style: { setProperty() {} },
      classList: {
        contains: (name) => classes.has(name), add: (name) => classes.add(name), remove: (name) => classes.delete(name),
        toggle(name, force) { const on = force === undefined ? !classes.has(name) : force; if (on) classes.add(name); else classes.delete(name); return on; },
      },
      append(...children) { this.children.push(...children); }, replaceChildren(...children) { this.children = children; },
      setAttribute(name, value) { this.attributes[name] = value; }, removeAttribute(name) { delete this.attributes[name]; },
      querySelectorAll() { return this.children; }, contains() { return false; }, addEventListener() {}, focus() {},
    };
  }
  const $ = (id) => { if (!nodes.has(id)) nodes.set(id, makeNode()); return nodes.get(id); };
  for (const id of ['monthWrap', 'yearWrap', 'startWrap', 'endWrap']) $(id).append(makeNode('input'));
  class FixedDate extends Date { static now() { return Date.parse('2026-11-23T10:00:00+02:00'); } }
  const context = {
    window: {
      ContaCartaDates: require('../app/components/dates'),
      ContaCartaStockCatalogue: require('../app/components/stock-catalogue'),
      ContaCartaSlideshow: { FADE_MS: 0, create(options) { slideshow = options; return { stop() {}, start() {}, setRows() {}, setSeconds() {}, setVisible() {} }; } },
      addEventListener() {}, scrollTo() {},
    },
    document: { getElementById: $, createElement: makeNode, createElementNS: (_, tag) => makeNode(tag), querySelectorAll: () => [], addEventListener() {} },
    Intl, Date: FixedDate, Number, Map, URLSearchParams, setInterval() {}, setTimeout() {}, clearTimeout() {},
    async fetch(url) { requests.push(url); return { ok: true, status: 200, json: async () => responses.shift() }; },
  };
  vm.createContext(context);
  const source = fs.readFileSync(path.join(__dirname, '../app/app.js'), 'utf8').replace('  boot();',
    '  window.testStock = { state, updateRole, pcaStockGroups, renderPcaStock, renderDashboard, refreshDashboard };');
  vm.runInContext(source, context);
  return { $, flow: context.window.testStock, requests, responses, drawSlide: (phase) => slideshow.render(null, 0, 0, phase) };
}

function material(overrides = {}) {
  return {
    id: 'cards', name: 'Cartões em branco para cartas de condução', kind: 'cartao', group: 'blank', unit: 'un.',
    available: 123456, lastSupplied: '20/11/2026', lastUsed: '21/11/2026', updatedAt: '23/11/2026 08:00:00.000',
    ...overrides,
  };
}
function dashboard(stock = [material()]) {
  const end = '23/11/2026';
  const metric = (value, start = '01/11/2026') => ({ value, start, end, updatedAt: '23/11/2026 07:00:00.000' });
  return {
    start: '01/11/2026', end,
    totals: { pending: 100, pendingCoverage: 1, delegations: 11, produced: 20, machineRejected: 3, qcApproved: 18, qcRejected: 2, dispatched: 5 },
    updatedAt: { pending: null, production: '23/11/2026 09:00:00.000', quality: null, dispatch: null },
    machines: [{ machine: 1, produced: 20, rejected: 3, qcApproved: 18, qcRejected: 2 }], delegations: [], series: [],
    pca: {
      mode: 'overview', produced: metric(100, '01/01/2026'), rejected: metric(7, '01/01/2026'),
      approved: metric(18), qcRejected: metric(2), ready: { value: 13, asOf: end, updatedAt: null },
      stock, stockUpdatedAt: '23/11/2026 08:00:00.000', stockAsOf: '23/11/2026 10:00:00.000',
    },
  };
}
const all = (node) => [node, ...node.children.flatMap(all)];
const classes = (node, name) => all(node).filter((child) => child.className?.split(' ').includes(name));
const text = (node) => [node.textContent, ...node.children.map(text)].join(' ');
const datePairs = (node) => {
  const result = new Map();
  let label;
  for (const part of all(node)) {
    if (part.tag === 'dt') label = text(part).trim();
    if (part.tag === 'dd' && label) { result.set(label, text(part).trim()); label = undefined; }
  }
  return result;
};

test('PCA substitui a secção de máquinas por stocks; a Fábrica conserva a secção original', () => {
  const { $, flow } = screen();
  flow.updateRole('pca');
  assert.equal($('tvMachinePanel').hidden, true);
  assert.equal($('tvStockPanel').hidden, false);
  flow.updateRole('fabrica');
  assert.equal($('tvMachinePanel').hidden, false);
  assert.equal($('tvStockPanel').hidden, true);
});

test('PCA agrupa cartões e caixas sem perder nomes reais, categorias, saldo disponível e datas', () => {
  const { $, flow } = screen();
  flow.updateRole('pca');
  const box = material({ id: 'boxes', name: 'Caixa de Papel para empacotamento de Cartas de Condução', kind: 'papel', group: 'packaging', unit: 'caixa', available: 35, lastSupplied: '10/11/2026', lastUsed: '22/11/2026' });
  flow.renderPcaStock(dashboard([material(), box]));
  const cards = classes($('pcaStockGrid'), 'pca-stock-card');
  assert.equal(cards.length, 2);
  assert.equal(all(cards[0]).find((node) => node.tag === 'h3').textContent, 'Cartões em branco');
  assert.equal(all(cards[1]).find((node) => node.tag === 'h3').textContent, 'Caixas de papel');
  assert.equal(classes(cards[0], 'pca-stock-name')[0].textContent, material().name);
  assert.equal(classes(cards[1], 'pca-stock-name')[0].textContent, box.name);
  assert.match(classes(cards[0], 'pca-stock-category')[0].textContent, /Cartão em branco$/);
  assert.match(classes(cards[1], 'pca-stock-category')[0].textContent, /Papel$/);
  const quantity = classes(cards[0], 'pca-stock-quantity')[0];
  assert.equal(all(quantity).find((node) => node.tag === 'strong').textContent, new Intl.NumberFormat('pt-MZ').format(123456));
  assert.equal(all(quantity).find((node) => node.tag === 'span').textContent, 'unidades');
  assert.deepEqual([...datePairs(cards[0])], [['Último abastecimento', '20/11/2026'], ['Última utilização', '21/11/2026']]);
  assert.deepEqual([...datePairs(cards[1])], [['Último abastecimento', '10/11/2026'], ['Última utilização', '22/11/2026']]);
  assert.equal($('pcaStockEmpty').hidden, true);
});

test('material sem data de utilização não toma a data de outro movimento como se fosse uma saída', () => {
  const { $, flow } = screen();
  flow.updateRole('pca');
  flow.renderPcaStock(dashboard([material({ lastSupplied: null, lastUsed: null, movementDate: '23/11/2026' })]));
  const pairs = datePairs(classes($('pcaStockGrid'), 'pca-stock-card')[0]);
  assert.equal(pairs.get('Último abastecimento'), 'Não registado');
  assert.equal(pairs.get('Última utilização'), 'Não registado');
  assert.doesNotMatch(text($('pcaStockGrid')), /23\/11\/2026/);
});

test('saldo zero ou negativo nunca cria cartões; a ausência de stocks tem um estado vazio claro', () => {
  const { $, flow } = screen();
  flow.updateRole('pca');
  flow.renderPcaStock(dashboard([material({ available: 0 }), material({ id: 'other', available: -1 })]));
  assert.equal(classes($('pcaStockGrid'), 'pca-stock-card').length, 0);
  assert.equal($('pcaStockEmpty').hidden, false);
  flow.renderPcaStock(dashboard([material()]));
  assert.equal($('pcaStockEmpty').hidden, true);
  flow.renderPcaStock(dashboard([]));
  assert.equal($('pcaStockGrid').children.length, 0);
  assert.equal($('pcaStockEmpty').hidden, false);
  const absent = dashboard(); delete absent.pca.stock;
  flow.renderPcaStock(absent);
  assert.equal($('pcaStockGrid').children.length, 0);
  assert.equal($('pcaStockEmpty').hidden, false);
});

test('o nome é conteúdo textual e acompanha correcções sem voltar a uma designação fixa', () => {
  const { $, flow } = screen();
  flow.updateRole('pca');
  const name = 'Cartões especiais <lote A> & cartas';
  flow.renderPcaStock(dashboard([material({ name })]));
  const actualName = classes($('pcaStockGrid'), 'pca-stock-name')[0];
  assert.equal(actualName.textContent, name);
  assert.equal(actualName.children.length, 0);
  assert.equal(classes($('pcaStockGrid'), 'pca-stock-card').length, 1);
});

test('a data de consulta e a actualização dos stocks não se confundem com o período filtrado da produção', () => {
  const { $, flow } = screen();
  flow.updateRole('pca');
  const data = dashboard(); data.start = '01/01/2025'; data.end = '31/01/2025'; data.pca.mode = 'filtered';
  flow.renderPcaStock(data);
  assert.match($('pcaStockAsOf').textContent, /23\/11\/2026/);
  assert.doesNotMatch($('pcaStockAsOf').textContent, /2025/);
  assert.match($('pcaStockUpdate').textContent, /23\/11\/2026 08:00/);
  assert.doesNotMatch($('pcaStockUpdate').textContent, /09:00/);
});

test('a fase de TV das máquinas mostra stocks no PCA e continua a mostrar máquinas na Fábrica', () => {
  const { $, flow, drawSlide } = screen();
  flow.updateRole('pca');
  drawSlide('machines');
  assert.equal($('application').classList.contains('tv-stock-slide'), true);
  assert.equal($('application').classList.contains('tv-machine-slide'), false);
  drawSlide('chart');
  assert.equal($('application').classList.contains('tv-stock-slide'), false);
  assert.equal($('application').classList.contains('tv-chart-slide'), true);
  flow.updateRole('fabrica');
  drawSlide('machines');
  assert.equal($('application').classList.contains('tv-stock-slide'), false);
  assert.equal($('application').classList.contains('tv-machine-slide'), true);
});

test('nova leitura da API actualiza o saldo dos materiais e remove os que esgotaram', async () => {
  const { $, flow, responses, requests } = screen();
  flow.updateRole('pca');
  responses.push(dashboard([material()]));
  await flow.refreshDashboard();
  assert.equal(classes($('pcaStockGrid'), 'pca-stock-card').length, 1);
  responses.push(dashboard([material({ available: 0 })]));
  await flow.refreshDashboard();
  assert.equal(classes($('pcaStockGrid'), 'pca-stock-card').length, 0);
  assert.equal($('pcaStockEmpty').hidden, false);
  assert.ok(requests.every((url) => url === '/api/dashboard?view=overview'));
});

test('o painel da Fábrica continua a apresentar a produção e o QC por máquina', () => {
  const { $, flow } = screen();
  flow.updateRole('fabrica');
  flow.state.dashboard = dashboard();
  flow.renderDashboard();
  assert.equal($('tvMachinePanel').hidden, false);
  assert.equal($('tvStockPanel').hidden, true);
  assert.match(text($('machineGrid')), /Máquina 1.*Produzidas.*20.*Rej\. máquina.*3.*QC aprovadas.*18.*QC reprovadas.*2/);
  assert.equal($('qcYield').textContent, '90%');
});

test('os quatro grupos seguem a ordem definida mesmo quando a API devolve os materiais noutra ordem', () => {
  const { $, flow } = screen();
  flow.updateRole('pca');
  const items = [
    material({ id: 'a4', name: 'Resma de Papel A4 (caixa de 5resmas)', kind: 'papel', group: 'printingPaper', unit: 'caixa', available: 4 }),
    material({ id: 'box', name: 'Embalagem para cartas', kind: 'papel', group: 'packaging', unit: 'caixa', available: 20 }),
    material({ id: 'yellow', name: 'Tonner Amarelo MB', kind: 'tonner', group: 'toners', colour: 'yellow', available: 3 }),
    material(),
  ];
  const groups = flow.pcaStockGroups(dashboard(items));
  assert.deepEqual(JSON.parse(JSON.stringify(groups.map((group) => [group.key, group.title, group.items.map((item) => item.id)]))), [
    ['blank', 'Cartões em branco', ['cards']], ['toners', 'Toners', ['yellow']],
    ['packaging', 'Caixas de papel', ['box']], ['printingPaper', 'Papel para impressão', ['a4']],
  ]);
  flow.renderPcaStock(dashboard(items));
  assert.deepEqual(classes($('pcaStockGrid'), 'pca-stock-card').map((card) => all(card).find((node) => node.tag === 'h3').textContent),
    ['Cartões em branco', 'Toners', 'Caixas de papel', 'Papel para impressão']);
});

test('cada toner conserva a sua linha, cor, quantidade e unidade sem referências técnicas', () => {
  const { $, flow } = screen();
  flow.updateRole('pca');
  const source = [
    ['yellow', 'Tonner Amarelo MB', 'yellow', 3, 'Amarelo'],
    ['magenta', 'Tonner Magenta MB', 'magenta', 4, 'Magenta'],
    ['cyan', 'Tonner Ciano MB', 'cyan', 5, 'Ciano'],
    ['black-mb', 'Tonner Preto MB', 'black', 6, 'Preto'],
    ['black-brother', 'Black Tonner Brother HL-L2310D', 'black', 2, 'Preto'],
    ['unknown', 'Consumível sem cor declarada', 'unknown', 7, 'Cor não indicada'],
  ];
  const items = source.map(([id, name, colour, available]) => material({ id, name, colour, available, kind: 'tonner', group: 'toners' }));
  flow.renderPcaStock(dashboard(items));
  const cards = classes($('pcaStockGrid'), 'pca-stock-card');
  assert.equal(cards.length, 1);
  assert.equal(all(cards[0]).find((node) => node.tag === 'h3').textContent, 'Toners');
  const rows = classes(cards[0], 'pca-toner-row');
  assert.equal(rows.length, source.length);
  assert.equal(classes(cards[0], 'pca-stock-list').length, 1);
  assert.equal(classes(cards[0], 'pca-stock-quantity').length, 0, 'os materiais continuam separados sem somar as quantidades');
  for (const [, name, , available, colourLabel] of source) {
    const row = rows.find((candidate) => {
      const quantity = classes(candidate, 'pca-stock-row-quantity')[0];
      return all(quantity).find((node) => node.tag === 'strong').textContent === String(available);
    });
    assert.ok(row, `linha com ${available} unidades`);
    const identity = classes(row, 'pca-stock-row-name')[0];
    assert.equal(all(identity).find((node) => node.tag === 'strong').textContent, colourLabel);
    assert.equal(all(row).some((node) => node.tag === 'small'), false);
    assert.equal(text(row).includes(name), false);
    assert.equal(all(row).some((node) => node.attributes.title?.includes(name)), false);
    const quantity = classes(row, 'pca-stock-row-quantity')[0];
    assert.equal(all(quantity).find((node) => node.tag === 'strong').textContent, String(available));
    assert.equal(all(quantity).find((node) => node.tag === 'span').textContent, 'unidades');
    assert.equal(classes(row, 'toner-swatch')[0].attributes['aria-hidden'], 'true');
  }
});

test('papel em rolos e papel em caixas ficam em linhas distintas sem somar unidades diferentes', () => {
  const { $, flow } = screen();
  flow.updateRole('pca');
  const papers = [
    material({ id: 'seiko', name: 'Papel para Impressora Seiko (rolo)', kind: 'papel', group: 'printingPaper', unit: 'rolo', available: 5 }),
    material({ id: 'a4', name: 'Resma de Papel A4 (caixa de 5resmas)', kind: 'papel', group: 'printingPaper', unit: 'caixa', available: 4 }),
  ];
  flow.renderPcaStock(dashboard(papers));
  const cards = classes($('pcaStockGrid'), 'pca-stock-card');
  assert.equal(cards.length, 1);
  assert.equal(all(cards[0]).find((node) => node.tag === 'h3').textContent, 'Papel para impressão');
  const rows = classes(cards[0], 'pca-stock-row');
  assert.equal(rows.length, 2);
  for (const paper of papers) {
    const row = rows.find((candidate) => text(candidate).includes(paper.name));
    assert.ok(row, paper.name);
    assert.equal(all(classes(row, 'pca-stock-row-name')[0]).find((node) => node.tag === 'strong').textContent, paper.name);
    const quantity = classes(row, 'pca-stock-row-quantity')[0];
    assert.equal(all(quantity).find((node) => node.tag === 'strong').textContent, String(paper.available));
    assert.equal(all(quantity).find((node) => node.tag === 'span').textContent, paper.unit === 'rolo' ? 'rolos' : 'caixas');
  }
  assert.equal(classes(cards[0], 'pca-stock-quantity').length, 0);
});

test('as datas de um grupo representam a última data válida de abastecimento e utilização desse grupo', () => {
  const { $, flow } = screen();
  flow.updateRole('pca');
  const items = [
    material({ id: 'one', group: 'toners', kind: 'tonner', name: 'Toner Preto A', colour: 'black', lastSupplied: '31/12/2025', lastUsed: '10/11/2026' }),
    material({ id: 'two', group: 'toners', kind: 'tonner', name: 'Toner Preto B', colour: 'black', lastSupplied: '02/01/2026', lastUsed: '22/11/2026' }),
    material({ id: 'three', group: 'toners', kind: 'tonner', name: 'Toner Preto C', colour: 'black', lastSupplied: '31/02/2026', lastUsed: null }),
  ];
  const groups = flow.pcaStockGroups(dashboard(items));
  assert.equal(groups[0].lastSupplied, '02/01/2026');
  assert.equal(groups[0].lastUsed, '22/11/2026');
  flow.renderPcaStock(dashboard(items));
  const pairs = datePairs(classes($('pcaStockGrid'), 'pca-stock-card')[0]);
  assert.equal(pairs.get('Último abastecimento'), '02/01/2026');
  assert.equal(pairs.get('Última utilização'), '22/11/2026');
});

test('o agrupamento usa a identidade indicada pela API e não classifica nomes ou categorias no navegador', () => {
  const { flow } = screen();
  flow.updateRole('pca');
  const noGroup = material({ id: 'missing' }); delete noGroup.group;
  const items = [
    noGroup,
    material({ id: 'unsupported', group: 'other' }),
    material({ id: 'renamed', group: 'packaging', kind: 'papel', name: 'Lote E-01 corrigido', unit: 'caixa' }),
  ];
  const groups = flow.pcaStockGroups(dashboard(items));
  assert.deepEqual(JSON.parse(JSON.stringify(groups.map((group) => [group.key, group.items.map((item) => item.id)]))), [['packaging', ['renamed']]]);
});

test('um grupo esgotado desaparece sem apagar os grupos que ainda têm saldo', () => {
  const { $, flow } = screen();
  flow.updateRole('pca');
  const items = [material(), material({ id: 'toner', group: 'toners', kind: 'tonner', colour: 'yellow', available: 0 })];
  flow.renderPcaStock(dashboard(items));
  const cards = classes($('pcaStockGrid'), 'pca-stock-card');
  assert.equal(cards.length, 1);
  assert.equal(all(cards[0]).find((node) => node.tag === 'h3').textContent, 'Cartões em branco');
  assert.equal($('pcaStockEmpty').hidden, true);
  assert.equal($('pcaStockGrid').hidden, false);
});

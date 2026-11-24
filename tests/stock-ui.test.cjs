'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const catalogue = require('../app/components/stock-catalogue');
function screen() {
  const nodes = new Map(), calls = [];
  const node = (tag = 'div') => ({ tag, value: '', textContent: '', hidden: false, children: [], listeners: {},
    addEventListener(name, cb) { this.listeners[name] = cb; }, append(...items) { this.children.push(...items); },
    replaceChildren(...items) { this.children = items; }, focus() {}, dispatchEvent() {},
    fire(name) { return this.listeners[name]({ preventDefault() {} }); } });
  const $ = (id) => { if (!nodes.has(id)) nodes.set(id, node()); return nodes.get(id); };
  const el = (tag, attrs = {}, children = []) => { const n = node(tag); Object.assign(n, attrs); n.children = Array.isArray(children) ? children : [children]; return n; };
  const item = { id: '1', name: 'Cartão', kind: 'cartao', unit: 'un.', contracted: 100, received: 40, issued: 10, minimum: 30, delivered: '', movementDate: '', notes: '', revision: 1, balance: 30, pending: 60, low: true };
  const context = { window: { ContaCartaStockCatalogue: catalogue, confirm: () => true }, Intl, Number, Set, Event: class {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../app/components/stock.js'), 'utf8'), context);
  const view = context.window.ContaCartaStock({ $, el, api: async (url, options) => { calls.push({ url, options }); if (url.endsWith('/movements') && !options) return []; return options ? item : [item]; }, payload: (method, data) => ({ method, data }), announce() {}, today: () => '01/12/2026' });
  return { $, calls, view, item };
}
test('PCA consulta stocks e movimentos sem controlos de gestão', async () => {
  const { $, view, calls } = screen(); view.reset('pca'); await view.load();
  assert.equal($('stockForm').hidden, true); assert.equal($('stockMoveForm').hidden, true);
  const buttons = $('stockRows').children[0].children.at(-1).children[0].children;
  assert.deepEqual(buttons.map(x => x.text), ['Histórico']);
  await buttons[0].fire('click'); assert.equal(calls.at(-1).url, '/api/stock/1/movements'); assert.equal($('stockHistory').hidden, false);
  $('stockAdd').fire('click'); assert.equal($('stockForm').hidden, true);
});
test('Fábrica selecciona catálogo, corrige material e regista movimento com revisão', async () => {
  const { $, view, calls } = screen(); view.reset('fabrica'); await view.load();
  $('stockAdd').fire('click'); assert.equal($('stockForm').hidden, false);
  $('stockPick').value = '1'; $('stockPick').fire('change');
  assert.equal($('stockName').value, catalogue.CATALOGUE[1].name);
  assert.equal($('stockMinimum').value, Math.ceil(catalogue.CATALOGUE[1].contracted / 10));
  const buttons = $('stockRows').children[0].children.at(-1).children[0].children;
  buttons[1].fire('click'); assert.equal($('stockName').value, 'Cartão');
  await $('stockForm').fire('submit'); assert.equal(calls.at(-2).options.method, 'PUT'); assert.equal(calls.at(-2).options.data.revision, 1);
  const next = $('stockRows').children[0].children.at(-1).children[0].children;
  next[2].fire('click'); $('stockMoveQuantity').value = '5'; $('stockMoveReference').value = 'Guia';
  await $('stockMoveForm').fire('submit');
  assert.equal(calls.at(-2).options.data.quantity, 5); assert.equal(calls.at(-2).options.data.revision, 1);
  view.reset(null); assert.equal($('stockForm').hidden, true); assert.equal($('stockRows').children.length, 0);
});

test('protecção da identificação acompanha catálogo, correcção e material fora do contrato sem bloquear quantidades', async () => {
  const { $, view, calls } = screen(); view.reset('fabrica'); await view.load();
  $('stockAdd').fire('click');
  assert.equal($('stockIdentityEdit').checked, true);
  assert.equal($('stockName').readOnly, false); assert.equal($('stockUnit').readOnly, false); assert.equal($('stockKind').disabled, false);

  $('stockPick').value = '1'; $('stockPick').fire('change');
  const name = catalogue.CATALOGUE[1].name;
  assert.equal($('stockName').value, name);
  assert.equal($('stockIdentityEdit').checked, false);
  assert.equal($('stockName').readOnly, true); assert.equal($('stockUnit').readOnly, true); assert.equal($('stockKind').disabled, true);
  for (const id of ['stockContracted', 'stockReceived', 'stockIssued', 'stockMinimum']) {
    assert.notEqual($(id).readOnly, true); assert.notEqual($(id).disabled, true);
  }
  assert.match($('stockIdentityHint').textContent, /protegidos/);
  $('stockReceived').value = '12';
  await $('stockForm').fire('submit');
  assert.equal(calls.at(-2).options.data.name, name);
  assert.equal(calls.at(-2).options.data.kind, catalogue.CATALOGUE[1].kind);
  assert.equal(calls.at(-2).options.data.received, 12);

  $('stockAdd').fire('click'); $('stockPick').value = '1'; $('stockPick').fire('change');
  $('stockIdentityEdit').checked = true; $('stockIdentityEdit').fire('change');
  assert.equal($('stockName').readOnly, false); assert.equal($('stockUnit').readOnly, false); assert.equal($('stockKind').disabled, false);
  $('stockName').value = 'Nome corrigido'; $('stockUnit').value = 'caixa'; $('stockKind').value = 'outro';
  $('stockIdentityEdit').checked = false; $('stockIdentityEdit').fire('change');
  assert.equal($('stockName').value, 'Nome corrigido'); assert.equal($('stockUnit').value, 'caixa');
  await $('stockForm').fire('submit');
  assert.equal(calls.at(-2).options.data.name, 'Nome corrigido'); assert.equal(calls.at(-2).options.data.kind, 'outro');

  $('stockAdd').fire('click'); $('stockPick').value = '1'; $('stockPick').fire('change');
  $('stockIdentityEdit').checked = true; $('stockIdentityEdit').fire('change');
  $('stockPick').value = '2'; $('stockPick').fire('change');
  assert.equal($('stockIdentityEdit').checked, false, 'uma nova escolha volta a proteger a identificação');
  $('stockPick').value = ''; $('stockPick').fire('change');
  assert.equal($('stockIdentityEdit').checked, true, 'material fora do contrato começa editável');
  const edit = $('stockRows').children[0].children.at(-1).children[0].children[1];
  edit.fire('click'); assert.equal($('stockIdentityEdit').checked, false);
  assert.equal($('stockName').value, 'Cartão'); assert.equal($('stockName').readOnly, true);
  $('stockIdentityEdit').checked = true; $('stockIdentityEdit').fire('change');
  $('stockName').value = 'Cartão corrigido';
  await $('stockForm').fire('submit');
  assert.equal(calls.at(-2).options.data.name, 'Cartão corrigido'); assert.equal(calls.at(-2).options.data.revision, 1);
  edit.fire('click'); assert.equal($('stockIdentityEdit').checked, false, 'reabrir volta a proteger');
});

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'contacarta-pca-stock-'));
process.env.CONTACARTA_DB = path.join(directory, 'test.sqlite3');
const server = require('../backend/server');
const { db } = require('../backend/shared/database');
const stock = require('../backend/modules/stock');
const auth = require('../backend/modules/auth');
const { dashboard } = require('../backend/modules/dashboard');
const { timestamp } = require('../backend/shared/dates');
const fixedNow = Date.parse('2026-11-23T10:30:00Z');
let base;

test.before(async () => {
  for (const role of ['pca', 'fabrica']) auth.setPassword(role, 'teste-stocks');
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = 'http://127.0.0.1:' + server.address().port;
});
test.beforeEach((context) => {
  context.mock.method(Date, 'now', () => fixedNow);
  db.exec('DELETE FROM stock_items; DELETE FROM audit_log;');
});
test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  db.close();
  fs.rmSync(directory, { recursive: true, force: true });
});

const input = (values = {}) => ({
  name: 'Cartão em Branco', kind: 'cartao', unit: 'un.', contracted: 100,
  received: 60, issued: 10, minimum: 5, delivered: '', movementDate: '', notes: '', revision: null, ...values,
});
const packaging = (values = {}) => input({ name: 'Caixa de Papel para empacotamento de Cartas de Condução', kind: 'papel', unit: 'caixa', ...values });
const change = (item, values = {}) => ({ ...input(), ...item, ...values });
const pca = (params = {}) => dashboard(new URLSearchParams(params), { role: 'pca' }).pca;
const at = (context, iso) => context.mock.method(Date, 'now', () => Date.parse(iso));
const move = (item, type, quantity, date) => stock.move(item.id, { type, quantity, date, reference: 'Referência sintética', revision: item.revision });

async function cookieFor(role) {
  const response = await fetch(base + '/api/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ role, password: 'teste-stocks' }),
  });
  assert.equal(response.status, 200);
  await response.json();
  return response.headers.get('set-cookie').split(';')[0];
}
async function request(url, method = 'GET', data, cookie) {
  const response = await fetch(base + url, {
    method, headers: { ...(cookie ? { Cookie: cookie } : {}), ...(data !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  return { status: response.status, data: await response.json() };
}

test('PCA classifica materiais essenciais com saldo positivo sem incluir papel genérico', () => {
  const cards = stock.save(null, input({ received: 100, issued: 30 }));
  const box = stock.save(null, packaging({ received: 40, issued: 5 }));
  const alternative = stock.save(null, packaging({ name: 'CAIXAS - PAPEL / EMBALAGEM', received: 20, issued: 1 }));
  const ream = stock.save(null, input({ name: 'Resma de Papel A4 (caixa de 5resmas)', kind: 'papel' }));
  const printing = stock.save(null, input({ name: 'Papel para Impressora Seiko (rolo)', kind: 'papel', unit: 'rolo' }));
  stock.save(null, input({ name: 'Cartões de reserva', received: 10, issued: 10 }));
  for (const [name, kind] of [
    ['Caixa de Manutenção', 'manutencao'], ['Balde', 'outro'], ['Papel para embalagem', 'papel'],
  ]) stock.save(null, input({ name, kind }));
  const before = stock.list();
  const summary = stock.pcaSummary();
  assert.deepEqual(summary.items.map((item) => item.id).sort(), [cards.id, box.id, alternative.id, ream.id, printing.id].sort());
  assert.deepEqual(summary.items.find((item) => item.id === cards.id), {
    id: cards.id, name: cards.name, kind: 'cartao', unit: 'un.', available: 70, group: 'blank',
    lastSupplied: null, lastUsed: null, updatedAt: cards.updatedAt,
  });
  assert.equal(summary.items.find((item) => item.id === box.id).available, 35);
  assert.equal(summary.items.find((item) => item.id === box.id).unit, 'caixa');
  assert.equal(summary.items.find((item) => item.id === box.id).group, 'packaging');
  assert.equal(summary.items.find((item) => item.id === ream.id).group, 'printingPaper');
  assert.equal(summary.items.find((item) => item.id === printing.id).group, 'printingPaper');
  assert.equal(summary.updatedAt, timestamp(fixedNow));
  assert.equal(summary.asOf, timestamp(fixedNow));
  assert.deepEqual(stock.list(), before, 'a consulta PCA não altera a API nem os dados da Fábrica');
});

test('toners conservam cores, modelos e unidades; tinteiros e materiais esgotados ficam excluídos', () => {
  const fixtures = [
    ['Tonner Amarelo (modelo-Y-yellow)', 'yellow', 'un.', 8],
    ['Toner YELLOW modelo B', 'yellow', 'caixa', 2],
    ['TONNER MAGENTA', 'magenta', 'un.', 5],
    ['Tóner CIANO', 'cyan', 'un.', 3],
    ['Toner cyan modelo B', 'cyan', 'caixa', 4],
    ['Black Tonner for Brother', 'black', 'un.', 6],
    ['Tonner Preto modelo B', 'black', 'un.', 7],
    ['Toner modelo X', 'unknown', 'un.', 9],
  ];
  const expected = fixtures.map(([name, colour, unit, available]) => {
    const item = stock.save(null, input({ name, kind: 'tonner', unit, received: available + 1, issued: 1 }));
    return { id: item.id, name, colour, unit, available };
  });
  stock.save(null, input({ name: 'Tinteiro Toner Preto HP 410A', kind: 'tinteiro' }));
  stock.save(null, input({ name: 'Tonner Amarelo esgotado', kind: 'tonner', received: 10, issued: 10 }));
  const summary = stock.pcaSummary();
  assert.equal(summary.items.length, expected.length);
  for (const wanted of expected) {
    const item = summary.items.find((row) => row.id === wanted.id);
    assert.deepEqual({ id: item.id, name: item.name, colour: item.colour, unit: item.unit, available: item.available }, wanted);
    assert.equal(item.group, 'toners');
    assert.equal(item.lastSupplied, null);
    assert.equal(item.lastUsed, null);
  }
});

test('a cor actual explícita ganha e nomes genéricos conservam a última cor conhecida do mesmo toner', () => {
  let item = stock.save(null, input({ name: 'Tonner Amarelo original', kind: 'tonner' }));
  item = stock.save(item.id, change(item, { name: 'Tonner Magenta corrigido' }));
  assert.equal(stock.pcaSummary().items[0].colour, 'magenta');
  item = stock.save(item.id, change(item, { name: 'Consumível modelo Z' }));
  assert.equal(stock.pcaSummary().items[0].colour, 'magenta');
  item = move(item, 'entrada', 5, '22/11/2026');
  item = move(item, 'saida', 2, '23/11/2026');
  const shown = stock.pcaSummary().items[0];
  assert.equal(shown.name, 'Consumível modelo Z');
  assert.equal(shown.group, 'toners');
  assert.equal(shown.colour, 'magenta');
  assert.equal(shown.available, 53);
  assert.equal(shown.lastSupplied, '22/11/2026');
  assert.equal(shown.lastUsed, '23/11/2026');
});

test('papel de impressão renomeado conserva o grupo por ID sem confundir embalagem', () => {
  let item = stock.save(null, input({ name: 'Papel para impressão Seiko', kind: 'papel' }));
  item = stock.save(item.id, change(item, { name: 'Rolo modelo novo', unit: 'rolo', received: 80, issued: 15 }));
  const shown = stock.pcaSummary().items[0];
  assert.equal(shown.id, item.id);
  assert.equal(shown.name, 'Rolo modelo novo');
  assert.equal(shown.unit, 'rolo');
  assert.equal(shown.available, 65);
  assert.equal(shown.group, 'printingPaper');
  assert.equal(Object.hasOwn(shown, 'colour'), false);
  stock.save(null, packaging({ name: 'Caixa de Papel para empacotamento de impressão' }));
  assert.equal(stock.pcaSummary().items.find((row) => row.id !== item.id).group, 'packaging');
});

test('só uma saída explícita demonstra utilização; entradas e correcções não inventam uso', () => {
  let item = stock.save(null, input({ delivered: '01/11/2026', movementDate: '20/11/2026' }));
  assert.equal(stock.pcaSummary().items[0].lastSupplied, '01/11/2026');
  assert.equal(stock.pcaSummary().items[0].lastUsed, null, 'issued inicial positivo não prova a data de utilização');
  item = move(item, 'entrada', 10, '10/11/2026');
  assert.equal(stock.pcaSummary().items[0].lastUsed, null);
  item = move(item, 'saida', 5, '12/11/2026');
  item = move(item, 'entrada', 10, '20/11/2026');
  item = move(item, 'saida', 1, '05/11/2026');
  item = move(item, 'entrada', 1, '06/11/2026');
  let shown = stock.pcaSummary().items[0];
  assert.equal(shown.lastSupplied, '20/11/2026');
  assert.equal(shown.lastUsed, '12/11/2026', 'movimento retroactivo não muda a última data conhecida');
  item = stock.save(item.id, change(item, { issued: item.issued + 1, movementDate: '22/11/2026', delivered: '03/11/2026' }));
  shown = stock.pcaSummary().items[0];
  assert.equal(shown.lastSupplied, '03/11/2026', 'a entrega actual permite uma correcção explícita');
  assert.equal(shown.lastUsed, '12/11/2026', 'correcção de quantidade não se transforma numa saída');
  stock.save(item.id, change(item, { delivered: '' }));
  assert.equal(stock.pcaSummary().items[0].lastSupplied, '20/11/2026', 'entrega vazia usa a última entrada auditada');
});

test('stock antigo sem auditoria conserva datas desconhecidas e não usa movimento genérico', () => {
  const item = stock.save(null, input({ received: 100, issued: 20, movementDate: '20/11/2026' }));
  db.prepare("DELETE FROM audit_log WHERE category='stock' AND record_key=?").run(item.id);
  const shown = stock.pcaSummary().items[0];
  assert.equal(shown.available, 80);
  assert.equal(shown.lastSupplied, null);
  assert.equal(shown.lastUsed, null);
});

test('a mesma caixa continua no PCA após renomeação; mudar de categoria retira-a', () => {
  let item = stock.save(null, packaging());
  item = stock.save(item.id, change(item, { name: 'Embalagens modelo novo', received: 70, issued: 15 }));
  let shown = stock.pcaSummary().items[0];
  assert.equal(shown.id, item.id);
  assert.equal(shown.name, 'Embalagens modelo novo');
  assert.equal(shown.available, 55);
  item = stock.save(item.id, change(item, { kind: 'outro' }));
  assert.deepEqual(stock.pcaSummary().items, []);
  stock.save(item.id, change(item, { kind: 'papel' }));
  shown = stock.pcaSummary().items[0];
  assert.equal(shown.id, item.id);
  assert.equal(shown.name, 'Embalagens modelo novo');
});

test('esvaziar e eliminar material essencial deixam actualização sem inventar cartões', (context) => {
  let item = stock.save(null, input({ received: 10, issued: 0 }));
  at(context, '2026-11-23T11:00:00Z');
  item = move(item, 'saida', 10, '23/11/2026');
  assert.deepEqual(stock.pcaSummary().items, []);
  assert.equal(stock.pcaSummary().updatedAt, '23/11/2026 13:00:00.000');
  at(context, '2026-11-23T11:30:00Z');
  stock.remove(item.id, { revision: item.revision });
  assert.deepEqual(stock.pcaSummary().items, []);
  assert.equal(stock.pcaSummary().updatedAt, '23/11/2026 13:30:00.000');
  assert.equal(stock.pcaSummary().asOf, '23/11/2026 13:30:00.000');
});

test('reclassificar um essencial actualiza a remoção, mas correcções posteriores já não alteram a frescura', (context) => {
  let item = stock.save(null, packaging());
  item = stock.save(item.id, change(item, { name: 'Embalagens modelo novo' }));
  at(context, '2026-11-23T11:00:00Z');
  item = stock.save(item.id, change(item, { kind: 'outro' }));
  let summary = stock.pcaSummary();
  assert.deepEqual(summary.items, []);
  assert.equal(summary.updatedAt, '23/11/2026 13:00:00.000');
  at(context, '2026-11-23T12:00:00Z');
  stock.save(item.id, change(item, { name: 'Material já reclassificado', notes: 'Correcção sintética' }));
  summary = stock.pcaSummary();
  assert.deepEqual(summary.items, []);
  assert.equal(summary.updatedAt, '23/11/2026 13:00:00.000');
  assert.equal(summary.asOf, '23/11/2026 14:00:00.000');
});

test('sem essenciais, a resposta é vazia; materiais sem relação não alteram a actualização', () => {
  stock.save(null, input({ name: 'Balde', kind: 'outro' }));
  const summary = pca({ start: '01/01/2000', end: '02/01/2000' });
  assert.deepEqual(summary.stock, []);
  assert.equal(summary.stockUpdatedAt, null);
  assert.equal(summary.stockAsOf, timestamp(fixedNow));
});

test('auditoria antiga incompleta não interrompe o dashboard nem fabrica datas', () => {
  const item = stock.save(null, input());
  db.prepare('INSERT INTO audit_log(role,action,category,record_key,old_value,new_value,created_at) VALUES(?,?,?,?,?,?,?)')
    .run('fabrica', 'saida', 'stock', item.id, null, '{JSON antigo incompleto', timestamp());
  db.prepare('INSERT INTO audit_log(role,action,category,record_key,old_value,new_value,created_at) VALUES(?,?,?,?,?,?,?)')
    .run('fabrica', 'entrada', 'stock', item.id, null, JSON.stringify({ movement: { date: '31/02/2026' } }), timestamp());
  const shown = stock.pcaSummary().items[0];
  assert.equal(shown.lastSupplied, null);
  assert.equal(shown.lastUsed, null);
});

test('API da Fábrica actualiza o stock actual do PCA, mesmo com filtro histórico aplicado', async (context) => {
  const pcaCookie = await cookieFor('pca');
  const factoryCookie = await cookieFor('fabrica');
  const dashboardPath = '/api/dashboard?' + new URLSearchParams({ start: '01/01/2000', end: '31/01/2000' });
  assert.equal((await request('/api/stock', 'POST', input(), pcaCookie)).status, 403);
  let result = await request('/api/stock', 'POST', packaging({ received: 30, issued: 5 }), factoryCookie);
  assert.equal(result.status, 201);
  let item = result.data;
  let summary = (await request(dashboardPath, 'GET', undefined, pcaCookie)).data.pca;
  assert.equal(summary.mode, 'filtered');
  assert.equal(summary.stock[0].available, 25);
  assert.equal(summary.stockAsOf, '23/11/2026 12:30:00.000');
  at(context, '2026-11-23T11:00:00Z');
  result = await request('/api/stock/' + item.id + '/movements', 'POST', {
    type: 'entrada', quantity: 10, date: '22/11/2026', reference: 'Entrega sintética', revision: item.revision,
  }, factoryCookie);
  assert.equal(result.status, 200); item = result.data;
  result = await request('/api/stock/' + item.id + '/movements', 'POST', {
    type: 'saida', quantity: 3, date: '23/11/2026', reference: 'Utilização sintética', revision: item.revision,
  }, factoryCookie);
  assert.equal(result.status, 200); item = result.data;
  result = await request('/api/stock/' + item.id, 'PUT', change(item, { name: 'Embalagens novas', received: 50, issued: 8 }), factoryCookie);
  assert.equal(result.status, 200); item = result.data;
  summary = (await request(dashboardPath, 'GET', undefined, pcaCookie)).data.pca;
  assert.deepEqual(summary.stock, [{
    id: item.id, name: 'Embalagens novas', kind: 'papel', unit: 'caixa', available: 42, group: 'packaging',
    lastSupplied: '22/11/2026', lastUsed: '23/11/2026', updatedAt: '23/11/2026 13:00:00.000',
  }]);
  assert.equal(summary.stockUpdatedAt, '23/11/2026 13:00:00.000');
  const factory = (await request(dashboardPath, 'GET', undefined, factoryCookie)).data;
  assert.equal(Object.hasOwn(factory, 'pca'), false);
  const stockBefore = (await request('/api/stock', 'GET', undefined, factoryCookie)).data;
  await request(dashboardPath, 'GET', undefined, pcaCookie);
  assert.deepEqual((await request('/api/stock', 'GET', undefined, factoryCookie)).data, stockBefore);
  assert.equal(Object.hasOwn(stockBefore[0], 'lastUsed'), false, 'a forma da API de stocks mantém-se');
  at(context, '2026-11-23T11:30:00Z');
  assert.equal((await request('/api/stock/' + item.id, 'DELETE', { revision: item.revision }, factoryCookie)).status, 200);
  summary = (await request(dashboardPath, 'GET', undefined, pcaCookie)).data.pca;
  assert.deepEqual(summary.stock, []);
  assert.equal(summary.stockUpdatedAt, '23/11/2026 13:30:00.000');
});

test('API PCA recebe os quatro grupos actuais com unidades e datas reais; Fábrica conserva o contrato', async () => {
  const pcaCookie = await cookieFor('pca');
  const factoryCookie = await cookieFor('fabrica');
  const inputs = [
    input({ name: 'Cartões lote A', received: 100, issued: 10 }),
    input({ name: 'Tonner Amarelo modelo API', kind: 'tonner', unit: 'cartucho', received: 20, issued: 5, delivered: '20/11/2026' }),
    packaging({ received: 40, issued: 4 }),
    input({ name: 'Papel PRINT Seiko', kind: 'papel', unit: 'rolo', received: 12, issued: 2 }),
    input({ name: 'Tonner Preto esgotado API', kind: 'tonner', received: 5, issued: 5 }),
    input({ name: 'Tinteiro Preto API', kind: 'tinteiro' }),
    input({ name: 'Balde API', kind: 'outro' }),
  ];
  const saved = [];
  for (const values of inputs) {
    const result = await request('/api/stock', 'POST', values, factoryCookie);
    assert.equal(result.status, 201);
    saved.push(result.data);
  }
  const dashboardPath = '/api/dashboard?' + new URLSearchParams({ start: '01/01/2000', end: '31/01/2000' });
  let summary = (await request(dashboardPath, 'GET', undefined, pcaCookie)).data.pca;
  assert.deepEqual(summary.stock.map((item) => item.group), ['blank', 'toners', 'packaging', 'printingPaper']);
  assert.deepEqual(summary.stock.map((item) => item.available), [90, 15, 36, 10]);
  assert.deepEqual(summary.stock.map((item) => item.unit), ['un.', 'cartucho', 'caixa', 'rolo']);
  const toner = summary.stock.find((item) => item.group === 'toners');
  assert.equal(toner.colour, 'yellow');
  assert.equal(toner.lastSupplied, '20/11/2026');
  assert.equal(toner.lastUsed, null);
  const movement = await request('/api/stock/' + toner.id + '/movements', 'POST', {
    type: 'saida', quantity: 2, date: '23/11/2026', reference: 'Uso API sintético', revision: saved[1].revision,
  }, factoryCookie);
  assert.equal(movement.status, 200);
  summary = (await request(dashboardPath, 'GET', undefined, pcaCookie)).data.pca;
  assert.equal(summary.stock.find((item) => item.id === toner.id).available, 13);
  assert.equal(summary.stock.find((item) => item.id === toner.id).lastUsed, '23/11/2026');
  const factory = (await request(dashboardPath, 'GET', undefined, factoryCookie)).data;
  assert.equal(Object.hasOwn(factory, 'pca'), false);
  const inventory = (await request('/api/stock', 'GET', undefined, factoryCookie)).data;
  assert.equal(inventory.length, inputs.length);
  assert.ok(inventory.every((item) => !Object.hasOwn(item, 'group') && !Object.hasOwn(item, 'colour')));
});

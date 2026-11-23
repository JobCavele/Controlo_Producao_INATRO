'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'contacarta-pca-'));
process.env.CONTACARTA_DB = path.join(directory, 'test.sqlite3');
const server = require('../backend/server');
const { db } = require('../backend/shared/database');
const { dashboard } = require('../backend/modules/dashboard');
const auth = require('../backend/modules/auth');
const fixedNow = Date.parse('2026-11-23T10:30:00Z');
let base;

test.before(async () => {
  auth.setPassword('pca', 'teste-consulta');
  auth.setPassword('fabrica', 'teste-fabrica');
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = 'http://127.0.0.1:' + server.address().port;
});
test.beforeEach((context) => {
  context.mock.method(Date, 'now', () => fixedNow);
  db.exec('DELETE FROM dispatch_entries; DELETE FROM quality_entries; DELETE FROM production_entries; DELETE FROM pending_snapshots; DELETE FROM audit_log;');
});
test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  db.close();
  fs.rmSync(directory, { recursive: true, force: true });
});

function production(date, produced, qcRejected, options = {}) {
  const { machine = 1, delegation = 'MAT', rejected = 0, updatedAt = date + ' 10:00:00.000' } = options;
  db.prepare('INSERT INTO production_entries(date,delegation_code,machine,produced,rejected,qc_rejected,updated_at) VALUES(?,?,?,?,?,?,?)')
    .run(date, delegation, machine, produced, rejected, qcRejected, updatedAt);
}
function quality(date, approved, rejected, options = {}) {
  const { machine = 0, delegation = 'MAT', updatedAt = date + ' 11:00:00.000' } = options;
  db.prepare('INSERT INTO quality_entries(date,delegation_code,machine,approved,rejected,updated_at) VALUES(?,?,?,?,?,?)')
    .run(date, delegation, machine, approved, rejected, updatedAt);
}
function dispatch(date, quantity, options = {}) {
  const { delegation = 'MAT', updatedAt = date + ' 12:00:00.000' } = options;
  db.prepare('INSERT INTO dispatch_entries(date,delegation_code,quantity,updated_at) VALUES(?,?,?,?)')
    .run(date, delegation, quantity, updatedAt);
}
const view = (params = {}) => dashboard(new URLSearchParams(params), { role: 'pca' });
const metricValues = (summary) => ['produced', 'rejected', 'approved', 'qcRejected'].map((key) => summary[key].value);
function seedYear() {
  production('31/12/2025', 100, 20, { rejected: 90 });
  production('10/01/2026', 200, 30, { rejected: 60 });
  production('05/10/2026', 50, 5, { machine: 2, rejected: 20 });
  production('01/11/2026', 40, 4, { rejected: 30, updatedAt: '02/11/2026 10:00:00.000' });
  production('20/11/2026', 60, 6, { machine: 2, rejected: 50, updatedAt: '21/11/2026 10:00:00.000' });
  production('24/11/2026', 1000, 100, { updatedAt: '24/11/2026 10:00:00.000' });
  production('01/01/2027', 2000, 200);
  dispatch('31/12/2025', 20);
  dispatch('15/11/2026', 30, { updatedAt: '22/11/2026 12:00:00.000' });
}
async function cookieFor(role) {
  const response = await fetch(base + '/api/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ role, password: role === 'pca' ? 'teste-consulta' : 'teste-fabrica' }),
  });
  assert.equal(response.status, 200);
  await response.json();
  return response.headers.get('set-cookie').split(';')[0];
}

test('API entrega o resumo PCA apenas ao perfil PCA e preserva a resposta da Fábrica', async () => {
  production('20/11/2026', 50, 5, { rejected: 10 });
  assert.equal((await fetch(base + '/api/dashboard')).status, 401);
  const query = new URLSearchParams({ start: '01/11/2026', end: '30/11/2026', view: 'overview', role: 'pca' });
  const responses = {};
  for (const role of ['pca', 'fabrica']) {
    const response = await fetch(base + '/api/dashboard?' + query, { headers: { Cookie: await cookieFor(role) } });
    assert.equal(response.status, 200);
    responses[role] = await response.json();
  }
  assert.equal(responses.pca.pca.mode, 'overview');
  assert.equal(responses.pca.pca.produced.value, 50);
  assert.equal(Object.hasOwn(responses.fabrica, 'pca'), false);
  const { pca, ...unchanged } = responses.pca;
  assert.deepEqual(unchanged, responses.fabrica);
  assert.deepEqual(responses.fabrica, dashboard(query));
  const response = await fetch(base + '/api/dashboard?' + new URLSearchParams({ start: '20/11/2026', end: '20/11/2026' }),
    { headers: { Cookie: await cookieFor('pca') } });
  assert.equal((await response.json()).pca.mode, 'filtered');
});

test('visão inicial separa ano e mês actuais, QC definitivo e saldo acumulado', () => {
  seedYear();
  const result = view();
  assert.equal(result.pca.mode, 'overview');
  assert.deepEqual(metricValues(result.pca), [350, 45, 90, 10]);
  assert.deepEqual(result.pca.produced, {
    value: 350, start: '01/01/2026', end: '23/11/2026', updatedAt: '21/11/2026 10:00:00.000',
  });
  assert.deepEqual(result.pca.approved, {
    value: 90, start: '01/11/2026', end: '23/11/2026', updatedAt: '21/11/2026 10:00:00.000',
  });
  assert.deepEqual(result.pca.ready, { value: 335, asOf: '23/11/2026', updatedAt: '22/11/2026 12:00:00.000' });
  assert.equal(result.totals.machineRejected, 80, 'o indicador da máquina continua separado do QC');
  assert.equal(result.totals.produced, 100, 'o painel existente conserva o seu intervalo habitual');
});

test('view=overview usa hoje no resumo PCA sem mudar o intervalo dos restantes dados', () => {
  seedYear();
  const result = view({ start: '01/01/2025', end: '31/12/2025', view: 'overview' });
  assert.deepEqual(metricValues(result.pca), [350, 45, 90, 10]);
  assert.equal(result.pca.ready.asOf, '23/11/2026');
  assert.equal(result.start, '01/01/2025');
  assert.equal(result.end, '31/12/2025');
  assert.equal(result.totals.produced, 100);
});

test('filtros de mês, ano e intervalo aplicam-se aos quatro indicadores; o saldo inclui o passado', () => {
  seedYear();
  const cases = [
    ['01/11/2026', '30/11/2026', [1100, 110, 990, 110], 1235],
    ['01/01/2026', '31/12/2026', [1350, 145, 1205, 145], 1235],
    ['01/10/2026', '01/11/2026', [90, 9, 81, 9], 311],
  ];
  for (const [start, end, expected, ready] of cases) {
    const summary = view({ start, end }).pca;
    assert.equal(summary.mode, 'filtered');
    assert.deepEqual(metricValues(summary), expected);
    for (const key of ['produced', 'rejected', 'approved', 'qcRejected']) {
      assert.equal(summary[key].start, start);
      assert.equal(summary[key].end, end);
    }
    assert.equal(summary.ready.value, ready);
    assert.equal(summary.ready.asOf, end);
  }
});

test('QC antigo é deduplicado como no painel e produção sem QC não fica pronta', () => {
  production('01/11/2026', 50, 5, { rejected: 40 });
  production('01/11/2026', 30, 3, { machine: 2, delegation: 'BEI', rejected: 25 });
  production('02/11/2026', 100, null);
  quality('01/11/2026', 999, 999, { machine: 0 });
  quality('01/11/2026', 999, 999, { machine: 1 });
  quality('01/11/2026', 20, 2, { machine: 2 });
  quality('01/11/2026', 999, 999, { machine: 0, delegation: 'BEI' });
  quality('01/11/2026', 999, 999, { machine: 2, delegation: 'BEI' });
  quality('03/11/2026', 10, 1, { machine: 0 });
  const result = view({ start: '01/11/2026', end: '23/11/2026' });
  assert.deepEqual(metricValues(result.pca), [180, 11, 102, 11]);
  assert.equal(result.pca.ready.value, 102);
  assert.equal(result.totals.qcApproved, result.pca.approved.value);
  assert.equal(result.totals.qcRejected, result.pca.rejected.value);
});

test('datas de actualização pertencem ao período e tipo de dados de cada cartão', () => {
  production('01/10/2026', 100, 10, { updatedAt: '23/11/2026 09:00:00.000' });
  production('01/11/2026', 50, 5, { updatedAt: '20/11/2026 09:00:00.000' });
  production('02/11/2026', 20, null, { updatedAt: '23/11/2026 10:00:00.000' });
  dispatch('05/11/2026', 10, { updatedAt: '22/11/2026 10:00:00.000' });
  const summary = view().pca;
  assert.equal(summary.produced.updatedAt, '23/11/2026 10:00:00.000');
  assert.equal(summary.rejected.updatedAt, '23/11/2026 09:00:00.000');
  assert.equal(summary.approved.updatedAt, '20/11/2026 09:00:00.000');
  assert.equal(summary.qcRejected.updatedAt, summary.approved.updatedAt);
  assert.equal(summary.ready.updatedAt, '23/11/2026 09:00:00.000');
  assert.equal(summary.ready.value, 125);
});

test('ausência de registos mostra zero com datas explícitas e sem actualização inventada', () => {
  const summary = view().pca;
  assert.deepEqual(metricValues(summary), [0, 0, 0, 0]);
  for (const key of ['produced', 'rejected', 'approved', 'qcRejected', 'ready']) assert.equal(summary[key].updatedAt, null);
  assert.deepEqual(summary.ready, { value: 0, asOf: '23/11/2026', updatedAt: null });
});

test('défice histórico permanece visível como saldo negativo', () => {
  production('31/12/2025', 10, 2);
  dispatch('01/01/2026', 12);
  const summary = view().pca;
  assert.equal(summary.ready.value, -4);
  assert.deepEqual(metricValues(summary), [0, 0, 0, 0]);
});

test('o ano e mês mudam à meia-noite de Maputo, preservando o saldo do ano anterior', (context) => {
  production('31/12/2026', 50, 5);
  production('01/01/2027', 20, 2, { machine: 2 });
  dispatch('31/12/2026', 10);
  context.mock.method(Date, 'now', () => Date.parse('2026-12-31T21:59:59.999Z'));
  let summary = view().pca;
  assert.deepEqual(metricValues(summary), [50, 5, 45, 5]);
  assert.equal(summary.produced.start, '01/01/2026');
  assert.equal(summary.approved.start, '01/12/2026');
  assert.equal(summary.ready.asOf, '31/12/2026');
  assert.equal(summary.ready.value, 35);
  context.mock.method(Date, 'now', () => Date.parse('2026-12-31T22:00:00.000Z'));
  summary = view().pca;
  assert.deepEqual(metricValues(summary), [20, 2, 18, 2]);
  assert.equal(summary.produced.start, '01/01/2027');
  assert.equal(summary.approved.start, '01/01/2027');
  assert.equal(summary.ready.asOf, '01/01/2027');
  assert.equal(summary.ready.value, 53);
});

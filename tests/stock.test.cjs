'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stock-test-'));
process.env.CONTACARTA_DB = path.join(dir, 'base.sqlite3');
// Simula uma base anterior: a inicialização não pode modificar os dados existentes.
const old = new DatabaseSync(process.env.CONTACARTA_DB);
old.exec(`CREATE TABLE delegations(code TEXT PRIMARY KEY,name TEXT NOT NULL UNIQUE,province TEXT NOT NULL,lat REAL,lng REAL);
  INSERT INTO delegations VALUES('OLD','Anterior','Anterior',NULL,NULL);
  CREATE TABLE production_entries(date TEXT NOT NULL,delegation_code TEXT NOT NULL,machine INTEGER NOT NULL,produced INTEGER NOT NULL,rejected INTEGER NOT NULL,qc_rejected INTEGER,revision INTEGER NOT NULL DEFAULT 1,updated_at TEXT NOT NULL,PRIMARY KEY(date,delegation_code,machine));
  INSERT INTO production_entries VALUES('01/11/2026','OLD',1,20,2,3,5,'01/11/2026 10:00:00.000');
  PRAGMA user_version=1;`);
old.close();
const server = require('../backend/server');
const { db } = require('../backend/shared/database');
const auth = require('../backend/modules/auth');
const { CATALOGUE } = require('../app/components/stock-catalogue');
let base; const cookies = {};
test.before(async () => {
  for (const role of ['pca', 'fabrica']) { auth.setPassword(role, 'abcdef'); cookies[role] = 'cc_session=' + auth.login(role, 'abcdef', role).token; }
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = 'http://127.0.0.1:' + server.address().port;
});
test.after(async () => { await new Promise((resolve) => server.close(resolve)); db.close(); fs.rmSync(dir, { recursive: true, force: true }); });
async function request(url, method = 'GET', data, role) {
  const res = await fetch(base + url, { method, headers: { ...(role ? { Cookie: cookies[role] } : {}), ...(data !== undefined ? { 'Content-Type': 'application/json' } : {}) }, body: data === undefined ? undefined : JSON.stringify(data) });
  return { status: res.status, data: await res.json() };
}
const item = { name: 'Cartão em Branco', kind: 'cartao', unit: 'un.', contracted: 100, received: 40, issued: 10, minimum: 30, delivered: '', movementDate: '', notes: '', revision: null };
test('catálogo, migração aditiva e autenticação', async () => {
  assert.equal(CATALOGUE.length, 25);
  assert.equal(db.prepare("SELECT name FROM delegations WHERE code='OLD'").get().name, 'Anterior');
  const production = db.prepare("SELECT produced,rejected,qc_rejected,revision,updated_at FROM production_entries WHERE delegation_code='OLD'").get();
  assert.deepEqual([production.produced, production.rejected, production.qc_rejected, production.revision, production.updated_at], [20, 2, 3, 5, '01/11/2026 10:00:00.000']);
  assert.equal((await request('/api/stock')).status, 401);
  assert.deepEqual((await request('/api/stock', 'GET', undefined, 'pca')).data, []);
  assert.equal((await request('/api/stock', 'POST', item, 'pca')).status, 403);
});
test('criação, regras de saldo, duplicados, permissões, concorrência, movimento e auditoria', async () => {
  let res = await request('/api/stock', 'POST', item, 'fabrica');
  assert.equal(res.status, 201); let row = res.data; const id = row.id, url = '/api/stock/' + id;
  assert.deepEqual([row.balance, row.pending, row.low, row.revision], [30, 60, true, 1]);
  assert.equal((await request('/api/stock', 'POST', { ...item, name: 'cartao EM branco' }, 'fabrica')).status, 409);
  assert.equal((await request('/api/stock', 'POST', { ...item, name: 'outro', issued: 41 }, 'fabrica')).status, 422);
  assert.equal((await request('/api/stock', 'POST', { ...item, name: 'outro', delivered: '31/02/2026' }, 'fabrica')).status, 422);
  for (const [method, endpoint, body] of [['PUT', url, { ...item, revision: 1 }], ['DELETE', url, { revision: 1 }], ['POST', url + '/movements', { type: 'entrada', quantity: 2, date: '01/12/2026', reference: 'A', revision: 1 }]])
    assert.equal((await request(endpoint, method, body, 'pca')).status, 403);
  const move = (type, quantity, revision, date = '01/12/2026') => ({ type, quantity, revision, date, reference: 'Guia 1' });
  assert.equal((await request(url + '/movements', 'POST', move('saida', 31, 1), 'fabrica')).status, 422);
  assert.equal((await request(url + '/movements', 'POST', move('entrada', 0, 1), 'fabrica')).status, 422);
  res = await request(url + '/movements', 'POST', move('entrada', 20, 1), 'fabrica');
  assert.equal(res.status, 200); row = res.data;
  assert.deepEqual([row.received, row.balance, row.pending, row.low, row.revision, row.delivered], [60, 50, 40, false, 2, '01/12/2026']);
  assert.equal((await request(url + '/movements', 'POST', move('saida', 1, 1), 'fabrica')).status, 409);
  res = await request(url + '/movements', 'POST', move('saida', 20, 2, '30/11/2026'), 'fabrica');
  assert.deepEqual([res.data.balance, res.data.movementDate, res.data.revision], [30, '01/12/2026', 3]);
  const history = await request(url + '/movements', 'GET', undefined, 'pca');
  assert.equal(history.status, 200); assert.deepEqual(history.data.map(x => [x.type, x.quantity, x.reference]), [['saida', 20, 'Guia 1'], ['entrada', 20, 'Guia 1']]);
  assert.equal((await request(url, 'PUT', { ...item, revision: 2 }, 'fabrica')).status, 409);
  res = await request(url, 'PUT', { ...item, received: 60, issued: 30, minimum: 20, revision: 3 }, 'fabrica');
  assert.equal(res.data.revision, 4); assert.equal(res.data.low, false);
  assert.equal((await request(url, 'DELETE', { revision: 3 }, 'fabrica')).status, 409);
  const independent = new DatabaseSync(process.env.CONTACARTA_DB);
  assert.equal(independent.prepare('SELECT received FROM stock_items WHERE id=?').get(id).received, 60); independent.close();
  assert.equal((await request(url, 'DELETE', { revision: 4 }, 'fabrica')).status, 200);
  assert.deepEqual((await request('/api/stock', 'GET', undefined, 'pca')).data, []);
  assert.deepEqual(db.prepare("SELECT action FROM audit_log WHERE category='stock' AND record_key=? ORDER BY id").all(id).map(x => x.action), ['insert', 'entrada', 'saida', 'update', 'delete']);
});

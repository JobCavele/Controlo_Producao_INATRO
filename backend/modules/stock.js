'use strict';

const crypto = require('node:crypto');
const { db } = require('../shared/database');
const { timestamp, orderKey, validDay } = require('../shared/dates');
const { count, day, failure } = require('../shared/http');
const { STOCK_KINDS } = require('../../app/components/stock-catalogue');

// O mesmo critério do catálogo da redesign impede duplicados por acentos/pontuação.
const nameKey = (name) => name.normalize('NFD').replace(/[^a-zA-Z0-9]+/g, '').toLowerCase();
function text(value, label, max, required = false) {
  if (typeof value !== 'string') failure(422, `${label} inválido.`);
  const result = value.trim();
  if ((required && !result) || result.length > max) failure(422, `${label} deve ter ${required ? 'entre 1 e ' : 'até '}${max} caracteres.`);
  return result;
}
function date(value) { return value === '' ? '' : day(value); }
function shape(row) {
  return { id: row.id, name: row.name, kind: row.kind, unit: row.unit, contracted: row.contracted,
    received: row.received, issued: row.issued, minimum: row.minimum, delivered: row.delivered,
    movementDate: row.movement_date, notes: row.notes, revision: row.revision, updatedAt: row.updated_at,
    balance: row.received - row.issued, pending: Math.max(0, row.contracted - row.received),
    low: row.minimum > 0 && row.received - row.issued <= row.minimum };
}
function list() { return db.prepare('SELECT * FROM stock_items ORDER BY name COLLATE NOCASE').all().map(shape); }
const packagingName = (name) => {
  if (typeof name !== 'string') return false;
  const key = nameKey(name);
  return key.includes('caix') && (key.includes('empacot') || key.includes('embalag'));
};
const printingName = (name) => typeof name === 'string' && /impress|print|a4|resma/.test(nameKey(name));
function tonerColour(name) {
  if (typeof name !== 'string') return 'unknown';
  const key = nameKey(name);
  const colours = [
    ['yellow', /amarel[oa]|yellow/], ['magenta', /magenta/],
    ['cyan', /ciano|cyan/], ['black', /pret[oa]|black/],
  ].filter(([, pattern]) => pattern.test(key)).map(([colour]) => colour);
  return colours.length === 1 ? colours[0] : 'unknown';
}
function auditValue(value) {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch { return null; }
}
function stockGroup(item, history) {
  if (item.kind === 'cartao') return 'blank';
  if (item.kind === 'tonner') return 'toners';
  if (item.kind !== 'papel') return null;
  const knownName = (matches) => matches(item.name) || history.some((event) => [event.old, event.next]
    .some((identity) => identity?.kind === 'papel' && matches(identity.name)));
  if (knownName(packagingName)) return 'packaging';
  if (knownName(printingName)) return 'printingPaper';
  return null;
}
function essential(item, history) { return stockGroup(item, history) !== null; }
function knownColour(item, history) {
  const current = tonerColour(item.name);
  if (current !== 'unknown') return current;
  for (let index = history.length - 1; index >= 0; index--) {
    for (const identity of [history[index].next, history[index].old]) {
      if (identity?.kind !== 'tonner') continue;
      const colour = tonerColour(identity.name);
      if (colour !== 'unknown') return colour;
    }
  }
  return 'unknown';
}
function pcaSummary() {
  const histories = new Map();
  const events = db.prepare("SELECT action,record_key,old_value,new_value,created_at FROM audit_log WHERE category='stock' ORDER BY id").all()
    .map((row) => ({ action: row.action, id: row.record_key, old: auditValue(row.old_value), next: auditValue(row.new_value), updatedAt: row.created_at }));
  for (const event of events) {
    if (!histories.has(event.id)) histories.set(event.id, []);
    histories.get(event.id).push(event);
  }
  const later = (a, b) => !b ? a : !a || orderKey(b) > orderKey(a) ? b : a;
  let updatedAt = null;
  const items = [];
  for (const item of db.prepare('SELECT * FROM stock_items ORDER BY name COLLATE NOCASE').all()) {
    const history = histories.get(item.id) || [];
    const group = stockGroup(item, history);
    if (!group) continue;
    // O esvaziamento do material também actualiza a informação do painel.
    updatedAt = later(updatedAt, item.updated_at);
    const available = item.received - item.issued;
    if (available <= 0) continue;
    let lastEntry = null, lastUsed = null;
    for (const event of history) {
      const movement = event.next?.movement;
      if (!movement || !validDay(movement.date)) continue;
      if (event.action === 'entrada') lastEntry = later(lastEntry, movement.date);
      if (event.action === 'saida') lastUsed = later(lastUsed, movement.date);
    }
    items.push({ id: item.id, name: item.name, kind: item.kind, unit: item.unit, available, group,
      ...(group === 'toners' ? { colour: knownColour(item, history) } : {}),
      lastSupplied: validDay(item.delivered) ? item.delivered : lastEntry,
      // movement_date também pode ser uma entrada ou correcção; só uma saída
      // explícita demonstra uma utilização, mesmo que issued já seja positivo.
      lastUsed, updatedAt: item.updated_at });
  }
  for (const event of events) {
    const history = histories.get(event.id) || [];
    const removed = event.action === 'delete' || (event.action === 'update' && event.next && !essential(event.next, history));
    if (removed && event.old && essential(event.old, history)) {
      updatedAt = later(updatedAt, event.updatedAt);
    }
  }
  const groups = ['blank', 'toners', 'packaging', 'printingPaper'];
  items.sort((a, b) => groups.indexOf(a.group) - groups.indexOf(b.group) || a.name.localeCompare(b.name, 'pt'));
  return { items, updatedAt, asOf: timestamp() };
}
function audit(action, id, old, next) {
  db.prepare('INSERT INTO audit_log(role,action,category,record_key,old_value,new_value,created_at) VALUES(?,?,?,?,?,?,?)')
    .run('fabrica', action, 'stock', id, old ? JSON.stringify(old) : null, next ? JSON.stringify(next) : null, timestamp());
}
function transaction(fn) {
  db.exec('BEGIN IMMEDIATE');
  try { const value = fn(); db.exec('COMMIT'); return value; }
  catch (error) { db.exec('ROLLBACK'); throw error; }
}
function current(id, revision) {
  if (!Number.isSafeInteger(revision) || revision < 1) failure(422, 'Revisão inválida.');
  const row = db.prepare('SELECT * FROM stock_items WHERE id=?').get(id);
  if (!row || row.revision !== revision) failure(409, 'O material foi alterado ou eliminado. Actualiza a lista antes de continuar.');
  return row;
}
function values(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) failure(422, 'Dados do material inválidos.');
  const name = text(input.name, 'Nome', 120, true), key = nameKey(name);
  if (!key) failure(422, 'O nome deve conter letras ou números.');
  if (!STOCK_KINDS.includes(input.kind)) failure(422, 'Tipo de material inválido.');
  const result = { name, key, kind: input.kind, unit: text(input.unit, 'Unidade', 20, true),
    contracted: count(input.contracted, 'Contratado'), received: count(input.received, 'Recebido'),
    issued: count(input.issued, 'Saído'), minimum: count(input.minimum, 'Mínimo'),
    delivered: date(input.delivered), movementDate: date(input.movementDate), notes: text(input.notes, 'Notas', 300) };
  if (result.issued > result.received) failure(422, 'A quantidade saída não pode exceder a recebida.');
  return result;
}
function save(id, input) {
  const v = values(input);
  return transaction(() => {
    const old = id ? current(id, input.revision) : null;
    if (!id && input.revision !== null) failure(422, 'Indica revisão null para novo material.');
    const duplicate = db.prepare('SELECT id FROM stock_items WHERE name_key=?').get(v.key);
    if (duplicate && duplicate.id !== id) failure(409, 'Já existe material com este nome.');
    const key = id || crypto.randomUUID(), now = timestamp();
    if (old) db.prepare(`UPDATE stock_items SET name=?,name_key=?,kind=?,unit=?,contracted=?,received=?,issued=?,minimum=?,delivered=?,movement_date=?,notes=?,revision=revision+1,updated_at=? WHERE id=?`)
      .run(v.name,v.key,v.kind,v.unit,v.contracted,v.received,v.issued,v.minimum,v.delivered,v.movementDate,v.notes,now,key);
    else db.prepare(`INSERT INTO stock_items(id,name,name_key,kind,unit,contracted,received,issued,minimum,delivered,movement_date,notes,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(key,v.name,v.key,v.kind,v.unit,v.contracted,v.received,v.issued,v.minimum,v.delivered,v.movementDate,v.notes,now);
    const next = db.prepare('SELECT * FROM stock_items WHERE id=?').get(key);
    audit(old ? 'update' : 'insert', key, old, next);
    return shape(next);
  });
}
function move(id, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) failure(422, 'Movimento inválido.');
  if (!['entrada', 'saida'].includes(input.type)) failure(422, 'Tipo de movimento inválido.');
  const quantity = count(input.quantity, 'Quantidade');
  if (!quantity) failure(422, 'A quantidade deve ser superior a zero.');
  const dateValue = day(input.date);
  const reference = text(input.reference, 'Referência', 120, true);
  return transaction(() => {
    const old = current(id, input.revision);
    if (input.type === 'saida' && quantity > old.received - old.issued) failure(422, 'Stock insuficiente para esta saída.');
    const received = old.received + (input.type === 'entrada' ? quantity : 0);
    const issued = old.issued + (input.type === 'saida' ? quantity : 0);
    count(received, 'Recebido'); count(issued, 'Saído');
    const later = (a,b) => !a || orderKey(b) > orderKey(a) ? b : a;
    db.prepare('UPDATE stock_items SET received=?,issued=?,delivered=?,movement_date=?,revision=revision+1,updated_at=? WHERE id=?')
      .run(received, issued, input.type === 'entrada' ? later(old.delivered,dateValue) : old.delivered, later(old.movement_date,dateValue), timestamp(), id);
    const next = db.prepare('SELECT * FROM stock_items WHERE id=?').get(id);
    audit(input.type, id, old, { ...next, movement: { type: input.type, quantity, date: dateValue, reference } });
    return shape(next);
  });
}
function history(id) {
  if (!db.prepare('SELECT 1 FROM stock_items WHERE id=?').get(id)) failure(404, 'Material inexistente.');
  return db.prepare("SELECT action,new_value,created_at FROM audit_log WHERE category='stock' AND record_key=? AND action IN ('entrada','saida') ORDER BY id DESC").all(id)
    .map((row) => ({ ...JSON.parse(row.new_value).movement, createdAt: row.created_at }));
}
function remove(id, input) {
  if (!input || typeof input !== 'object') failure(422, 'Dados inválidos.');
  return transaction(() => {
    const old = current(id, input.revision);
    db.prepare('DELETE FROM stock_items WHERE id=?').run(id);
    audit('delete', id, old, null);
    return { ok: true };
  });
}
module.exports = { list, save, move, remove, history, pcaSummary };

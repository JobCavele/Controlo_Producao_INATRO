'use strict';

const { db } = require('../shared/database');
const { period } = require('../shared/http');
const { orderKey, timestamp, sqlOrder, today, firstOfMonth } = require('../shared/dates');
const stock = require('./stock');

const newer = (a, b) => !a || orderKey(b) > orderKey(a) ? b : a;
const sum = (rows, field) => rows.reduce((total, row) => total + (row[field] || 0), 0);
const createdAfter = (row, baseline) => {
  if (row.creation_id !== null && baseline.creation_id !== null) return row.creation_id > baseline.creation_id;
  return orderKey(row.creation_at) > orderKey(baseline.creation_at);
};

function separateQuality(production, quality) {
  const unified = production.filter((row) => row.qc_rejected !== null);
  const unifiedDays = new Set(unified.map((row) => `${row.date}|${row.delegation_code}`));
  const unifiedMachines = new Set(unified.map((row) => `${row.date}|${row.delegation_code}|${row.machine}`));
  return quality.filter((row) => row.machine === 0
    ? !unifiedDays.has(`${row.date}|${row.delegation_code}`)
    : !unifiedMachines.has(`${row.date}|${row.delegation_code}|${row.machine}`));
}

function pcaSummary(params, start, end) {
  const overview = params.get('view') === 'overview' || (!params.has('start') && !params.has('end'));
  const asOf = overview ? today() : end;
  const annualStart = overview ? '01/01/' + asOf.slice(6) : start;
  const monthlyStart = overview ? firstOfMonth(asOf) : start;
  const bound = orderKey(asOf);
  // O saldo de envio inclui anos anteriores; os quatro indicadores de fluxo
  // usam apenas o seu intervalo. QC antigo segue a mesma deduplicação do painel.
  const production = db.prepare(`SELECT * FROM production_entries WHERE ${sqlOrder('date')} <= ?`).all(bound);
  const quality = separateQuality(production,
    db.prepare(`SELECT * FROM quality_entries WHERE ${sqlOrder('date')} <= ?`).all(bound));
  const dispatch = db.prepare(`SELECT * FROM dispatch_entries WHERE ${sqlOrder('date')} <= ?`).all(bound);
  const assessed = [
    ...production.filter((row) => row.qc_rejected !== null).map((row) => ({
      date: row.date, approved: row.produced - row.qc_rejected,
      rejected: row.qc_rejected, updated_at: row.updated_at,
    })),
    ...quality,
  ];
  const latest = (rows) => rows.reduce((value, row) => newer(value, row.updated_at), null);
  function metric(rows, field, from) {
    const selected = rows.filter((row) => orderKey(row.date) >= orderKey(from));
    return { value: sum(selected, field), start: from, end: asOf, updatedAt: latest(selected) };
  }
  const warehouse = stock.pcaSummary();
  return {
    mode: overview ? 'overview' : 'filtered',
    produced: metric(production, 'produced', annualStart),
    rejected: metric(assessed, 'rejected', annualStart),
    approved: metric(assessed, 'approved', monthlyStart),
    qcRejected: metric(assessed, 'rejected', monthlyStart),
    // Um eventual défice histórico é apresentado, sem o esconder com zero.
    ready: {
      value: sum(assessed, 'approved') - sum(dispatch, 'quantity'),
      asOf, updatedAt: latest([...assessed, ...dispatch]),
    },
    stock: warehouse.items, stockUpdatedAt: warehouse.updatedAt, stockAsOf: warehouse.asOf,
  };
}

function dashboard(params, { role } = {}) {
  const { start, end } = period(params);
  const delegations = db.prepare('SELECT code,name,province,lat,lng FROM delegations ORDER BY name').all();
  const byCode = new Map(delegations.map((place) => [place.code, {
    ...place, produced: 0, machineRejected: 0, qcApproved: 0,
    qcRejected: 0, dispatched: 0, pending: null, pendingDate: null, pendingUpdatedAt: null,
  }]));
  const bounds = [orderKey(start), orderKey(end)];
  const within = `${sqlOrder('date')} BETWEEN ? AND ?`;
  const production = db.prepare(`SELECT * FROM production_entries WHERE ${within}`).all(...bounds);
  const quality = separateQuality(production, db.prepare(`SELECT * FROM quality_entries WHERE ${within}`).all(...bounds));
  const dispatch = db.prepare(`SELECT * FROM dispatch_entries WHERE ${within}`).all(...bounds);
  // O valor pendente parte do último instantâneo do INCAPE até ao fim do período.
  // Cada criação ou actualização do INCAPE estabelece uma nova base na auditoria.
  const pending = db.prepare(`
    SELECT p.*, pa.id AS creation_id, COALESCE(pa.created_at,p.updated_at) AS creation_at
    FROM delegations d
    JOIN pending_snapshots p ON p.delegation_code = d.code AND p.date = (
      SELECT p2.date FROM pending_snapshots p2
      WHERE p2.delegation_code = d.code AND ${sqlOrder('p2.date')} <= ?
      ORDER BY ${sqlOrder('p2.date')} DESC LIMIT 1
    )
    LEFT JOIN audit_log pa ON pa.id = (
      SELECT MAX(pa2.id) FROM audit_log pa2
      WHERE pa2.category='pending' AND pa2.action IN ('insert','update')
        AND pa2.record_key=p.date||'|'||p.delegation_code
    )
  `).all(bounds[1]);
  const pendingByCode = new Map(pending.map((row) => [row.delegation_code, row]));
  const productionForPending = db.prepare(`
    SELECT pe.*, pra.id AS creation_id, COALESCE(pra.created_at,pe.updated_at) AS creation_at
    FROM production_entries pe
    LEFT JOIN audit_log pra ON pra.id = (
      SELECT MAX(pra2.id) FROM audit_log pra2
      WHERE pra2.category='production' AND pra2.action='insert'
        AND pra2.record_key=pe.date||'|'||pe.delegation_code||'|'||pe.machine
    )
    WHERE ${sqlOrder('pe.date')} <= ?
  `).all(bounds[1]);

  const machineTotals = [1, 2].map((machine) => ({
    machine, produced: 0, rejected: 0, qcApproved: 0, qcRejected: 0,
  }));
  const times = { pending: null, production: null, quality: null, dispatch: null };
  const series = new Map();
  function dayPoint(date) {
    if (!series.has(date)) series.set(date, { date, produced: 0, machineRejected: 0, qcApproved: 0, qcRejected: 0, dispatched: 0 });
    return series.get(date);
  }
  for (const row of pending) {
    const place = byCode.get(row.delegation_code);
    if (!place) continue;
    place.pending = row.quantity;
    place.pendingDate = row.date;
    place.pendingUpdatedAt = row.updated_at;
    times.pending = newer(times.pending, row.updated_at);
  }
  for (const row of productionForPending) {
    const baseline = pendingByCode.get(row.delegation_code);
    const place = byCode.get(row.delegation_code);
    if (!baseline || !place || orderKey(row.date) < orderKey(baseline.date) || !createdAfter(row, baseline)) continue;
    place.pending = Math.max(0, place.pending - row.produced);
  }
  for (const row of production) {
    const place = byCode.get(row.delegation_code);
    if (!place) continue;
    place.produced += row.produced;
    place.machineRejected += row.rejected;
    machineTotals[row.machine - 1].produced += row.produced;
    machineTotals[row.machine - 1].rejected += row.rejected;
    const point = dayPoint(row.date);
    point.produced += row.produced;
    point.machineRejected += row.rejected;
    times.production = newer(times.production, row.updated_at);
    if (row.qc_rejected !== null) {
      const approved = row.produced - row.qc_rejected;
      place.qcApproved += approved;
      place.qcRejected += row.qc_rejected;
      machineTotals[row.machine - 1].qcApproved += approved;
      machineTotals[row.machine - 1].qcRejected += row.qc_rejected;
      point.qcApproved += approved;
      point.qcRejected += row.qc_rejected;
      times.quality = newer(times.quality, row.updated_at);
    }
  }
  for (const row of quality) {
    const place = byCode.get(row.delegation_code);
    if (!place) continue;
    place.qcApproved += row.approved;
    place.qcRejected += row.rejected;
    if (row.machine) {
      machineTotals[row.machine - 1].qcApproved += row.approved;
      machineTotals[row.machine - 1].qcRejected += row.rejected;
    }
    const point = dayPoint(row.date);
    point.qcApproved += row.approved;
    point.qcRejected += row.rejected;
    times.quality = newer(times.quality, row.updated_at);
  }
  for (const row of dispatch) {
    const place = byCode.get(row.delegation_code);
    if (!place) continue;
    place.dispatched += row.quantity;
    dayPoint(row.date).dispatched += row.quantity;
    times.dispatch = newer(times.dispatch, row.updated_at);
  }
  const places = [...byCode.values()];
  return {
    start, end, generatedAt: timestamp(), updatedAt: times,
    totals: {
      pending: sum(places, 'pending'), pendingCoverage: pending.length,
      delegations: delegations.length,
      produced: sum(production, 'produced'), machineRejected: sum(production, 'rejected'),
      qcApproved: sum(places, 'qcApproved'), qcRejected: sum(places, 'qcRejected'),
      dispatched: sum(dispatch, 'quantity'),
    },
    machines: machineTotals,
    delegations: places.sort((a, b) => b.produced - a.produced || a.name.localeCompare(b.name, 'pt')),
    series: [...series.values()].sort((a, b) => orderKey(a.date).localeCompare(orderKey(b.date))),
    ...(role === 'pca' ? { pca: pcaSummary(params, start, end) } : {}),
  };
}

module.exports = { dashboard };

/* Vista de stocks: apenas a API é fonte de dados. */
(function (root) {
  'use strict';
  root.ContaCartaStock = function ({ $, el, api, payload, announce, today }) {
    const { CATALOGUE, STOCK_KINDS, STOCK_KIND_LABELS, unitLabel } = root.ContaCartaStockCatalogue;
    let items = [], role = null, editing = null, moving = null, generation = 0;
    const key = (name) => name.normalize('NFD').replace(/[^a-zA-Z0-9]+/g, '').toLowerCase();
    function opts(select, pairs) {
      select.replaceChildren(...pairs.map(([value, label]) => el('option', { value, text: label })));
    }
    opts($('stockFilter'), [['', 'Todo o material'], ...STOCK_KINDS.map((k) => [k, STOCK_KIND_LABELS[k]])]);
    opts($('stockKind'), STOCK_KINDS.map((k) => [k, STOCK_KIND_LABELS[k]]));
    function close() { $('stockForm').hidden = true; $('stockMoveForm').hidden = true; $('stockHistory').hidden = true; editing = null; moving = null; }
    function reset(nextRole) { generation++; close(); role = nextRole; items = []; $('stockRows').replaceChildren(); }
    async function load() {
      const current = ++generation;
      try {
        const data = await api('/api/stock');
        if (current !== generation || !role) return;
        items = data; render();
      } catch (error) { if (current === generation) announce(error.message, true); }
    }
    const format = (n) => new Intl.NumberFormat('pt-MZ').format(n);
    function render() {
      const shown = items.filter((item) => !$('stockFilter').value || item.kind === $('stockFilter').value)
        .sort((a, b) => Number(b.low) - Number(a.low) || a.name.localeCompare(b.name));
      $('stockSummary').textContent = `${format(items.length)} materiais · ${format(items.filter((x) => x.low).length)} em alerta · ${format(items.filter((x) => x.pending > 0).length)} por entregar`;
      $('stockRows').replaceChildren(...shown.map((item) => {
        const td = (value, cls = '') => el('td', { text: value, class: cls });
        const cells = [td(item.name + (item.notes ? ' · ' + item.notes : '')), td(STOCK_KIND_LABELS[item.kind]), td(format(item.contracted), 'num'), td(format(item.pending), 'num'),
          td(format(item.received), 'num'), td(format(item.issued), 'num'), td(`${format(item.balance)} ${role === 'pca' ? unitLabel(item.unit, item.balance) : item.unit}${item.low ? ' · Alerta' : ''}`, item.low ? 'num stock-low' : 'num'),
          td(format(item.minimum), 'num'), td(`Entrega: ${item.delivered || '—'} · Movimento: ${item.movementDate || '—'}`)];
        const actions = el('div', { class: 'action-group' });
        const choices = [['Histórico', () => history(item)]];
        if (role === 'fabrica') choices.push(['Corrigir', () => open(item)], ['Movimento', () => openMove(item)], ['Eliminar', () => remove(item)]);
        for (const [label, fn] of choices) {
          const button = el('button', { type: 'button', class: label === 'Eliminar' ? 'btn btn-danger' : 'btn btn-quiet', text: label });
          button.addEventListener('click', fn); actions.append(button);
        }
        cells.push(el('td', {}, actions));
        return el('tr', {}, cells);
      }));
      $('stockEmpty').hidden = Boolean(shown.length);
    }
    function setIdentityEditable(editable) {
      $('stockIdentityEdit').checked = editable;
      $('stockName').readOnly = !editable;
      $('stockKind').disabled = !editable;
      $('stockUnit').readOnly = !editable;
      $('stockIdentityHint').textContent = editable
        ? 'Nome, tipo e unidade podem ser alterados. Confira os dados antes de guardar.'
        : 'Nome, tipo e unidade estão protegidos. Active a edição para os corrigir.';
    }
    function open(item = null) {
      if (role !== 'fabrica') return;
      close(); editing = item;
      const taken = new Set(items.map((x) => key(x.name)));
      opts($('stockPick'), [['', 'Material fora do contrato'], ...CATALOGUE.map((x, i) => [String(i), x.name]).filter(([i]) => !taken.has(key(CATALOGUE[Number(i)].name)))]);
      $('stockPickWrap').hidden = Boolean(item);
      $('stockFormTitle').textContent = item ? 'Corrigir material' : 'Novo material';
      for (const [id, value] of Object.entries({ stockName: item?.name || '', stockKind: item?.kind || 'cartao', stockUnit: item?.unit || 'un.',
        stockContracted: item?.contracted ?? 0, stockReceived: item?.received ?? 0, stockIssued: item?.issued ?? 0,
        stockMinimum: item?.minimum ?? 0, stockDelivered: item?.delivered || '', stockMovementDate: item?.movementDate || '', stockNotes: item?.notes || '' })) $(id).value = value;
      setIdentityEditable(!item);
      for (const id of ['stockDelivered', 'stockMovementDate']) $(id).dispatchEvent(new Event('input', { bubbles: true }));
      $('stockForm').hidden = false; (item ? $('stockReceived') : $('stockName')).focus();
    }
    function openMove(item) {
      if (role !== 'fabrica') return;
      close(); moving = item;
      $('stockMoveTitle').textContent = `Movimento · ${item.name}`;
      $('stockMoveType').value = 'entrada'; $('stockMoveQuantity').value = ''; $('stockMoveDate').value = today(); $('stockMoveReference').value = '';
      $('stockMoveDate').dispatchEvent(new Event('input', { bubbles: true }));
      $('stockMoveForm').hidden = false; $('stockMoveQuantity').focus();
    }
    async function history(item) {
      const activeRole = role;
      try {
        const rows = await api('/api/stock/' + item.id + '/movements');
        if (!role || role !== activeRole) return;
        close(); $('stockHistoryTitle').textContent = `Movimentos · ${item.name}`;
        $('stockHistoryRows').replaceChildren(...rows.map((row) => el('tr', {}, [row.date, row.type === 'entrada' ? 'Entrada' : 'Saída', format(row.quantity), row.reference, row.createdAt].map((value) => el('td', { text: value })))));
        $('stockHistoryEmpty').hidden = Boolean(rows.length); $('stockHistory').hidden = false;
      } catch (error) { announce(error.message, true); }
    }
    async function remove(item) {
      if (role !== 'fabrica' || !root.confirm(`Eliminar ${item.name}? A alteração ficará na auditoria.`)) return;
      try { await api('/api/stock/' + item.id, payload('DELETE', { revision: item.revision })); close(); announce('Material eliminado.'); await load(); }
      catch (error) { announce(error.message, true); }
    }
    $('stockAdd').addEventListener('click', () => open());
    $('stockHistoryClose').addEventListener('click', close);
    $('stockCancel').addEventListener('click', close); $('stockMoveCancel').addEventListener('click', close);
    $('stockFilter').addEventListener('change', render);
    $('stockIdentityEdit').addEventListener('change', () => setIdentityEditable($('stockIdentityEdit').checked));
    $('stockPick').addEventListener('change', () => {
      const item = $('stockPick').value === '' ? null : CATALOGUE[Number($('stockPick').value)];
      $('stockName').value = item?.name || ''; $('stockKind').value = item?.kind || 'cartao'; $('stockUnit').value = item?.unit || 'un.';
      $('stockContracted').value = item?.contracted || 0; $('stockMinimum').value = item ? Math.ceil(item.contracted / 10) : 0;
      setIdentityEditable(!item);
    });
    $('stockForm').addEventListener('submit', async (event) => {
      event.preventDefault(); if (role !== 'fabrica') return;
      const data = { name: $('stockName').value, kind: $('stockKind').value, unit: $('stockUnit').value,
        contracted: Number($('stockContracted').value), received: Number($('stockReceived').value), issued: Number($('stockIssued').value),
        minimum: Number($('stockMinimum').value), delivered: $('stockDelivered').value, movementDate: $('stockMovementDate').value,
        notes: $('stockNotes').value, revision: editing?.revision ?? null };
      try { await api(editing ? '/api/stock/' + editing.id : '/api/stock', payload(editing ? 'PUT' : 'POST', data)); close(); announce('Material guardado.'); await load(); }
      catch (error) { announce(error.message, true); }
    });
    $('stockMoveForm').addEventListener('submit', async (event) => {
      event.preventDefault(); if (role !== 'fabrica' || !moving) return;
      try {
        await api('/api/stock/' + moving.id + '/movements', payload('POST', { type: $('stockMoveType').value,
          quantity: Number($('stockMoveQuantity').value), date: $('stockMoveDate').value, reference: $('stockMoveReference').value, revision: moving.revision }));
        close(); announce('Movimento guardado.'); await load();
      } catch (error) { announce(error.message, true); }
    });
    return { load, reset };
  };
})(window);

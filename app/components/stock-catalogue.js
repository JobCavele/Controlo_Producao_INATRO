/* Catálogo de materiais do contrato, adaptado da branch redesign. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ContaCartaStockCatalogue = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const CATALOGUE = [
    { name: 'Cartão em Branco - Carta de Condução', kind: 'cartao', unit: 'un.', contracted: 120000 },
    { name: 'Tonner Amarelo (MB-Ink-E-WF-alf-H-D-Y-yellow)', kind: 'tonner', unit: 'un.', contracted: 22 },
    { name: 'Tonner Magenta (MB-Ink-E-WF-alf-H-D-M-magenta)', kind: 'tonner', unit: 'un.', contracted: 27 },
    { name: 'Tonner Ciano (MB-Ink-E-WF-alf-H-D-cyan)', kind: 'tonner', unit: 'un.', contracted: 26 },
    { name: 'Tonner Preto (MB-Ink-E-WF-alf-H-D-Black)', kind: 'tonner', unit: 'un.', contracted: 4 },
    { name: 'Tinteiro de Revestimento de Cartões', kind: 'tinteiro', unit: 'un.', contracted: 5 },
    { name: 'Lenço de Limpeza de Impressora de Sera (Pacote)', kind: 'limpeza', unit: 'pacote', contracted: 30 },
    { name: 'Cotonetes (Pacote)', kind: 'limpeza', unit: 'pacote', contracted: 10 },
    { name: 'Caixa de Manutenção', kind: 'manutencao', unit: 'caixa', contracted: 40 },
    { name: 'Papel para Impressora Seiko (rolo)', kind: 'papel', unit: 'rolo', contracted: 30 },
    { name: 'Black Tonner for Brother HL-L2310D Printer', kind: 'tonner', unit: 'un.', contracted: 10 },
    { name: 'Trituradora de Cartões (Shredder)', kind: 'manutencao', unit: 'un.', contracted: 1 },
    { name: 'Tinteiro Preto HP 410A', kind: 'tinteiro', unit: 'un.', contracted: 25 },
    { name: 'Tinteiro Amarelo HP 410A', kind: 'tinteiro', unit: 'un.', contracted: 2 },
    { name: 'Tinteiro Magenta HP 410A', kind: 'tinteiro', unit: 'un.', contracted: 2 },
    { name: 'Tinteiro Ciano HP 410A', kind: 'tinteiro', unit: 'un.', contracted: 2 },
    { name: 'Tinteiro Preto HP 136A', kind: 'tinteiro', unit: 'un.', contracted: 13 },
    { name: 'Caixa de Papel para empacotamento de Cartas de Condução', kind: 'papel', unit: 'caixa', contracted: 5000 },
    { name: 'Água destilada (Garrafa 1L)', kind: 'outro', unit: 'garrafa', contracted: 30 },
    { name: 'Luvas Descartáveis (Pacote de 20un)', kind: 'limpeza', unit: 'pacote', contracted: 8 },
    { name: 'Cotonetes (Pacote de 200un)', kind: 'limpeza', unit: 'pacote', contracted: 50 },
    { name: 'Resma de Papel A4 (caixa de 5resmas)', kind: 'papel', unit: 'caixa', contracted: 6 },
    { name: 'Fita Cola (rolo)', kind: 'outro', unit: 'rolo', contracted: 50 },
    { name: 'Pano Multiuso de Limpeza de Máquina (Azul)', kind: 'limpeza', unit: 'un.', contracted: 30 },
    { name: 'Álcool (Garrafa de 1L)', kind: 'outro', unit: 'garrafa', contracted: 15 },
  ];

  // A prateleira do armazém: cartões em branco e material de consumo, como no mapa do contrato.
  const STOCK_KINDS = ['cartao', 'tonner', 'tinteiro', 'limpeza', 'manutencao', 'papel', 'outro'];
  const STOCK_KIND_LABELS = {
    cartao: 'Cartão em branco', tonner: 'Tonner', tinteiro: 'Tinteiro',
    limpeza: 'Limpeza', manutencao: 'Manutenção', papel: 'Papel', outro: 'Outro',
  };
  function unitLabel(unit, quantity) {
    const label = String(unit || '').trim();
    const key = label.toLowerCase().replace(/\.$/, '');
    const forms = [
      ['unidade', 'unidades', 'un', 'und'], ['caixa', 'caixas', 'cx'],
      ['rolo', 'rolos'], ['pacote', 'pacotes'], ['garrafa', 'garrafas'],
      ['resma', 'resmas'], ['folha', 'folhas'],
    ].find((names) => names.includes(key));
    return forms ? forms[Number(quantity) === 1 ? 0 : 1] : label;
  }
  return { CATALOGUE, STOCK_KINDS, STOCK_KIND_LABELS, unitLabel };
});

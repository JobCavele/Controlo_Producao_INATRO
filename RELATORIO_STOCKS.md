# Relatório de integração — Gestão de stocks

## Origem e âmbito

- Base de trabalho: `feat/ajustes-producao`, commit `2a6eee92ae85d5668a4df332d8b4eb363dbe9141`.
- Referência analisada: `JobCavele/Controlo_Producao_INATRO`, branch `redesign`, commit `74d8483149bc9b8ac6dab6d9f56745d892b1f4d3`.
- Foram adaptados os conceitos de armazém, os 25 artigos do contrato, os tipos, os saldos, os alertas e as entradas/saídas. A arquitectura da `redesign` é diferente; não foi feito merge nem copiado o seu estado global, painel de operações, lotes ou outras funcionalidades.
- O painel de produção não recebeu indicadores ou operações de stocks. A produção e o despacho **não descontam automaticamente** material: entradas e saídas são registadas explicitamente no armazém, evitando um consumo presumido ou duplicado.

## Alterações por ficheiro

### Acrescentados

- `app/components/stock-catalogue.js`: catálogo de 25 artigos e sete tipos da `redesign`, partilhado pelo servidor e interface. O catálogo é apenas uma lista de escolha: não cria registos, entregas ou saldos fictícios. A Fábrica pode escolher um artigo ou escrever material fora do contrato; ao escolher, é sugerido um mínimo de 10% do contratado, arredondado para cima.
- `app/components/stock.js`: vista de consulta, filtro, alerta, formulário de criação/correcção, eliminação confirmada, entradas/saídas e consulta dos movimentos. Os dados vêm sempre da API; não existe cópia persistente no navegador. O formulário conserva a revisão para detectar alterações concorrentes e protege a identificação contra edições acidentais, com um interruptor para permitir correcções.
- `backend/modules/stock.js`: validação e operações de stocks, cálculo de saldos, verificação de duplicados por nome normalizado, controlo de revisões, transacções SQLite e auditoria. O histórico de movimentos reutiliza `audit_log`, sem criar uma segunda cópia dos movimentos.
- `tests/stock.test.cjs`: testes de API e SQLite para dados anteriores, catálogo, autenticação, permissões, saldos, duplicados, validação, concorrência, movimentos, persistência e auditoria.
- `tests/stock-ui.test.cjs`: testes da interface simulada para consulta PCA, ausência de controlos de gestão, catálogo, protecção da identificação e operações da Fábrica.
- `RELATORIO_STOCKS.md`: este relatório.

### Alterados

- `backend/shared/database.js`: criação aditiva e idempotente de `stock_items`. A tabela guarda identificador, nome e chave normalizada única, tipo, unidade, contratado, recebido, saído, mínimo, datas, notas, revisão e actualização. As restrições impedem quantidades negativas, saídas superiores às entradas e tipos inválidos. Não altera as tabelas de produção, QC, despacho, utilizadores ou delegações, nem muda a versão de migração de datas existente.
- `backend/server.js`: rotas autenticadas `GET/POST /api/stock`, `PUT/DELETE /api/stock/:id` e `GET/POST /api/stock/:id/movements`. A consulta é permitida a PCA e Fábrica; as alterações exigem Fábrica no servidor, independentemente da interface.
- `app/index.html`: botão Stocks no menu lateral, secção própria com tabela, resumo, filtro, histórico e formulários, incluindo o interruptor de edição da identificação; carregamento dos dois componentes de stocks. O HTML do painel existente não foi alargado com stocks.
- `app/app.js`: ligação da vista ao menu e ao ciclo de sessão/actualização; PCA pode abrir Stocks mas continua sem acesso às vistas reservadas à Fábrica. A saída limpa o estado visual de stocks.
- `app/style.css`: estilos restritos à tabela e formulários de stocks, incluindo o interruptor, estados protegidos, foco de teclado e redução de movimento.
- `app/components/calendar.js`: campos de data opcionais vazios deixam de ser considerados inválidos, permitindo as datas opcionais do material. Campos obrigatórios mantêm a validação existente.
- `tests/static.test.cjs`: o teste antigo que proibia qualquer referência a stocks foi ajustado para permitir esta funcionalidade; mantém a proibição de armazenamento no navegador e das dependências antigas. A verificação de IDs passou a incluir o novo componente.

### Reduções e remoções

- Não foram removidos ficheiros nem funcionalidades existentes. A única restrição removida foi a expressão do teste estático que proibia o termo `stock`, porque agora essa funcionalidade é intencional.
- Não foram incluídos lotes, dados de exemplo, importação da base de dados da `redesign`, operações de produção dessa branch ou novas dependências.

## Regras e utilização

1. Após entrar, escolher **Stocks** no menu. PCA consulta materiais e histórico; Fábrica também pode criar, corrigir, eliminar e registar movimentos.
2. `Saldo = recebido − saído`; `por entregar = máximo(0, contratado − recebido)`. Alerta quando o mínimo é superior a zero e o saldo está no mínimo ou abaixo. Nenhum saldo pode ficar negativo.
3. Uma entrada ou saída exige data, quantidade positiva e referência. A data da última entrega/movimento não recua ao introduzir um movimento de data anterior. Os totais são acumulados; datas retroactivas não impõem um saldo histórico diário.
4. A correcção dos totais é uma substituição explícita e auditada, não um movimento adicional. Alterações concorrentes são recusadas; actualizar a lista e reabrir o formulário antes de repetir. A eliminação também exige a revisão actual.
5. Criações, correcções, entradas, saídas e eliminações são registadas em `audit_log`. O histórico na vista apresenta entradas/saídas do material actualmente existente; após eliminação, os registos de auditoria permanecem na base, mas deixam de aparecer na vista desse material. Notas e datas são exibidas na tabela.
6. Ao escolher um artigo do contrato ou corrigir um material existente, **nome, tipo e unidade** ficam protegidos por defeito. Active «Permitir edição» para os corrigir e desactive para voltar a protegê-los sem perder as alterações. Cada nova escolha do catálogo e cada reabertura voltam a activar a protecção; material fora do contrato começa editável. As quantidades, datas e notas continuam editáveis. Trata-se de uma salvaguarda da interface contra erros acidentais, não de uma permissão adicional: o servidor continua a autorizar alterações apenas à Fábrica e aplica as validações e auditoria habituais.
7. A verificação de duplicados normaliza maiúsculas, acentos e pontuação, como na `redesign`. Nenhuma tabela de movimentos redundante foi criada.

## Base de dados e implantação

A tabela nova é criada automaticamente ao arrancar com a base existente; não é necessário preencher manualmente os artigos. Recomenda-se, antes de instalar em produção, parar o serviço e guardar uma cópia verificada do ficheiro SQLite existente. A migração não importa stocks de outra instalação: caso existam dados na `redesign`, é necessário conferir e registar os valores reais manualmente.

O comando de configuração de palavras-passe existente neste repositório é **`npm run setup`**, não existe um script chamado `script`. É interactivo e exige um terminal. O arranque continua a ser **`npm start`**. Node.js requer a versão indicada no `package.json` (>= 22.13.0).

## Verificações executadas

- `npm test`: **62 testes aprovados**, incluindo os testes de regressão anteriores e os novos testes de stocks.
- `npm run setup`: executado em pseudo-terminal com base temporária, para ambos os perfis; terminou com código 0 e as palavras-passe não apareceram na saída.
- `npm start`: executado com base e porta temporárias; servidor iniciado e `/api/setup-status` respondeu HTTP 200.
- `git diff --check`: sem erros de espaços.
- O Node 22.22.3 apresentou o aviso de que `node:sqlite` é experimental, tanto no arranque como na configuração e testes; é um aviso do runtime, não uma falha do comando.
- Os testes de interface usam DOM simulado; não foi executado um ensaio visual num navegador real nem é possível garantir ausência absoluta de erros em todos os ambientes. Recomenda-se validar os fluxos e efectuar backup antes da implantação.

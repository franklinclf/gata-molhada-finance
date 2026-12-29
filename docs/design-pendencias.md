# Pontos a corrigir

Onde o app ainda não segue `design.md`. Levantado em 2026-12-29 por leitura do código; confira cada ponto antes de corrigir, e apague a linha quando corrigir.

- **Controles nativos:** Campo de data do navegador (BillEditor, ManualForm, LoansPanel, Commitments, metas), no lugar de `DateField`; `<select>` nativo (Dashboard, Grid, LayoutPanel, conexões), no lugar de `Select`; checkbox nativo em cerca de 15 lugares.
- **Exclusão:** Cerca de 30 usos de `window.confirm`, no lugar de `askConfirm` e `offerUndo`; "Apagar", "Excluir" e "Remover" misturados; ações de exclusão como link de texto (Drawer, metas, recorrentes).
- **Filtro lateral:** As seções de tipo, categorias e valor começam abertas; `docs/web.md` diz que todas abrem.
- **Componentes do sistema de design:** Muito markup escrito à mão onde há `Panel`, `Field`, `Button`, `Chip`, `Badge` e `Tabs`; gaveta (Drawer) e folha de filtros ainda não usam `Dialog`; o aviso de remoção do painel e o da lista de recorrentes não usam `offerUndo`.
- **Listas cortadas:** Widgets de gastos, mês em curso, saldos, fontes e parcelas cortam a lista em uma quantidade fixa.
- **Texto na tela:** Notas longas em Investimentos e Fluxo de caixa; parágrafo no estado vazio do Analista; "Carregando..." escrito à mão em três lugares; botões do topo com `title` em vez de `data-tip`.
- **Formatação:** Dinheiro formatado fora de `format.ts` (cartões, ajustes, posições, investimentos); `hidden ? '••••' : brl(...)` em dicas, no lugar de `brl(valor, hidden)`; porcentagem formatada em cada arquivo, no lugar dos três formatos de `format.ts`.
- **Ícones:** SVG solto fora de `icons.tsx` (cartões, transações, App, investimentos); setas de texto na árvore.
- **Celular:** Títulos cortados em widgets de meia largura; tabelas sem `ScrollX`; alvos de toque menores que 40px nos pontos do fluxo de caixa e nas barras de parcelas.
- **Espaço vazio:** Em Investimentos no computador, alguns widgets deixam grandes áreas vazias porque o vizinho define a altura da linha.
- **Outros:** Menu do celular é uma segunda lista escrita à mão.

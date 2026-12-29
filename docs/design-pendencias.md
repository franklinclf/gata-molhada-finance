# Pontos a corrigir

Onde o app ainda não segue `design.md`. Levantado em 2026-12-29 por leitura do código; confira cada ponto antes de corrigir, e apague a linha quando corrigir.

- **Controles nativos:** Campo de data do navegador (BillEditor, ManualForm, LoansPanel, Commitments, metas); `<select>` nativo (Dashboard, Grid, LayoutPanel, conexões); checkbox nativo em cerca de 15 lugares; data mínima repetida como texto.
- **Exclusão:** Cerca de 30 usos de `window.confirm` e nenhuma janela de confirmação própria; "Apagar", "Excluir" e "Remover" misturados; ações de exclusão como link de texto (Drawer, metas, recorrentes).
- **Filtro lateral:** As seções de tipo, categorias e valor começam abertas; `docs/web.md` diz que todas abrem.
- **Componentes do sistema de design:** Muito markup escrito à mão onde há `Panel`, `Field`, `Button` e `Badge` (o `Panel` não tem uso); abas repetidas sem componente `Tab`; gaveta e fundo de janela reescritos em quatro lugares.
- **Listas cortadas:** Widgets de gastos, mês em curso, saldos, fontes e parcelas cortam a lista em uma quantidade fixa.
- **Texto na tela:** Notas longas em Investimentos e Fluxo de caixa; parágrafo no estado vazio do Analista; "Carregando..." escrito à mão em três lugares; botões do topo com `title` em vez de `data-tip`.
- **Formatação:** Dinheiro formatado fora de `format.ts` (cartões, ajustes, posições, investimentos); três formas de máscara; porcentagem formatada em cada arquivo.
- **Ícones:** SVG solto fora de `icons.tsx` (cartões, transações, App, investimentos); setas de texto na árvore.
- **Celular:** Dois pontos de corte (700 na grade e 760 no CSS); alvos de toque menores que 40px; títulos cortados em widgets de meia largura; tabelas sem `ScrollX`.
- **Escalas:** Cantos e tamanhos de fonte fora da escala, `.big` definido três vezes, `tabular-nums` em poucos lugares, sombras com cor fixa, opacidades de desativado diferentes, z-index fora de ordem.
- **Foco e movimento:** Linhas de lista sem contorno de foco; só uma regra de `prefers-reduced-motion`.
- **Espaço vazio:** Em Investimentos no computador, alguns widgets deixam grandes áreas vazias porque o vizinho define a altura da linha.
- **Outros:** Menu do celular é uma segunda lista escrita à mão; chaves de `localStorage` com `gmf.` e `gmf-`; `docs/web.md` ainda fala em 8 cores de gráfico e em "+N".

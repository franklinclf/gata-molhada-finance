# Pontos a corrigir

Onde o app ainda não segue `design.md`. Atualizado em 2026-12-29; apague a linha quando corrigir.

- **Listas cortadas em páginas:** Contas mostra 12 compromissos, Gastos 15 por categoria, Fluxo de caixa 30 lançamentos e Posições 40. A regra de listar tudo fala de widgets; falta decidir se vale também para páginas.
- **Exclusão sem volta:** dispensar uma sugestão de regra e mover compras para outra fatura não têm Desfazer nem confirmação. Salvar uma regra que muda mais de 20 transações não pede confirmação.
- **Ícones:** alguns SVG continuam fora de `icons.tsx` (transações, cartões); as setas de mês, de títulos, de menus e da barra inferior são texto.
- **Toque:** barras de parcelas, pontos do fluxo, fatias do anel, colunas dos gráficos e as bolinhas de cor continuam menores que 40px, porque áreas maiores se sobreporiam.
- **Janelas:** o widget expandido usa fundo próprio em vez de `Dialog`.
- **Gráficos:** o anel de Gastos mostra só 8 fatias; com mais categorias ele não representa o total.
- **Porcentagem:** o selo de tendência em Gastos usa número inteiro, e não uma casa com sinal.
- **Componentes:** alguns blocos próprios não viraram compartilhados (campos do filtro e de posições, chips de uso das conexões, árvore de regras, blocos do orçamento).

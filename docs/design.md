# Design da interface

Regras de UI e UX do app. Elas vêm dos pedidos do dono e do que o código já faz de forma consistente, e existem para que a interface não mude sem motivo.

## Como mudar uma regra

- Um pedido (do dono ou de quem implementa) que contrarie uma regra não é feito em silêncio: quem implementa aponta a regra, pergunta se ela deve mudar e, se sim, atualiza este documento na mesma mudança, com o motivo na tabela de decisões no fim.
- Uma regra vale para o app inteiro, não só para a tela em que foi pedida. Ao corrigir uma tela, procure o mesmo problema nas outras.
- A aparência de um elemento compartilhado (chip selecionado, botão desativado, sinal de menos, dica) muda no componente ou na regra CSS compartilhada, nunca tela por tela.
- Código novo segue estas regras mesmo quando o código em volta ainda não segue (veja `design-pendencias.md`).

## Princípios

- Um só dono, em português do Brasil, tema escuro com destaque lima por padrão.
- A tela é para ler: o número que o dono veio buscar aparece primeiro, o detalhe depois.
- O mesmo número é igual em todas as telas, e o total de um widget é o total da tela que ele abre.
- Use bem o espaço sem adensar: cards pequenos em grade, assuntos relacionados na mesma linha, sem grandes áreas vazias.
- Antes de criar um componente, procure o que já existe (`ds.tsx` com `Button`, `Chip`, `Tabs`, `Badge`, `Field` e `Panel`, `ui.tsx`, `Widget.tsx`, `charts.tsx`, `icons.tsx`, `Select`, `Popover`, `Info`, `Checkbox`, `DateField`, `DateRangePicker`, `Dialog` com `askConfirm`, `offerUndo`, `ScrollX`, `marks.tsx`). Um componente novo vira compartilhado antes do segundo uso.
- Nada de controle nativo do navegador (select, data, checkbox, confirm) nem estilo avulso.

## Cores

- Só variáveis da paleta, nunca hex ou rgb em componente ou CSS: `--bg`, `--card`, `--card-2`, `--track`, `--text`, `--muted`, `--accent`, `--accent-ink`, `--good`, `--bad`, `--warn`. Tons e realces com `color-mix`.
- `--good` é dinheiro que entra, pago ou resultado positivo; `--bad` é estouro, atraso, erro ou exclusão; `--warn` é atenção ou dado velho; `--accent` é a ação principal, o selecionado e o atual; `--muted` é texto secundário e zero. Cor de estado não é enfeite, e texto verde não é botão.
- A cor nunca é a única pista: valor tem sinal, estado tem palavra ou ícone.
- Gráficos usam `chartColor(i)`. A mesma categoria mantém a cor na tela.
- Uma variável nova entra em todas as paletas (`theme.ts`). Toda paleta mantém texto e texto secundário com contraste de 4,5:1. Confira uma paleta clara e uma escura.

## Tipografia, espaçamento e forma

- Uma fonte (a do sistema), 15px no corpo. Tamanhos: 11, 12, 13, 14, 15, 16, 18, 20, 24 e 30. Pesos: 400, 500, 600 e 700 (só botão principal e número grande).
- Título em caixa normal; maiúsculas só em rótulo de grupo de 11px.
- Valor de dinheiro nunca é cortado com reticências: ele encolhe (`fit-text.ts`). Zero aparece no tamanho normal. Nome longo quebra em duas linhas quando cabe, e quando é cortado o texto inteiro fica na dica.
- Colunas de dinheiro usam `tabular-nums`, sem quebra, alinhadas à direita.
- Espaços: 2, 4, 6, 8, 10, 12, 14, 16, 18, 24, 32 e 48px. Painel 18px por dentro (16 no celular), entre cards 14px.
- Cantos: `--radius-sm` 8, `--radius-md` 12 (campos e blocos), `--radius-lg` 20 (painéis no celular), `--radius-xl` 24 (painéis do computador), `--radius-pill` nos controles. Só marcas menores que 8px (barras, pontos) ficam fora.
- Sombra só no que flutua (`--shadow-1` em popover e gaveta, `--shadow-2` em janela). Animações até 0,25s (o giro de carregamento é a exceção) e reduzidas com `prefers-reduced-motion`.

## Layout e navegação

- Página: `.main` de até 1400px, centralizada no espaço ao lado do menu; um `h1` com o título, depois período ou filtros, totais e a lista ou gráfico.
- Painel dentro de painel não; use superfície `--card-2`.
- Dashboard e Investimentos são grades de widgets: 13 colunas no computador, pilha de 2 meias colunas no celular, com layouts salvos separados. Personalizar fica no menu "⋯", junto dos botões do menu, não numa linha acima da grade.
- Computador: menu lateral à esquerda com a marca, as seções e, sob a seção aberta ou sob o mouse, as subseções. Embaixo, flutuando e sempre à vista, os botões de ícone recolher o menu, personalizar, atualizar, ocultar valores e sair. O menu pode ser recolhido; no Dashboard e em Investimentos ele começa fechado, para as grades usarem a largura toda, e em janelas com menos de 1024px também. Recolhido, aparece ao levar o mouse à borda esquerda. Celular: barra inferior com quatro abas e "Mais".
- O que define a tela (filtros, período, aba, mês, transação aberta) fica na URL. Ir de um número para a tela dele leva o mesmo recorte.
- Endereço desconhecido mostra "Página não encontrada".

## Widgets

- Todo widget é o componente `Widget`: título que abre a tela dele, controles em `actions`, número principal em `head`, lista que rola embaixo.
- Sem parágrafo explicativo. Explicação de cálculo vai em `Info` ou `data-tip`.
- Lista tudo e rola por dentro, sem "+N", "ver todos" nem contagem que ninguém pediu. O tamanho decide só quais blocos aparecem, e nada é cortado, mesmo em 2x1 ou 1x2.
- Widgets sobre o mesmo assunto viram um só.
- Sem dado, mostra o título e uma frase curta. A idade do dado é dica no cabeçalho.
- O padrão é o recorte mais amplo; widgets mensais mostram o mês atual.
- Escolhas de visualização ficam na configuração do widget.

## Gráficos

- Interativos: passar o mouse ou tocar mostra o valor exato; clicar abre o recorte; valores ocultos também no gráfico. Sem biblioteca de gráficos.
- `Ring` para partes de um todo, `Meter` ou `StackBar` para uma linha, `Bars` e `StackedBars` para comparar muitos meses, `MaturityLine` (linha do tempo em escala) para datas futuras espaçadas, `PayoffChart` (uma linha por item) quando o que importa é quanto cada um dura, `LineChart` para acumulado, `CompareChart` para várias séries no tempo (com `area` quando as séries se sobrepõem), `HBars` para ranking.
- A legenda de um gráfico de várias séries é clicável: um clique oculta ou mostra a série, duplo clique ou toque longo deixa só ela (repetir traz todas), o mouse em cima a destaca, e a escala segue o que está visível. A escolha fica no navegador.
- Todo gráfico grande é redimensionável por arraste (`sizeKey`). Só o gráfico muda; o widget fica como está. A altura fica no navegador, separada para computador e celular.
- A escala de tempo segue o intervalo dos dados. Com menos de dois pontos, "Sem dados no período".
- Gráfico de barras nunca rola para o lado: as colunas ficam estreitas, aparecem só as que cabem, e dois botões (anteriores e próximas) folheiam. Histórico abre na última página; o que vem pela frente, na primeira. Toda coluna à vista tem o nome e, em cima, o valor completo com centavos e sem “R$” (`1.534,20`), sem corte nem abreviação. Colunas agrupadas mostram um valor por barra, empilhados na cor da série. O gráfico começa onde há dado. Formato compacto só nos eixos dos gráficos de linha. Com poucas colunas, ou quando o que importa é a duração, use linha do tempo em vez de barras largas.
- O período atual em destaque; o passado, apagado. Valor estimado é mais claro, marcado, e não entra no realizado.

## Listas e tabelas

- Hierarquia é árvore que começa recolhida (abre só o que tem item marcado), com cada nível um passo à direita.
- No filtro lateral, todas as seções começam recolhidas. Cada seção mostra a contagem quando ativa e "Limpar" só quando tem filtro.
- Transação é sempre `TxRow`: nome, linha com data, categoria e conta, valor à direita. Movimento que não é gasto fica apagado; parcela estimada é marcada e não selecionável.
- Carregamento por rolagem, sem botão "carregar mais". A seleção começa por toque longo, atalho ou "Selecionar", e a barra de ações não empurra o conteúdo.
- Agrupar por dia e por categoria são opções, desligadas por padrão.
- Linhas que são o mesmo movimento (venda e seus impostos, os dois lados de uma transferência no mesmo dia) viram uma linha só (`TxGroupRow`), que abre nas originais. Juntar não muda nenhum total.
- Tabela: `table.table` dentro de `ScrollX` com a primeira coluna fixa; o cabeçalho se repete em cada grupo; no celular só as colunas essenciais.

## Controles e formulários

- Botões pelo `ds.tsx`: um principal por formulário ou card, secundário, discreto e de perigo; verbo no rótulo; desativado enquanto trabalha.
- Ação sem texto é botão de ícone com o mesmo texto na dica e no `aria-label`. Texto só quando a ação precisa ser lida ("Salvar"). Nomes de ação distintos entre si.
- Filtros e segmentos são chips ou abas com um só estilo de selecionado (fundo `--accent`). `Select` é o único dropdown; menu curto é `Popover`; liga e desliga é `Switch`; várias escolhas, `Checkbox`.
- Controles deslizantes usam `RangeBar`.
- Data por `DateRangePicker` ou o campo de data do sistema de design, nunca antes de 2026-01-01.
- Campo com rótulo em cima; dinheiro aceita o formato brasileiro e diz a unidade. Rodapé: erro em cima, "Cancelar" como link e principal à direita. Todo formulário cabe no espaço e consegue salvar.
- Lançamento à mão (transação, investimento, provento, renda, empréstimo, compromisso) segue um padrão: abre no próprio lugar por um "+", aparece como lançado por você, com selo de situação, pode ser apagado e sai sozinho quando o registro real chega.
- Foco visível em todo controle. Hover muda a borda ou o fundo; nada de informação só no hover no celular.
- Janelas e gavetas fecham com Esc e clique fora e devolvem o foco. Menus abrem junto do botão, por cima, sem empurrar a página.

## Exclusão e retorno

- O que dá para reverter (ocultar, tirar widget, ignorar, "Não é recorrente") é feito na hora e mostra um aviso com "Desfazer", sem confirmação.
- O irreversível pede confirmação numa janela do app, em uma frase que nomeia o item e a consequência. Nunca `window.confirm`.
- Exceção: excluir uma categoria abre a janela mesmo tendo "Desfazer", porque é preciso escolher para onde vão as transações. A escolha fica dentro da janela (`choice` do `askConfirm`).
- "Excluir" para registro criado pelo dono, "Remover" para tirar de uma lista, "Desfazer" para reverter.
- Mudança em massa ou pela IA acima de 20 itens espera confirmação.
- Carregando é `<Loading>`; erro de leitura diz o motivo; falha ao salvar nunca é silenciosa. Avisos podem ser dispensados e não há aviso para o que não é problema.
- Estado numa linha é um selo de uma palavra em minúsculas, com o motivo na dica.
- Depois de salvar, `invalidateData()`.

## Texto, números e datas

- Português curto, caixa normal, verbo no botão, sem exclamação, reticências como um caractere só.
- Nenhum parágrafo na tela: no máximo uma frase curta. Estado vazio é uma frase.
- Termos: Cofrinho, Fontes, Conexões, Saldo livre, Lançar, Previstos, Recebidos, Fatura (período do cartão), Ciclo atual, Em aberto. Banco pelo nome, nunca por identificador interno.
- Dinheiro só por `format.ts`: `R$ 1.234,56`, sinal de menos `−` (U+2212), também em porcentagens.
- Valores começam ocultos em um aparelho novo. Máscara `R$ ••••` no texto e `••••` em rótulo de gráfico.
- Datas `dd/mm` ou `dd/mm/aaaa`, sempre no horário do Brasil; contagens por `count()` e `plural()`.
- Porcentagem inteira para participação e progresso, uma casa com sinal para variação e retorno, duas casas só na tabela de posições.

## Celular

- É um layout de primeira classe: menus, filtros e gavetas sobem de baixo, alvos de toque de 40px ou mais, campos com 16px, áreas seguras respeitadas.
- A página nunca rola para o lado; barras de ferramentas e chips rolam numa linha.
- Mostra os mesmos fatos do computador; muda só a disposição. Ponto de corte: 760px (900px para duas colunas). Confira em 375px.

## Comportamento dos dados

- Dinheiro entre contas próprias, para investimentos ou cofrinho não é gasto nem renda. Nenhum total conta duas vezes.
- A tela mostra o último resultado na hora enquanto atualiza.
- Escolha de visualização na camada mais simples: URL, layout salvo no servidor ou `localStorage` com prefixo `gmf.`.

## Antes de entregar

- Fotos com `npm run shots`, no computador e no celular, com dados inventados.
- Lógica testável em arquivo `.ts` com teste; CSS junto da seção a que pertence em `styles.css`; `style={{}}` só para geometria dinâmica.
- `docs/web.md` atualizado no mesmo commit.

## Decisões

| Data | Decisão | Motivo |
| --- | --- | --- |
| 2026-12-29 | Exclusão reversível usa Desfazer; irreversível usa janela própria | Escolha do dono |
| 2026-12-29 | Explicações só em dica, nunca em parágrafo na tela | Escolha do dono |
| 2026-12-29 | Todas as seções do filtro começam recolhidas | Escolha do dono |
| 2026-12-29 | Regra contrariada: avisar, perguntar e registrar | Evitar retrabalho |
| 2026-12-29 | Gráficos redimensionáveis sem mudar o widget | Escolha do dono |
| 2026-12-29 | Vencimentos em linha do tempo e Parcelas com uma linha por compra | Barras largas, com três colunas, não comunicavam nada |
| 2026-12-30 | Valor completo sobre as colunas em todos os gráficos de barras | O formato compacto cortava o valor |
| 2026-12-30 | Gráficos de barras folheiam em vez de rolar para o lado, e o valor sobre a coluna vai sem “R$” | Pedido do dono: nada de rolagem lateral, colunas estreitas com o valor inteiro |
| 2026-12-30 | Linhas do mesmo movimento juntas em Transações, com agrupamento por categoria e ocultar taxas opcionais | Pedido do dono: a lista repetia o mesmo movimento |
| 2026-12-30 | Excluir categoria confirma e pergunta o destino das transações | Pedido do dono |
| 2026-12-30 | Menu lateral recolhível no lugar da barra do topo, com botões flutuantes | Pedido do dono |
| 2027-01-02 | Legendas de gráfico ocultam e focam séries | Pedido do dono |

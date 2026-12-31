# Impostos

A área Impostos estima o imposto de renda de uma pessoa física que mora no Brasil, no ano-calendário 2026, declarado em 2027. É uma estimativa: valem os informes de rendimentos, as notas de corretagem e o programa da Receita.

Os valores padrão ficam em `src/core/tax-rules.ts`, por ano. Na aba Regras, o dono muda qualquer número de um ano, e as datas e alíquotas dos títulos isentos, e volta ao padrão por campo ou de uma vez (`src/api/tax-settings.ts`, `PUT` e `DELETE /api/taxes/rules`). O ano de 2027 repete 2026 até a Receita publicar as tabelas, e a tela avisa.

## Regras e fontes

| Assunto | Regra | Fonte |
| --- | --- | --- |
| Tabela mensal | isento até R$ 2.428,80; 7,5%, 15%, 22,5% e 27,5% | [tabelas de 2026](https://www.gov.br/receitafederal/pt-br/assuntos/meu-imposto-de-renda/tabelas/2026) |
| Tabela anual | isento até R$ 29.145,60; mesmas alíquotas | [tabelas de 2026](https://www.gov.br/receitafederal/pt-br/assuntos/meu-imposto-de-renda/tabelas/2026) |
| Redução mensal | zera o imposto até R$ 5.000 e diminui até R$ 7.350 | [Lei 15.270](https://www.planalto.gov.br/ccivil_03/_ato2023-2026/2025/lei/l15270.htm) |
| Redução anual | zera o imposto até R$ 60.000 e diminui até R$ 88.200 | [Lei 15.270](https://www.planalto.gov.br/ccivil_03/_ato2023-2026/2025/lei/l15270.htm) |
| Deduções | simplificado de 20% até R$ 17.640; dependente R$ 2.275,08; educação até R$ 3.561,50 por pessoa; PGBL até 12% | [tabelas de 2026](https://www.gov.br/receitafederal/pt-br/assuntos/meu-imposto-de-renda/tabelas/2026) |
| JCP | 17,5% na fonte | [LC 224](https://www.planalto.gov.br/ccivil_03/leis/lcp/lcp224.htm) |
| Ações | 15%, com isenção para vendas de até R$ 20.000 no mês; day trade 20% | [Lei 11.033](https://www.planalto.gov.br/ccivil_03/_ato2004-2006/2004/lei/l11033.htm) |
| LCI, LCA, CRI, CRA e LIG | isentos se emitidos até 31/12/2026; 5% na fonte se emitidos a partir de 01/01/2027 (o app usa a data da compra, porque não sabe a de emissão) | [Lei 15.588](https://www.planalto.gov.br/ccivil_03/_ato2023-2026/2026/lei/l15588.htm) |
| Cotas de FII | 20% | [Perguntas e Respostas IRPF 2026](https://www.gov.br/receitafederal/pt-br/centrais-de-conteudo/publicacoes/perguntas-e-respostas/dirpf/p-r-irpf-2026-v1-00-2026-04-23.pdf) |
| Cripto e ganho de capital | isenção para vendas de cripto até R$ 35.000 no mês; 15% a 22,5% conforme o ganho | [Perguntas e Respostas IRPF 2026](https://www.gov.br/receitafederal/pt-br/centrais-de-conteudo/publicacoes/perguntas-e-respostas/dirpf/p-r-irpf-2026-v1-00-2026-04-23.pdf) |
| DARF | 0190 (carnê-leão), 6015 (renda variável), 4600 (ganho de capital); mínimo de R$ 10 | [carnê-leão](https://www.gov.br/receitafederal/pt-br/assuntos/meu-imposto-de-renda/pagamento/carne-leao) |
| Atraso | multa de 0,33% ao dia até 20%, Selic e 1% no mês do pagamento | [Lei 9.430, art. 61](https://www.planalto.gov.br/ccivil_03/leis/l9430.htm) |
| Quem declara | limites de 2025, como referência | [quem deve declarar](https://www.gov.br/receitafederal/pt-br/assuntos/meu-imposto-de-renda/quem) |

Aplicações no exterior seguem a [Lei 14.754](https://www.planalto.gov.br/ccivil_03/_ato2023-2026/2023/lei/l14754.htm) e não são calculadas.

## A confirmar

- Limites de obrigatoriedade e prazo da declaração de 2027, ainda não publicados. O calendário usa o último dia útil de maio de 2027 como referência.
- Tabelas de 2027.
- Tratamento de BDR e código do DARF para FII.
- Códigos de rendimentos e de Bens e Direitos usados em `src/api/tax-annual.ts`.
- Vendas em day trade entrarem no limite de R$ 20.000 da isenção de ações: o app soma, por cautela.
- Outras normas publicadas no fim de 2026: a primeira pesquisa não achou a Lei 15.588, então vale conferir se há mais.

## O que é calculado

- Imposto mensal de renda variável e cripto, com preço médio, day trade, compensação de prejuízos, isenções, DARF mínimo e vencimento (`src/api/tax-trades.ts`). As negociações são as lançadas, importadas, registradas à mão em Investimentos ou informadas pela corretora (`src/api/broker-trades.ts`; só algumas informam). Nas da corretora entram as taxas da B3 do pregão, rateadas pelo valor, e um pregão que liquidou mais que o listado gera um aviso (`src/api/b3-settlement.ts`).
- Carnê-leão sobre o valor recebido de pessoas físicas, por mês (`src/api/tax-calculator.ts`).
- Declaração completa e simplificada a partir do que o dono digita (`src/api/tax-calculator.ts`).
- Rascunho de rendimentos, bens e direitos, dívidas, possíveis deduções e critérios de obrigatoriedade a partir dos dados do app (`src/api/tax-annual.ts`).
- Recebimentos por fonte pagadora, com o valor líquido que caiu na conta, e despesas de saúde, educação e PGBL para o dono confirmar; o que ele confirma vale na calculadora quando o campo está em branco (`src/api/tax-history.ts`).

## O que não é calculado

- IR retido na fonte nas negociações ("dedo-duro"), que não é abatido do DARF.
- Corretagem, e as taxas das negociações digitadas ou importadas, a menos que já estejam no valor.
- Desdobramentos, grupamentos, bonificações e amortizações.
- Deduções mensais do carnê-leão além do desconto simplificado.
- Soma ao DARF seguinte de um carnê-leão abaixo do mínimo.
- A Selic sobre pagamento em atraso (a multa e o 1% aparecem na dica do DARF vencido).
- ETF de renda fixa, que é tributado na fonte: não lance como negociação.
- O day trade é casado pelo preço médio do dia, somando corretoras; a regra oficial casa por ordem e corretora.
- A retenção sobre dividendos acima de R$ 50 mil por mês e o imposto mínimo acima de R$ 600 mil: o app só avisa.
- Um ano de negociações com regras de anos diferentes: o cálculo de um ano usa as regras dele para todo o histórico.
- Cripto no exterior e outras aplicações fora do Brasil.
- O bruto, o imposto retido e o INSS dos salários, que só o informe traz; posições vendidas no ano em Bens e Direitos; saldos de 31/12 de contas e dívidas que não foram guardados.
- Operações em bolsa no critério de obrigatoriedade.

## Pendências do dono

- Conferir os informes de rendimentos de cada banco e corretora (saldo em 31/12, JCP bruto, cupons, fundos).
- Digitar os rendimentos tributáveis de empresas; os de pessoas físicas vão no carnê-leão, para não somarem duas vezes.
- Informar a posição inicial e os prejuízos anteriores à primeira negociação, ou importar todo o histórico.
- Conferir a classe dos códigos terminados em 11 importados (FII, ETF ou unit).
- Descontar do DARF o IR retido que consta nas notas de corretagem, e verificar o que já foi pago.
- Informar o custo das posições sem custo.
- Dizer o que é cada recebimento, marcar as despesas dedutíveis e os reembolsos e guardar os comprovantes.
- Confirmar o saldo das dívidas em 31/12 com o credor.
- Informar se houve desdobramento, bonificação ou amortização e se há aplicações no exterior.
- Em janeiro e depois de cada mudança de lei, conferir as regras na aba Regras.
- Informar a data de emissão quando um título comprado a partir de 2027 tiver sido emitido antes (mercado secundário): o app vai cobrar 5% nele.

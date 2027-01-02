# Impostos

A área Impostos estima o imposto de renda de uma pessoa física que mora no Brasil, no ano-calendário 2026, declarado em 2027 (o "IR 2027"). O ano escolhido na API é sempre o ano-calendário. É uma estimativa: valem os informes de rendimentos, as notas de corretagem e o programa da Receita.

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
- Em Bens e Direitos, ações, BDRs, fundos e ETFs entram pelo custo de aquisição (o da leitura de dezembro, ou o informado pelo dono), e o valor de mercado fica na dica. Os valores de 31/12 que esperam o informe podem ser confirmados de uma vez.
- Vendas em day trade entrarem no limite de R$ 20.000 da isenção de ações: o app soma, por cautela.
- Outras normas publicadas no fim de 2026: a primeira pesquisa não achou a Lei 15.588, então vale conferir se há mais.

## O que é calculado

- Imposto mensal de renda variável e cripto, com preço médio, day trade, compensação de prejuízos, isenções, DARF mínimo e vencimento (`src/api/tax-trades.ts`). As negociações são as lançadas, importadas, registradas à mão em Investimentos ou informadas pela corretora (`src/api/broker-trades.ts`; só algumas informam). Nas da corretora entram as taxas da B3 do pregão, rateadas pelo valor, e um pregão que liquidou mais que o listado gera um aviso (`src/api/b3-settlement.ts`).
- Carnê-leão sobre o valor recebido de pessoas físicas, por mês (`src/api/tax-calculator.ts`).
- Declaração completa e simplificada com o valor de cada campo derivado dos dados ou digitado pelo dono (`src/api/tax-calculator.ts`, `src/api/tax-fields.ts`).
- Rascunho de rendimentos, bens e direitos, dívidas, possíveis deduções e critérios de obrigatoriedade a partir dos dados do app (`src/api/tax-annual.ts`).
- Recebimentos por fonte pagadora, com o valor líquido que caiu na conta, e despesas de saúde, educação e PGBL para o dono confirmar; o que ele confirma entra na calculadora (`src/api/tax-history.ts`).
- Perguntas sobre o que não dá para derivar, cada uma com um identificador estável e o tipo de resposta (`src/api/tax-questions.ts`). As observações sem resposta ficam à parte, em `pending`.

## Demonstrativos de pagamento

O dono envia um ou vários PDFs de uma vez (`POST /api/taxes/payslips`) e cada arquivo recebe sua resposta: importado, repetido ou recusado com o motivo. A leitura fica em `src/pdf/payslip.ts` e a guarda em `src/api/payslips.ts`.

- É lido o leiaute com as colunas Vencimentos e Descontos: o adiantamento quinzenal, o fechamento do mês, as parcelas do 13º e, como "outro", o que vier à parte (férias, participação nos lucros). Outro leiaute, ou linhas que não somam os totais, são recusados. Os avisos de fechamento em falta olham só os fechamentos (com salário base ou desconto do adiantamento).
- Ficam guardados o mês, o dia do pagamento, o tipo, as rubricas (código, nome e valor), os totais, o nome e o CNPJ da empresa e o número de dependentes. O PDF, o nome da pessoa, a matrícula e a conta bancária não são guardados.
- Dois arquivos com o mesmo conteúdo contam uma vez, mesmo com bytes diferentes.
- O ano é o do dia do pagamento (regime de caixa).
- O 13º é tributado só na fonte: não entra na base anual e aparece nos rendimentos exclusivos, com o IR, o INSS e o PGBL dele.
- O adiantamento e o desconto dele se anulam e não contam. Vale refeição e contribuição assistencial não são dedutíveis.
- Rubrica que o app não conhece não conta em lugar nenhum até o dono dizer o que ela é, e a resposta pode ser trocada no demonstrativo. Num demonstrativo de 13º, o que ela for fica dentro do 13º. A lista das conhecidas está em `src/api/payslips.ts`.
- Dois demonstrativos da mesma empresa, tipo e dia de pagamento viram uma pergunta: apagar o que não vale ou manter todos.
- O crédito de salário de mesmo valor líquido, até 5 dias do pagamento, é ligado ao demonstrativo. A empresa sai da lista de recebimentos, que passa a mostrar só o que os demonstrativos não explicam.
- O app avisa quando falta o fechamento de um mês entre o primeiro e o último, o adiantamento de um fechamento que o desconta, ou uma parcela do 13º.

## Campos da calculadora

Cada campo tem o valor derivado e a origem dele. O que o dono digita vale no lugar, inclusive zero, até ele voltar ao derivado (`PUT /api/taxes/inputs` com `null`). Nos valores salvos antes dessa distinção, zero conta como em branco.

| Campo | De onde vem |
| --- | --- |
| Rendimentos tributáveis | demonstrativos, sem o 13º, e os recebimentos marcados como outra renda tributável, pelo valor líquido |
| IR retido, INSS | demonstrativos, sem o 13º |
| PGBL | demonstrativos e lançamentos confirmados no extrato; o teto de 12% é aplicado no cálculo |
| Despesas médicas | plano de saúde e odontológico dos demonstrativos e despesas confirmadas, menos reembolsos |
| Educação | despesas confirmadas, como de uma só pessoa |
| Dependentes | o demonstrativo mais recente do ano |
| Imposto já pago | DARF de carnê-leão ou imposto complementar pago de fevereiro do ano a janeiro do seguinte, e o DARF de carnê-leão marcado como pago |
| Recebido de pessoas físicas, por mês | créditos de quem foi marcado como carnê-leão; o digitado vale no lugar |
| Pensão alimentícia | só digitada |

Um DARF conta sozinho quando o texto do extrato diz carnê-leão ou traz o código 0190 ou 0246, ou quando o valor é o de um DARF de carnê-leão calculado. Para os outros pagamentos à Receita o app pergunta, porque podem ser quota da declaração anterior ou outro tributo. DAS do Simples Nacional fica de fora.

Um DARF do app fica pago quando há um pagamento à Receita do mesmo valor (com ou sem a multa do dia), feito depois do mês a que se refere, ou quando o dono o marca.

## Recebimentos

Os recebimentos que os demonstrativos não explicam aparecem por quem pagou. Pessoas físicas entram na lista quando pagam R$ 300 ou mais em três meses diferentes, como um aluguel ou um serviço; quem não entra pode ter o valor digitado no carnê-leão. O dono diz o que é cada um: salário, bolsa isenta (vai para os rendimentos isentos), outra renda tributável (entra na calculadora), carnê-leão ou não é renda. O que o extrato sugere ser bolsa também é perguntado.

## Bens em 31/12

Depois que o ano acaba, cada posição usa a última leitura de dezembro. O saldo de cada conta é o de hoje menos os lançamentos posteriores a 31/12, marcado como estimado. O dono pode digitar o valor do informe em 31/12 do ano e do anterior, que vale no lugar (`PUT /api/taxes/marks` com `type: 'value'`); salvar a linha confirma o valor mostrado que ainda pedia o informe. O que falta só é apontado depois que o ano acaba.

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
- O bruto, o imposto retido e o INSS de quem não tem demonstrativo importado; posições vendidas no ano em Bens e Direitos; os saldos das dívidas em 31/12.
- Operações em bolsa no critério de obrigatoriedade.

## Pendências do dono

- Conferir os informes de rendimentos de cada banco e corretora (saldo em 31/12, JCP bruto, cupons, fundos).
- Importar os demonstrativos de pagamento, ou digitar os rendimentos tributáveis de empresas; os de pessoas físicas vão no carnê-leão, para não somarem duas vezes.
- Informar a posição inicial e os prejuízos anteriores à primeira negociação, ou importar todo o histórico.
- Conferir a classe dos códigos terminados em 11 importados (FII, ETF ou unit).
- Descontar do DARF o IR retido que consta nas notas de corretagem, e verificar o que já foi pago.
- Informar o custo das posições sem custo.
- Dizer o que é cada recebimento, marcar as despesas dedutíveis e os reembolsos e guardar os comprovantes.
- Confirmar o saldo das dívidas em 31/12 com o credor.
- Informar se houve desdobramento, bonificação ou amortização e se há aplicações no exterior.
- Em janeiro e depois de cada mudança de lei, conferir as regras na aba Regras.
- Informar a data de emissão quando um título comprado a partir de 2027 tiver sido emitido antes (mercado secundário): o app vai cobrar 5% nele.

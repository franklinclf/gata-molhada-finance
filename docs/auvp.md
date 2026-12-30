# Fonte AUVP Financeiro

O AUVP Financeiro agrega as conexões do Meu Pluggy do dono e expõe os dados por uma API REST. O app lê essa API como uma segunda fonte, `auvp`, ao lado de `pluggy`. Sem `AUVP_API_KEY`, nada muda: o adaptador não é criado.

O AUVP preenche lacunas e costuma ser mais novo, mas o Pluggy guarda campos mais ricos (texto bruto, partes, fechamento da fatura) e vence os empates. A ordem de precedência é `pierre`, `pluggy`, `auvp`, `pdf` (`DEFAULT_SOURCE_PRIORITY`, `src/reconcile/run.ts`).

## Variáveis de ambiente

- `AUVP_API_KEY`: a chave, enviada só no cabeçalho `x-api-key`. Nunca vai para URL, mensagem de erro, resposta bruta guardada nem para a tela.
- `AUVP_BASE_URL` (opcional): o padrão é `https://financas-api.auvp.com.br`. O app recusa endereço que não seja https (só `http://localhost` e `http://127.0.0.1` passam, para teste), porque a chave viajaria aberta.
- Os nomes dos itens (o rótulo de cada banco) ficam no banco de dados, em Ajustes > Dados > Conexões. O id do item é o `item_id` que o AUVP mostra em cada conta (o id do item no Pluggy). `AUVP_LABELS` (`idDoItem:Rótulo,idDoItem:Rótulo`) só é lida uma vez, na primeira inicialização depois da migração 046, para copiar os nomes que já existiam. Depois disso, mudar a variável não tem efeito.

## Rótulos: como a conta do AUVP casa com a do Pluggy

O app junta a conta do AUVP e a do Pluggy numa conta só quando o banco é o mesmo (o rótulo, comparado sem maiúsculas, acentos e pontuação, `institutionKey`) e o tipo é o mesmo, e as duas têm transações em comum. Para um cartão sem transações em comum, vale o mesmo banco com os mesmos 4 últimos dígitos, desde que só um cartão do banco tenha esses dígitos. Um cartão com nomes de banco diferentes (a fatura em PDF diz "Bradesco", a conexão se chama "Bradescard") também é juntado quando os 4 últimos dígitos são iguais e as duas contas têm pelo menos 3 dias e valores em comum, ou, sem transações em comum, o mesmo nome. Contas correntes e poupanças sem transações em comum, e com nomes diferentes em cada fonte (uma diz "Conta da corretora", a outra "Conta Corrente"), são juntadas pelo número da conta (`account_number`, migração 053, só os dígitos; um número mascarado vale pelos dígitos que mostra, no mínimo 3, e um termina no outro). Quando mais de uma conta do banco termina nos mesmos dígitos (a conta do banco e a da corretora dividem um número), vale a que tem o mesmo saldo; sem desempate, ficam separadas. Uma conexão refeita no AUVP traz contas com ids novos; a conta antiga, que a leitura não listou mais, sai com suas transações e faturas quando uma conta da mesma fonte, instituição, tipo, nome e final foi listada (`supersededAccounts`, em `src/sync/sync.ts`), mesmo quando a trava que não remove contas demais numa leitura só estaria ativa. Os cartões de uma mesma fatura que o dono ligou a um cartão do app (a escolha ao importar) vão juntos para o mesmo cartão, mesmo que o id do cartão escolhido tenha mudado depois.

Os nomes que o AUVP dá são ruins (`bankName` "OUTROS", contas chamadas "itau" ou "gold"), por isso o rótulo vem das conexões salvas. Para casar, dê ao item do AUVP o mesmo nome da conexão do Pluggy. Exemplo, como aparece na lista de conexões:

```
Pluggy  Itaú     3f2a...
AUVP    Itaú     3f2a...
Pluggy  Nubank   91bc...
AUVP    Nubank   91bc...
```

Maiúsculas e acentos podem diferir (`ITAU` casa com `Itaú`), mas não use outro nome. Se o mesmo item do Pluggy aparece em dois itens do AUVP, dê o mesmo rótulo aos dois: a leitura mostra uma linha por rótulo e, nessa linha, vale a leitura mais nova.

Item sem nome nas conexões não é um erro. O app tenta um palpite, nesta ordem: `connector_name` do item (quando não é nulo), `bank_code` (por exemplo 341 vira Itaú, 260 vira Nubank), palavras do nome da conta (`itau`, `nubank`, `bradesco`...; contas de banco antes dos cartões, porque o cartão leva o nome do produto), o nome da conta de banco sem as palavras de razão social ("XPTO PAY INSTITUICAO DE PAGAMENTO S.A." vira "XPTO PAY"), o rótulo de outra conexão do mesmo banco e, sem nada disso, `AUVP <início do id>`. Uma conexão só com cartões (sem `bank_code` e com nomes de produto) usa o ícone do conector: o número em `connector_image_url` (`.../603.svg`) é o `connector_id` do conector do banco (603, Bradesco), então ela leva o rótulo da conexão que tem esse conector. Dois itens com o mesmo `connector_id` ou o mesmo ícone também contam como o mesmo banco. Cada item palpitado gera um aviso no relatório da leitura e aparece em "Itens do AUVP sem nome", na lista de conexões, com o palpite já no campo de nome. Um item salvo que o AUVP deixou de listar aparece como "não existe mais no AUVP", com o botão "Remover daqui".

## Atualizar agora e a cota

`POST /items/resync` pede ao AUVP que importe de novo os últimos 90 dias de todas as conexões e, quando a conexão permite, busque dados novos no banco. O AUVP aceita um pedido por 24 horas: o aceite é 202, e o uso da cota é 429 com `nextAvailableAt`. `GET /items/resync` diz se há cota (`available`, `lastRequestedAt`, `nextAvailableAt`).

A reimportação não muda o `last_updated_at` de um item quando o banco não tem nada novo, então ele não serve para saber que o AUVP terminou. O app olha os campos `sync_stage`, `sync_started_at` e `sync_finished_at` de `GET /items`: quando o fim de alguma importação muda, o observador lê tudo de novo, mesmo que o pedido tenha sido feito no site do AUVP.

- `POST /api/sources/refresh` pede a atualização a toda fonte que aceita pedido por API (hoje só o AUVP; o Meu Pluggy não, porque só o app dele atualiza os itens compartilhados). Responde `{ requested, blocked, failed }`: 202 quando alguma fonte aceitou, 200 quando todas estão sem cota (`blocked` traz `nextAvailableAt`), 502 quando nenhuma aceitou nem bloqueou, 503 quando nenhuma fonte aceita pedido. Depois do aceite, o observador confere a fonte a cada 15 segundos por 10 minutos (`Observer.boost`). Dois cliques ao mesmo tempo mandam um pedido só.
- `GET /api/sources/refresh` devolve `{ sources: [{ source, available, lastRequestedAt, nextAvailableAt }] }`. Se a leitura da cota falha, a fonte aparece como disponível, e o pedido em si responde a cota real.
- `GET /api/freshness` ganhou o campo `refreshOnDemand` (ids das fontes que aceitam pedido). Os outros campos não mudaram.
- Em Ajustes > Dados > Fontes e conferência, o botão "Atualizar bancos (AUVP)" aparece quando `refreshOnDemand` não está vazio. Depois do aceite, a página diz quantas conexões o AUVP já importou, depois que o app está lendo e, no fim, que terminou. Passados 10 minutos sem isso, diz que falhou e quantas ficaram prontas. Com a cota gasta, o botão fica desligado e a página diz "Disponível de novo em <hora>". Os botões do Meu Pluggy continuam, para bancos que o AUVP não cobre.
- `GET /api/sources/status` devolve, por fonte, `{ source, running, finishedAt, error, failedAccounts, refresh, items }`. É o estado em memória (some num reinício) e não fala com o AUVP. `items` traz, por conexão, `loading`, `ok`, `partial` (o limite mensal do Open Finance acabou para algum produto) ou `failed`, com o motivo. Uma importação parada há mais de 15 minutos e uma leitura do app que passa de 5 minutos viram falha.

## O que o adaptador lê

- `GET /accounts`: contas. Conta oculta (`hidden`) ou que não está `ACTIVE` é ignorada, com as transações dela. Tipos que o app não modela (investimento) viram aviso. O id guardado é `external_id` (o id da conta no Pluggy). Em cartão, `balance` é o limite usado (positivo), a mesma leitura do Pluggy. Limite, disponível, pagamento mínimo e vencimento vêm de `credit_account_data`. Os 4 últimos dígitos vêm de `number`, só em cartão.
- `GET /items`: a hora de leitura de cada item (`last_updated_at`), a próxima leitura automática e o fim do consentimento. Entra em Fontes e conferência como uma linha por rótulo. É a leitura barata que o observador repete a cada 5 minutos.
- `GET /accounts/connection-health`: por item, `needsReconnect` e o estágio da leitura. "Precisa reconectar", estágio `PARTIAL` e o código `TRANSACTIONS_IMPORT_FAILED` viram avisos no relatório da leitura e em "Algo nos dados não fecha" (chave `connection_issues:auvp` em `settings`, trocada a cada leitura das contas). Falha ao ler a saúde só gera um aviso.
- `GET /transactions`, por conta, duas passadas: a padrão, que deixa de fora as transferências entre contas do dono, e a com `includeInternalTransfers=true`, que devolve só essas. O resultado das duas é juntado. A janela vai de `since` até 400 dias à frente, porque o AUVP devolve parcelas futuras, que ficam `pending`. O valor já vem com sinal (saída negativa). `ignore` e orçamentos do AUVP não são lidos: quem decide é o app. As tags são lidas só para saber quais o dono pôs (veja Tags no AUVP).
- `GET /investments`: as posições de todas as conexões (`positions`, com `value_date` como a data dos números, `invested` como valor aplicado quando existe e `item_id` como o item do Pluggy) e `by_institution`, que dá o nome e o ícone de cada conexão. Uma conexão que só tem posições (a de corretora) leva o rótulo da conexão do mesmo banco, achada pelo ícone do conector, com o aviso de sempre para dar o nome em Fontes > Conexões. Os totais da resposta (`total_balance`, `by_type`) não são lidos, porque somam uma conta duas vezes quando ela chega por duas conexões. A junção com as posições do Meu Pluggy está em docs/web.md, em Investimentos.
- `GET /loans`: os contratos de crédito de todas as conexões (empréstimo, financiamento, cheque especial). O AUVP não traz o dia da primeira parcela, que o app usa para ligar o empréstimo cadastrado ao contrato: ele é calculado como o vencimento da próxima parcela, voltando tantos meses quanto parcelas pagas. O mesmo contrato pode vir também do Meu Pluggy: `mergeContracts` (`src/core/loan-merge.ts`) junta os dois (mesma instituição, tipo, data e valor do contrato; cheque especial só pela instituição), vale o de data de referência mais nova, depois a fonte de `SOURCE_PRIORITY`, e o que o vencedor não diz vem do outro.
- **Operação e partes de cada transação:** `operation_type` (PIX, TED, BOLETO, PAGAMENTO, RESGATE_APLIC_FINANCEIRA...: o mesmo vocabulário do Meu Pluggy) vira `parties.operation`, e `payment_data.payer` e `receiver` viram as partes. O AUVP mascara o documento (`***.555.666-**`): o app usa os seis dígitos do meio para distinguir pessoas, sem guardar os quatro últimos, e o hash dessas partes começa com `m_` (`MASKED_PREFIX` em `src/core/parties.ts`), então nunca é igual ao hash do documento inteiro que o Meu Pluggy dá para a mesma pessoa. O dono é descoberto separadamente em cada tipo de hash (`peopleIn` em `src/api/scope.ts`), então um Pix para si mesmo é reconhecido com qualquer das duas fontes. Transações que o AUVP já tinha gravado ganham as partes quando entram de novo na janela de leitura; as mais antigas continuam com as do Meu Pluggy enquanto ele existir. Não há código de categoria do estabelecimento (MCC) no AUVP.
- `GET /categories`: nomes das categorias do Pluggy em português. A tabela de `src/ai/source-map.ts` traduz esses nomes para as categorias do app (os nomes em inglês do Meu Pluggy e os em português do AUVP caem nas mesmas categorias). Um nome que a tabela não conhece vai ao modelo, como qualquer rótulo desconhecido. A grafia em português da árvore do Pluggy foi escrita de memória e não foi conferida com a API real.
- `GET /bills/account/<id>`: faturas do cartão. Fatura `OPEN` é ignorada, porque o total ainda cresce.

## Id da transação e leitura repetida

O AUVP não expõe o id da transação no Pluggy, e o `id` dele muda quando ele reimporta. O id guardado é um hash de conta, dia (de Brasília), valor em centavos e texto normalizado, mais um contador para cobranças iguais no mesmo dia (dois cafés de mesmo valor são dois registros). Se o texto ou o dia mudam no AUVP, o registro antigo some na limpeza e o novo entra, como já acontece no Pluggy quando uma pendente vira lançada.

## Limites encontrados

- O histórico do AUVP tem cerca de 90 dias, mais o que ele guarda desde a conexão. Por isso a leitura declara `coveredFrom` (o maior entre o início pedido e 90 dias atrás), e a limpeza do que a fonte deixou de listar nunca remove registros anteriores a isso. Uma resposta vazia é tratada como leitura normal, e a trava de `pruneUnseenSourceTransactions` ainda impede esvaziar uma conta.
- Não há id externo da transação no Pluggy (veja acima), então a junção com o Pluggy é por dia, valor e texto, como entre qualquer duas fontes.
- Um mesmo cartão pode aparecer duas vezes, em dois itens. O app já trata como cópia (mesmo tipo, 4 dígitos e nome) e usa a de leitura mais nova.
- `close_date` das faturas vem vazio. A fatura guarda `closingDate` nulo, e os ciclos usam o fechamento estimado (7 dias antes do vencimento), como fazem quando o Pluggy não informa.
- Empréstimos não são expostos pela API. Continuam sendo cadastrados à mão em Empréstimos.
- O 202 do pedido só diz que o AUVP aceitou: quanto ele demora para ler os bancos é com ele, e a página acompanha por até 10 minutos.
- Não verificado: nenhum teste usou uma chave real nem um navegador. A forma das respostas vem das amostras descritas na tarefa, e os testes usam dados inventados.

## Reler tudo

"Reler tudo" (Ajustes > Dados) usa a primeira fonte que aceita atualização: o Pluggy, quando ele está configurado, senão o AUVP. Com as duas fontes, ele relê só o Pluggy.

## Tags no AUVP (escrita)

No AUVP o dono categoriza cada transação à mão, com tags. O app já categoriza sozinho, então pode escrever a categoria dele de volta como tag. É a única escrita do app no AUVP, e vem desligada.

### O que é escrito

- O nome da tag é a categoria que o app mostra, sem espaços nas pontas. A tag que falta no AUVP é criada antes, com uma cor de uma paleta fixa escolhida pelo nome (a mesma cor sempre). Uma tag que já existe com o mesmo nome (sem diferença de maiúsculas e acentos) é reaproveitada.
- Ficam de fora: transação ignorada no app e transação sem categoria. Uma transação com papel (pagamento de fatura, transferência entre contas, investimento, pagamento de empréstimo, que não são gasto) recebe a tag com o nome do papel, para nenhum registro ficar sem tag.
- Exceção ao nome do papel: dinheiro mandado para uma conta de investimento aparece no app como "Investimentos", mas, quando o AUVP marca o registro como transferência interna e a fonte diz que é entre contas do dono, a tag é "Transferência entre minhas contas". A compra feita na outra conta tem a própria tag de investimento.
- A janela vai de 90 dias atrás até 400 dias à frente (parcelas futuras) e nunca começa antes de `DATA_START`.

### Regras de segurança

- Tag que o app pôs e o dono tirou não é colocada de novo.
- Transação que já tem qualquer tag no AUVP que o app não pôs nunca é alterada. Tag que o app não consegue ler como número de tag também conta como do dono.
- O app guarda o que escreveu em `settings` (`auvp_tags:applied`: impressão digital da transação para o nome da tag, no máximo 5000 entradas, as mais antigas saem primeiro). Se as únicas tags da transação são as que o app pôs (mesmo nome) e a categoria mudou, o app tira a tag antiga e põe a nova. A antiga sai primeiro: se a nova falhar, a transação fica sem tag e a próxima rodada marca de novo.
- O id numérico do AUVP muda quando ele reimporta, então nunca é guardado. Em cada rodada o app lista as transações, calcula a mesma impressão digital que usa na leitura (conta, dia, centavos, texto normalizado e contador) e liga o id de agora ao registro do app, e daí à transação canônica.
- Pedidos um de cada vez, com pausa de 150 ms entre as escritas, no máximo 200 escritas por rodada (uma troca gasta 2). No primeiro 429 a rodada para e o resto fica para a próxima. Cinco falhas seguidas também param a rodada. Rodar de novo não repete nada: o que já está certo é pulado.
- A chave nunca aparece em resposta, aviso ou registro.

### Como ligar e usar

Só existe com `AUVP_API_KEY`. Em Ajustes > Dados, o cartão "Tags no AUVP" tem "Ver o que seria aplicado" (tags por quantidade, tags a criar, o que fica de fora e por quê, e até 20 exemplos), "Aplicar agora" (liga depois da prévia e pede confirmação com os números) e o interruptor "Aplicar sozinho depois de cada leitura" (desligado por padrão). No modo automático, depois de uma leitura do `auvp` que terminou sem erro, o app lista, planeja e aplica em segundo plano, com o mesmo teto. Leitura que falhou não dispara nada, e uma falha na aplicação nunca derruba a leitura. O resultado (hora, números, erro) fica em `auvp_tags:last_run`. A prévia sempre lê o AUVP de novo, e "Aplicar agora" também refaz o plano na hora, porque os ids do AUVP só servem logo depois da lista.

### Rotas

- `GET /api/auvp/tags`: `{ auto, remembered, lastRun, plan }`. Com `?plan=0` devolve só o estado salvo, sem falar com o AUVP. 502 `plan_failed` se o AUVP não responde.
- `POST /api/auvp/tags/apply` com `{ "confirm": true }`: refaz o plano e aplica. Sem `confirm` é 400, e 409 se já há uma rodada em andamento. Devolve `{ auto, remembered, lastRun, plan, result }`.
- `PUT /api/auvp/tags/auto` com `{ "enabled": true|false }`.
- As três respondem 404 sem `AUVP_API_KEY` e exigem sessão como as demais.

### Não verificado

Nenhum teste usou uma chave real. Os formatos abaixo vêm das descrições do MCP do AUVP e de amostras, e podem estar errados:

- `GET /tags` (`{ tags: [{ id, name, color, status }] }` ou uma lista) e o campo `tagIds` das transações. `transaction_tags` é lido com algumas grafias (`tagId`, `tag_id`, `tag.id`); uma entrada ilegível conta como tag do dono.
- `POST /tags` com `{ name, color }` (cor em hexadecimal) e resposta com o `id` da tag nova (a tag sozinha ou dentro de `tag`/`data`). Se a resposta não trouxer o id, a rodada para com uma mensagem clara e não escreve nada.
- `POST /transactions/{id}/tags` e `DELETE /transactions/{id}/tags`, os dois com `{ tagIds: [...] }` no corpo. Se o AUVP ignorar o corpo do `DELETE`, a troca de tag falha e aparece como erro da transação.
- O limite de pedidos do AUVP e o tamanho máximo do nome da tag.

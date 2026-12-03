# Fonte AUVP Financeiro

O AUVP Financeiro agrega as conexões do Meu Pluggy do dono e expõe os dados por uma API REST. O app lê essa API como uma segunda fonte, `auvp`, ao lado de `pluggy`. Sem `AUVP_API_KEY`, nada muda: o adaptador não é criado.

O AUVP preenche lacunas e costuma ser mais novo, mas o Pluggy guarda campos mais ricos (texto bruto, partes, fechamento da fatura) e vence os empates. A ordem de precedência é `pierre`, `pluggy`, `auvp`, `pdf` (`DEFAULT_SOURCE_PRIORITY`, `src/reconcile/run.ts`).

## Variáveis de ambiente

- `AUVP_API_KEY`: a chave, enviada só no cabeçalho `x-api-key`. Nunca vai para URL, mensagem de erro, resposta bruta guardada nem para a tela.
- `AUVP_BASE_URL` (opcional): o padrão é `https://financas-api.auvp.com.br`. O app recusa endereço que não seja https (só `http://localhost` e `http://127.0.0.1` passam, para teste), porque a chave viajaria aberta.
- `AUVP_LABELS` (opcional, mas recomendada): `idDoItem:Rótulo,idDoItem:Rótulo`. O id do item é o `item_id` que o AUVP mostra em cada conta (o id do item no Pluggy). O corte é no primeiro `:`, então o rótulo pode ter dois pontos.

## Rótulos: como a conta do AUVP casa com a do Pluggy

O app junta a conta do AUVP e a do Pluggy numa conta só quando o banco é o mesmo (o rótulo, comparado sem maiúsculas, acentos e pontuação, `institutionKey`) e o tipo é o mesmo, e as duas têm transações em comum. Para um cartão sem transações em comum, vale o mesmo banco com os mesmos 4 últimos dígitos, desde que só um cartão do banco tenha esses dígitos.

Os nomes que o AUVP dá são ruins (`bankName` "OUTROS", contas chamadas "itau" ou "gold"), por isso o rótulo vem de `AUVP_LABELS`. Para casar, use em `AUVP_LABELS` o mesmo nome que está em `PLUGGY_ITEMS`. Exemplo:

```
PLUGGY_ITEMS=Itaú:3f2a...,Nubank:91bc...
AUVP_LABELS=3f2a...:Itaú,91bc...:Nubank
```

Maiúsculas e acentos podem diferir (`ITAU` casa com `Itaú`), mas não use outro nome. Se o mesmo item do Pluggy aparece em dois itens do AUVP, dê o mesmo rótulo aos dois: a leitura mostra uma linha por rótulo e, nessa linha, vale a leitura mais nova.

Item que não está em `AUVP_LABELS` não é um erro. O app tenta um palpite, nesta ordem: `connector_name` do item (quando não é nulo), `bank_code` (por exemplo 341 vira Itaú, 260 vira Nubank), palavras do nome da conta (`itau`, `nubank`, `bradesco`...) e, sem nada disso, `AUVP <início do id>`. Cada item palpitado gera um aviso no relatório da leitura com a linha `AUVP_LABELS=<id>:<nome>` pronta para copiar.

## Atualizar agora e a cota

`POST /items/resync` pede ao AUVP que leia todos os bancos. O AUVP aceita um pedido por 24 horas: o aceite é 202, e o uso da cota é 429 com `nextAvailableAt`. `GET /items/resync` diz se há cota (`available`, `lastRequestedAt`, `nextAvailableAt`).

- `POST /api/sources/refresh` pede a atualização a toda fonte que aceita pedido por API (hoje só o AUVP; o Meu Pluggy não, porque só o app dele atualiza os itens compartilhados). Responde `{ requested, blocked, failed }`: 202 quando alguma fonte aceitou, 200 quando todas estão sem cota (`blocked` traz `nextAvailableAt`), 502 quando nenhuma aceitou nem bloqueou, 503 quando nenhuma fonte aceita pedido. Depois do aceite, o observador confere a fonte a cada 15 segundos por 10 minutos (`Observer.boost`). Dois cliques ao mesmo tempo mandam um pedido só.
- `GET /api/sources/refresh` devolve `{ sources: [{ source, available, lastRequestedAt, nextAvailableAt }] }`. Se a leitura da cota falha, a fonte aparece como disponível, e o pedido em si responde a cota real.
- `GET /api/freshness` ganhou o campo `refreshOnDemand` (ids das fontes que aceitam pedido). Os outros campos não mudaram.
- Em Ajustes > Dados > Fontes e conferência, o botão "Atualizar agora" (primário) aparece quando `refreshOnDemand` não está vazio. Ele pede a atualização, a página consulta `/api/freshness` a cada 4 segundos e cada linha mostra "esperando o AUVP", "lendo os dados" e "lido agora". Com a cota gasta, o botão fica desligado e a página diz "Disponível de novo em <hora>". Os botões do Meu Pluggy continuam, para bancos que o AUVP não cobre.

## O que o adaptador lê

- `GET /accounts`: contas. Conta oculta (`hidden`) ou que não está `ACTIVE` é ignorada, com as transações dela. Tipos que o app não modela (investimento) viram aviso. O id guardado é `external_id` (o id da conta no Pluggy). Em cartão, `balance` é o limite usado (positivo), a mesma leitura do Pluggy. Limite, disponível, pagamento mínimo e vencimento vêm de `credit_account_data`. Os 4 últimos dígitos vêm de `number`, só em cartão.
- `GET /items`: a hora de leitura de cada item (`last_updated_at`), a próxima leitura automática e o fim do consentimento. Entra em Fontes e conferência como uma linha por rótulo. É a leitura barata que o observador repete a cada 5 minutos.
- `GET /accounts/connection-health`: por item, `needsReconnect` e o estágio da leitura. "Precisa reconectar", estágio `PARTIAL` e o código `TRANSACTIONS_IMPORT_FAILED` viram avisos no relatório da leitura e em "Algo nos dados não fecha" (chave `connection_issues:auvp` em `settings`, trocada a cada leitura das contas). Falha ao ler a saúde só gera um aviso.
- `GET /transactions`, por conta, duas passadas: a padrão, que deixa de fora as transferências entre contas do dono, e a com `includeInternalTransfers=true`, que devolve só essas. O resultado das duas é juntado. A janela vai de `since` até 400 dias à frente, porque o AUVP devolve parcelas futuras, que ficam `pending`. O valor já vem com sinal (saída negativa). `ignore`, tags e orçamentos do AUVP não são lidos: quem decide é o app.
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

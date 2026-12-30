import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evidenceRole } from '../../src/api/roles.ts';
import { assetTitle, titleOf, type TitleInput } from '../../src/core/title.ts';

const t = (over: Partial<TitleInput>): TitleInput => ({ description: 'X', amount: -1000, role: null, operation: null, counterparty: null, ...over });

test('card bill payments have one name whatever the bank wrote', () => {
  for (const description of ['PAGTO. POR DEB EM C/C', 'Pagamento recebido', 'PAGAMENTO COM SALDO', 'GASTOS CARTAO DE CREDITO - DOCTO: 3990288', 'PAGAMENTO RECEBIDO - OBRI']) {
    assert.equal(titleOf(t({ description, role: 'card_payment', amount: description.startsWith('GASTOS') ? -50000 : 50000 })), 'Pagamento de fatura');
  }
});

test('a Pix, a TED and a boleto say direction and who, with the name cleaned', () => {
  assert.equal(titleOf(t({ description: 'Transferência enviada pelo Pix|RICARLA MARIA AMARO DE OLIVEIRA', operation: 'PIX', counterparty: { name: 'RICARLA MARIA AMARO DE OLIVEIRA' } })), 'Pix enviado · Ricarla Maria Amaro de Oliveira');
  assert.equal(titleOf(t({ description: 'Pix recebido', amount: 5000, operation: 'PIX', counterparty: { name: 'JOAO SILVA' } })), 'Pix recebido · Joao Silva');
  assert.equal(titleOf(t({ description: 'Pix Key Transfer', operation: 'PIX' })), 'Pix enviado');
  assert.equal(titleOf(t({ description: 'TED enviada', operation: 'TED', counterparty: { name: 'ACME LTDA' } })), 'TED enviada · Acme');
  assert.equal(titleOf(t({ description: 'Pagamento de boleto Receita Federal', operation: 'BOLETO' })), 'Pagamento de boleto · Receita Federal');
});

test('the operation is read from the text when the source does not say it', () => {
  assert.equal(titleOf(t({ description: 'Transferência enviada pelo Pix|Maria Souza' })), 'Pix enviado · Maria Souza');
  assert.equal(titleOf(t({ description: 'TED recebida|Empresa X', amount: 90000 })), 'TED recebida · Empresa X');
});

test('transfers between your accounts and investments have fixed names, by direction', () => {
  assert.equal(titleOf(t({ role: 'own_transfer' })), 'Transferência para suas contas');
  assert.equal(titleOf(t({ role: 'own_transfer', amount: 100 })), 'Transferência de suas contas');
  assert.equal(titleOf(t({ role: 'investment', description: 'Aplicação APL APLIC AUT MAIS' })), 'Aplicação automática do saldo');
  assert.equal(titleOf(t({ role: 'investment', description: 'CONTA REMUNERADA - RESGATE APLICAÇÃO', amount: 2000 })), 'Resgate automático do saldo');
  assert.equal(titleOf(t({ role: 'investment', description: 'Resgate RDB', amount: 2000 })), 'Resgate');
  assert.equal(titleOf(t({ role: 'investment', description: 'Lucro', amount: 236 })), 'Rendimento');
});

test('bank charges are named the same way, and a shop keeps its cleaned name', () => {
  assert.equal(titleOf(t({ description: 'CUSTO TRANS. EXTERIOR-IOF' })), 'IOF');
  assert.equal(titleOf(t({ description: 'MULTA CONTRATUAL DE ATRAS' })), 'Multa por atraso');
  assert.equal(titleOf(t({ description: 'ESTORNO AUTOMATICO MULTA', amount: 443 })), 'Estorno de multa');
  assert.equal(titleOf(t({ description: 'DL*UberRidesSao PauloBRA' })), 'Uber');
  assert.equal(titleOf(t({ description: 'Lucro', amount: 236 })), 'Rendimento');
  assert.equal(titleOf(t({ description: 'IFD*PIZZARIA DO ZE' })), 'iFood');
});

test('the fees a broker charges and the interest on an idle balance read as one name each', () => {
  for (const description of ['Liq Bolsa Vista Tx Tta B3 Pregao 04 12 2026 Exec', 'Liq Bolsa Vista Tx Emol B3 Pregao 04 12 2026 Exec', 'Liq Bolsa Vista Tx Ccp B3 Pregao 04 12 2026 Exec']) assert.equal(titleOf(t({ description, amount: -100 })), 'Taxas da B3');
  assert.equal(titleOf(t({ description: 'Irrf Lei 11 033 04 Acao Day Trade', amount: -1 })), 'IRRF');
  assert.equal(titleOf(t({ description: 'Credito Remuneracao', amount: 1 })), 'Remuneração da conta');
});

test('a credit that is the money going into a piggy bank reads as an aporte', () => {
  assert.equal(titleOf(t({ description: 'Fintech Payment Optimization Piggybank', role: 'investment', amount: 247157 })), 'Aporte no cofrinho');
  assert.equal(titleOf(t({ description: 'Resgate Cofrinho', role: 'investment', amount: -1000 })), 'Resgate do cofrinho');
});

test('a piggy bank redemption is a credit too: the operation tells it from an aporte', () => {
  const credit = { description: 'Fintech_Payment_optimization_piggybank', amount: 123400, counterparty: null, role: 'investment' as const };
  assert.equal(titleOf({ ...credit, operation: 'RESGATE_APLIC_FINANCEIRA' }), 'Resgate do cofrinho');
  assert.equal(titleOf({ ...credit, operation: 'APLICACAO_FINANCEIRA' }), 'Aporte no cofrinho');
  assert.equal(titleOf({ ...credit, operation: null }), 'Aporte no cofrinho');
  assert.equal(titleOf({ ...credit, amount: -123400, operation: 'APLICACAO_FINANCEIRA' }), 'Aporte no cofrinho', 'a stated application stays one');
});

test('what a piggy bank pays is named a yield, not an aporte', () => {
  const credit = { description: 'Fintech_Payment_optimization_piggybank', amount: 102, counterparty: null };
  assert.equal(titleOf({ ...credit, role: null, operation: 'RENDIMENTO_APLIC_FINANCEIRA' }), 'Rendimento do cofrinho');
  assert.equal(titleOf({ ...credit, role: 'investment', operation: 'APLICACAO_FINANCEIRA' }), 'Aporte no cofrinho');
});

test('a broker line about one asset says the move and the asset, and its taxes read beside it', () => {
  assert.equal(assetTitle('VENDA - CDB BANCO TESTE S.A. - Venc: 01/01/2030 CDB000XX0AA'), 'Resgate · CDB Banco Teste');
  assert.equal(assetTitle('EMISSAO - LCA BANCO TESTE S.A. - Venc: 01/01/2030 X'), 'Aplicação · LCA Banco Teste');
  assert.equal(assetTitle('IRRF - CDB BANCO TESTE S.A. - Venc: 01/01/2030 CDB000XX0AA'), 'IR · CDB Banco Teste');
  assert.equal(assetTitle('IOF - CDB BANCO TESTE - Venc: 01/01/2030'), 'IOF · CDB Banco Teste');
  assert.equal(assetTitle('COMPRA - LOJA EXEMPLO'), null);
  assert.equal(assetTitle('IOF - compra internacional'), null);
});

test('the sale of a title is an investment move by its own words, whatever the source calls it', () => {
  assert.equal(evidenceRole('Same person transfer', 'VENDA - CDB BANCO TESTE S.A. - Venc: 01/01/2030'), 'investment');
  assert.equal(evidenceRole('Same person transfer', 'IRRF - CDB BANCO TESTE S.A. - Venc: 01/01/2030'), null);
  assert.equal(titleOf({ description: 'VENDA - CDB BANCO TESTE - Venc: 01/01/2030', amount: 50_000, role: 'investment', operation: null, counterparty: null }), 'Resgate · CDB Banco Teste');
});

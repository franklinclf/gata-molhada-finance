// Synthetic payloads shaped like the AUVP Financeiro API responses. No real data: every id, name and amount is invented.

export const ITEM_A = '0a0a0a0a-0000-4000-8000-00000000000a';
export const ITEM_B = '0b0b0b0b-0000-4000-8000-00000000000b';

export const auvpCard = {
  id: 501,
  name: 'gold',
  external_name: 'Cartao Exemplo Gold',
  external_id: 'ext-card-1',
  type: 'CREDIT',
  subtype: 'CREDIT_CARD',
  balance: 710.66,
  number: '4321',
  item_id: ITEM_A,
  connector_id: 900,
  bank_code: '341',
  status: 'ACTIVE',
  hidden: false,
  credit_account_data: {
    available_limit: '1289.34',
    total_limit: '2000',
    balance_due_date: '2026-11-15T03:00:00.000Z',
    balance_minimum_payment: '4.86',
    brand: 'MASTERCARD',
    level: 'GOLD',
    balance_close_date: null,
    closing_day: null,
    due_day: null,
  },
  banking_account_data: null,
  last_synced_at: '2026-10-26T14:00:00.000Z',
  first_sync_date: '2026-07-20T10:00:00.000Z',
};

export const auvpBank = {
  id: 502,
  name: 'itau',
  external_name: 'Conta Corrente',
  external_id: 'ext-bank-1',
  type: 'BANK',
  subtype: 'CHECKING_ACCOUNT',
  balance: '1523.45',
  number: '00012345-6',
  item_id: ITEM_A,
  connector_id: 900,
  bank_code: '341',
  status: 'ACTIVE',
  hidden: false,
  credit_account_data: null,
  banking_account_data: { closing_balance: '1523.45', automatically_invested_balance: '0', transfer_number: '0001/12345-6' },
  last_synced_at: '2026-10-26T14:00:00.000Z',
  first_sync_date: '2026-07-20T10:00:00.000Z',
};

export const auvpHidden = { ...auvpBank, id: 503, external_id: 'ext-bank-hidden', hidden: true };
export const auvpInactive = { ...auvpBank, id: 504, external_id: 'ext-bank-inactive', status: 'DISABLED' };
export const auvpInvestment = { ...auvpBank, id: 505, external_id: 'ext-invest-1', type: 'BANK', subtype: 'INVESTMENT' };

/** A card of another bank, on its own item, with no label configured. */
export const auvpOtherCard = {
  ...auvpCard,
  id: 601,
  name: 'nubank',
  external_name: 'Roxinho',
  external_id: 'ext-card-2',
  number: '8765',
  item_id: ITEM_B,
  connector_id: 901,
  bank_code: null,
};

export const accountsBody = (accounts: unknown[] = [auvpCard, auvpBank]) => ({ accountsSummary: { total: accounts.length }, accounts, monthlyInvoices: [] });

export const auvpItem = (itemId: string, extra: Record<string, unknown> = {}) => ({
  item_id: itemId,
  status: 'UPDATED',
  connector_id: 900,
  connector_name: null,
  pluggy_status: 'UPDATED',
  execution_status: 'SUCCESS',
  last_updated_at: '2026-10-26T14:00:00.000Z',
  sync_stage: 'DONE',
  next_auto_sync_at: '2026-10-27T14:00:00.000Z',
  consent_expires_at: '2027-01-20T12:00:00.000Z',
  consent_revoked_at: null,
  status_detail: null,
  ...extra,
});

export const auvpTx = (id: number, extra: Record<string, unknown> = {}) => ({
  id,
  amount: -19.9,
  type: 'DEBIT',
  date: '2026-10-20T03:00:00.000Z',
  description: 'Padaria Exemplo',
  categoryId: 7,
  accountId: 502,
  ignore: false,
  is_internal_transfer: false,
  transfer_pair_id: null,
  installment_group_id: null,
  transaction_credit_data: null,
  observations: null,
  tagIds: [],
  budget: null,
  ...extra,
});

export const txPage = (transactions: unknown[], page = 1, totalPages = 1) => ({
  totals: {},
  filtered: {},
  pagination: { page, limit: 100, totalCount: transactions.length, totalPages },
  transactions,
});

export const categoriesBody = {
  categories: [
    { category_id: 7, description: 'Supermercado', type: 'pluggy' },
    { category_id: 8, description: 'Transferência mesma titularidade - PIX', type: 'pluggy' },
    { category_id: 9, description: 'Restaurantes, bares e lanchonetes', type: 'pluggy' },
    { category_id: 10, description: 'Pagamento de cartão de crédito', type: 'pluggy' },
  ],
};

export const auvpBill = {
  external_id: 'ext-bill-1',
  due_date: '2026-11-15T03:00:00.000Z',
  total_amount: '2260.74',
  minimum_payment_amount: '226.07',
  close_date: null,
  status: 'CLOSED',
  paid_amount: '0',
  user_account_id: 501,
};

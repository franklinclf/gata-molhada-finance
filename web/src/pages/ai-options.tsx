import { useEffect, useState } from 'preact/hooks';
import { Button } from '../ds.tsx';
import { ApiError, api, type AiOptionsView } from '../api.ts';
import { Info } from '../Info.tsx';
import { useLoad } from '../hooks.ts';
import { Loading } from '../ui.tsx';

const INFO = 'O que você escolher aqui vale no lugar do que está no servidor (AI_ENABLED, AI_MODEL e as outras variáveis), a partir da próxima rodada, sem reiniciar. Deixe um campo igual ao padrão para voltar ao valor do servidor.\nA chave da OpenRouter continua só no servidor.';

type Form = { enabled: boolean; model: string; fallbackModel: string; matchModel: string; budget: string };

const formOf = (view: AiOptionsView): Form => ({ enabled: view.effective.enabled, model: view.effective.model, fallbackModel: view.effective.fallbackModel, matchModel: view.effective.matchModel, budget: String(view.effective.monthlyBudgetUsd) });

export function AiOptionsCard({ onSaved }: { onSaved: () => void }) {
  const options = useLoad(() => api.aiOptions(), []);
  const [form, setForm] = useState<Form | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (options.data) setForm(formOf(options.data));
  }, [options.data]);
  if (!options.data || !form) return <section class="panel"><Loading error={options.error} /></section>;
  const view = options.data;
  const budget = Number(form.budget.replace(',', '.'));
  const budgetOk = form.budget.trim() !== '' && Number.isFinite(budget) && budget >= 0 && budget <= 1000;
  const changed = JSON.stringify(form) !== JSON.stringify(formOf(view));
  const save = async () => {
    setBusy(true);
    setMessage(null);
    try {
      await api.saveAiOptions({ enabled: form.enabled, model: form.model.trim(), fallbackModel: form.fallbackModel.trim(), matchModel: form.matchModel.trim(), monthlyBudgetUsd: budget });
      options.reload();
      onSaved();
      setMessage('Salvo. Vale a partir da próxima rodada.');
    } catch (e) {
      setMessage(e instanceof ApiError && e.message === 'reauth_required' ? 'Para mudar a IA, entre de novo com a senha e o código ou com uma passkey (use "Sair" e entre).' : e instanceof Error ? e.message : 'Não foi possível salvar.');
    } finally {
      setBusy(false);
    }
  };
  const field = (label: string, key: 'model' | 'fallbackModel' | 'matchModel', hint: string) => (
    <label class="field">
      <span class="muted">{label}</span>
      <input aria-label={label} placeholder="fornecedor/modelo" value={form[key]} maxLength={80} onInput={(e) => setForm({ ...form, [key]: (e.currentTarget as HTMLInputElement).value })} />
      <span class="muted small">{hint}</span>
    </label>
  );
  return (
    <section class="panel">
      <div class="panel-head">
        <h2>Opções da IA</h2>
        <Info label="Sobre as opções da IA" tip={INFO} />
      </div>
      {!view.keyConfigured && <div class="note warn" role="status">A chave da OpenRouter não está no servidor, então a IA não roda mesmo ligada.</div>}
      <div class="ai-options">
      <label class="switch">
        <input type="checkbox" aria-label="IA ligada" checked={form.enabled} onChange={(e) => setForm({ ...form, enabled: (e.currentTarget as HTMLInputElement).checked })} />
        <span>IA ligada</span>
      </label>
      {field('Modelo principal', 'model', 'Categoriza as descrições.')}
      {field('Modelo reserva', 'fallbackModel', 'Entra se o principal falhar.')}
      {field('Modelo de pareamento', 'matchModel', 'Julga se dois registros são a mesma transação.')}
      <label class="field">
        <span class="muted">Orçamento do mês (US$)</span>
        <input aria-label="Orçamento do mês em dólares" inputMode="decimal" value={form.budget} onInput={(e) => setForm({ ...form, budget: (e.currentTarget as HTMLInputElement).value })} />
        <span class="muted small">A IA para quando o gasto do mês chega a este valor.</span>
      </label>
      </div>
      <div class="row-head">
        <span class="muted" role="status">{message ?? ''}</span>
        <Button variant="primary" size="sm" disabled={busy || !changed || !budgetOk} onClick={() => void save()}>Salvar</Button>
      </div>
    </section>
  );
}

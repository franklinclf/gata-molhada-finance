import { useEffect, useState } from 'preact/hooks';
import { Button, Field, Panel } from '../ds.tsx';
import { ApiError, api, type AiOptionsView } from '../api.ts';
import { Info } from '../Info.tsx';
import { useLoad } from '../hooks.ts';
import { Loading, Switch } from '../ui.tsx';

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
  if (!options.data || !form) return <Panel><Loading error={options.error} /></Panel>;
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
      setMessage(e instanceof Error ? e.message : 'Não foi possível salvar.');
    } finally {
      setBusy(false);
    }
  };
  const field = (label: string, key: 'model' | 'fallbackModel' | 'matchModel', hint: string) => (
    <Field label={label} hint={hint}>
      <input aria-label={label} placeholder="fornecedor/modelo" value={form[key]} maxLength={80} onInput={(e) => setForm({ ...form, [key]: (e.currentTarget as HTMLInputElement).value })} />
    </Field>
  );
  return (
    <Panel title="Opções da IA" actions={<Info label="Sobre as opções da IA" tip={INFO} />}>
      {!view.keyConfigured && <div class="note warn" role="status">A chave da OpenRouter não está no servidor, então a IA não roda mesmo ligada.</div>}
      <div class="ai-options">
      <Switch label="IA ligada" checked={form.enabled} onChange={(enabled) => setForm({ ...form, enabled })} />
      {field('Modelo principal', 'model', 'Categoriza as descrições.')}
      {field('Modelo reserva', 'fallbackModel', 'Entra se o principal falhar.')}
      {field('Modelo de pareamento', 'matchModel', 'Julga se dois registros são a mesma transação.')}
      <Field label="Orçamento do mês" hint="A IA para quando o gasto do mês chega a este valor.">
        <span class="affix">
          <span class="muted" aria-hidden="true">US$</span>
          <input aria-label="Orçamento do mês em dólares" inputMode="decimal" value={form.budget} onInput={(e) => setForm({ ...form, budget: (e.currentTarget as HTMLInputElement).value })} />
        </span>
      </Field>
      </div>
      <div class="row-head">
        <span class="muted" role="status">{message ?? ''}</span>
        <Button variant="primary" size="sm" disabled={busy || !changed || !budgetOk} onClick={() => void save()}>Salvar</Button>
      </div>
    </Panel>
  );
}

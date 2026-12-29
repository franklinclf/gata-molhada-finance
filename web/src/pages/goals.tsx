import { useState } from 'preact/hooks';
import { api } from '../api.ts';
import type { GoalView } from '../api.ts';
import { Meter } from '../charts.tsx';
import { askConfirm } from '../confirm.ts';
import { DateField } from '../DateField.tsx';
import { Badge, Button, Field, Panel } from '../ds.tsx';
import { IconButton, TrashIcon } from '../icons.tsx';
import { offerUndo } from '../undo.ts';
import { Info } from '../Info.tsx';
import { Select } from '../Select.tsx';
import { brl, dayMonth, parseBrl, percent } from '../format.ts';
import { accountLabel } from '../names.ts';
import { useLoad } from '../hooks.ts';
import { Loading } from '../ui.tsx';

const STATUS: Record<GoalView['status'], [string, 'good' | 'bad' | 'info' | 'muted']> = {
  achieved: ['atingida', 'good'],
  overdue: ['atrasada', 'bad'],
  ahead: ['adiantada', 'good'],
  on_track: ['no ritmo', 'info'],
  behind: ['atrás do ritmo', 'bad'],
  open: ['sem prazo', 'muted'],
};

const PROGRESS_INFO = 'O progresso é quanto do valor da meta já está guardado.\nCom data limite, o ritmo esperado é uma reta entre hoje e a data. Quem começou com dinheiro guardado só está adiantado se andou mais que essa reta a partir do ponto de partida.';

const toCents = (text: string): number | null => parseBrl(text, { allowZero: true });

function GoalRow({ goal, hidden, onChanged, onError }: { goal: GoalView; hidden: boolean; onChanged: () => void; onError: (m: string) => void }) {
  const [saving, setSaving] = useState(false);
  const [text, setText] = useState(String(goal.saved / 100).replace('.', ','));
  const run = async (work: () => Promise<unknown>) => {
    try {
      await work();
      setSaving(false);
      onChanged();
    } catch (e) {
      onError(e instanceof Error ? e.message : 'Não foi possível concluir.');
    }
  };
  const [label, tone] = STATUS[goal.status];
  const base = { id: goal.id, name: goal.name, target: goal.target, targetDay: goal.targetDay, track: goal.track, trackRef: goal.trackRef };
  // Archiving can be taken back, so it happens at once and offers the way back.
  const archive = () =>
    run(async () => {
      const next = !goal.archived;
      await api.saveGoal({ ...base, archived: next });
      if (next) offerUndo({ message: `“${goal.name}” foi arquivada.`, undo: () => api.saveGoal({ ...base, archived: false }).then(onChanged) });
    });
  return (
    <li class="budget-line">
      <div class="budget-head">
        <span class="grow clip wrap-phone">
          {goal.name} <Badge tone={tone}>{label}</Badge> {goal.archived && <Badge>arquivada</Badge>}
        </span>
        <strong class="money">{brl(goal.current, hidden)}</strong>
        <span class="muted">de {brl(goal.target, hidden)}</span>
      </div>
      <Meter fraction={goal.progress} color="var(--good)" tip={`${percent(goal.progress)} da meta`} />
      <div class="muted budget-note">
        {percent(goal.progress)} da meta
        {goal.targetDay ? ` · até ${dayMonth(goal.targetDay)}/${goal.targetDay.slice(0, 4)}` : ''}
        {goal.requiredMonthly !== null ? ` · ${brl(goal.requiredMonthly, hidden)} por mês` : ''}
        {goal.status !== 'achieved' && goal.remaining > 0 ? ` · faltam ${brl(goal.remaining, hidden)}` : ''}
        {goal.track === 'networth' ? ' · acompanha o patrimônio' : goal.track === 'account' ? ' · acompanha uma conta' : goal.track === 'asset' ? ' · acompanha um bem' : ''}
        {goal.linkLost ? ' · o item acompanhado sumiu, vale o valor digitado' : ''}
      </div>
      <div class="actions">
        {(goal.track === 'manual' || goal.linkLost) && (
          <Button size="sm" aria-expanded={saving} onClick={() => setSaving(!saving)}>
            Atualizar valor guardado
          </Button>
        )}
        <Button size="sm" onClick={() => void archive()}>
          {goal.archived ? 'Reativar' : 'Arquivar'}
        </Button>
        <IconButton label={`Excluir a meta ${goal.name}`} onClick={() => void askConfirm({ message: `Excluir a meta “${goal.name}” e o progresso dela?`, action: 'Excluir', danger: true }).then((ok) => void (ok && run(() => api.deleteGoal(goal.id))))}>
          <TrashIcon />
        </IconButton>
      </div>
      {saving && (
        <div class="field-row">
          <Field label="Valor guardado (R$)">
            <input inputMode="decimal" aria-label="Valor guardado em reais" value={text} onInput={(e) => setText((e.currentTarget as HTMLInputElement).value)} />
          </Field>
          <Button variant="primary" size="sm" disabled={toCents(text) === null} onClick={() => void run(() => api.saveGoal({ ...base, saved: toCents(text)! }))}>
            Salvar
          </Button>
        </div>
      )}
    </li>
  );
}

export function GoalsPage({ now, hidden }: { now: Date; hidden: boolean }) {
  const goals = useLoad(() => api.goals(), []);
  const accounts = useLoad(() => api.accounts(), []);
  const assets = useLoad(() => api.netWorth(), []);
  const [name, setName] = useState('');
  const [target, setTarget] = useState('');
  const [day, setDay] = useState('');
  const [track, setTrack] = useState<'manual' | 'account' | 'asset' | 'networth'>('manual');
  const [ref, setRef] = useState('');
  const [saved, setSaved] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  if (!goals.data) return <div class="page-body"><h1 class="page-title">Metas</h1><Loading error={goals.error} /></div>;
  const add = async () => {
    try {
      await api.saveGoal({ name, target: toCents(target)!, targetDay: day || null, track, trackRef: track === 'account' || track === 'asset' ? ref : null, saved: toCents(saved) ?? 0 });
      setName('');
      setTarget('');
      setDay('');
      setSaved('');
      setMessage(null);
      goals.reload();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Não foi possível criar.');
    }
  };
  const tomorrow = new Date(now.getTime() + 86_400_000).toISOString().slice(0, 10);
  const canAdd = name.trim() !== '' && toCents(target) !== null && toCents(target) !== 0 && !((track === 'account' || track === 'asset') && ref === '');
  const options = track === 'account' ? (accounts.data?.items ?? []).map((a) => [a.id, accountLabel(a)] as const) : (assets.data?.manual ?? []).filter((m) => m.kind === 'asset').map((m) => [String(m.id), m.name] as const);
  return (
    <div class="page-body">
      <h1 class="page-title">Metas</h1>
      {message && <div class="error">{message}</div>}
      {goals.data.items.length > 0 && (
        <Panel title="Suas metas">
          <ul class="rows tall">
            {goals.data.items.map((g) => (
              <GoalRow key={g.id} goal={g} hidden={hidden} onChanged={goals.reload} onError={setMessage} />
            ))}
          </ul>
        </Panel>
      )}
      <Panel title="Nova meta">
        <form class="goal-form" onSubmit={(e) => { e.preventDefault(); if (canAdd) void add(); }}>
          <Field label="Nome"><input aria-label="Nome da meta" placeholder="Reserva de emergência, Viagem..." maxLength={60} value={name} onInput={(e) => setName((e.currentTarget as HTMLInputElement).value)} /></Field>
          <div class="goal-pair">
            <Field label="Valor da meta (R$)"><input inputMode="decimal" aria-label="Valor da meta em reais" placeholder="10.000,00" value={target} onInput={(e) => setTarget((e.currentTarget as HTMLInputElement).value)} /></Field>
            <Field label="Data limite (opcional)"><DateField label="Data limite" min={tomorrow} value={day} onChange={setDay} clearable /></Field>
          </div>
          <Field label="Progresso" info={PROGRESS_INFO}>
            <Select ariaLabel="Progresso" value={track} onChange={(next) => { setTrack(next as typeof track); setRef(''); }} options={[{ value: 'manual', label: 'Um valor que eu atualizo' }, { value: 'account', label: 'O saldo de uma conta' }, { value: 'asset', label: 'Um bem lançado em Patrimônio' }, { value: 'networth', label: 'O patrimônio total' }]} />
          </Field>
          {(track === 'account' || track === 'asset') && (
            <Field label={track === 'account' ? 'Conta' : 'Bem'} group>
              <Select ariaLabel="Qual" value={ref} onChange={setRef} placeholder="Escolher" options={options.map(([id, label]) => ({ value: id, label }))} />
            </Field>
          )}
          {track === 'manual' && <Field label="Já guardado (R$, opcional)"><input inputMode="decimal" aria-label="Quanto já tem guardado" placeholder="0,00" value={saved} onInput={(e) => setSaved((e.currentTarget as HTMLInputElement).value)} /></Field>}
          <div class="dialog-foot">
            <Button type="submit" variant="primary" disabled={!canAdd}>Criar meta</Button>
          </div>
        </form>
      </Panel>
    </div>
  );
}

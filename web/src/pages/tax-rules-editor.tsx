import { useState } from 'preact/hooks';
import type { RuleField } from '../../../src/api/tax-settings.ts';
import type { TaxesView } from '../../../src/api/taxes.ts';
import { api } from '../api.ts';
import { DateField } from '../DateField.tsx';
import { Badge, Button, Panel } from '../ds.tsx';
import { brl } from '../format.ts';
import { Select } from '../Select.tsx';
import { offerUndo } from '../undo.ts';
import { ruleText, ruleValue } from './taxes-logic.ts';

const shown = (f: RuleField, value: number | string): string => (f.type === 'money' ? brl(value as number) : f.type === 'percent' ? `${ruleText('percent', value)}%` : f.type === 'date' ? String(value).split('-').reverse().join('/') : ruleText('number', value));

/** One figure: saved when the field is left, with the way back to the default when it was changed. */
function Row({ field, scope, onError }: { field: RuleField; scope: string; onError: (m: string | null) => void }) {
  const [text, setText] = useState(ruleText(field.type, field.value));
  const changed = field.value !== field.standard;
  const save = async (value: number | string | null) => {
    try {
      await api.saveTaxRule(scope, field.path, value);
      onError(null);
    } catch (e) {
      onError(e instanceof Error ? e.message : 'Não foi possível salvar.');
    }
  };
  const commit = () => {
    if (text === ruleText(field.type, field.value)) return;
    const value = ruleValue(field.type, text);
    if (value === null) return onError(`${field.group}, ${field.label}: não reconheci o valor.`);
    void save(value);
  };
  const name = `${field.group}: ${field.label}`;
  return (
    <li>
      <span class="grow">{field.label} {changed && <Badge tone="warn" tip={`Padrão: ${shown(field, field.standard)}`}>alterado</Badge>}</span>
      {changed && <Button variant="link" onClick={() => void save(null).then(() => setText(ruleText(field.type, field.standard)))}>Padrão</Button>}
      <span class="tax-rule-input">
        {field.type === 'date' ? (
          <DateField label={name} value={String(field.value)} onChange={(v) => void save(v)} />
        ) : (
          <input aria-label={field.type === 'percent' ? `${name} (%)` : name} inputMode="decimal" value={text} onInput={(e) => setText((e.currentTarget as HTMLInputElement).value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && commit()} />
        )}
      </span>
      <span class="muted tax-unit">{field.type === 'money' ? 'R$' : field.type === 'percent' ? '%' : ''}</span>
    </li>
  );
}

export function RulesEditor({ data }: { data: TaxesView }) {
  const [scope, setScope] = useState(String(data.year));
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const fields = scope === 'securities' ? data.editable.securities : data.editable.year;
  const changed = fields.filter((f) => f.value !== f.standard);
  const groups = [...new Set(fields.map((f) => f.group))];
  // Resetting can be taken back, so it happens at once and offers the way back.
  const reset = async () => {
    const before = changed.map((f) => [f.path, f.value] as const);
    try {
      await api.resetTaxRules(scope);
      setVersion((v) => v + 1);
      offerUndo({ message: 'As regras voltaram ao padrão.', undo: async () => { for (const [path, value] of before) await api.saveTaxRule(scope, path, value); setVersion((v) => v + 1); } });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Não foi possível restaurar.');
    }
  };
  return (
    <Panel title="Ajustar regras" actions={<Button size="sm" disabled={changed.length === 0} onClick={() => void reset()}>Restaurar padrão</Button>}>
      <Select ariaLabel="Regras a ajustar" value={scope} onChange={setScope} options={[{ value: String(data.year), label: `Regras de ${data.year}` }, { value: 'securities', label: 'Títulos por data de emissão' }]} />
      {error && <div class="error">{error}</div>}
      {groups.map((group) => {
        const list = fields.filter((f) => f.group === group);
        const count = list.filter((f) => f.value !== f.standard).length;
        return (
          <details key={`${scope}|${group}`} class="tax-fold">
            <summary><span class="grow">{group}</span>{count > 0 && <Badge tone="warn">alterado</Badge>}</summary>
            <ul class="rows">{list.map((f) => <Row key={`${version}|${scope}|${f.path}`} field={f} scope={scope} onError={setError} />)}</ul>
          </details>
        );
      })}
    </Panel>
  );
}

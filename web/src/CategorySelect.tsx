import type { ComponentChildren } from 'preact';
import { api } from './api.ts';
import type { CategoryRow } from './api.ts';
import { categoryOptions } from './category-options.ts';
import { useLoad } from './hooks.ts';
import { Select } from './Select.tsx';

/** Picks one of the categories, under their groups, with search and a way to create a new one. The suggested and most used ones come first. */
export function CategorySelect({ value, onChange, categories, ariaLabel = 'Categoria', placeholder = 'Escolher categoria', creatable = true, emptyLabel, suggested, current, disabled, icon, tip, class: className }: { value: string; onChange: (value: string) => void; categories?: readonly CategoryRow[]; ariaLabel?: string; placeholder?: string; creatable?: boolean; emptyLabel?: string; /** Categories that fit the transaction at hand; they head the list. */ suggested?: readonly string[]; /** The category the transaction has now: marked in the list while the button stays on the placeholder. */ current?: string; disabled?: boolean; icon?: ComponentChildren; tip?: string; class?: string }) {
  const loaded = useLoad(() => (categories ? Promise.resolve(null) : api.categories()), [categories === undefined]);
  const items = categories ?? loaded.data?.items ?? [];
  const options = categoryOptions(items, { suggested, top: 6 });
  // A value that is not in the list (a source's own label, say) still shows as it is.
  const withValue = value !== '' && !options.some((o) => o.value === value) ? [{ value, label: value, group: 'Atual' }, ...options] : options;
  return <Select class={className} value={value} onChange={onChange} options={withValue} placeholder={placeholder} ariaLabel={ariaLabel} creatable={creatable} createNoun="categoria" searchable emptyLabel={emptyLabel} current={current} disabled={disabled} icon={icon} tip={tip} />;
}

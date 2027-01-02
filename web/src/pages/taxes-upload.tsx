import { useState } from 'preact/hooks';
import type { PayslipFileResult } from '../../../src/api/payslips.ts';
import { api } from '../api.ts';
import { patchParams } from '../router.ts';
import { toBase64, uploadBatches } from './taxes-logic.ts';

/** The server refuses larger files. */
const MAX_BYTES = 2 * 1024 * 1024;

export interface PayslipUpload {
  busy: boolean;
  error: string | null;
  results: PayslipFileResult[];
  send: (files: File[]) => Promise<void>;
  dismiss: () => void;
}

/** Kept by the page, so a file picked from a question still has its result when the question is gone. */
export function usePayslipUpload(): PayslipUpload {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<PayslipFileResult[]>([]);
  const send = async (files: File[]) => {
    const tooBig = files.filter((f) => f.size > MAX_BYTES).map((f): PayslipFileResult => ({ name: f.name, status: 'refused', reason: 'O arquivo passa de 2 MB.' }));
    setBusy(true);
    setError(null);
    setResults(tooBig);
    try {
      for (const batch of uploadBatches(files.filter((f) => f.size <= MAX_BYTES))) {
        const body = await Promise.all(batch.map(async (f) => ({ name: f.name, data: toBase64(new Uint8Array(await f.arrayBuffer())) })));
        const answer = await api.uploadPayslips(body);
        setResults((list) => [...list, ...answer.results]);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Não foi possível enviar.');
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, results, send, dismiss: () => { setResults([]); setError(null); } };
}

/** "Escolher PDFs". The result of each file shows in Documentos, so picking goes there. */
export function PickPayslips({ upload, label = 'Importar demonstrativos', small = false }: { upload: PayslipUpload; label?: string; small?: boolean }) {
  return (
    <label class={small ? 'btn btn-secondary btn-sm file-pick' : 'primary file-pick'}>
      {upload.busy ? 'Lendo…' : label}
      <input type="file" accept="application/pdf,.pdf" multiple hidden disabled={upload.busy} onChange={(e) => {
        const input = e.currentTarget as HTMLInputElement;
        const files = [...(input.files ?? [])];
        input.value = '';
        if (files.length === 0) return;
        patchParams({ tab: 'documentos' }, false);
        void upload.send(files);
      }} />
    </label>
  );
}

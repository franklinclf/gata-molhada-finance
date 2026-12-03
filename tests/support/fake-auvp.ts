import { AuvpAdapter } from '../../src/adapters/auvp/adapter.ts';
import type { HttpResponse } from '../../src/core/http.ts';
import { FakeHttp, ok, type FakeRoute } from './fake-http.ts';
import { accountsBody, auvpBank, auvpItem, categoriesBody, txPage } from '../fixtures/auvp.ts';

export const KEY = 'test-key-not-real';
export const BASE = 'https://auvp.test';
export const NOW = () => new Date('2026-10-26T15:00:00.000Z');

export interface FakeTag {
  id: number;
  name: string;
  color: string;
  status: string;
}

export interface Write {
  method: string;
  path: string;
  body: unknown;
}

type Raw = Record<string, unknown> & { id: number; tagIds: number[] };

/** A small AUVP that remembers tags and tag writes, so a test can read back what was written. All data is invented. */
export class FakeAuvpServer {
  tags: FakeTag[];
  txs: Raw[];
  writes: Write[] = [];
  /** Answers 429 to every write after this many writes went through. */
  rateLimitAfter: number | null = null;
  /** Transaction ids whose tag writes fail with 500. */
  failFor = new Set<number>();
  tagResponse: 'tag' | 'plain' | 'broken' | 'error' = 'tag';
  nextTagId = 100;
  readonly http: FakeHttp;

  constructor(txs: unknown[], tags: FakeTag[] = []) {
    this.txs = txs as Raw[];
    this.tags = tags;
    const routes: FakeRoute[] = [
      { method: 'GET', match: '/accounts/connection-health', respond: () => ok([]) },
      { method: 'GET', match: '/accounts', respond: () => ok(accountsBody([auvpBank])) },
      { method: 'GET', match: '/items', respond: () => ok([auvpItem('0a0a0a0a-0000-4000-8000-00000000000a')]) },
      { method: 'GET', match: '/categories', respond: () => ok(categoriesBody) },
      { method: 'GET', match: `${BASE}/tags`, respond: () => ok({ tags: this.tags }) },
      { method: 'POST', match: `${BASE}/tags`, respond: (_url, options) => this.createTag(options?.body) },
      { method: 'GET', match: /\/transactions\?/, respond: (url) => this.list(url) },
      { method: 'POST', match: /\/transactions\/\d+\/tags$/, respond: (url, options) => this.writeTags('POST', url, options?.body) },
      { method: 'DELETE', match: /\/transactions\/\d+\/tags$/, respond: (url, options) => this.writeTags('DELETE', url, options?.body) },
    ];
    this.http = new FakeHttp(routes);
  }

  adapter(extra: { report?: (issues: string[]) => void } = {}): AuvpAdapter {
    return new AuvpAdapter({ apiKey: KEY, baseUrl: BASE, labels: {} }, { http: this.http, sink: () => {}, now: NOW, ...extra });
  }

  /** What AUVP does when it re-imports: every transaction gets a new numeric id, and the tags stay. */
  reimport(offset = 1000): void {
    for (const t of this.txs) t.id += offset;
  }

  tagsOf(id: number): number[] {
    return this.txs.find((t) => t.id === id)?.tagIds ?? [];
  }

  tagNames(id: number): string[] {
    return this.tagsOf(id).map((tagId) => this.tags.find((t) => t.id === tagId)?.name ?? `?${tagId}`);
  }

  private list(url: string): HttpResponse {
    const internal = url.includes('includeInternalTransfers=true');
    const page = Number(/page=(\d+)/.exec(url)?.[1] ?? '1');
    const all = this.txs.filter((t) => (t.is_internal_transfer === true) === internal);
    const slice = all.slice((page - 1) * 100, page * 100);
    return ok({ ...txPage(slice, page, Math.max(1, Math.ceil(all.length / 100))) });
  }

  private createTag(body: unknown): HttpResponse {
    if (this.tagResponse === 'error') return { status: 500, body: { message: 'boom' } };
    const input = body as { name: string; color: string };
    this.writes.push({ method: 'POST', path: '/tags', body });
    const tag: FakeTag = { id: this.nextTagId++, name: input.name, color: input.color, status: 'ACTIVE' };
    this.tags.push(tag);
    if (this.tagResponse === 'broken') return ok({ created: true });
    return ok(this.tagResponse === 'tag' ? { tag } : tag);
  }

  private writeTags(method: 'POST' | 'DELETE', url: string, body: unknown): HttpResponse {
    if (this.rateLimitAfter !== null && this.writes.filter((w) => w.path !== '/tags').length >= this.rateLimitAfter) return { status: 429, body: { message: 'slow down' } };
    const id = Number(/\/transactions\/(\d+)\/tags$/.exec(url)![1]);
    const { tagIds } = body as { tagIds: number[] };
    const tx = this.txs.find((t) => t.id === id);
    if (!tx || this.failFor.has(id)) return { status: 500, body: null };
    if (method === 'POST' && tagIds.some((t) => !this.tags.some((known) => known.id === t))) return { status: 400, body: { message: 'unknown tag' } };
    this.writes.push({ method, path: `/transactions/${id}/tags`, body });
    tx.tagIds = method === 'POST' ? [...new Set([...tx.tagIds, ...tagIds])] : tx.tagIds.filter((t) => !tagIds.includes(t));
    return ok({ ok: true });
  }
}

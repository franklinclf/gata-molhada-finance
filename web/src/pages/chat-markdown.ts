/**
 * The small part of markdown an answer uses: paragraphs, numbered and bulleted lists, **bold** and `code`.
 * It returns plain data, never HTML, so the page renders it as elements and nothing in an answer can inject markup.
 */
export type Inline = { kind: 'text' | 'bold' | 'code'; text: string };
export type Block =
  | { kind: 'paragraph'; lines: Inline[][] }
  | { kind: 'list'; ordered: boolean; items: Array<{ number: number | null; lines: Inline[][] }> };

const ORDERED = /^\s*(\d{1,3})[.)]\s+(.*)$/;
const BULLET = /^\s*[-*•]\s+(.*)$/;

export function parseInline(text: string): Inline[] {
  const out: Inline[] = [];
  const pattern = /\*\*(.+?)\*\*|`([^`]+)`/g;
  let last = 0;
  for (let m = pattern.exec(text); m; m = pattern.exec(text)) {
    if (m.index > last) out.push({ kind: 'text', text: text.slice(last, m.index) });
    out.push(m[1] !== undefined ? { kind: 'bold', text: m[1] } : { kind: 'code', text: m[2] ?? '' });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ kind: 'text', text: text.slice(last) });
  return out;
}

export function parseBlocks(source: string): Block[] {
  const blocks: Block[] = [];
  let blank = false;
  for (const raw of source.replace(/\r\n?/g, '\n').split('\n')) {
    if (raw.trim() === '') {
      blank = true;
      continue;
    }
    const ordered = ORDERED.exec(raw);
    const bullet = ordered ? null : BULLET.exec(raw);
    const tail = blocks.at(-1);
    if (ordered || bullet) {
      const isOrdered = ordered !== null;
      const item = { number: ordered ? Number(ordered[1]) : null, lines: [parseInline((ordered ?? bullet)![ordered ? 2 : 1] ?? '')] };
      // Items of one kind stay in one list even when the answer leaves a blank line between them.
      if (tail?.kind === 'list' && tail.ordered === isOrdered) tail.items.push(item);
      else blocks.push({ kind: 'list', ordered: isOrdered, items: [item] });
    } else if (tail?.kind === 'list' && !blank) {
      tail.items.at(-1)!.lines.push(parseInline(raw.trim()));
    } else if (tail?.kind === 'paragraph' && !blank) {
      tail.lines.push(parseInline(raw.trim()));
    } else {
      blocks.push({ kind: 'paragraph', lines: [parseInline(raw.trim())] });
    }
    blank = false;
  }
  return blocks;
}

import { useRef, useState } from 'preact/hooks';

/**
 * Drag and drop with the browser's own events, so it needs no library.
 * `drag(item)` goes on the element being picked up and `drop(target)` on the places it can land.
 * A touch screen does not fire these events, so every screen that uses this keeps a button or a menu that does the same.
 */
export function useDnd<T>(onDrop: (item: T, target: string) => void) {
  const item = useRef<T | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  return {
    dragging,
    over,
    drag: (value: T) => ({
      draggable: true as const,
      onDragStart: (e: DragEvent) => {
        item.current = value;
        setDragging(true);
        if (e.dataTransfer) {
          e.dataTransfer.effectAllowed = 'move';
          // Firefox does not start a drag without some data.
          e.dataTransfer.setData('text/plain', '');
        }
      },
      onDragEnd: () => {
        item.current = null;
        setDragging(false);
        setOver(null);
      },
    }),
    drop: (target: string) => ({
      onDragOver: (e: DragEvent) => {
        if (item.current === null) return;
        e.preventDefault();
        if (over !== target) setOver(target);
      },
      onDragLeave: (e: DragEvent) => {
        if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node | null)) setOver((current) => (current === target ? null : current));
      },
      onDrop: (e: DragEvent) => {
        e.preventDefault();
        const picked = item.current;
        item.current = null;
        setDragging(false);
        setOver(null);
        if (picked !== null) onDrop(picked, target);
      },
    }),
  };
}

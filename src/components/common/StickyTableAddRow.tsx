import { useEffect, useRef, useState } from 'react';
import { Plus } from 'lucide-react';

interface StickyTableAddRowProps {
  onClick: () => void;
  label?: string;
}

/**
 * Shared sticky bottom table creation row (`+ New`).
 * Automatically toggles `.is-stuck` top shadow while pinned to the viewport bottom.
 * Parent card MUST use `overflow: 'clip'` (not `hidden`) for sticky positioning to work.
 */
export default function StickyTableAddRow({ onClick, label = 'New' }: StickyTableAddRowProps) {
  const rowRef = useRef<HTMLDivElement | null>(null);
  const [isStuck, setIsStuck] = useState(false);

  useEffect(() => {
    const rowEl = rowRef.current;
    const parentEl = rowEl?.parentElement;
    if (!rowEl || !parentEl) {
      setIsStuck(false);
      return;
    }

    const updateStuck = () => {
      const currentRow = rowRef.current;
      const currentParent = currentRow?.parentElement;
      if (!currentRow || !currentParent) {
        setIsStuck(false);
        return;
      }
      const rowRect = currentRow.getBoundingClientRect();
      const parentRect = currentParent.getBoundingClientRect();
      setIsStuck(
        rowRect.bottom >= window.innerHeight - 2 &&
        parentRect.bottom > window.innerHeight + 2
      );
    };

    const rafId = requestAnimationFrame(updateStuck);
    window.addEventListener('scroll', updateStuck, { passive: true });
    window.addEventListener('resize', updateStuck);

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(updateStuck);
      observer.observe(parentEl);
    }

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('scroll', updateStuck);
      window.removeEventListener('resize', updateStuck);
      observer?.disconnect();
    };
  }, []);

  return (
    <div ref={rowRef} className={`sticky-table-add-row${isStuck ? ' is-stuck' : ''}`}>
      <button type="button" className="sticky-table-add-btn" onClick={onClick}>
        <Plus size={14} style={{ color: 'var(--primary)', flexShrink: 0 }} />
        <span>{label}</span>
      </button>
    </div>
  );
}

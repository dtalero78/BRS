import { useEffect, useRef } from 'react';

/**
 * Lo mínimo de una ventana modal: el foco entra y no se sale con Tab, y Escape
 * la cierra. El ref va en el contenedor `role="dialog"`.
 */
export default function useDialog(onClose: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    const items = () => Array.from(
      ref.current?.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), video[controls]') || []);
    items()[0]?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { close.current(); return; }
      if (e.key !== 'Tab') return;
      const list = items();
      if (!list.length) return;
      const first = list[0];
      const last = list[list.length - 1];
      const dentro = ref.current?.contains(document.activeElement);
      if (e.shiftKey && (!dentro || document.activeElement === first)) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && (!dentro || document.activeElement === last)) { e.preventDefault(); first.focus(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return ref;
}

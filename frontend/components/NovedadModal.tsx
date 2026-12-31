import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { X } from 'lucide-react';

/**
 * Novedad de la plataforma: un video corto, sin sonido y en bucle, en una
 * ventana que se puede cerrar (mismo esquema que «Novedades» de BSL Plataforma).
 *
 * Sale sola una vez por persona al entrar al menú; cerrarla de cualquier forma
 * la da por vista. Lo visto queda en este navegador, no en la base.
 *
 * Para anunciar otra cosa: su video en public/novedades/ y un `id` NUEVO aquí
 * (un id ya usado no le vuelve a salir a quien ya lo vio).
 */
const NOVEDAD = {
  id: 'presentacion-powerpoint',
  titulo: 'Tu informe, ahora también en PowerPoint',
  texto:
    'En Reportes puedes descargar la presentación para exponerle los resultados a la empresa: gráficas editables, notas para el orador y plan de intervención. Mira la vista previa antes de pagarla.',
  video: '/novedades/presentacion-powerpoint.mp4',
  poster: '/novedades/presentacion-powerpoint.jpg',
  href: '/evaluator/reports?presentacion=1',
  boton: 'Ver mi presentación',
};

const storageKey = (userId: number | string) => `brs_novedades_vistas_${userId}`;

function leerVistas(userId: number | string): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(storageKey(userId)) || '[]');
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

export function novedadPendiente(userId: number | string): boolean {
  return !leerVistas(userId).includes(NOVEDAD.id);
}

function marcarVista(userId: number | string) {
  try {
    localStorage.setItem(storageKey(userId), JSON.stringify([...leerVistas(userId).filter((v) => v !== NOVEDAD.id), NOVEDAD.id]));
  } catch { /* modo privado */ }
}

export default function NovedadModal({ userId, onClose }: { userId?: number | string; onClose: () => void }) {
  const closeRef = useRef<HTMLButtonElement>(null);
  // Quien pidió menos movimiento decide cuándo reproducirlo.
  const [quieto] = useState(() =>
    typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

  const cerrar = () => {
    if (userId != null) marcarVista(userId);
    onClose();
  };

  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') cerrar(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3" onClick={cerrar}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Novedad: ${NOVEDAD.titulo}`}
        className="relative max-h-[95vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          ref={closeRef}
          onClick={cerrar}
          aria-label="Cerrar"
          className="absolute right-3 top-3 z-10 rounded-full bg-white/90 p-2 text-gray-600 shadow hover:text-gray-900"
        >
          <X className="h-5 w-5" />
        </button>
        <video
          src={NOVEDAD.video}
          poster={NOVEDAD.poster}
          autoPlay={!quieto}
          controls={quieto}
          muted
          loop
          playsInline
          aria-label={`Video: ${NOVEDAD.titulo}`}
          className="block w-full bg-slate-100"
          style={{ aspectRatio: '16 / 9' }}
        />
        <div className="p-6">
          <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold text-emerald-800">Nuevo</span>
          <h2 className="mt-2 text-xl font-bold text-gray-900">{NOVEDAD.titulo}</h2>
          <p className="mt-1 text-sm text-gray-600">{NOVEDAD.texto}</p>
          <div className="mt-5 flex flex-wrap justify-end gap-3">
            <button onClick={cerrar} className="rounded-xl border border-gray-300 px-4 py-2.5 text-sm font-medium text-gray-700 hover:bg-gray-50">
              Ahora no
            </button>
            <Link href={NOVEDAD.href} onClick={cerrar} className="rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-blue-700">
              {NOVEDAD.boton}
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}

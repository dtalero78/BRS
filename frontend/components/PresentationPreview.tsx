import { useEffect, useRef, type ReactNode } from 'react';
import { Lock, X } from 'lucide-react';

/** Respuesta de GET /api/payments/presentation. */
export interface PresentationStatus {
  available: boolean;
  /** false donde la presentación no se cobra. */
  charged: boolean;
  paymentsReady: boolean;
  sandbox: boolean;
  priceCop: number;
  purchased: boolean;
  hasResults: boolean;
  /** Pruebas con resultados sin pagar: van primero que la presentación. */
  unpaidTests: number;
  canDownload: boolean;
  evaluationCount: number;
  cover: PresentationCover;
}

export interface PresentationCover {
  companyName: string;
  evaluationName: string;
  author: string[];
  dateLine: string;
  logoImage: string | null;
}

// Las diapositivas difuminadas son IMÁGENES ya borrosas de una presentación de
// ejemplo con datos inventados, no los resultados de la empresa con un filtro
// encima: un desenfoque de CSS se quita desde el navegador. El backend tampoco
// los manda antes del pago.
const SAMPLE_SLIDES: Array<[file: string, title: string]> = [
  ['poblacion', '¿A quiénes evaluamos?'],
  ['perfil', 'Perfil de la población'],
  ['resultados', 'Los resultados en una mirada'],
  ['nivel-empresa', 'Nivel de riesgo de la empresa'],
  ['intralaboral', 'Condiciones intralaborales'],
  ['dominios', 'Dominios por forma'],
  ['dimensiones', 'Dimensiones por forma'],
  ['extralaboral', 'Condiciones extralaborales'],
  ['estres', 'Síntomas de estrés'],
  ['prioridades', 'Dónde intervenir primero'],
  ['plan', 'Plan de intervención'],
  ['recomendaciones', 'Recomendaciones'],
];

const RISK_STRIP = ['#029967', '#8fcf9a', '#f2c744', '#e97f2e', '#c8323f'];

// Copia de la portada de backend/utils/presentation-pptx.js (coverSlide). Todo
// va en `cqw` (1% del ancho de la diapositiva) para que se vea igual en un
// celular y en una pantalla grande.
function CoverSlide({ cover }: { cover: PresentationCover }) {
  const cq = (n: number) => `${n}cqw`;
  return (
    <div style={{ containerType: 'inline-size' }} className="w-full">
      <div className="flex w-full overflow-hidden rounded-lg bg-white shadow ring-1 ring-gray-200" style={{ aspectRatio: '16 / 9' }}>
        <div className="flex h-full flex-shrink-0 flex-col justify-between" style={{ width: '34.5%', background: '#004a68', padding: `${cq(5)} ${cq(4)}` }}>
          <p style={{ color: '#b9dce8', fontSize: cq(1.4), letterSpacing: '0.2em', fontWeight: 700, lineHeight: 1.3 }}>
            BATERÍA DE RIESGO PSICOSOCIAL
          </p>
          <div>
            <p style={{ color: '#d9ecf3', fontSize: cq(1.15), lineHeight: 1.35 }}>
              Ministerio de la Protección Social<br />Resolución 2646 de 2008 · Resolución 2764 de 2022
            </p>
            <div className="flex" style={{ gap: cq(0.6), marginTop: cq(1.6) }}>
              {RISK_STRIP.map((c) => <span key={c} style={{ background: c, width: cq(3.1), height: cq(0.8) }} />)}
            </div>
          </div>
        </div>
        <div className="flex h-full min-w-0 flex-1 flex-col justify-between" style={{ padding: `${cq(5)} ${cq(5)}` }}>
          <div className="min-w-0">
            {cover.logoImage && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={cover.logoImage} alt="" style={{ maxHeight: cq(7), maxWidth: cq(19), marginBottom: cq(2) }} />
            )}
            <p style={{ color: '#0f172a', fontSize: cq(3.4), fontWeight: 700, lineHeight: 1.2 }}>
              Resultados de la evaluación de factores de riesgo psicosocial
            </p>
            <p className="line-clamp-2" style={{ color: '#00668e', fontSize: cq(2.3), fontWeight: 700, marginTop: cq(2.5), lineHeight: 1.2 }}>
              {cover.companyName}
            </p>
            <p className="truncate" style={{ color: '#64748b', fontSize: cq(1.5), marginTop: cq(0.8) }}>{cover.evaluationName}</p>
          </div>
          <div style={{ fontSize: cq(1.25), lineHeight: 1.35 }}>
            {cover.author.map((line) => <p key={line} className="truncate" style={{ color: '#334155' }}>{line}</p>)}
            <p style={{ color: '#64748b', marginTop: cq(1) }}>{cover.dateLine}</p>
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * Vista previa: la portada tal como sale en el archivo y las demás
 * diapositivas difuminadas. `actions` son los botones de pagar o descargar.
 */
export default function PresentationPreview({ status, actions, onClose }: {
  status: PresentationStatus;
  actions: ReactNode;
  onClose: () => void;
}) {
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-2 sm:p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Vista previa de la presentación"
        className="flex max-h-[95vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-gray-200 px-5 py-3">
          <div className="min-w-0">
            <h3 className="text-base font-semibold text-gray-900">Vista previa de tu presentación</h3>
            <p className="truncate text-xs text-gray-500">{status.cover.companyName} · {status.cover.evaluationName}</p>
          </div>
          <button ref={closeRef} onClick={onClose} aria-label="Cerrar" className="rounded-md p-2 text-gray-400 hover:bg-gray-100 hover:text-gray-700">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto bg-slate-50 p-4 sm:p-6">
          <CoverSlide cover={status.cover} />

          <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3">
            {SAMPLE_SLIDES.map(([file, title]) => (
              <figure key={file}>
                <div className="relative overflow-hidden rounded-lg ring-1 ring-gray-200" style={{ aspectRatio: '16 / 9' }}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={`/presentacion-muestra/${file}.jpg`} alt="" className="h-full w-full object-cover" />
                  {status.charged && !status.purchased && (
                    <span className="absolute inset-0 flex items-center justify-center">
                      <span className="flex h-8 w-8 items-center justify-center rounded-full bg-white/90 shadow">
                        <Lock className="h-4 w-4 text-gray-600" />
                      </span>
                    </span>
                  )}
                </div>
                <figcaption className="mt-1 text-xs text-gray-600">{title}</figcaption>
              </figure>
            ))}
          </div>
          <p className="mt-4 text-xs text-gray-500">
            La portada es la tuya. Las diapositivas difuminadas son una muestra del diseño con datos de ejemplo: en tu
            archivo salen con los resultados de {status.cover.companyName || 'la empresa'}, y el número de diapositivas
            depende de tu evaluación.
          </p>
        </div>

        <div className="border-t border-gray-200 bg-white px-5 py-4">{actions}</div>
      </div>
    </div>
  );
}

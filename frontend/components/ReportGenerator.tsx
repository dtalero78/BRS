import React, { useState, useEffect, useMemo, useRef } from 'react';
import Link from 'next/link';
import { Download, User, Users, Check, Eye, Search, AlertCircle, CreditCard, PlayCircle, ChevronDown } from 'lucide-react';
import { API_URL } from '../config/api';
import OrganizationalReportModal from './OrganizationalReportModal';
import { CoverSlide, SampleSlides, type PresentationStatus } from './PresentationPreview';
import NovedadModal from './NovedadModal';
import { PENDING_PAYMENT_REF_KEY, formatCop } from './PaymentShared';
import { BRAND } from '../config/brand';

interface Evaluation {
  id: string;
  name: string;
  companyId?: string | number;
  companyName?: string;
  description: string;
  start_date: string;
  end_date: string;
  status: string;
}

interface Participant {
  id: string;
  participant_evaluation_id: string;
  evaluationId?: string | number;
  email: string;
  firstName: string;
  lastName: string;
  status: string;
  hasResults: boolean;
  completed_at: string;
  completedAt: string;
}

interface ReportGeneratorProps {
  evaluations: Evaluation[];
  participants?: Participant[];
  selectedEvaluationId?: string;
}

type ReportType = 'organizational' | 'presentation' | 'individual';

// Cada producto es una sección que se abre en su sitio, con sus opciones y su
// propio botón: así nunca hay duda de qué se está descargando o pagando.
function ProductSection({ id, icon: Icon, title, tagline, open, onToggle, children }: {
  id: ReportType;
  icon: React.ElementType;
  title: string;
  tagline: string;
  open: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  return (
    <section id={`producto-${id}`} className={`scroll-mt-4 overflow-hidden rounded-xl border transition-colors ${open ? 'border-blue-600' : 'border-gray-200'}`}>
      <h3>
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          className="flex w-full items-center gap-3 p-4 text-left transition-colors hover:bg-gray-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500"
        >
          <span className={`flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-lg ${open ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-500'}`}>
            <Icon className="h-5 w-5" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block font-semibold text-gray-900">{title}</span>
            <span className="block text-sm text-gray-500">{tagline}</span>
          </span>
          <ChevronDown className={`h-5 w-5 flex-shrink-0 text-gray-400 transition-transform motion-reduce:transition-none ${open ? 'rotate-180' : ''}`} />
        </button>
      </h3>
      {open && <div className="space-y-5 border-t border-gray-100 p-4 sm:p-5">{children}</div>}
    </section>
  );
}

// La presentación es la única con relleno, para que se note que es algo
// distinto de los PDF. Usa el azul de la marca, no un color nuevo.
function PresentationSection({ open, price, onToggle, children }: {
  open: boolean;
  price?: string;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  return (
    <section id="producto-presentation" className={`scroll-mt-4 overflow-hidden rounded-xl border shadow-md ${open ? 'border-blue-600' : 'border-transparent'}`}>
      <h3>
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          style={{ backgroundColor: BRAND.accent }}
          className="group relative block w-full text-left focus:outline-none focus-visible:ring-4 focus-visible:ring-inset focus-visible:ring-blue-300"
        >
          <span className="absolute inset-0 bg-gradient-to-r from-transparent to-blue-600" aria-hidden="true" />
          <span className="relative flex items-center gap-4 p-4 sm:px-5">
            <span className="min-w-0 flex-1">
              <span className="flex flex-wrap items-center gap-2">
                <span className="rounded-full bg-emerald-300 px-2 py-0.5 text-xs font-semibold text-emerald-950">Nuevo</span>
                {price && <span className="rounded-full bg-white/15 px-2 py-0.5 text-xs font-semibold text-white">{price}</span>}
              </span>
              <span className="mt-2 block text-lg font-bold leading-snug text-white" style={{ textWrap: 'balance' } as React.CSSProperties}>Descarga la presentación en PowerPoint de tu informe</span>
              <span className="mt-0.5 block text-sm text-blue-100">Diapositivas listas para exponerle los resultados a la empresa</span>
            </span>
            {/* Diapositivas en miniatura */}
            <svg viewBox="16 4 134 84" className="hidden h-20 flex-shrink-0 transition-transform duration-300 group-hover:scale-105 motion-reduce:transform-none sm:block" aria-hidden="true">
              <g transform="rotate(7 95 50)"><rect x="42" y="10" width="104" height="62" rx="4" fill="#fff" opacity=".35" /></g>
              <rect x="22" y="16" width="104" height="62" rx="4" fill="#fff" />
              <rect x="30" y="24" width="2.5" height="9" fill="#00668e" />
              <rect x="36" y="26" width="42" height="5" rx="1.5" fill="#0f172a" opacity=".75" />
              {[[40, 26, 14], [48, 34, 10], [56, 18, 20]].map(([y, a, b]) => (
                <g key={y}>
                  <rect x="30" y={y} width={a} height="5" fill="#029967" />
                  <rect x={30 + a} y={y} width={b} height="5" fill="#f2c744" />
                  <rect x={30 + a + b} y={y} width={56 - a - b} height="5" fill="#e97f2e" />
                </g>
              ))}
              <circle cx="106" cy="50" r="9" fill="none" stroke="#00668e" strokeWidth="6" />
              <circle cx="106" cy="50" r="9" fill="none" stroke="#03978f" strokeWidth="6" strokeDasharray="22 57" />
              <rect x="30" y="68" width="60" height="3" rx="1.5" fill="#cbd5e1" />
            </svg>
            <ChevronDown className={`h-5 w-5 flex-shrink-0 text-white transition-transform motion-reduce:transition-none ${open ? 'rotate-180' : ''}`} />
          </span>
        </button>
      </h3>
      {open && <div className="space-y-5 bg-white p-4 sm:p-5">{children}</div>}
    </section>
  );
}

function OptionCheck({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <label className="flex cursor-pointer items-start gap-3 text-sm">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 h-4 w-4 rounded border-gray-300 text-blue-600" />
      <span>
        <span className="text-gray-800">{label}</span>
        {hint && <span className="block text-xs text-gray-500">{hint}</span>}
      </span>
    </label>
  );
}

const PRIMARY_BUTTON = 'flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-3.5 font-medium text-white transition-colors hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 disabled:cursor-not-allowed disabled:bg-gray-200 disabled:text-gray-500';
const WARNING = 'rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800';

function Step({ number, title, children }: { number: number; title: string; children: React.ReactNode }) {
  return (
    <div>
      <h2 className="flex items-center gap-3 text-base font-semibold text-gray-900">
        <span className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full bg-blue-50 text-sm text-blue-600">{number}</span>
        {title}
      </h2>
      <div className="mt-3">{children}</div>
    </div>
  );
}

const PRESENTATION_SELECTION_KEY = 'brs_presentation_selection';

// "12-15" → ['12', '15']. Lo usa el regreso del pago (payments/result) para dejar
// elegidas las mismas evaluaciones que se compraron; "1" a secas abre la sección.
function presentationFromUrl(): string[] | null {
  if (typeof window === 'undefined') return null;
  const params = new URLSearchParams(window.location.search);
  if (!params.has('presentacion')) return null;
  const ids = (v: string | null) => (v || '').split('-').filter((x) => /^\d+$/.test(x));
  const deUrl = ids(params.get('evaluaciones'));
  // La orden guarda qué evaluaciones se compraron, no cuál era la principal (la
  // que pone los textos). Ese orden se recuerda en el navegador al pagar.
  let elegidas: string[] = [];
  try { elegidas = ids(sessionStorage.getItem(PRESENTATION_SELECTION_KEY)); } catch {}
  const mismas = elegidas.length === deUrl.length && elegidas.every((id) => deUrl.includes(id));
  return mismas ? elegidas : deUrl;
}

const ReportGenerator: React.FC<ReportGeneratorProps> = ({
  evaluations,
  participants = [],
  selectedEvaluationId
}) => {
  const [selectedEvaluation, setSelectedEvaluation] = useState<string>(
    // Con una sola evaluación no hay nada que elegir.
    selectedEvaluationId || (evaluations.length === 1 ? String(evaluations[0].id) : ''));
  const [selectedParticipant, setSelectedParticipant] = useState<string>('');
  const [participantQuery, setParticipantQuery] = useState('');
  const [reportType, setReportType] = useState<ReportType | null>(null);
  const [includeCharts, setIncludeCharts] = useState(true);
  // Anexo con las respuestas una por una: desmarcado por defecto (datos
  // sensibles, solo para el profesional).
  const [includeAnswers, setIncludeAnswers] = useState(false);
  const [includeIndividualSummaries, setIncludeIndividualSummaries] = useState(false);
  const [generating, setGenerating] = useState<ReportType | null>(null);
  const [showOrgModal, setShowOrgModal] = useState(false);
  // Informe global: otras evaluaciones de la MISMA empresa que se suman a la
  // elegida (p. ej. una por centro de costo). Cada una sale además en su
  // propia sección dentro del informe.
  const [extraEvaluationIds, setExtraEvaluationIds] = useState<string[]>([]);

  // Presentación de PowerPoint: se cobra aparte de las pruebas.
  const [presentationConfig, setPresentationConfig] = useState<{ available: boolean; charged: boolean; priceCop: number } | null>(null);
  const [presentation, setPresentation] = useState<PresentationStatus | null>(null);
  const [presentationError, setPresentationError] = useState<string | null>(null);
  const [showVideo, setShowVideo] = useState(false);
  const [isPaying, setIsPaying] = useState(false);
  // Se incrementa para volver a consultar: pudo pagarse en otra pestaña.
  const [presentationVersion, setPresentationVersion] = useState(0);

  // "Atrás" desde Wompi puede devolver la página tal como quedó, con el botón
  // en "Abriendo Wompi…".
  useEffect(() => {
    const onShow = (e: PageTransitionEvent) => {
      if (e.persisted) { setIsPaying(false); setPresentationVersion((v) => v + 1); }
    };
    window.addEventListener('pageshow', onShow);
    return () => window.removeEventListener('pageshow', onShow);
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch(`${API_URL}/api/payments/config`, {
          headers: { 'Authorization': `Bearer ${localStorage.getItem('token')}` },
        });
        if (!res.ok) return;
        const config = (await res.json()).presentation;
        if (!config?.available) return;
        setPresentationConfig(config);
        const fromUrl = presentationFromUrl();
        if (fromUrl) {
          setReportType('presentation');
          const conocidas = fromUrl.filter((id) => evaluations.some((e) => String(e.id) === id));
          if (conocidas.length) {
            setSelectedEvaluation(conocidas[0]);
            setExtraEvaluationIds(conocidas.slice(1));
          }
        }
      } catch { /* sin config no se ofrece la presentación; los PDF siguen */ }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Una combinación distinta de evaluaciones es otra presentación (y otra
  // compra), así que el estado se vuelve a pedir con cada cambio.
  const extraKey = extraEvaluationIds.join(',');
  useEffect(() => {
    setPresentation(null);
    setPresentationError(null);
    if (reportType !== 'presentation' || !selectedEvaluation) return;
    let vigente = true;
    (async () => {
      try {
        const qs = new URLSearchParams({ evaluationId: selectedEvaluation, evaluationIds: extraKey });
        const res = await fetch(`${API_URL}/api/payments/presentation?${qs}`, {
          headers: { 'Authorization': `Bearer ${localStorage.getItem('token')}` },
        });
        const data = await res.json().catch(() => ({} as any));
        if (!vigente) return;
        if (res.ok) setPresentation(data);
        else setPresentationError(data.message || data.error || 'No se pudo consultar la presentación.');
      } catch {
        if (vigente) setPresentationError('Error de conexión. Revisa tu internet y vuelve a elegir la evaluación.');
      }
    })();
    return () => { vigente = false; };
  }, [reportType, selectedEvaluation, extraKey, presentationVersion]);

  const payPresentation = async () => {
    setIsPaying(true);
    try {
      const res = await fetch(`${API_URL}/api/payments/presentation/checkout`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${localStorage.getItem('token')}` },
        body: JSON.stringify({ evaluationId: selectedEvaluation, evaluationIds: extraEvaluationIds }),
      });
      const data = await res.json().catch(() => ({} as any));
      if (!res.ok) throw new Error(data.message || data.error || 'No se pudo iniciar el pago');
      try {
        sessionStorage.setItem(PENDING_PAYMENT_REF_KEY, data.payment.reference);
        sessionStorage.setItem(PRESENTATION_SELECTION_KEY, [selectedEvaluation, ...extraEvaluationIds].join('-'));
      } catch {}
      // Sale de la app: Wompi cobra y devuelve a /evaluator/payments/result.
      window.location.href = data.checkoutUrl;
    } catch (error) {
      alert(error instanceof Error ? error.message : 'No se pudo iniciar el pago');
      setIsPaying(false);
      setPresentationVersion((v) => v + 1);
    }
  };

  // Participantes con resultados de LA evaluación seleccionada (antes se listaban
  // los de todas las evaluaciones a la vez).
  const availableParticipants = useMemo(() => {
    if (!selectedEvaluation) return [];
    return participants.filter(
      (p) =>
        String(p.evaluationId) === String(selectedEvaluation) &&
        (p.hasResults || p.status === 'completed' || p.status === 'in_progress')
    );
  }, [participants, selectedEvaluation]);

  const filteredParticipants = useMemo(() => {
    const q = participantQuery.trim().toLowerCase();
    if (!q) return availableParticipants;
    return availableParticipants.filter((p) =>
      `${p.firstName} ${p.lastName} ${p.email}`.toLowerCase().includes(q)
    );
  }, [availableParticipants, participantQuery]);

  useEffect(() => {
    setSelectedParticipant('');
    setParticipantQuery('');
  }, [selectedEvaluation, reportType]);

  const currentEvaluation = evaluations.find((e) => String(e.id) === String(selectedEvaluation));
  const currentParticipant = availableParticipants.find(
    (p) => String(p.participant_evaluation_id) === String(selectedParticipant)
  );

  // Al abrir una sección se cierra la otra y la página cambia de alto: sin esto
  // el encabezado recién tocado puede quedar fuera de la pantalla.
  const primeraVez = useRef(true);
  useEffect(() => {
    if (primeraVez.current) { primeraVez.current = false; return; }
    if (!reportType || !selectedEvaluation) return;
    const el = document.getElementById(`producto-${reportType}`);
    if (!el) return;
    const { top } = el.getBoundingClientRect();
    if (top < 0 || top > window.innerHeight * 0.6) el.scrollIntoView({ block: 'start' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reportType, !!selectedEvaluation]);

  // Presentación de PowerPoint del informe organizacional. Usa los textos
  // guardados de la evaluación (los que se editan en "Revisar y generar informe").
  const downloadPresentation = async () => {
    setGenerating('presentation');
    try {
      const token = localStorage.getItem('token');
      const response = await fetch(`${API_URL}/api/reports/presentation`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({
          evaluationId: selectedEvaluation,
          ...(extraEvaluationIds.length > 0 ? { evaluationIds: [selectedEvaluation, ...extraEvaluationIds] } : {}),
        })
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({} as any));
        // payment_required y NO_RESULTS traen un mensaje pensado para el evaluador.
        throw new Error(errorData.message || errorData.error || 'Error al generar la presentación');
      }

      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.style.display = 'none';
      a.href = url;
      const safeName = (currentEvaluation?.companyName || currentEvaluation?.name || 'Evaluacion').replace(/\s+/g, '_');
      a.download = `Presentacion_BRS_${safeName}_${new Date().toISOString().split('T')[0]}.pptx`;
      document.body.appendChild(a);
      a.click();
      window.URL.revokeObjectURL(url);
      document.body.removeChild(a);
    } catch (error) {
      console.error('Error generating presentation:', error);
      alert(error instanceof Error ? error.message : 'Error al generar la presentación');
      setPresentationVersion((v) => v + 1);
    } finally {
      setGenerating(null);
    }
  };

  const generateIndividualReport = async () => {
    if (!selectedParticipant) return;

    setGenerating('individual');

    try {
      const token = localStorage.getItem('token');
      const response = await fetch(`${API_URL}/api/reports/individual`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({
          participantEvaluationId: selectedParticipant,
          includeCharts,
          includeAnswers,
          language: 'es'
        })
      });

      if (response.status === 403) {
        const errorData = await response.json().catch(() => ({} as any));
        if (errorData.error === 'payment_required') {
          alert(errorData.message || 'Esta evaluación no está habilitada para descarga. Contacta al administrador.');
          return;
        }
        throw new Error(errorData.error || 'No autorizado');
      }

      if (response.ok) {
        const blob = await response.blob();
        const url = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.style.display = 'none';
        a.href = url;

        const filename = currentParticipant
          ? `Reporte_Individual_BRS_${currentParticipant.firstName}_${currentParticipant.lastName}_${new Date().toISOString().split('T')[0]}.pdf`
          : `Reporte_BRS_${new Date().toISOString().split('T')[0]}.pdf`;

        a.download = filename;
        document.body.appendChild(a);
        a.click();
        window.URL.revokeObjectURL(url);
        document.body.removeChild(a);
      } else {
        const errorData = await response.json().catch(() => ({ error: 'Error desconocido' }));
        throw new Error(errorData.error || 'Error al generar el reporte');
      }
    } catch (error) {
      console.error('Error generating report:', error);
      alert(`Error al generar el reporte: ${error instanceof Error ? error.message : 'Error desconocido'}`);
    } finally {
      setGenerating(null);
    }
  };

  // Sin evaluación no hay qué abrir: se recuerda el producto, se lleva a la
  // persona a elegirla y la sección se abre sola al hacerlo.
  const evaluationSelect = useRef<HTMLSelectElement>(null);
  const toggleSection = (type: ReportType) => {
    if (!selectedEvaluation) {
      setReportType(type);
      evaluationSelect.current?.focus();
      return;
    }
    setReportType((actual) => (actual === type ? null : type));
  };

  const hermanas = currentEvaluation?.companyId == null ? [] : evaluations.filter((ev) =>
    String(ev.id) !== String(selectedEvaluation) && String(ev.companyId) === String(currentEvaluation.companyId));

  const combinadas = extraEvaluationIds.length > 0 && (
    <p className="text-sm text-gray-600">
      Reúne las {extraEvaluationIds.length + 1} evaluaciones que combinaste arriba.
    </p>
  );

  // Vista previa, pago y descarga de la presentación, todo en la misma sección.
  const presentationBody = (() => {
    if (!presentation) {
      return presentationError
        ? <p role="alert" className={WARNING}>{presentationError}</p>
        : <p role="status" className="py-6 text-center text-sm text-gray-500">Consultando la presentación…</p>;
    }
    const { purchased, canDownload, hasResults, unpaidTests, paymentInProcess, paymentsReady, charged } = presentation;
    const porPagar = !canDownload && hasResults;
    const locked = charged && !purchased;
    return (
      <>
        {!hasResults && (
          <p className={WARNING}>Esta evaluación todavía no tiene resultados para armar la presentación.</p>
        )}
        {porPagar && unpaidTests > 0 && (
          <p className={WARNING}>
            {purchased ? 'La presentación ya está pagada, pero h' : 'H'}ay {unpaidTests} prueba(s) con
            resultados sin pagar. <Link href="/evaluator/payments" className="font-semibold underline">Págalas primero</Link>:
            la presentación se arma con esos resultados.
          </p>
        )}
        {porPagar && paymentInProcess && (
          <p className={WARNING}>
            Tu pago está en proceso: Wompi todavía no lo confirma. No pagues otra vez.{' '}
            <Link href="/evaluator/payments" className="font-semibold underline">Verificar en Pagos</Link>
          </p>
        )}

        <div className="grid items-start gap-5 sm:grid-cols-2">
          <CoverSlide cover={presentation.cover} />
          <div className="space-y-3">
            <ul className="space-y-1.5 text-sm text-gray-700">
              {['Gráficas editables con los datos de tu informe', 'Notas con lo que conviene decir en cada diapositiva', 'Se abre en PowerPoint, Keynote o Google Slides'].map((item) => (
                <li key={item} className="flex items-start gap-2">
                  <Check className="mt-0.5 h-4 w-4 flex-shrink-0 text-green-600" strokeWidth={3} />
                  {item}
                </li>
              ))}
            </ul>
            {porPagar && !purchased && (
              <button
                onClick={payPresentation}
                disabled={isPaying || unpaidTests > 0 || paymentInProcess || !paymentsReady}
                className={PRIMARY_BUTTON}
              >
                <CreditCard className="h-4 w-4 flex-shrink-0" />
                {isPaying ? 'Abriendo Wompi…' : `Pagar ${formatCop(presentation.priceCop)} con Wompi`}
              </button>
            )}
            {canDownload && (
              <button onClick={downloadPresentation} disabled={generating !== null} className={PRIMARY_BUTTON}>
                <Download className="h-4 w-4 flex-shrink-0" />
                {generating === 'presentation' ? 'Generando presentación…' : 'Descargar presentación'}
              </button>
            )}
            <p className="text-xs text-gray-500">
              {porPagar && !purchased
                ? !paymentsReady
                  ? 'La pasarela de pagos no está disponible en este momento. Contacta al administrador.'
                  : `Pago único por ${presentation.evaluationCount > 1 ? `esta combinación de ${presentation.evaluationCount} evaluaciones` : 'esta evaluación'}. Si después responden más personas, sus pruebas se pagan aparte.`
                : canDownload && locked
                  ? 'Como administrador la descargas sin pagar. Los evaluadores ven aquí el botón de pago.'
                  : 'Usa las recomendaciones guardadas en el informe organizacional.'}
            </p>
            <button onClick={() => setShowVideo(true)} className="inline-flex items-center gap-1.5 text-left text-sm font-medium text-blue-700 hover:underline">
              <PlayCircle className="h-4 w-4 flex-shrink-0" /> Ver video corto
            </button>
          </div>
        </div>

        {/* Ya comprada, la muestra borrosa no aporta nada. */}
        {locked && (
          <div>
            <h4 className="mb-2 text-sm font-semibold text-gray-900">Las demás diapositivas</h4>
            <SampleSlides />
            <p className="mt-3 text-xs text-gray-500">
              La portada es la tuya. Las difuminadas son una muestra con datos de ejemplo: en tu archivo salen los
              resultados de {presentation.cover.companyName || 'la empresa'}, y la cantidad depende de tu evaluación.
            </p>
          </div>
        )}
      </>
    );
  })();

  const sinEvaluacion = !selectedEvaluation;

  return (
    <div className="rounded-2xl bg-white p-5 sm:p-8 shadow-sm ring-1 ring-gray-100">
      <div className="space-y-8">
        <Step number={1} title="Elige la evaluación">
          <select
            ref={evaluationSelect}
            aria-label="Evaluación"
            value={selectedEvaluation}
            onChange={(e) => { setSelectedEvaluation(e.target.value); setExtraEvaluationIds([]); }}
            className="w-full rounded-xl border border-gray-300 bg-white px-4 py-3 text-gray-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100"
          >
            <option value="">Selecciona una evaluación</option>
            {evaluations.map((evaluation) => (
              <option key={evaluation.id} value={evaluation.id}>
                {evaluation.name}
              </option>
            ))}
          </select>
          {hermanas.length > 0 && (
            <details key={selectedEvaluation} className="mt-3 text-sm">
              <summary className="cursor-pointer font-medium text-blue-700">
                Combinar con otras evaluaciones de {currentEvaluation?.companyName || 'la misma empresa'} {extraEvaluationIds.length > 0 ? `(${extraEvaluationIds.length} más)` : '(opcional)'}
              </summary>
              <div className="mt-2 rounded-xl border border-gray-200 bg-gray-50 p-3">
                <p className="mb-2 text-xs text-gray-600">
                  Reúne a todas las personas y compara las evaluaciones, por ejemplo cada centro de costo. Aplica al
                  informe organizacional{presentationConfig ? ' y a la presentación' : ''}, no al individual.
                </p>
                <div className="max-h-48 space-y-1 overflow-y-auto">
                  {hermanas.map((ev) => (
                    <OptionCheck
                      key={ev.id}
                      label={ev.name}
                      checked={extraEvaluationIds.includes(String(ev.id))}
                      onChange={(v) => setExtraEvaluationIds((prev) => v ? [...prev, String(ev.id)] : prev.filter((x) => x !== String(ev.id)))}
                    />
                  ))}
                </div>
                {hermanas.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setExtraEvaluationIds(
                      extraEvaluationIds.length === hermanas.length ? [] : hermanas.map((ev) => String(ev.id)))}
                    className="mt-2 text-xs font-medium text-blue-700 hover:underline"
                  >
                    {extraEvaluationIds.length === hermanas.length ? 'Quitar todas' : 'Marcar todas'}
                  </button>
                )}
              </div>
            </details>
          )}
        </Step>

        <Step number={2} title="¿Qué quieres descargar?">
          {sinEvaluacion && (
            <p role="status" className={`-mt-1 mb-3 text-sm ${reportType ? 'font-medium text-blue-700' : 'text-gray-500'}`}>
              {reportType ? 'Elige arriba la evaluación para continuar.' : 'Primero elige la evaluación.'}
            </p>
          )}
          <div className="space-y-3">
            <ProductSection
              id="organizational"
              icon={Users}
              title="Informe organizacional"
              tagline="PDF con los resultados de toda la empresa y el plan de intervención"
              open={!sinEvaluacion && reportType === 'organizational'}
              onToggle={() => toggleSection('organizational')}
            >
              {combinadas}
              <div className="space-y-3">
                <OptionCheck checked={includeCharts} onChange={setIncludeCharts} label="Incluir gráficas" />
                <OptionCheck checked={includeIndividualSummaries} onChange={setIncludeIndividualSummaries} label="Incluir un resumen de cada persona" />
              </div>
              <div>
                <button onClick={() => setShowOrgModal(true)} className={PRIMARY_BUTTON}>
                  <Eye className="h-4 w-4" /> Revisar y generar informe
                </button>
                <p className="mt-2 text-center text-xs text-gray-500">Podrás revisar y editar los textos antes de descargarlo.</p>
              </div>
            </ProductSection>

            {presentationConfig && (
              <PresentationSection
                open={!sinEvaluacion && reportType === 'presentation'}
                price={presentationConfig.charged ? formatCop(presentationConfig.priceCop) : undefined}
                onToggle={() => toggleSection('presentation')}
              >
                {combinadas}
                {presentationBody}
              </PresentationSection>
            )}

            <ProductSection
              id="individual"
              icon={User}
              title="Informe individual"
              tagline="PDF con los resultados y recomendaciones de una sola persona"
              open={!sinEvaluacion && reportType === 'individual'}
              onToggle={() => toggleSection('individual')}
            >
              {availableParticipants.length === 0 ? (
                <p className={`flex items-center gap-2 ${WARNING}`}>
                  <AlertCircle className="h-4 w-4 flex-shrink-0" />
                  Esta evaluación aún no tiene participantes con resultados
                </p>
              ) : (<>
                <div>
                  <p className="mb-2 text-sm font-medium text-gray-900">¿De qué persona?</p>
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
                    <input
                      type="text"
                      aria-label="Buscar participante"
                      value={participantQuery}
                      onChange={(e) => setParticipantQuery(e.target.value)}
                      placeholder={`Buscar entre ${availableParticipants.length} participantes…`}
                      className="w-full rounded-xl border border-gray-300 bg-white py-3 pl-11 pr-4 text-gray-900 placeholder:text-gray-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100"
                    />
                  </div>
                  <div className="mt-2 max-h-56 overflow-y-auto rounded-xl border border-gray-200">
                    {filteredParticipants.length === 0 ? (
                      <p className="px-4 py-3 text-sm text-gray-500">Sin coincidencias</p>
                    ) : (
                      filteredParticipants.map((p) => {
                        const active = String(p.participant_evaluation_id) === String(selectedParticipant);
                        const date = p.completedAt || p.completed_at;
                        return (
                          <button
                            key={p.participant_evaluation_id}
                            onClick={() => setSelectedParticipant(String(p.participant_evaluation_id))}
                            aria-pressed={active}
                            className={`flex w-full items-center justify-between gap-3 border-b border-gray-100 px-4 py-2.5 text-left last:border-0 transition-colors ${
                              active ? 'bg-blue-50' : 'hover:bg-gray-50'
                            }`}
                          >
                            <span className={`truncate text-sm ${active ? 'font-medium text-blue-900' : 'text-gray-700'}`}>
                              {p.firstName} {p.lastName}
                            </span>
                            <span className="flex flex-shrink-0 items-center gap-2 text-xs text-gray-500">
                              {date ? new Date(date).toLocaleDateString('es-ES') : 'En progreso'}
                              {active && <Check className="h-4 w-4 text-blue-600" strokeWidth={3} />}
                            </span>
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
                <div className="space-y-3">
                  <OptionCheck checked={includeCharts} onChange={setIncludeCharts} label="Incluir gráficas" />
                  <OptionCheck
                    checked={includeAnswers}
                    onChange={setIncludeAnswers}
                    label="Incluir preguntas y respuestas"
                    hint="Anexo confidencial, solo para el profesional."
                  />
                </div>
                <div>
                  <button onClick={generateIndividualReport} disabled={generating !== null || !selectedParticipant} className={PRIMARY_BUTTON}>
                    <Download className="h-4 w-4" />
                    {generating === 'individual' ? 'Generando informe…' : 'Descargar informe individual'}
                  </button>
                  {!selectedParticipant && <p className="mt-2 text-center text-xs text-gray-500">Elige una persona de la lista.</p>}
                </div>
              </>)}
            </ProductSection>
          </div>
        </Step>
      </div>

      {showVideo && <NovedadModal onClose={() => setShowVideo(false)} />}

      {showOrgModal && selectedEvaluation && (
        <OrganizationalReportModal
          evaluationId={selectedEvaluation}
          extraEvaluationIds={extraEvaluationIds}
          evaluationName={extraEvaluationIds.length > 0
            ? `${currentEvaluation?.name || ''} + ${extraEvaluationIds.length} evaluación(es)`
            : (currentEvaluation?.name || '')}
          includeCharts={includeCharts}
          includeIndividualSummaries={includeIndividualSummaries}
          onClose={() => setShowOrgModal(false)}
        />
      )}
    </div>
  );
};

export default ReportGenerator;

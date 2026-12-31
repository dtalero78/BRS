import React, { useState, useEffect, useMemo, useCallback } from 'react';
import Link from 'next/link';
import { Download, FileText, User, Users, Check, Eye, Search, AlertCircle, Presentation, CreditCard, PlayCircle } from 'lucide-react';
import { API_URL } from '../config/api';
import OrganizationalReportModal from './OrganizationalReportModal';
import PresentationPreview, { type PresentationStatus } from './PresentationPreview';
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

const REPORT_TYPES = {
  individual: {
    icon: User,
    title: 'Individual',
    tagline: 'Una persona',
    includes: [
      'Información demográfica del participante',
      'Resultados por cuestionario (Forma A/B, Extralaboral, Estrés)',
      'Clasificación de riesgo por dimensiones y dominios',
      'Interpretación profesional y recomendaciones',
    ],
  },
  organizational: {
    icon: Users,
    title: 'Organizacional',
    tagline: 'Toda la evaluación',
    includes: [
      'Ficha sociodemográfica consolidada con gráficas',
      'Distribución de niveles de riesgo por forma A/B',
      'Detalle por dominio y dimensión con análisis',
      'Plan de intervención y recomendaciones prioritarias',
    ],
  },
  // Diapositivas para EXPONER el informe organizacional a la empresa. Sale de
  // los mismos cálculos que el PDF (POST /api/reports/presentation).
  presentation: {
    icon: Presentation,
    title: 'Descarga la presentación en PowerPoint de tu informe',
    tagline: 'Para exponerle los resultados a la empresa',
    includes: [
      'Diapositivas listas para exponer los resultados a la empresa',
      'Gráficas editables en PowerPoint, con los mismos datos del informe',
      'Notas del orador con lo que conviene decir en cada diapositiva',
      'Prioridades, plan de intervención y recomendaciones',
    ],
  },
} as const;

type ReportType = keyof typeof REPORT_TYPES;

// Botón de la presentación: el único relleno del paso 1, para que se note que
// es algo distinto de los PDF. Usa el azul de la marca, no un color nuevo.
function PresentationCard({ active, price, onClick }: { active: boolean; price?: string; onClick: () => void }) {
  const cfg = REPORT_TYPES.presentation;
  return (
    <button
      onClick={onClick}
      aria-pressed={active}
      style={{ backgroundColor: BRAND.accent }}
      className={`group relative overflow-hidden rounded-xl text-left shadow-md transition-all hover:-translate-y-0.5 hover:shadow-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 motion-reduce:transform-none sm:col-span-2 ${
        active ? 'ring-2 ring-blue-600 ring-offset-2' : ''
      }`}
    >
      <span className="absolute inset-0 bg-gradient-to-r from-transparent to-blue-600" aria-hidden="true" />
      <span className="relative flex items-center gap-4 p-5">
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-2">
            <span className="rounded-full bg-emerald-300 px-2 py-0.5 text-xs font-semibold text-emerald-950">Nuevo</span>
            {price && <span className="rounded-full bg-white/15 px-2 py-0.5 text-xs font-semibold text-white">{price}</span>}
          </span>
          <span className="mt-2 block text-lg font-bold leading-snug text-white" style={{ textWrap: 'balance' } as React.CSSProperties}>{cfg.title}</span>
          <span className="mt-0.5 block text-sm text-blue-100">{cfg.tagline}</span>
        </span>
        {/* Diapositivas en miniatura */}
        <svg viewBox="0 0 150 92" className="hidden h-24 flex-shrink-0 transition-transform duration-300 group-hover:scale-105 motion-reduce:transform-none sm:block" aria-hidden="true">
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
      </span>
      {active && (
        <span className="absolute right-3 top-3 flex h-5 w-5 items-center justify-center rounded-full bg-white">
          <Check className="h-3 w-3 text-blue-700" strokeWidth={3} />
        </span>
      )}
    </button>
  );
}

function Step({ number, title, children, hint }: { number: number; title: string; children: React.ReactNode; hint?: string }) {
  return (
    <div className="flex gap-4">
      <div className="flex-shrink-0 flex h-7 w-7 items-center justify-center rounded-full bg-blue-50 text-sm font-semibold text-blue-600">
        {number}
      </div>
      <div className="min-w-0 flex-1">
        <h3 className="text-base font-semibold text-gray-900">{title}</h3>
        {hint && <p className="mt-0.5 text-xs text-gray-400">{hint}</p>}
        <div className="mt-3">{children}</div>
      </div>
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
  const [selectedEvaluation, setSelectedEvaluation] = useState<string>(selectedEvaluationId || '');
  const [selectedParticipant, setSelectedParticipant] = useState<string>('');
  const [participantQuery, setParticipantQuery] = useState('');
  const [reportType, setReportType] = useState<ReportType>('organizational');
  const [includeCharts, setIncludeCharts] = useState(true);
  // Anexo con las respuestas una por una: desmarcado por defecto (datos
  // sensibles, solo para el profesional).
  const [includeAnswers, setIncludeAnswers] = useState(false);
  const [includeIndividualSummaries, setIncludeIndividualSummaries] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [showOrgModal, setShowOrgModal] = useState(false);
  // Informe global: otras evaluaciones de la MISMA empresa que se suman a la
  // elegida (p. ej. una por centro de costo). Cada una sale además en su
  // propia sección dentro del informe.
  const [extraEvaluationIds, setExtraEvaluationIds] = useState<string[]>([]);

  // Presentación de PowerPoint: se cobra aparte de las pruebas.
  const [presentationConfig, setPresentationConfig] = useState<{ available: boolean; charged: boolean; priceCop: number } | null>(null);
  const [presentation, setPresentation] = useState<PresentationStatus | null>(null);
  const [presentationError, setPresentationError] = useState<string | null>(null);
  const [showPreview, setShowPreview] = useState(false);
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
    setShowPreview(false);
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

  const closePreview = useCallback(() => setShowPreview(false), []);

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

  const canGenerate =
    !!selectedEvaluation && (reportType !== 'individual' || !!selectedParticipant);

  // Presentación de PowerPoint del informe organizacional. Usa los textos
  // guardados de la evaluación (los que se editan en "Revisar y generar informe").
  const downloadPresentation = async () => {
    setIsGenerating(true);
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
      setIsGenerating(false);
    }
  };

  const handleGenerateReport = async () => {
    if (!selectedEvaluation) return;

    // El informe organizacional abre el modal de revisión/edición en vez de
    // descargar directamente.
    if (reportType === 'organizational') {
      setShowOrgModal(true);
      return;
    }

    if (!selectedParticipant) return;

    setIsGenerating(true);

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
      setIsGenerating(false);
    }
  };

  const presentationActions = (() => {
    if (!presentation) {
      return (
        <div className="text-center text-sm text-gray-500">
          {presentationError
            || (selectedEvaluation ? 'Consultando la presentación…' : 'Elige una evaluación para ver la vista previa, pagar o descargar.')}
        </div>
      );
    }
    const boton = 'flex flex-1 items-center justify-center gap-2 rounded-xl px-4 py-3.5 font-medium transition-colors focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60';
    const primario = `${boton} bg-blue-600 text-white hover:bg-blue-700`;
    const secundario = `${boton} border border-blue-600 text-blue-700 hover:bg-blue-50`;
    const porPagar = !presentation.canDownload && presentation.hasResults;
    return (
      <div className="space-y-3">
        {!presentation.hasResults && (
          <p className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
            <AlertCircle className="h-4 w-4 flex-shrink-0" />
            Esta evaluación todavía no tiene resultados para armar la presentación.
          </p>
        )}
        {porPagar && presentation.unpaidTests > 0 && (
          <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
            {presentation.purchased ? 'La presentación ya está pagada, pero h' : 'H'}ay {presentation.unpaidTests} prueba(s) con
            resultados sin pagar. <Link href="/evaluator/payments" className="font-semibold underline">Págalas primero</Link>:
            la presentación se arma con esos resultados.
          </p>
        )}
        {porPagar && presentation.paymentInProcess && (
          <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
            Tu pago está en proceso: Wompi todavía no lo confirma. No pagues otra vez.{' '}
            <Link href="/evaluator/payments" className="font-semibold underline">Verificar en Pagos</Link>
          </p>
        )}
        <div className="flex flex-col gap-3 sm:flex-row">
          {!showPreview && !presentation.purchased && (
            <button onClick={() => setShowPreview(true)} className={secundario}>
              <Eye className="h-4 w-4" /> Ver vista previa
            </button>
          )}
          {porPagar && !presentation.purchased && (
            <button
              onClick={payPresentation}
              disabled={isPaying || presentation.unpaidTests > 0 || presentation.paymentInProcess || !presentation.paymentsReady}
              className={primario}
            >
              <CreditCard className="h-4 w-4" />
              {isPaying ? 'Abriendo Wompi…' : `Pagar ${formatCop(presentation.priceCop)} con Wompi`}
            </button>
          )}
          {presentation.canDownload && (
            <button onClick={downloadPresentation} disabled={isGenerating} className={primario}>
              {isGenerating
                ? <div className="h-4 w-4 animate-spin rounded-full border-b-2 border-white" />
                : <Download className="h-4 w-4" />}
              {isGenerating ? 'Generando presentación…' : 'Descarga la presentación en PowerPoint de tu informe'}
            </button>
          )}
        </div>
        <p className="text-center text-xs text-gray-500">
          {porPagar && !presentation.purchased
            ? !presentation.paymentsReady
              ? 'La pasarela de pagos no está disponible en este momento. Contacta al administrador.'
              : `Pago único por ${presentation.evaluationCount > 1 ? `esta combinación de ${presentation.evaluationCount} evaluaciones` : 'esta evaluación'}. Si después responden más personas, sus pruebas se pagan aparte.`
            : presentation.canDownload && presentation.charged && !presentation.purchased
              ? 'Como administrador la descargas sin pagar. Los evaluadores ven aquí el botón de pago.'
              : 'Es un archivo .pptx que puedes editar en PowerPoint, Keynote o Google Slides. Usa las recomendaciones guardadas en el informe organizacional.'}
        </p>
      </div>
    );
  })();

  return (
    <div className="rounded-2xl bg-white p-6 sm:p-8 shadow-sm ring-1 ring-gray-100">
      <div className="space-y-8">
        {/* Paso 1 — Tipo de informe */}
        <Step number={1} title="¿Qué informe necesitas?">
          <div className="grid gap-3 sm:grid-cols-2">
            {(['organizational', 'individual', ...(presentationConfig ? ['presentation'] : [])] as ReportType[]).map((type) => {
              if (type === 'presentation') {
                return (
                  <PresentationCard
                    key={type}
                    active={reportType === type}
                    price={presentationConfig?.charged ? formatCop(presentationConfig.priceCop) : undefined}
                    onClick={() => setReportType(type)}
                  />
                );
              }
              const cfg = REPORT_TYPES[type];
              const Icon = cfg.icon;
              const active = reportType === type;
              return (
                <button
                  key={type}
                  onClick={() => setReportType(type)}
                  className={`relative rounded-xl border p-4 text-left transition-all ${
                    active
                      ? 'border-blue-600 bg-blue-50/60 ring-1 ring-blue-600'
                      : 'border-gray-200 hover:border-gray-300 hover:bg-gray-50'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <div className={`flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg ${active ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-500'}`}>
                      <Icon className="h-5 w-5" />
                    </div>
                    <div className="min-w-0 pr-5">
                      <p className={`font-semibold ${active ? 'text-blue-900' : 'text-gray-900'}`}>
                        {cfg.title}
                      </p>
                      <p className="text-xs text-gray-500">{cfg.tagline}</p>
                    </div>
                  </div>
                  {active && (
                    <div className="absolute right-3 top-3 flex h-5 w-5 items-center justify-center rounded-full bg-blue-600">
                      <Check className="h-3 w-3 text-white" strokeWidth={3} />
                    </div>
                  )}
                </button>
              );
            })}
          </div>

          {/* Qué incluye el tipo seleccionado */}
          <div className="mt-3 rounded-xl bg-slate-50 px-4 py-3">
            <p className="text-xs font-medium uppercase tracking-wide text-gray-400">
              {reportType === 'presentation' ? 'La presentación incluye' : 'El informe incluye'}
            </p>
            <ul className="mt-2 grid gap-1.5 sm:grid-cols-2">
              {REPORT_TYPES[reportType].includes.map((item) => (
                <li key={item} className="flex items-start gap-2 text-sm text-gray-600">
                  <Check className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-green-600" strokeWidth={3} />
                  {item}
                </li>
              ))}
            </ul>
            {reportType === 'presentation' && (
              <button onClick={() => setShowVideo(true)} className="mt-3 inline-flex items-center gap-1.5 text-left text-sm font-medium text-blue-700 hover:underline">
                <PlayCircle className="h-4 w-4 flex-shrink-0" /> Ver cómo funciona (video corto)
              </button>
            )}
          </div>
        </Step>

        {/* Paso 2 — Evaluación */}
        <Step number={2} title="¿De cuál evaluación?">
          <select
            value={selectedEvaluation}
            onChange={(e) => { setSelectedEvaluation(e.target.value); setExtraEvaluationIds([]); }}
            className="w-full rounded-xl border border-gray-200 bg-white px-4 py-3 text-gray-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100"
          >
            <option value="">Selecciona una evaluación</option>
            {evaluations.map((evaluation) => (
              <option key={evaluation.id} value={evaluation.id}>
                {evaluation.name}
              </option>
            ))}
          </select>
          {reportType !== 'individual' && selectedEvaluation && (() => {
            const principal = evaluations.find((ev) => String(ev.id) === String(selectedEvaluation));
            const hermanas = principal?.companyId == null ? [] : evaluations.filter((ev) =>
              String(ev.id) !== String(selectedEvaluation) && String(ev.companyId) === String(principal.companyId));
            if (hermanas.length === 0) return null;
            const toggle = (id: string) => setExtraEvaluationIds((prev) =>
              prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]);
            return (
              <div className="mt-3 rounded-xl border border-gray-200 bg-gray-50 p-3">
                <p className="text-sm font-medium text-gray-800">
                  Combinar con otras evaluaciones de {principal?.companyName || 'la misma empresa'} (opcional)
                </p>
                <p className="mb-2 text-xs text-gray-500">
                  {reportType === 'presentation'
                    ? 'Sale una sola presentación con todas las personas, y una diapositiva que compara las evaluaciones (por ejemplo, cada centro de costo).'
                    : 'Sale un solo informe con todas las personas, y cada evaluación (por ejemplo, cada centro de costo) en su propia sección.'}
                </p>
                <div className="max-h-48 space-y-1 overflow-y-auto">
                  {hermanas.map((ev) => (
                    <label key={ev.id} className="flex cursor-pointer items-center gap-2 text-sm text-gray-700">
                      <input
                        type="checkbox"
                        checked={extraEvaluationIds.includes(String(ev.id))}
                        onChange={() => toggle(String(ev.id))}
                        className="h-4 w-4 rounded border-gray-300 text-blue-600"
                      />
                      {ev.name}
                    </label>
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
            );
          })()}
        </Step>

        {/* Paso 3 — Participante (solo individual) */}
        {reportType === 'individual' && (
          <Step
            number={3}
            title="¿De cuál participante?"
            hint="Solo aparecen participantes con al menos un cuestionario completado."
          >
            {!selectedEvaluation ? (
              <div className="rounded-xl border border-dashed border-gray-200 px-4 py-3 text-sm text-gray-400">
                Selecciona primero una evaluación
              </div>
            ) : availableParticipants.length === 0 ? (
              <div className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
                <AlertCircle className="h-4 w-4 flex-shrink-0" />
                Esta evaluación aún no tiene participantes con resultados
              </div>
            ) : (
              <div>
                <div className="relative">
                  <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
                  <input
                    type="text"
                    value={participantQuery}
                    onChange={(e) => setParticipantQuery(e.target.value)}
                    placeholder={`Buscar entre ${availableParticipants.length} participantes…`}
                    className="w-full rounded-xl border border-gray-200 bg-white py-3 pl-11 pr-4 text-gray-900 placeholder:text-gray-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100"
                  />
                </div>
                <div className="mt-2 max-h-56 overflow-y-auto rounded-xl border border-gray-100">
                  {filteredParticipants.length === 0 ? (
                    <p className="px-4 py-3 text-sm text-gray-400">Sin coincidencias</p>
                  ) : (
                    filteredParticipants.map((p) => {
                      const active = String(p.participant_evaluation_id) === String(selectedParticipant);
                      const date = p.completedAt || p.completed_at;
                      return (
                        <button
                          key={p.participant_evaluation_id}
                          onClick={() => setSelectedParticipant(String(p.participant_evaluation_id))}
                          className={`flex w-full items-center justify-between gap-3 border-b border-gray-50 px-4 py-2.5 text-left last:border-0 transition-colors ${
                            active ? 'bg-blue-50' : 'hover:bg-gray-50'
                          }`}
                        >
                          <span className={`truncate text-sm ${active ? 'font-medium text-blue-900' : 'text-gray-700'}`}>
                            {p.firstName} {p.lastName}
                          </span>
                          <span className="flex flex-shrink-0 items-center gap-2 text-xs text-gray-400">
                            {date ? new Date(date).toLocaleDateString('es-ES') : 'En progreso'}
                            {active && <Check className="h-4 w-4 text-blue-600" strokeWidth={3} />}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            )}
          </Step>
        )}

        {/* Paso 4 — Opciones (la presentación no tiene opciones) */}
        {reportType !== 'presentation' && (
        <Step number={reportType === 'individual' ? 4 : 3} title="¿Qué quieres incluir?">
          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => setIncludeCharts(!includeCharts)}
              className={`inline-flex items-center gap-2 rounded-full border px-4 py-2 text-sm transition-colors ${
                includeCharts
                  ? 'border-blue-600 bg-blue-50 text-blue-700'
                  : 'border-gray-200 text-gray-500 hover:border-gray-300'
              }`}
            >
              <span className={`flex h-4 w-4 items-center justify-center rounded-full ${includeCharts ? 'bg-blue-600' : 'border border-gray-300'}`}>
                {includeCharts && <Check className="h-2.5 w-2.5 text-white" strokeWidth={4} />}
              </span>
              Gráficos y visualizaciones
            </button>

            {reportType === 'individual' && (
              <button
                onClick={() => setIncludeAnswers(!includeAnswers)}
                title="Anexo con cada pregunta y la respuesta de la persona. Confidencial: solo para el profesional."
                className={`inline-flex items-center gap-2 rounded-full border px-4 py-2 text-sm transition-colors ${
                  includeAnswers
                    ? 'border-blue-600 bg-blue-50 text-blue-700'
                    : 'border-gray-200 text-gray-500 hover:border-gray-300'
                }`}
              >
                <span className={`flex h-4 w-4 items-center justify-center rounded-full ${includeAnswers ? 'bg-blue-600' : 'border border-gray-300'}`}>
                  {includeAnswers && <Check className="h-2.5 w-2.5 text-white" strokeWidth={4} />}
                </span>
                Preguntas y respuestas (anexo confidencial)
              </button>
            )}

            {reportType === 'organizational' && (
              <button
                onClick={() => setIncludeIndividualSummaries(!includeIndividualSummaries)}
                className={`inline-flex items-center gap-2 rounded-full border px-4 py-2 text-sm transition-colors ${
                  includeIndividualSummaries
                    ? 'border-blue-600 bg-blue-50 text-blue-700'
                    : 'border-gray-200 text-gray-500 hover:border-gray-300'
                }`}
              >
                <span className={`flex h-4 w-4 items-center justify-center rounded-full ${includeIndividualSummaries ? 'bg-blue-600' : 'border border-gray-300'}`}>
                  {includeIndividualSummaries && <Check className="h-2.5 w-2.5 text-white" strokeWidth={4} />}
                </span>
                Resúmenes individuales
              </button>
            )}
          </div>
        </Step>
        )}

        {/* Resumen + CTA */}
        <div className="border-t border-gray-100 pt-6">
          {canGenerate && (
            <div className="mb-4 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-gray-500">
              <FileText className="h-4 w-4 text-gray-400" />
              <span className="font-medium text-gray-900">
                {reportType === 'presentation' ? 'Presentación' : REPORT_TYPES[reportType].title}
              </span>
              <span className="text-gray-300">·</span>
              <span>{currentEvaluation?.name}</span>
              <span className="text-gray-300">·</span>
              <span>
                {reportType === 'individual'
                  ? `${currentParticipant?.firstName} ${currentParticipant?.lastName}`
                  : `${availableParticipants.length} participantes`}
              </span>
            </div>
          )}

          {reportType === 'presentation' ? presentationActions : (<>
          <button
            onClick={handleGenerateReport}
            disabled={isGenerating || !canGenerate}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-3.5 font-medium text-white transition-colors hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 disabled:cursor-not-allowed disabled:bg-gray-200 disabled:text-gray-400"
          >
            {isGenerating ? (
              <>
                <div className="h-4 w-4 animate-spin rounded-full border-b-2 border-white"></div>
                Generando informe…
              </>
            ) : reportType === 'organizational' ? (
              <>
                <Eye className="h-4 w-4" />
                Revisar y generar informe
              </>
            ) : (
              <>
                <Download className="h-4 w-4" />
                Generar informe PDF
              </>
            )}
          </button>

          <p className="mt-3 text-center text-xs text-gray-400">
            {reportType === 'organizational'
              ? 'Se abrirá una vista previa donde podrás revisar y editar los textos antes de imprimir.'
              : 'El PDF se descarga automáticamente. Puede tardar unos segundos.'}
          </p>
          </>)}
        </div>
      </div>

      {showPreview && presentation && (
        <PresentationPreview status={presentation} actions={presentationActions} onClose={closePreview} />
      )}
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

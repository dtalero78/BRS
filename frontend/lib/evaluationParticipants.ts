import { API_URL } from '../config/api';

/**
 * Trae TODAS las páginas de /api/participants/evaluation/:id. El backend corta en
 * 1000 por página y esta pantalla pedía solo la primera: en una evaluación de
 * 1309 personas (Alliance, Shaddai) 309 no aparecían en Resultados, en su
 * Excel, en el selector del informe individual ni en el dashboard, sin aviso. Las páginas siguientes se piden en paralelo.
 */
export async function fetchAllEvaluationParticipants(evaluationId: string | number, extraQuery = ''): Promise<{ participants: any[]; riskDetailColumns?: { key: string; label: string }[] }> {
  const token = localStorage.getItem('token');
  const get = async (page: number) => {
    const sep = extraQuery ? `&${extraQuery}` : '';
    const r = await fetch(`${API_URL}/api/participants/evaluation/${evaluationId}?page=${page}&limit=1000${sep}`, {
      headers: { 'Authorization': `Bearer ${token}` },
    });
    if (!r.ok) throw new Error('Error al cargar los participantes');
    return r.json();
  };
  const first = await get(1);
  const pages = Math.max(1, Number(first.pagination?.pages) || 1);
  const rest = await Promise.all(Array.from({ length: pages - 1 }, (_, i) => get(i + 2)));
  return {
    // Si entre una página y otra entra o sale alguien, el OFFSET corre y una
    // fila se repite: se deja una por (participante, evaluación).
    participants: Array.from(new Map(
      [first, ...rest].flatMap(d => d.participants || []).map((p: any) => [p.participant_evaluation_id ?? `${p.id}`, p])
    ).values()),
    riskDetailColumns: first.riskDetailColumns,
  };
}

import { useState, useEffect } from 'react';
import FlowLayout from '../../components/FlowLayout';
import ReportGenerator from '../../components/ReportGenerator';
import { fetchAllEvaluationParticipants } from '../../lib/evaluationParticipants';

import { API_URL } from '../../config/api';

interface Evaluation {
  id: string;
  name: string;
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

export default function ReportsPage() {
  const [evaluations, setEvaluations] = useState<Evaluation[]>([]);
  const [allParticipants, setAllParticipants] = useState<Participant[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetchData();
  }, []);

  const fetchData = async () => {
    try {
      const token = localStorage.getItem('token');
      const apiUrl = API_URL;

      // Sin `limit` el backend devuelve solo 10 (su default), asi que esta
      // pantalla no paginada dejaba fuera las evaluaciones mas antiguas y
      // sus participantes no aparecian en el selector del informe individual.
      const evaluationsResponse = await fetch(`${apiUrl}/api/evaluations?limit=500`, {
        headers: { 'Authorization': `Bearer ${token}` }
      });

      if (evaluationsResponse.ok) {
        const evaluationsData = await evaluationsResponse.json();
        const evaluationsArray = Array.isArray(evaluationsData) ? evaluationsData : evaluationsData.evaluations || [];
        setEvaluations(evaluationsArray);

        const allParticipantsData: Participant[] = [];

        // Una peticion por evaluacion, en lotes paralelos. En serie eran tantas
        // esperas encadenadas como evaluaciones tuviera el evaluador, y al subir
        // el tope a 500 eso volveria la pantalla inusable.
        const LOTE = 8;
        const pedirParticipantes = async (evaluation: Evaluation) => {
          try {
            const { participants: participantsArray } = await fetchAllEvaluationParticipants(evaluation.id);

            // Etiquetamos cada participante con su evaluación para poder
            // filtrarlos después (el endpoint no devuelve el evaluation_id).
            return participantsArray.map((p: Participant) => ({ ...p, evaluationId: evaluation.id }));
          } catch (error) {
            console.error(`Error fetching participants for evaluation ${evaluation.id}:`, error);
            return [];
          }
        };

        for (let i = 0; i < evaluationsArray.length; i += LOTE) {
          const lote = evaluationsArray.slice(i, i + LOTE);
          const resultados = await Promise.all(lote.map(pedirParticipantes));
          for (const grupo of resultados) {
            allParticipantsData.push(...grupo);
          }
        }

        setAllParticipants(allParticipantsData);
      }
    } catch (error) {
      console.error('Error fetching data:', error);
    } finally {
      setLoading(false);
    }
  };

  if (loading) {
    return (
      <FlowLayout backHref="/evaluator/dashboard" backLabel="Volver al menu">
        <div className="flex h-64 items-center justify-center">
          <div className="h-12 w-12 animate-spin rounded-full border-b-2 border-blue-600"></div>
        </div>
      </FlowLayout>
    );
  }

  return (
    <FlowLayout backHref="/evaluator/dashboard" backLabel="Volver al menu">
      {/* Encabezado */}
      <div className="mb-6">
        <h1 className="text-3xl font-bold tracking-tight text-gray-900">Reportes</h1>
        <p className="mt-1 text-gray-500">
          Elige la evaluación y descarga lo que necesitas.
        </p>
      </div>

      <ReportGenerator
        evaluations={evaluations}
        participants={allParticipants}
      />
    </FlowLayout>
  );
}

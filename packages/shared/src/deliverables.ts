export type DeliverableId =
  | 'acta'
  | 'tareas'
  | 'decisiones'
  | 'resumen-ejecutivo'
  | 'riesgos'
  | 'seguimiento-email'
  | 'brief-ausentes';

export interface DeliverableSpec {
  id: DeliverableId;
  titulo: string;
  descripcion: string;
  archivoMd: `${string}.md`;
  porDefecto: boolean;
}

/**
 * Catálogo de entregables basado en la skill `reunion-a-entregables`.
 */
export const DELIVERABLE_CATALOG: readonly DeliverableSpec[] = [
  {
    id: 'acta',
    titulo: 'Acta o minuta de reunión',
    descripcion:
      'Asistentes, objetivo, temas tratados, hechos diferenciados de propuestas, acuerdos, dudas y próximos pasos con evidencia [HH:MM:SS].',
    archivoMd: 'acta.md',
    porDefecto: true,
  },
  {
    id: 'tareas',
    titulo: 'Tabla de tareas y seguimiento',
    descripcion:
      'Tabla editable con Tarea, Responsable, Fecha (24h/DD-MM-AAAA), Estado, Prioridad, Dependencia y Evidencia.',
    archivoMd: 'tareas.md',
    porDefecto: true,
  },
  {
    id: 'decisiones',
    titulo: 'Registro de decisiones y criterios',
    descripcion:
      'Acuerdos confirmados, propuestas sin aprobar y discrepancias conservadas sin forzar consenso.',
    archivoMd: 'decisiones.md',
    porDefecto: false,
  },
  {
    id: 'resumen-ejecutivo',
    titulo: 'Resumen ejecutivo',
    descripcion:
      'Síntesis breve orientada a toma de decisiones con puntos críticos, impacto y bloqueos.',
    archivoMd: 'resumen-ejecutivo.md',
    porDefecto: false,
  },
  {
    id: 'riesgos',
    titulo: 'Riesgos, bloqueos y pendientes',
    descripcion:
      'Asuntos abiertos, dependencias externas, riesgos detectados y dudas pendientes de confirmar.',
    archivoMd: 'riesgos.md',
    porDefecto: false,
  },
  {
    id: 'seguimiento-email',
    titulo: 'Borrador de correo de seguimiento',
    descripcion:
      'Borrador listo para revisar antes de enviar (nunca se envía automáticamente) con acuerdos y plazos.',
    archivoMd: 'seguimiento-email.md',
    porDefecto: false,
  },
  {
    id: 'brief-ausentes',
    titulo: 'Brief para personas ausentes',
    descripcion:
      'Contexto claro y accionable para quien no asistió, destacando lo que requiere su atención o decisión.',
    archivoMd: 'brief-ausentes.md',
    porDefecto: false,
  },
] as const;

export function getDeliverableSpec(id: DeliverableId): DeliverableSpec {
  const found = DELIVERABLE_CATALOG.find((item) => item.id === id);
  if (!found) {
    throw new Error(`Entregable desconocido: ${id}`);
  }
  return found;
}

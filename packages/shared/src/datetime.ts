const LOCALE_ES = 'es-ES';

function toDate(value: Date | string): Date {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new RangeError(`Fecha inválida: ${String(value)}`);
  }
  return date;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/**
 * Formatea una fecha en español europeo: DD/MM/AAAA.
 */
export function formatDateEs(value: Date | string): string {
  const date = toDate(value);
  return `${pad2(date.getDate())}/${pad2(date.getMonth() + 1)}/${date.getFullYear()}`;
}

/**
 * Formatea la hora estrictamente en formato 24 horas: HH:MM (nunca AM/PM).
 */
export function formatTime24(value: Date | string): string {
  const date = toDate(value);
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

/**
 * Formatea la hora con segundos estrictamente en formato 24 horas: HH:MM:SS.
 */
export function formatTime24WithSeconds(value: Date | string): string {
  const date = toDate(value);
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`;
}

/**
 * Formatea fecha y hora en español con reloj de 24 horas: DD/MM/AAAA HH:MM.
 */
export function formatDateTimeEs24(value: Date | string): string {
  const date = toDate(value);
  return `${formatDateEs(date)} ${formatTime24(date)}`;
}

/**
 * Formatea fecha larga legible en español manteniendo el reloj de 24 horas.
 */
export function formatLongDateEs(value: Date | string): string {
  const date = toDate(value);
  return new Intl.DateTimeFormat(LOCALE_ES, {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  }).format(date);
}

/**
 * Formatea una duración transcurrida en milisegundos como HH:MM:SS.
 */
export function formatElapsedTimestamp(elapsedMs: number): string {
  const safeSeconds = Math.max(0, Math.floor(elapsedMs / 1000));
  const hours = Math.floor(safeSeconds / 3600);
  const minutes = Math.floor((safeSeconds % 3600) / 60);
  const seconds = safeSeconds % 60;
  return `${pad2(hours)}:${pad2(minutes)}:${pad2(seconds)}`;
}

/**
 * Genera el identificador seguro de carpeta para una reunión: AAAA-MM-DD_HH-MM_titulo-slug.
 */
export function buildMeetingFolderSlug(value: Date | string, title: string): string {
  const date = toDate(value);
  const year = date.getFullYear();
  const month = pad2(date.getMonth() + 1);
  const day = pad2(date.getDate());
  const hour = pad2(date.getHours());
  const minute = pad2(date.getMinutes());

  const cleanSlug = title
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);

  const suffix = cleanSlug || 'reunion';
  return `${year}-${month}-${day}_${hour}-${minute}_${suffix}`;
}

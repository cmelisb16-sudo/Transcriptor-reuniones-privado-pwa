import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildMeetingFolderSlug,
  formatDateEs,
  formatDateTimeEs24,
  formatElapsedTimestamp,
  formatTime24,
  formatTime24WithSeconds,
} from '../src/datetime.js';

describe('Utilidades de fecha y hora en español (formato 24 horas)', () => {
  it('formatea horas de madrugada, mediodía y noche en 24h sin AM/PM', () => {
    const midnight = new Date(2026, 11, 9, 0, 5, 7);
    const afternoon = new Date(2026, 11, 9, 14, 30, 9);
    const night = new Date(2026, 11, 9, 23, 59, 59);

    assert.equal(formatTime24(midnight), '00:05');
    assert.equal(formatTime24(afternoon), '14:30');
    assert.equal(formatTime24(night), '23:59');

    assert.equal(formatTime24WithSeconds(midnight), '00:05:07');
    assert.equal(formatTime24WithSeconds(afternoon), '14:30:09');

    const full = formatDateTimeEs24(afternoon);
    assert.equal(full, '09/12/2026 14:30');
    assert.doesNotMatch(full, /\b(AM|PM|a\.?\s*m\.?|p\.?\s*m\.?)\b/i);
  });

  it('formatea fechas DD/MM/AAAA y duraciones HH:MM:SS', () => {
    const d = new Date(2026, 0, 3, 9, 7, 2);
    assert.equal(formatDateEs(d), '03/01/2026');
    assert.equal(formatElapsedTimestamp(0), '00:00:00');
    assert.equal(formatElapsedTimestamp(3_665_000), '01:01:05');
  });

  it('genera slugs seguros sin tildes ni caracteres especiales', () => {
    const d = new Date(2026, 11, 9, 18, 30, 0);
    const slug = buildMeetingFolderSlug(d, 'Revisión Q4: Planificación & Diseño!');
    assert.equal(slug, '2026-12-09_18-30_revision-q4-planificacion-diseno');
  });
});

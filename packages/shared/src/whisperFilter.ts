export interface WhisperAudioMetrics {
  rms?: number;
  durationMs?: number;
}

const KNOWN_PHANTOM_REGEX =
  /^(?:gracias por ver(?:\s+(?:el|este)\s+v[ií]deo|\s+nuestro\s+v[ií]deo)?|gracias por acompa[nñ]arnos|gracias por su atenci[oó]n|suscr[ií]bete(?:\s+al\s+canal)?|subt[ií]tulos(?:\s+realizados|\s+por|\s+de|\s+en\s+espa[nñ]ol)?(?:\s+.*)?|dale\s+(?:a\s+)?like|nos vemos en el pr[oó]ximo(?:\s+v[ií]deo)?|hasta el pr[oó]ximo v[ií]deo|tienes que ver(?:\s+esto)?|am[eé]n|thank you for watching|thanks for watching|bye(?:\s+bye)?)$/i;

const SHORT_FAREWELL_REGEX =
  /^(?:adi[oó]s|chao|hasta luego|gracias|muchas gracias|gracias a dios|hasta pronto|nos vemos)$/i;

const PHANTOM_WORD_SET = new Set([
  'adios',
  'gracias',
  'dios',
  'ver',
  'tienes',
  'que',
  'suscribete',
  'subtitulos',
  'amigos',
  'video',
  'amen',
]);

const STRONG_PHANTOM_ANCHORS = new Set([
  'adios',
  'gracias',
  'dios',
  'suscribete',
  'subtitulos',
  'amen',
]);

function normalizeForCheck(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[¡!¿?.,;:«»"'()[\]-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function hasConsecutiveRepetitionLoop(words: string[]): boolean {
  for (let gram = 1; gram <= 3; gram += 1) {
    if (words.length < gram * 3) continue;
    for (let i = 0; i <= words.length - gram * 3; i += 1) {
      const target = words.slice(i, i + gram).join(' ');
      let repeats = 1;
      let cursor = i + gram;
      while (cursor + gram <= words.length) {
        const next = words.slice(cursor, cursor + gram).join(' ');
        if (next !== target) break;
        repeats += 1;
        cursor += gram;
      }
      if (repeats >= 3) {
        return true;
      }
    }
  }
  return false;
}

function isPhantomWordSoup(words: string[]): boolean {
  if (words.length === 0 || words.length > 10) return false;

  let anchorCount = 0;
  let phantomCount = 0;
  for (const w of words) {
    if (PHANTOM_WORD_SET.has(w)) {
      phantomCount += 1;
    }
    if (STRONG_PHANTOM_ANCHORS.has(w)) {
      anchorCount += 1;
    }
  }

  return anchorCount >= 2 && phantomCount / words.length >= 0.6;
}

/**
 * Filtra alucinaciones típicas de Whisper en silencios, ruido de fondo o pausas largas
 * (bucles repetitivos, frases fantasma de subtítulos o despedidas con energía baja).
 */
export function filterWhisperHallucinations(
  rawText: string,
  metrics?: WhisperAudioMetrics,
): string {
  const withoutTags = rawText
    .replace(
      /(\[(?:silencio|m[uú]sica|ruido|blank_audio|inaudible|aplausos|risas|music|silence)\]|\((?:silencio|m[uú]sica|ruido|aplausos|risas|music|silence)\))/gi,
      ' ',
    )
    .replace(/\s+/g, ' ')
    .trim();

  if (!withoutTags) {
    return '';
  }

  const normalized = normalizeForCheck(withoutTags);
  if (normalized.length <= 1) {
    return '';
  }

  if (KNOWN_PHANTOM_REGEX.test(normalized)) {
    return '';
  }

  const words = normalized.split(' ').filter(Boolean);
  if (words.length === 0) {
    return '';
  }

  if (hasConsecutiveRepetitionLoop(words) || isPhantomWordSoup(words)) {
    return '';
  }

  if (SHORT_FAREWELL_REGEX.test(normalized)) {
    const lowEnergy = metrics?.rms !== undefined && metrics.rms < 0.024;
    const veryShort = metrics?.durationMs !== undefined && metrics.durationMs < 1500;
    if (lowEnergy || veryShort) {
      return '';
    }
  }

  return withoutTags;
}

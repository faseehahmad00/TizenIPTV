/** Audio and subtitle tracks: reading what the TV reports about them, and names to show. */

/** Codes of two and three letters. Intl.DisplayNames needs a newer browser than these TVs have */
const LANGUAGES = {
  Albanian: 'sq sqi alb',
  Arabic: 'ar ara',
  Bengali: 'bn ben',
  Bosnian: 'bs bos',
  Bulgarian: 'bg bul',
  Chinese: 'zh zho chi',
  Croatian: 'hr hrv',
  Czech: 'cs ces cze',
  Danish: 'da dan',
  Dutch: 'nl nld dut',
  English: 'en eng',
  Finnish: 'fi fin',
  French: 'fr fra fre',
  German: 'de deu ger',
  Greek: 'el ell gre',
  Hebrew: 'he heb',
  Hindi: 'hi hin',
  Hungarian: 'hu hun',
  Indonesian: 'id ind',
  Italian: 'it ita',
  Japanese: 'ja jpn',
  Korean: 'ko kor',
  Malay: 'ms msa may',
  Malayalam: 'ml mal',
  Norwegian: 'no nor nb nob',
  Persian: 'fa fas per',
  Polish: 'pl pol',
  Portuguese: 'pt por',
  Punjabi: 'pa pan',
  Romanian: 'ro ron rum',
  Russian: 'ru rus',
  Serbian: 'sr srp',
  Slovak: 'sk slk slo',
  Slovenian: 'sl slv',
  Spanish: 'es spa',
  Swedish: 'sv swe',
  Tamil: 'ta tam',
  Telugu: 'te tel',
  Thai: 'th tha',
  Turkish: 'tr tur',
  Ukrainian: 'uk ukr',
  Urdu: 'ur urd',
  Vietnamese: 'vi vie',
};

const NAME_BY_CODE = {};
Object.keys(LANGUAGES).forEach((name) => {
  LANGUAGES[name].split(' ').forEach((code) => {
    NAME_BY_CODE[code] = name;
  });
});

/** Name of a language code such as "en", "eng" or "en-US", '' when the stream does not tell it */
function languageName(code) {
  const text = String(code || '').trim();
  if (!text || /^(und|unknown|null|mul|mis|zxx|n\/a|-+|\d+)$/i.test(text)) return '';
  return NAME_BY_CODE[text.toLowerCase().split(/[-_]/)[0]] || text;
}

/**
 * One value out of a track's extra_info. Samsung describes it as JSON text, but its own example
 * is not valid JSON, so it is searched as text. Some TVs may give an object.
 */
function infoValue(extraInfo, key) {
  if (extraInfo && typeof extraInfo === 'object') return String(extraInfo[key] || '');
  const found = String(extraInfo || '').match(
    new RegExp(`["']?\\b${key}["']?\\s*:\\s*(?:"([^"]*)"|'([^']*)'|([^,}\\s]*))`, 'i')
  );
  return found ? (found[1] || found[2] || found[3] || '').trim() : '';
}

/** Adds a label to each track. Tracks that would look the same are numbered. */
function withLabels(tracks) {
  const labels = tracks.map((track) => {
    const name = languageName(track.language) || track.name;
    return [name, track.detail].filter(Boolean).join(' · ');
  });
  return tracks.map((track, i) => {
    const same = labels.filter((label) => label === labels[i]).length > 1;
    const label = labels[i] || 'Track';
    return { ...track, label: same || !labels[i] ? `${label} ${i + 1}` : label };
  });
}

const CHANNELS = { 1: 'mono', 6: '5.1', 8: '7.1' };

/** From AVPlay's getTotalTrackInfo(): { audio, text } with { index, language, label } each */
export function readAvplayTracks(infos) {
  const audio = [];
  const text = [];
  Array.prototype.forEach.call(infos || [], (info) => {
    const index = info ? Number(info.index) : NaN;
    if (!(index >= 0)) return; // -1 marks a stream that is not valid
    if (info.type === 'AUDIO') {
      audio.push({
        index,
        language: infoValue(info.extra_info, 'language'),
        detail: CHANNELS[infoValue(info.extra_info, 'channels')] || '',
      });
    } else if (info.type === 'TEXT') {
      const language = infoValue(info.extra_info, 'track_lang') || infoValue(info.extra_info, 'language');
      text.push({ index, language });
    }
  });
  return { audio: withLabels(audio), text: withLabels(text) };
}

function isSubtitle(track) {
  return track.kind === 'subtitles' || track.kind === 'captions';
}

/** The same from a <video>. Browsers normally have no audioTracks. */
export function readVideoTracks(video) {
  const list = (tracks, wanted) =>
    withLabels(
      Array.prototype.map
        .call(tracks || [], (track, index) => ({ track, index }))
        .filter(({ track }) => wanted(track))
        .map(({ track, index }) => ({ index, language: track.language, name: track.label }))
    );
  return { audio: list(video.audioTracks, () => true), text: list(video.textTracks, isSubtitle) };
}

/**
 * The track that fits an earlier choice. Another format or episode can number its tracks
 * differently, so the language counts. Undefined when there is none.
 */
export function findChoice(tracks, choice) {
  const sameLanguage = tracks.filter((t) => (t.language || '') === (choice.language || ''));
  const same = sameLanguage.find((t) => t.index === choice.index);
  return same || (choice.language ? sameLanguage[0] : undefined);
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

/** Subtitles can carry SAMI, HTML or SSA markup. Only the words and line breaks are kept. */
export function subtitleText(raw) {
  return String(raw == null ? '' : raw)
    .replace(/<br\s*\/?>|\\N/gi, '\n')
    .replace(/<\/?[a-z][^>]*>|\{\\[^}]*\}/gi, '')
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/&([a-z]+);/gi, (whole, name) => ENTITIES[name.toLowerCase()] || whole)
    .replace(/\r/g, '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .join('\n');
}

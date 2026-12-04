import { lookup, type PortalLang } from '@autoed/shared/erp-portal';

/**
 * Strings only the mobile app shows (screen-reader labels and the home screen's links). Same format and review rule as the shared
 * catalogue (packages/shared/src/erp-portal/strings.ts): Hindi and Telugu are best-effort and need a native reviewer.
 * A key not found here is looked up in the shared catalogue.
 */
export const APP_STRINGS = {
  'app.seeAll': { en: 'See all', hi: 'सभी देखें', te: 'అన్నీ చూడండి' },
  'app.payNow': { en: 'Pay {amount} now', hi: 'अभी {amount} भरें', te: 'ఇప్పుడు {amount} చెల్లించండి' },
  'app.payHint': { en: 'Opens the school\'s payment page in your browser', hi: 'स्कूल का भुगतान पेज ब्राउज़र में खुलेगा', te: 'పాఠశాల చెల్లింపు పేజీ బ్రౌజర్‌లో తెరుచుకుంటుంది' },
  'app.allPaid': { en: 'All fees are paid', hi: 'सारी फीस भर दी गई है', te: 'అన్ని ఫీజులు చెల్లించారు' },
  'app.noCirculars': { en: 'No circulars yet', hi: 'अभी कोई परिपत्र नहीं', te: 'ఇంకా సర్క్యులర్లు లేవు' },
  'app.circulars': { en: 'Circulars', hi: 'परिपत्र', te: 'సర్క్యులర్లు' },
  'app.needsAck': { en: 'Please acknowledge', hi: 'कृपया पुष्टि करें', te: 'దయచేసి నిర్ధారించండి' },
  'app.now': { en: 'Now', hi: 'अभी', te: 'ఇప్పుడు' },
  'app.sectionFailed': { en: 'Could not load this part. Pull down to try again.', hi: 'यह हिस्सा लोड नहीं हुआ। फिर कोशिश के लिए नीचे खींचें।', te: 'ఈ భాగం లోడ్ కాలేదు. మళ్లీ ప్రయత్నించడానికి కిందికి లాగండి.' },
  'app.switchChild': { en: 'Show {name}', hi: '{name} दिखाएँ', te: '{name} చూపించు' },
  'app.logo': { en: '{name} logo', hi: '{name} का लोगो', te: '{name} లోగో' },
  'app.dueSoon': { en: 'Due soon', hi: 'जल्द जमा करें', te: 'త్వరలో గడువు' },
  'app.dueToday': { en: 'Due today', hi: 'आज जमा करें', te: 'ఈ రోజు గడువు' },
  'app.period': { en: 'Period {n}', hi: 'पीरियड {n}', te: 'పీరియడ్ {n}' },
  'app.free': { en: 'Free period', hi: 'खाली पीरियड', te: 'ఖాళీ పీరియడ్' },
  'app.quickLinks': { en: 'Quick links', hi: 'त्वरित लिंक', te: 'త్వరిత లింకులు' },
  'app.attendanceHint': { en: 'Opens the attendance history', hi: 'उपस्थिति का इतिहास खोलता है', te: 'హాజరు చరిత్రను తెరుస్తుంది' },
} as const satisfies Record<string, { en: string; hi: string; te: string }>;

export type AppKey = keyof typeof APP_STRINGS;

export function appLookup(lang: PortalLang, key: string, params?: Record<string, string | number>): string {
  const e = (APP_STRINGS as Record<string, { en: string; hi: string; te: string } | undefined>)[key];
  if (!e) return lookup(lang, key, params);
  const raw = e[lang] || e.en;
  return params ? raw.replace(/\{(\w+)\}/g, (m, k: string) => (k in params ? String(params[k]) : m)) : raw;
}

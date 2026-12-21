import fs from 'fs';
import path from 'path';
import { UK_CLUSTERS, UK_JOB_VACANCIES } from '../src/data/clustersAndJobs.ts';
import type { JobVacancy, RoleFamily, SeniorityLevel, SubSector } from '../src/types/lifeScience.ts';

export interface LiveFeedStatus {
  source: string;
  status: 'live' | 'cached' | 'needs_key';
  lastSyncedAt: string;
  recordsFetched: number;
  note: string;
}

export interface ApiUsageItem {
  provider: string;
  callsThisMonth: number;
  callsTotal: number;
  quotaLimit: string;
  guardNote: string;
  riskLevel: 'safe' | 'watch' | 'strict';
}

export interface SyncedMarketSnapshot {
  lastSyncAt: string;
  nextScheduledSyncAt: string;
  feeds: LiveFeedStatus[];
  apiUsage: ApiUsageItem[];
  vacancies: JobVacancy[];
}

const DATA_DIR = path.resolve(process.cwd(), '.data');
const CACHE_FILE = path.join(DATA_DIR, 'live-market-cache.json');
const USAGE_FILE = path.join(DATA_DIR, 'api-usage.json');

interface PersistedUsage {
  month: string;
  monthly: Record<string, number>;
  total: Record<string, number>;
  lastAttemptAt?: Record<string, string>;
}

const PROVIDER_META: {
  key: string;
  provider: string;
  quotaLimit: string;
  guardNote: string;
  riskLevel: 'safe' | 'watch' | 'strict';
}[] = [
  {
    key: 'ats',
    provider: 'Direct UK Biotech ATS (Greenhouse / Lever / Ashby)',
    quotaLimit: 'Unlimited · No Key',
    guardNote: 'Public UK biotech boards polled concurrently every 24h',
    riskLevel: 'safe',
  },
  {
    key: 'jooble',
    provider: 'Jooble UK Life Science API',
    quotaLimit: 'Free tier (~100–500 calls/day)',
    guardNote: '8 queries × 30 roles/call daily via Supabase jooble-proxy (18h cooldown + 429 guard)',
    riskLevel: 'watch',
  },
  {
    key: 'reed',
    provider: 'Reed.co.uk UK API',
    quotaLimit: 'Free · No Card (~1,000/day)',
    guardNote: '13 queries × 100 results/call every 24h',
    riskLevel: 'safe',
  },
  {
    key: 'adzuna',
    provider: 'Adzuna UK API',
    quotaLimit: '25 test calls total',
    guardNote: '1 call every 7 days (50 results/call); skipped in GitHub Actions CI',
    riskLevel: 'strict',
  },
  {
    key: 'serpapi',
    provider: 'SerpAPI (Google Jobs / LinkedIn Index)',
    quotaLimit: '250 searches / month',
    guardNote: '6 UK queries every 48h + immediate 429 quota-exhaustion skip',
    riskLevel: 'watch',
  },
  {
    key: 'apify',
    provider: 'LinkedIn Jobs UK (Apify)',
    quotaLimit: '$5/mo free credit (~$0.001–$0.0015/job)',
    guardNote: '8 UK life-science queries (incl. grad/placement, max 160 items / $0.25 cap, CI-only) every 48h',
    riskLevel: 'watch',
  },
  {
    key: 'nhsjobs',
    provider: 'NHS Jobs Official UK XML API',
    quotaLimit: 'Unlimited · No Key',
    guardNote: '6 R&D / Genomics / Biomedical queries every 24h',
    riskLevel: 'safe',
  },
];

function readUsageFile(): PersistedUsage {
  const currentMonth = new Date().toISOString().slice(0, 7);
  try {
    if (fs.existsSync(USAGE_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(USAGE_FILE, 'utf-8')) as PersistedUsage;
      if (parsed && typeof parsed.total === 'object') {
        return parsed.month === currentMonth
          ? parsed
          : { month: currentMonth, monthly: {}, total: parsed.total };
      }
    }
  } catch {
    // Fallback
  }
  return { month: currentMonth, monthly: {}, total: {} };
}

function buildApiUsageList(usage: PersistedUsage): ApiUsageItem[] {
  return PROVIDER_META.map((m) => ({
    provider: m.provider,
    callsThisMonth: usage.monthly[m.key] ?? 0,
    callsTotal: usage.total[m.key] ?? 0,
    quotaLimit: m.quotaLimit,
    guardNote: m.guardNote,
    riskLevel: m.riskLevel,
  }));
}

function getLastProviderAttemptMs(key: string): number {
  const usage = readUsageFile();
  const iso = usage.lastAttemptAt?.[key];
  const ms = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(ms) ? ms : 0;
}

function recordProviderAttempt(key: string): void {
  const usage = readUsageFile();
  usage.lastAttemptAt = {
    ...(usage.lastAttemptAt || {}),
    [key]: new Date().toISOString(),
  };
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    fs.writeFileSync(USAGE_FILE, JSON.stringify(usage, null, 2), 'utf-8');
  } catch {
    // Non-blocking
  }
}

function recordProviderCalls(increments: Record<string, number>): ApiUsageItem[] {
  const usage = readUsageFile();
  for (const [key, count] of Object.entries(increments)) {
    if (count > 0) {
      usage.monthly[key] = (usage.monthly[key] ?? 0) + count;
      usage.total[key] = (usage.total[key] ?? 0) + count;
    }
  }
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    fs.writeFileSync(USAGE_FILE, JSON.stringify(usage, null, 2), 'utf-8');
  } catch {
    // Non-blocking
  }
  return buildApiUsageList(usage);
}

// Public unauthenticated Greenhouse ATS boards (UK life-science & AI-bio labs)
const UK_GREENHOUSE_BOARDS: { token: string; employer: string; subSector: SubSector }[] = [
  { token: 'isomorphiclabs', employer: 'Isomorphic Labs', subSector: 'Biotech' },
  { token: 'compasspathways', employer: 'COMPASS Pathways', subSector: 'Biotech' },
];

// Public unauthenticated Lever ATS boards
const UK_LEVER_BOARDS: { token: string; employer: string; subSector: SubSector }[] = [
  { token: 'charlessriver', employer: 'Charles River', subSector: 'CRO / CDMO' },
  { token: 'relationrx', employer: 'Relation Therapeutics', subSector: 'Biotech' },
  { token: 'healx', employer: 'Healx', subSector: 'Biotech' },
];

// Public unauthenticated Ashby ATS boards (UK-headquartered / UK AI-bio labs)
const UK_ASHBY_BOARDS: { token: string; employer: string; subSector: SubSector }[] = [
  { token: 'basecamp-research', employer: 'Basecamp Research', subSector: 'Biotech' },
  { token: 'latentlabs', employer: 'Latent Labs', subSector: 'Biotech' },
  { token: 'genomics', employer: 'Genomics plc', subSector: 'MedTech' },
  { token: 'owkin', employer: 'Owkin', subSector: 'Biotech' },
];

let syncInProgress = false;
let lastSyncAttemptMs = 0;

export const UNSPECIFIED_CLUSTER = {
  id: 'unspecified',
  name: 'Unspecified UK / Remote',
};

const HTML_NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  rsquo: '’',
  lsquo: '‘',
  rdquo: '”',
  ldquo: '“',
  pound: '£',
  euro: '€',
  bull: '•',
  hellip: '…',
};

function repairMojibake(text: string): string {
  return text
    .replace(/â\u0080\u0093|â€“/g, '–')
    .replace(/â\u0080\u0094|â€”/g, '—')
    .replace(/â\u0080\u0098|â€˜/g, '‘')
    .replace(/â\u0080\u0099|â€™/g, '’')
    .replace(/â\u0080\u009c|â€œ/g, '“')
    .replace(/â\u0080\u009d|â€\u009d/g, '”')
    .replace(/â\u0080¢|â€¢/g, '•')
    .replace(/â\u0096[\u0080-\u009f]?|â–[\u0080-\u009f]?/g, '·')
    .replace(/Â£/g, '£')
    .replace(/Â·/g, '·')
    .replace(/Â\s/g, ' ')
    .replace(/\sâ\s/g, ' – ')
    .replace(/Ã©/g, 'é')
    .replace(/Ã¶/g, 'ö')
    .replace(/Ã¼/g, 'ü')
    .replace(/\uFFFD/g, '');
}

export function decodeHtmlEntities(input?: string | null): string {
  if (!input) return '';
  const decoded = input
    .replace(/&([a-z]+);/gi, (m, name: string) => HTML_NAMED_ENTITIES[name.toLowerCase()] ?? m)
    .replace(/&#(\d+);/g, (_m, dec: string) => {
      const code = Number(dec);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex: string) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : '';
    });
  return repairMojibake(decoded).replace(/\s+/g, ' ').trim();
}

const UK_PLACE_COORDS: Record<string, [number, number]> = {
  // Golden Triangle & South East
  london: [51.5286, -0.1278],
  "king's cross": [51.532, -0.1233],
  'white city': [51.512, -0.224],
  'canary wharf': [51.5054, -0.0235],
  paddington: [51.5154, -0.1755],
  croydon: [51.3762, -0.0982],
  sutton: [51.3618, -0.1945],
  kingston: [51.4123, -0.3007],
  richmond: [51.4613, -0.3037],
  uxbridge: [51.5465, -0.478],
  watford: [51.6565, -0.3903],
  epsom: [51.336, -0.267],
  cambridge: [52.2053, 0.1218],
  babraham: [52.126, 0.214],
  'granta park': [52.115, 0.223],
  chesterford: [52.063, 0.203],
  'saffron walden': [52.023, 0.239],
  royston: [52.047, -0.025],
  huntingdon: [52.33, -0.184],
  ely: [52.399, 0.262],
  newmarket: [52.245, 0.409],
  cambridgeshire: [52.2053, 0.1218],
  oxford: [51.752, -1.2577],
  abingdon: [51.6708, -1.2828],
  harwell: [51.577, -1.314],
  didcot: [51.606, -1.241],
  'milton park': [51.617, -1.287],
  eynsham: [51.78, -1.375],
  bicester: [51.901, -1.153],
  banbury: [52.062, -1.339],
  oxfordshire: [51.752, -1.2577],
  stevenage: [51.9022, -0.2026],
  welwyn: [51.801, -0.206],
  hatfield: [51.763, -0.228],
  'st albans': [51.752, -0.339],
  hertford: [51.797, -0.078],
  hertfordshire: [51.83, -0.22],
  'hemel hempstead': [51.753, -0.469],
  letchworth: [51.978, -0.229],
  reading: [51.4543, -0.9781],
  slough: [51.5105, -0.595],
  bracknell: [51.415, -0.753],
  maidenhead: [51.522, -0.719],
  windsor: [51.483, -0.604],
  wokingham: [51.411, -0.834],
  berkshire: [51.4543, -0.9781],
  basingstoke: [51.2665, -1.0873],
  guildford: [51.2362, -0.5704],
  farnborough: [51.29, -0.756],
  camberley: [51.335, -0.743],
  chertsey: [51.389, -0.506],
  surrey: [51.27, -0.45],
  southampton: [50.9097, -1.4044],
  portsmouth: [50.8198, -1.088],
  // North West & Cheshire
  alderley: [53.2683, -2.2388],
  macclesfield: [53.2587, -2.1257],
  cheshire: [53.23, -2.5],
  chester: [53.193, -2.8931],
  warrington: [53.39, -2.597],
  runcorn: [53.341, -2.733],
  wilmslow: [53.328, -2.229],
  knutsford: [53.303, -2.371],
  crewe: [53.098, -2.442],
  flintshire: [53.21, -3.14],
  deeside: [53.208, -3.028],
  wrexham: [53.046, -2.993],
  liverpool: [53.4084, -2.9916],
  manchester: [53.4668, -2.2339],
  salford: [53.4875, -2.2901],
  stockport: [53.4106, -2.1575],
  cheadle: [53.393, -2.215],
  bolton: [53.5769, -2.4282],
  // Scotland
  edinburgh: [55.9215, -3.1367],
  roslin: [55.856, -3.163],
  midlothian: [55.85, -3.11],
  livingston: [55.883, -3.516],
  dundee: [56.462, -2.9707],
  perth: [56.395, -3.431],
  glasgow: [55.8642, -4.2518],
  inchinnan: [55.89, -4.432],
  paisley: [55.845, -4.424],
  aberdeen: [57.1497, -2.0943],
  // Midlands & Yorkshire
  nottingham: [52.9548, -1.1581],
  beeston: [52.927, -1.214],
  derby: [52.9225, -1.4746],
  loughborough: [52.772, -1.206],
  leicester: [52.6369, -1.1398],
  birmingham: [52.4508, -1.9305],
  edgbaston: [52.455, -1.928],
  solihull: [52.412, -1.778],
  coventry: [52.4068, -1.5197],
  warwick: [52.281, -1.584],
  wolverhampton: [52.587, -2.1288],
  worcester: [52.1936, -2.2216],
  leeds: [53.8008, -1.5491],
  bradford: [53.796, -1.7594],
  sheffield: [53.3811, -1.4701],
  york: [53.9591, -1.0815],
  huddersfield: [53.6458, -1.785],
  harrogate: [53.992, -1.541],
  // South West, Wales, Northern Ireland & Outside-Hub UK Towns
  bristol: [51.4545, -2.5879],
  bath: [51.3758, -2.3599],
  swindon: [51.5558, -1.7797],
  gloucester: [51.8642, -2.2382],
  cheltenham: [51.8994, -2.0783],
  cardiff: [51.4816, -3.1791],
  newport: [51.5842, -2.9977],
  swansea: [51.6214, -3.9436],
  belfast: [54.5973, -5.9301],
  craigavon: [54.447, -6.387],
  lisburn: [54.516, -6.058],
  cornwall: [50.266, -5.0527],
  truro: [50.2632, -5.051],
  plymouth: [50.3755, -4.1427],
  exeter: [50.7184, -3.5339],
  norwich: [52.6309, 1.2974],
  ipswich: [52.0567, 1.1482],
  newcastle: [54.9783, -1.6178],
  durham: [54.7753, -1.5849],
  hartlepool: [54.686, -1.213],
  tees: [54.574, -1.235],
  middlesbrough: [54.5742, -1.235],
  sunderland: [54.9069, -1.3838],
  brighton: [50.8225, -0.1372],
  sussex: [50.92, -0.15],
};

function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function nearestClusterWithin75Km(lat: number, lon: number) {
  let best = UK_CLUSTERS[0];
  let bestDist = Infinity;
  for (const c of UK_CLUSTERS) {
    const d = haversineKm(lat, lon, c.lat, c.lon);
    if (d < bestDist) {
      bestDist = d;
      best = c;
    }
  }
  return bestDist <= 75 ? { id: best.id, name: best.name } : UNSPECIFIED_CLUSTER;
}

export function mapLocationToCluster(
  locationLabel?: string,
  lat?: number,
  lon?: number,
  extraContext?: string
): { id: string; name: string } {
  if (typeof lat === 'number' && typeof lon === 'number') {
    return nearestClusterWithin75Km(lat, lon);
  }

  const primaryLabel = decodeHtmlEntities(locationLabel).toLowerCase();
  const secondaryLabel = decodeHtmlEntities(extraContext).toLowerCase();

  // Check primary location text first, then contextual employer/title location hints (never generic "uk" fallback)
  for (const text of [primaryLabel, secondaryLabel]) {
    if (!text) continue;

    // Direct 16-cluster name / region match (check specific hubs before regions)
    for (const c of UK_CLUSTERS) {
      const shortName = c.name.toLowerCase().split(' ')[0];
      if (new RegExp(`\\b${shortName}\\b`, 'i').test(text)) {
        return { id: c.id, name: c.name };
      }
    }

    // Known UK town / hospital / science park coordinates checked against 75 km radius
    const sortedPlaces = Object.keys(UK_PLACE_COORDS).sort((a, b) => b.length - a.length);
    for (const place of sortedPlaces) {
      const escaped = place.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (new RegExp(`\\b${escaped}\\b`, 'i').test(text)) {
        const [pLat, pLon] = UK_PLACE_COORDS[place];
        return nearestClusterWithin75Km(pLat, pLon);
      }
    }
  }

  // Honest fallback: never default unknown/national roles to London
  return UNSPECIFIED_CLUSTER;
}

export function isUkLocation(locationText: string): boolean {
  const l = decodeHtmlEntities(locationText).toLowerCase();
  if (!l) return false;

  // Explicitly reject non-UK locations such as "Cambridge, MA" or "London, ON"
  if (
    /,\s*(ma|ca|ny|nj|pa|tx|wa|il|nc|ga|fl|va|md|co|oh|mi|mn|ct|or|ut|az|tn|mo|in|wi|on|qc|bc|ab)\b|\b(massachusetts|usa|u\.s\.a\.|united states|california|new york|boston|san francisco|south san francisco|san diego|seattle|austin|chicago|philadelphia|raleigh|durham,\s*nc|ontario|canada|germany|munich|berlin|frankfurt|france|paris|switzerland|zurich|basel|geneva|ireland|dublin|netherlands|amsterdam|belgium|spain|italy|australia|singapore|india|us remote|remote - us|us & canada)\b/i.test(
      l
    )
  ) {
    return false;
  }

  return /(united kingdom|\buk\b|great britain|england|scotland|wales|northern ireland|london|cambridge|cambridgeshire|babraham|granta park|chesterford|royston|oxford|oxfordshire|milton park|didcot|abingdon|harwell|stevenage|hertfordshire|welwyn|hatfield|manchester|alderley|macclesfield|cheshire|chester|edinburgh|roslin|midlothian|dundee|glasgow|aberdeen|birmingham|nottingham|bristol|bath|leeds|bradford|sheffield|york|cardiff|belfast|craigavon|reading|slough|bracknell|maidenhead|guildford|liverpool|southampton|cornwall|truro|plymouth|exeter|norwich|newcastle|durham|hartlepool|wolverhampton|flintshire)/i.test(
    l
  );
}

export function isExplicitlyNonUkJob(
  title: string,
  employer: string,
  locationText: string,
  desc = '',
  salaryMaxGbp: number | null = null
): boolean {
  const titleLoc = `${decodeHtmlEntities(title)} ${decodeHtmlEntities(locationText)}`.toLowerCase();
  const full = `${titleLoc} ${decodeHtmlEntities(employer)} ${decodeHtmlEntities(desc)}`.toLowerCase();
  const hasStrongUkMarker =
    /\b(united kingdom|uk|england|scotland|wales|northern ireland|london,\s*uk|cambridge,\s*uk|oxford,\s*uk|£|gbp)\b/i.test(
      full
    );

  // Explicit US/foreign state/city codes in title or location
  if (
    /,\s*(ma|ca|ny|nj|pa|tx|wa|il|nc|ga|fl|va|md|co|oh|mi|mn|ct|or|ut|az|on|qc|bc)\b|\b(massachusetts|boston|san francisco|south san francisco|san diego|usa|u\.s\.a\.|united states|remote - us|us remote|ontario|zurich|basel|munich|dublin)\b/i.test(
      titleLoc
    )
  ) {
    return true;
  }

  // Flagship Pioneering venture roles from Jooble UK are Cambridge, MA USD listings unless explicitly marked UK
  if (/flagship pioneering/i.test(employer) && !/\b(united kingdom|uk|england|london|oxford|£|gbp)\b/i.test(full)) {
    return true;
  }

  // Schrödinger USD bands frequently bleed into Jooble UK Cambridge searches
  if (
    /schr[oö]dinger/i.test(employer) &&
    typeof salaryMaxGbp === 'number' &&
    salaryMaxGbp >= 100000 &&
    !hasStrongUkMarker
  ) {
    return true;
  }

  // Explicit USD/EUR salary text without GBP marker
  if (/(\$\s?\d{2,3}[,\d]*|\busd\b|\beur\b|€\s?\d)/i.test(desc) && !/(£|\bgbp\b)/i.test(desc)) {
    return true;
  }

  return false;
}

function sanitizeHttpUrl(raw?: string): string | undefined {
  if (!raw) return undefined;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return undefined;
  } catch {
    return undefined;
  }
}

export function isLifeScienceInScope(title: string, employer: string, desc: string): boolean {
  const titleClean = decodeHtmlEntities(title).toLowerCase();
  const full = `${titleClean} ${decodeHtmlEntities(employer)} ${decodeHtmlEntities(desc)}`.toLowerCase();

  // Hard exclusions matching Scope & Method page
  if (
    /(general application|register your interest|talent pool|expression of interest|speculative)/i.test(
      titleClean
    )
  ) {
    return false;
  }
  if (
    /(clinical negligence|solicitor|paralegal|legal counsel|corporate transactions|finance graduate|finance business partner|finance service centre|financial services compliance|accountant|van driver|delivery driver|hgv|pipe fitter|welder|servicenow|media strategy|job evaluation|reward specialist|expert witness|talent attraction|recruitment consultant|internal recruiter|business manager - life sciences recruitment|sales development representative|\bsdr\b|commercial graduate|electric car|pareto|ai security institute|construction|geophysic|seismic|cryosphere|glaciolog|oceanograph|climate model|water quality|civil engineer|structural engineer|embodied ai|large geometry|semiconductor|autonomous driving|autonomous vehicle|quantum computing|robotics hardware|aerospace|telecommunications|oil and gas|petroleum|mining|environmental scientist|ecologist)/i.test(
      full
    )
  ) {
    return false;
  }
  if (
    /\b(staff nurse|ward nurse|midwife|paramedic|porter|receptionist|healthcare assistant|support worker|cleaner|catering|chef)\b/i.test(
      titleClean
    ) &&
    !/(clinical trial|research nurse|bioresource|clinical research)/i.test(full)
  ) {
    return false;
  }

  // Strong positive UK life science / R&D / biotech / pharma / medtech / diagnostics signal
  // Word boundaries prevent false positives like "scheme" matching "chem" or "label" matching "lab"
  const hasExplicitLifeScienceSignal =
    /(\bbiotech|\bbioinformatic|computational biolog|\bpharma|\bmedicinal|\bmed chem|\bdmpk\b|\btoxicolog|\bpharmacology|\bassay|\bgenomic|cell therapy|gene therapy|viral vector|\bbioprocess|\bbiomanufactur|regulatory affairs|qualified person|pharmacovigilance|\bheor\b|market access|medical science liaison|medical advisor|final signatory|clinical trial|clinical research|clinical data|\bbiostatistic|biomedical scientist|\bdiagnostic|\bivd\b|\bmedtech|\blaboratory\b|\blab technician|molecular biology|cell biology|\bimmunology|autoimmune|\boncology|\bformulation|drug discovery|drug design|\bantibody|\bpeptide|\bpathology|\bhistology|\bmicrobiology|genetic counsellor|\bprotein\b|\btoxicologist|life[- ]?science|\bbioscience|\bbiochemistry|analytical chemistry|synthetic chemistry|\bneuroscien|\bproteomic|\bmetabolomic|\bcrispr\b|single[- ]cell|(?:industrial placement|year in industry|\bgraduate\b|\bgrad\b|\btrainee\b|\bstp\b|\bintern\b|\binternship\b).{0,45}\b(?:scien\w*|lab|labs|laboratory|pharma\w*|biotech\w*|biolog\w*|biochem\w*|chem|chemist\w*|chemistry|genom\w*|clinical|medtech)\b|\b(?:scien\w*|lab|labs|laboratory|pharma\w*|biotech\w*|biolog\w*|biochem\w*|chem|chemist\w*|chemistry|genom\w*|clinical|medtech)\b.{0,45}(?:industrial placement|year in industry|\bgraduate\b|\bgrad\b|\btrainee\b|\bstp\b|\bintern\b|\binternship\b))/i.test(
      full
    );
  if (hasExplicitLifeScienceSignal) return true;

  // Generic academic/research roles require a supporting bio/pharma/clinical/chemistry context
  const hasGenericResearchRole =
    /(ml research|research scientist|research assistant|research engineer|research fellow|\bphd\b|studentship|postdoc)/i.test(
      full
    );
  const hasLifeScienceContext =
    /(\bbiolog|\bbio\b|\bpharma|\bchem|\bgenom|\bclinic|\bmedtech|\bdiagnost|\btherapeut|\bdrug|\bdisease|\bcancer|\bimmun|\bcell\b|\bgene\b|\bassay|\bnhs\b|\bhealth|\bhospital|\blab\b|\blabs\b|life science|wet[- ]lab|\bbioprocess|regulatory|\btoxicolog|\bmicrobiolog|\bpathology|\bneuroscien|isomorphic|owkin|latent|basecamp|healx)/i.test(
      full
    );
  return hasGenericResearchRole && hasLifeScienceContext;
}

export function classifyRoleFamily(title: string, desc: string): RoleFamily {
  const txt = `${decodeHtmlEntities(title)} ${decodeHtmlEntities(desc)}`.toLowerCase();
  if (
    /(bioinformatic|computational|machine learning|\bai\b|\bml\b|genomic|data scientist|pytorch|llm|software engineer|research engineer)/i.test(
      txt
    )
  ) {
    return 'Bioinformatics & AI';
  }
  if (
    /(bioprocess|cell therapy|gene therapy|viral vector|gmp|upstream|downstream|catapult|biomanufactur|formulation|\bcmc\b|aseptic|sterile|manufacturing technician|process engineer|process chemist)/i.test(
      txt
    )
  ) {
    return 'Bioprocess & CGT';
  }
  if (
    /(regulatory|quality assurance|\bqa\b|quality control|\bqc\b|qualified person|\bqp\b|ukca|mhra|ivdr|validation|gcp|glp)/i.test(
      txt
    )
  ) {
    return 'Regulatory & QA';
  }
  if (
    /(heor|market access|medical science liaison|\bmsl\b|pharmacovigilance|medical affairs|medical advisor|final signatory|medical governance|medical director|safety data|medical writer|corporate development|life science.*accounts)/i.test(
      txt
    )
  ) {
    return 'Medical Affairs & HEOR';
  }
  if (
    /(clinical trial|clinical operations|clinical research|biostatistic|clinical data|study manager|trial coordinator|research nurse|genetic counsellor|clinical scientist|clinical.*pharmacist|pharmacist.*clinical|bioresource)/i.test(
      txt
    )
  ) {
    return 'Clinical Trials & Ops';
  }
  if (
    /(diagnostic|medtech|robotics|assay|microfluidic|device|\bivd\b|sequencing|biomedical scientist|pathology|histology|microbiology|haematology|mechatronics|instrument)/i.test(
      txt
    )
  ) {
    return 'MedTech & Diagnostics';
  }
  return 'Med Chem & DMPK';
}

export function classifySeniority(title: string, desc = ''): SeniorityLevel {
  const t = decodeHtmlEntities(title).toLowerCase();
  const d = decodeHtmlEntities(desc).toLowerCase();
  if (/(director|principal|head of|\bvp\b|chief)/i.test(t)) return 'Principal / Director';
  if (
    /(\bgraduate\b|grad scheme|\bgrad\b|undergraduate|industrial placement|year in industry|placement student|\bplacement\b|\bsandwich\b|\bintern\b|\binterns\b|\binternship\b|\btrainee\b|\bapprentice\b|\bapprenticeship\b|early career|entry[- ]level|\bjunior\b)/i.test(
      t
    ) ||
    /(12[- ]month industrial placement|year in industry|graduate scheme|graduate programme|summer internship|scientist training programme)/i.test(
      d
    )
  ) {
    return 'Junior';
  }
  if (/(senior|lead|staff|manager)/i.test(t)) return 'Senior';
  if (/\bassociate\b/i.test(t)) return 'Junior';
  return 'Mid';
}

function classifySubSector(company: string, desc: string): SubSector {
  const txt = `${decodeHtmlEntities(company)} ${decodeHtmlEntities(desc)}`.toLowerCase();
  if (/(astrazeneca|gsk|msd|pfizer|roche|novartis|abbvie|bayer|ucb|johnson|lilly)/i.test(txt)) {
    return 'Big Pharma';
  }
  if (/(cro|cdmo|sygnature|quotient|charles river|almac|catsci|iqvia|thermo fisher)/i.test(txt)) {
    return 'CRO / CDMO';
  }
  if (/(university|institute|sanger|crick|catapult|nhs|uk health security|royal marsden|barts|great ormond)/i.test(txt)) {
    return 'Research Inst.';
  }
  if (/(nanopore|qiagen|randox|diagnostic|medtech|robotics)/i.test(txt)) {
    return 'MedTech';
  }
  return 'Biotech';
}

function normalizeAnnualSalaryRange(
  rawMin?: number | null,
  rawMax?: number | null
): { min: number | null; max: number | null } {
  const validMin =
    typeof rawMin === 'number' && Number.isFinite(rawMin) && rawMin >= 18000 && rawMin <= 350000
      ? Math.round(rawMin)
      : null;
  const validMax =
    typeof rawMax === 'number' && Number.isFinite(rawMax) && rawMax >= 18000 && rawMax <= 350000
      ? Math.round(rawMax)
      : null;

  if (validMin !== null && validMax !== null) {
    return { min: Math.min(validMin, validMax), max: Math.max(validMin, validMax) };
  }
  if (validMin !== null && (rawMax == null || rawMax === 0)) {
    return { min: validMin, max: validMin };
  }
  if (validMax !== null && (rawMin == null || rawMin === 0)) {
    return { min: validMax, max: validMax };
  }
  return { min: null, max: null };
}

function parseSalaryRangeGbp(salaryText?: string): { min: number | null; max: number | null } {
  if (!salaryText) return { min: null, max: null };
  const clean = decodeHtmlEntities(salaryText);
  // Reject non-GBP currencies and non-annual pay rates (hourly/daily/weekly/monthly)
  if (/(\$|€|\busd\b|\beur\b|\bcad\b|\bchf\b|\baud\b)/i.test(clean) && !/(£|\bgbp\b)/i.test(clean)) {
    return { min: null, max: null };
  }
  if (/(per\s+(hour|hr|day|week|month)|\/\s*(hr|hour|day|wk|week|mo|month)|\bp\/h\b|\bp\/d\b)/i.test(clean)) {
    return { min: null, max: null };
  }
  const expanded = clean
    .replace(/,/g, '')
    .replace(/(\d+(?:\.\d+)?)\s*k\b/gi, (_m, num: string) => String(Math.round(Number(num) * 1000)));
  const matches = [...expanded.matchAll(/(\d{2,6})/g)].map((m) => Number(m[1]));
  const annual = matches.filter((n) => n >= 18000 && n <= 350000);
  if (annual.length === 0) return { min: null, max: null };
  if (annual.length === 1) return { min: annual[0], max: annual[0] };
  return { min: Math.min(annual[0], annual[1]), max: Math.max(annual[0], annual[1]) };
}

function parseReedDaysOpen(rawDate?: string): number {
  if (!rawDate) return 7;
  const dmy = rawDate.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  const ms = dmy
    ? Date.UTC(Number(dmy[3]), Number(dmy[2]) - 1, Number(dmy[1]))
    : Date.parse(rawDate);
  if (!Number.isFinite(ms)) return 7;
  const days = Math.round((Date.now() - ms) / (1000 * 60 * 60 * 24));
  return Math.min(Math.max(1, days), 90);
}

async function fetchWithTimeout(url: string, options: RequestInit = {}, timeoutMs = 6500): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...options,
      signal: controller.signal,
      headers: {
        'User-Agent': 'BoundryUK-Sync/1.0',
        ...(options.headers || {}),
      },
    });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchDirectAtsFeeds(): Promise<{ feed: LiveFeedStatus; callsMade: number; jobs: JobVacancy[] }> {
  const nowIso = new Date().toISOString();
  const jobs: JobVacancy[] = [];
  const seen = new Set<string>();
  let callsMade = 0;

  await Promise.all([
    ...UK_GREENHOUSE_BOARDS.map(async (board) => {
      try {
        const url = `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(board.token)}/jobs`;
        callsMade += 1;
        const res = await fetchWithTimeout(url);
        if (!res.ok) return;
        const json = (await res.json()) as {
          jobs?: Array<{
            id: number;
            title: string;
            absolute_url?: string;
            updated_at?: string;
            location?: { name?: string };
          }>;
        };

        for (const item of json.jobs ?? []) {
          const loc = decodeHtmlEntities(item.location?.name ?? '');
          const cleanTitle = decodeHtmlEntities(item.title);
          if (!isUkLocation(loc)) continue;
          if (!isLifeScienceInScope(cleanTitle, board.employer, loc)) continue;
          const id = `GH-${board.token}-${item.id}`;
          if (seen.has(id)) continue;
          seen.add(id);

          const cluster = mapLocationToCluster(loc, undefined, undefined, cleanTitle);
          const updatedMs = Date.parse(item.updated_at || nowIso);
          const daysOpen = Math.max(1, Math.round((Date.now() - updatedMs) / (1000 * 60 * 60 * 24)));

          jobs.push({
            id,
            title: cleanTitle,
            employer: board.employer,
            clusterId: cluster.id,
            clusterName: cluster.name,
            roleFamily: classifyRoleFamily(cleanTitle, loc),
            subSector: board.subSector,
            seniority: classifySeniority(cleanTitle, loc),
            salaryMinGbp: null,
            salaryMaxGbp: null,
            daysOpen,
            visaSponsorship: true,
            hybridPolicy: /remote/i.test(loc) ? 'Remote UK' : 'Hybrid 3d',
            skills: [classifyRoleFamily(cleanTitle, loc)],
            postedSource: 'Direct Career Page',
            applyUrl: sanitizeHttpUrl(item.absolute_url),
            summary: `Direct UK opening indexed from ${board.employer}'s public Greenhouse ATS feed (${loc}).`,
          });
        }
      } catch {
        // Skip unreachable board
      }
    }),
    ...UK_LEVER_BOARDS.map(async (board) => {
      try {
        const url = `https://api.lever.co/v0/postings/${encodeURIComponent(board.token)}?mode=json`;
        callsMade += 1;
        const res = await fetchWithTimeout(url);
        if (!res.ok) return;
        const items = (await res.json()) as Array<{
          id: string;
          text: string;
          hostedUrl?: string;
          createdAt?: number;
          categories?: { location?: string; team?: string };
        }>;
        if (!Array.isArray(items)) return;

        for (const item of items) {
          const loc = decodeHtmlEntities(item.categories?.location ?? '');
          const cleanTitle = decodeHtmlEntities(item.text);
          const team = decodeHtmlEntities(item.categories?.team ?? '');
          if (!isUkLocation(loc)) continue;
          if (!isLifeScienceInScope(cleanTitle, board.employer, `${loc} ${team}`)) continue;
          const id = `LV-${board.token}-${item.id}`;
          if (seen.has(id)) continue;
          seen.add(id);

          const cluster = mapLocationToCluster(loc, undefined, undefined, cleanTitle);
          const daysOpen = item.createdAt
            ? Math.max(1, Math.round((Date.now() - item.createdAt) / (1000 * 60 * 60 * 24)))
            : 10;

          jobs.push({
            id,
            title: cleanTitle,
            employer: board.employer,
            clusterId: cluster.id,
            clusterName: cluster.name,
            roleFamily: classifyRoleFamily(cleanTitle, team),
            subSector: board.subSector,
            seniority: classifySeniority(cleanTitle, team),
            salaryMinGbp: null,
            salaryMaxGbp: null,
            daysOpen,
            visaSponsorship: true,
            hybridPolicy: /remote/i.test(loc) ? 'Remote UK' : 'Hybrid 3d',
            skills: [team || classifyRoleFamily(cleanTitle, loc)],
            postedSource: 'Direct Career Page',
            applyUrl: sanitizeHttpUrl(item.hostedUrl),
            summary: `Direct UK opening indexed from ${board.employer}'s public Lever career board (${loc}).`,
          });
        }
      } catch {
        // Skip unreachable board
      }
    }),
    ...UK_ASHBY_BOARDS.map(async (board) => {
      try {
        const url = `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(board.token)}`;
        callsMade += 1;
        const res = await fetchWithTimeout(url);
        if (!res.ok) return;
        const json = (await res.json()) as {
          jobs?: Array<{
            id: string;
            title: string;
            location?: string;
            department?: string;
            jobUrl?: string;
            publishedAt?: string;
          }>;
        };

        for (const item of json.jobs ?? []) {
          const loc = decodeHtmlEntities(item.location ?? '');
          const cleanTitle = decodeHtmlEntities(item.title);
          const dept = decodeHtmlEntities(item.department ?? '');
          if (!isUkLocation(loc)) continue;
          if (!isLifeScienceInScope(cleanTitle, board.employer, `${loc} ${dept}`)) continue;
          const id = `ASH-${board.token}-${item.id}`;
          if (seen.has(id)) continue;
          seen.add(id);

          const cluster = mapLocationToCluster(loc, undefined, undefined, cleanTitle);
          const updatedMs = Date.parse(item.publishedAt || nowIso);
          const daysOpen = Math.max(1, Math.round((Date.now() - updatedMs) / (1000 * 60 * 60 * 24)));

          jobs.push({
            id,
            title: cleanTitle,
            employer: board.employer,
            clusterId: cluster.id,
            clusterName: cluster.name,
            roleFamily: classifyRoleFamily(cleanTitle, dept),
            subSector: board.subSector,
            seniority: classifySeniority(cleanTitle, dept),
            salaryMinGbp: null,
            salaryMaxGbp: null,
            daysOpen,
            visaSponsorship: true,
            hybridPolicy: /remote/i.test(loc) ? 'Remote UK' : 'Hybrid 3d',
            skills: [dept || classifyRoleFamily(cleanTitle, loc)],
            postedSource: 'Direct Career Page',
            applyUrl: sanitizeHttpUrl(item.jobUrl),
            summary: `Direct UK opening indexed from ${board.employer}'s public Ashby ATS board (${loc}).`,
          });
        }
      } catch {
        // Skip unreachable board
      }
    }),
  ]);

  return {
    feed: {
      source: 'Direct UK Biotech ATS Feeds (Greenhouse + Lever + Ashby · No Key)',
      status: jobs.length > 0 ? 'live' : 'cached',
      lastSyncedAt: nowIso,
      recordsFetched: jobs.length,
      note:
        jobs.length > 0
          ? `Synced ${jobs.length} direct UK biotech openings (Greenhouse, Lever & Ashby boards).`
          : 'Public ATS feeds ready; using cached baseline.',
    },
    callsMade,
    jobs,
  };
}

function cleanEnvSecret(value?: string): string {
  return (value || '').trim().replace(/^["']|["']$/g, '');
}

function loadPreviousFeedJobs(sourceLabel: string, maxAgeHours = 48): {
  lastSyncedAt: string | null;
  jobs: JobVacancy[];
} {
  const candidates = [CACHE_FILE, path.resolve(process.cwd(), 'public', 'data', 'live-snapshot.json')];
  const lowerSource = sourceLabel.toLowerCase();
  const feedNeedle = lowerSource.includes('google')
    ? 'serpapi'
    : lowerSource.includes('linkedin')
    ? 'apify'
    : lowerSource.split(' ')[0];
  for (const filePath of candidates) {
    try {
      if (!fs.existsSync(filePath)) continue;
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as Partial<SyncedMarketSnapshot>;
      const feed = Array.isArray(parsed.feeds)
        ? parsed.feeds.find((f) => f.source.toLowerCase().includes(feedNeedle))
        : undefined;
      const syncIso = feed?.lastSyncedAt || parsed.lastSyncAt || null;
      const ageMs = syncIso ? Date.now() - Date.parse(syncIso) : Infinity;
      const jobs = Array.isArray(parsed.vacancies)
        ? parsed.vacancies
            .filter((v) => v.postedSource === sourceLabel)
            .map((v) => {
              const title = decodeHtmlEntities(v.title);
              const employer = decodeHtmlEntities(v.employer);
              const summary = decodeHtmlEntities(v.summary);
              const isGrantFunding = /\bfounder in residence\b/i.test(title);
              const norm = isGrantFunding
                ? { min: null, max: null }
                : normalizeAnnualSalaryRange(v.salaryMinGbp, v.salaryMaxGbp);
              return {
                ...v,
                title,
                employer,
                summary,
                roleFamily: classifyRoleFamily(title, summary),
                salaryMinGbp: norm.min,
                salaryMaxGbp: norm.max,
              };
            })
            .filter(
              (v) =>
                isLifeScienceInScope(v.title, v.employer, v.summary) &&
                !isExplicitlyNonUkJob(v.title, v.employer, v.clusterName, v.summary, v.salaryMaxGbp)
            )
        : [];
      if (jobs.length > 0 && Number.isFinite(ageMs) && ageMs <= maxAgeHours * 60 * 60 * 1000) {
        return { lastSyncedAt: syncIso, jobs };
      }
    } catch {
      // Ignore unreadable snapshot candidates
    }
  }
  return { lastSyncedAt: null, jobs: [] };
}

async function fetchJoobleUkJobs(): Promise<{ feed: LiveFeedStatus; callsMade: number; jobs: JobVacancy[] }> {
  const nowIso = new Date().toISOString();
  const joobleKey = cleanEnvSecret(process.env.JOOBLE_API_KEY);
  const joobleProxyUrl = cleanEnvSecret(process.env.JOOBLE_PROXY_URL);
  const joobleProxySecret = cleanEnvSecret(process.env.JOOBLE_PROXY_SECRET);

  if (!joobleKey && !joobleProxyUrl) {
    return {
      feed: {
        source: 'Jooble UK Life Science API',
        status: 'needs_key',
        lastSyncedAt: nowIso,
        recordsFetched: 0,
        note: 'Set JOOBLE_API_KEY or JOOBLE_PROXY_URL in environment Secrets to merge daily Jooble UK postings.',
      },
      callsMade: 0,
      jobs: [],
    };
  }

  // Avoid burning daily Jooble quota on repeated CI pushes within an 18h window if we already have fresh Jooble data
  const recentCache = loadPreviousFeedJobs('Jooble UK', 18);
  if (recentCache.jobs.length > 0 && process.env.GITHUB_ACTIONS === 'true') {
    return {
      feed: {
        source: 'Jooble UK Life Science API',
        status: 'cached',
        lastSyncedAt: recentCache.lastSyncedAt || nowIso,
        recordsFetched: recentCache.jobs.length,
        note: `Reusing ${recentCache.jobs.length} Jooble UK roles synced within 18h to protect daily API quota.`,
      },
      callsMade: 0,
      jobs: recentCache.jobs,
    };
  }

  const queries = [
    'biotech scientist',
    'bioinformatics',
    'regulatory affairs',
    'clinical trial',
    'biomedical scientist',
    'pharmaceutical',
    'graduate scientist',
    'life science placement',
  ];
  const jobs: JobVacancy[] = [];
  const seen = new Set<string>();
  let callsMade = 0;
  let blocked403 = false;
  let rateLimited429 = false;
  let unauthorized401 = false;
  let lastHttpStatus: number | null = null;

  for (const kw of queries) {
    try {
      const endpoints = joobleProxyUrl
        ? [joobleProxyUrl]
        : [
            `https://uk.jooble.org/api/${encodeURIComponent(joobleKey)}`,
            `https://jooble.org/api/${encodeURIComponent(joobleKey)}`,
          ];
      let res: Response | null = null;
      for (const url of endpoints) {
        callsMade += 1;
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        };
        if (joobleProxyUrl && joobleProxySecret) {
          headers.Authorization = `Bearer ${joobleProxySecret}`;
        }
        const attempt = await fetchWithTimeout(url, {
          method: 'POST',
          headers,
          body: JSON.stringify({ keywords: kw, location: 'United Kingdom', page: '1', ResultOnPage: '30' }),
        });
        if (attempt.ok) {
          res = attempt;
          break;
        }
        lastHttpStatus = attempt.status;
        if (attempt.status === 429) {
          rateLimited429 = true;
          break;
        }
        if (attempt.status === 401) {
          unauthorized401 = true;
          break;
        }
        if (attempt.status === 403) {
          blocked403 = true;
        }
      }
      if (!res) {
        if (rateLimited429 || unauthorized401 || blocked403) break;
        continue;
      }
      blocked403 = false;

      const json = (await res.json()) as {
        jobs?: Array<{
          id?: string | number;
          title?: string;
          location?: string;
          snippet?: string;
          salary?: string;
          link?: string;
          company?: string;
          updated?: string;
        }>;
      };

      for (const item of json.jobs ?? []) {
        if (!item.title) continue;
        const cleanTitle = decodeHtmlEntities(item.title.replace(/<[^>]+>/g, ''));
        const employer = decodeHtmlEntities(item.company) || 'UK Life Science Employer';
        const snippet = decodeHtmlEntities((item.snippet || '').replace(/<[^>]+>/g, '')).slice(0, 220);
        const loc = decodeHtmlEntities(item.location ?? '');
        if (!isLifeScienceInScope(cleanTitle, employer, snippet)) continue;
        if (loc && !isUkLocation(loc)) continue;
        if (!loc && !isUkLocation(`${cleanTitle} ${snippet}`)) continue;

        const isGrantFunding = /\bfounder in residence\b/i.test(cleanTitle);
        const salary = isGrantFunding
          ? { min: null, max: null }
          : parseSalaryRangeGbp(decodeHtmlEntities(item.salary));
        if (isExplicitlyNonUkJob(cleanTitle, employer, loc, snippet, salary.max)) continue;

        const id = `JBL-${item.id ?? Buffer.from(cleanTitle + employer).toString('base64').slice(0, 10)}`;
        if (seen.has(id)) continue;
        seen.add(id);

        const cluster = mapLocationToCluster(loc, undefined, undefined, `${cleanTitle} ${snippet}`);
        const updatedMs = Date.parse(item.updated || nowIso);
        const daysOpen = Math.max(1, Math.round((Date.now() - updatedMs) / (1000 * 60 * 60 * 24)));

        jobs.push({
          id,
          title: cleanTitle,
          employer,
          clusterId: cluster.id,
          clusterName: cluster.name,
          roleFamily: classifyRoleFamily(cleanTitle, snippet),
          subSector: classifySubSector(employer, snippet),
          seniority: classifySeniority(cleanTitle, snippet),
          salaryMinGbp: salary.min,
          salaryMaxGbp: salary.max,
          daysOpen: Number.isFinite(daysOpen) ? Math.min(daysOpen, 90) : 7,
          visaSponsorship: /visa|sponsorship/i.test(snippet),
          hybridPolicy: /remote/i.test(snippet) ? 'Remote UK' : /hybrid/i.test(snippet) ? 'Hybrid 3d' : 'On-site Lab',
          skills: [kw],
          postedSource: 'Jooble UK',
          applyUrl: sanitizeHttpUrl(item.link),
          summary: snippet || `UK vacancy indexed via Jooble (${loc || 'United Kingdom'}).`,
        });
      }
    } catch {
      // Continue across queries unless hard failure already flagged
    }
    if (rateLimited429 || unauthorized401 || blocked403) break;
  }

  if (jobs.length === 0) {
    const fallback48h = loadPreviousFeedJobs('Jooble UK', 48);
    if (fallback48h.jobs.length > 0) {
      const reason = rateLimited429
        ? 'Jooble daily limit (429) reached'
        : blocked403
        ? 'Jooble blocked server IP with Cloudflare 403'
        : 'Jooble temporarily unavailable';
      return {
        feed: {
          source: 'Jooble UK Life Science API',
          status: 'cached',
          lastSyncedAt: fallback48h.lastSyncedAt || nowIso,
          recordsFetched: fallback48h.jobs.length,
          note: `${reason}; reusing ${fallback48h.jobs.length} cached UK roles (< 48h old).`,
        },
        callsMade,
        jobs: fallback48h.jobs,
      };
    }
  }

  let note: string;
  if (jobs.length > 0) {
    note = `Merged ${jobs.length} live UK openings from Jooble UK.`;
  } else if (rateLimited429) {
    note = 'Jooble daily request limit reached (HTTP 429); resets 00:00 UTC or request higher quota via support@jooble.org.';
  } else if (unauthorized401) {
    note = 'Jooble proxy returned HTTP 401; verify JOOBLE_PROXY_SECRET matches Supabase CRON_SECRET.';
  } else if (blocked403) {
    note = 'Jooble blocked server IP with Cloudflare 403; Direct ATS, NHS Jobs & Reed cover UK roles.';
  } else if (lastHttpStatus) {
    note = `Jooble returned HTTP ${lastHttpStatus}; Direct ATS, NHS Jobs & Reed cover UK roles.`;
  } else {
    note = 'Jooble configured; awaiting reachable network response.';
  }

  return {
    feed: {
      source: 'Jooble UK Life Science API',
      status: jobs.length > 0 ? 'live' : 'cached',
      lastSyncedAt: nowIso,
      recordsFetched: jobs.length,
      note,
    },
    callsMade,
    jobs,
  };
}

async function fetchNhsJobsUk(): Promise<{ feed: LiveFeedStatus; callsMade: number; jobs: JobVacancy[] }> {
  const nowIso = new Date().toISOString();
  const queries = [
    'biomedical scientist',
    'clinical trial',
    'bioinformatics',
    'genomics',
    'clinical scientist',
    'research nurse',
    'trainee biomedical scientist',
    'trainee clinical scientist',
  ];
  const jobs: JobVacancy[] = [];
  const seen = new Set<string>();
  let callsMade = 0;

  const extractTag = (block: string, tag: string) =>
    block.match(new RegExp(`<${tag}>([\\s\\S]*?)<\\/${tag}>`, 'i'))?.[1]?.trim() ?? '';

  for (const kw of queries) {
    try {
      const url = `https://www.jobs.nhs.uk/api/v1/search_xml?keyword=${encodeURIComponent(kw)}`;
      callsMade += 1;
      const res = await fetchWithTimeout(url);
      if (!res.ok) continue;
      const xml = await res.text();
      const blocks = [...xml.matchAll(/<vacancyDetails>([\s\S]*?)<\/vacancyDetails>/g)].slice(0, 50);

      for (const m of blocks) {
        const block = m[1];
        const rawId = extractTag(block, 'id');
        const title = decodeHtmlEntities(extractTag(block, 'title'));
        if (!title) continue;
        const employer = decodeHtmlEntities(extractTag(block, 'employer')) || 'NHS Trust / Healthcare Science';
        const desc = decodeHtmlEntities(extractTag(block, 'description').replace(/<[^>]+>/g, '')).slice(0, 220);
        if (!isLifeScienceInScope(title, employer, desc)) continue;

        const id = `NHS-${rawId || Buffer.from(title).toString('base64').slice(0, 10)}`;
        if (seen.has(id)) continue;
        seen.add(id);

        const salaryText = decodeHtmlEntities(extractTag(block, 'salary'));
        const salary = parseSalaryRangeGbp(salaryText);
        const loc = decodeHtmlEntities(extractTag(block, 'location')) || 'United Kingdom';
        const postDate = extractTag(block, 'postDate');
        const postUrl = sanitizeHttpUrl(extractTag(block, 'url'));
        const cluster = mapLocationToCluster(loc, undefined, undefined, `${employer} ${desc}`);
        const postedMs = Date.parse(postDate || nowIso);
        const daysOpen = Math.max(1, Math.round((Date.now() - postedMs) / (1000 * 60 * 60 * 24)));

        jobs.push({
          id,
          title,
          employer,
          clusterId: cluster.id,
          clusterName: cluster.name,
          roleFamily: classifyRoleFamily(title, desc),
          subSector: 'Research Inst.',
          seniority: classifySeniority(title, desc),
          salaryMinGbp: salary.min,
          salaryMaxGbp: salary.max,
          daysOpen: Number.isFinite(daysOpen) ? Math.min(daysOpen, 90) : 7,
          visaSponsorship: /visa|sponsorship|certificate of sponsorship/i.test(desc),
          hybridPolicy: /remote/i.test(desc) ? 'Remote UK' : /hybrid/i.test(desc) ? 'Hybrid 3d' : 'On-site Lab',
          skills: [kw],
          postedSource: 'NHS Jobs UK',
          applyUrl: postUrl,
          summary: desc || `NHS Jobs listing in ${loc}.`,
        });
      }
    } catch {
      // Continue across queries
    }
  }

  return {
    feed: {
      source: 'NHS Jobs Official UK XML API (Daily · No Key)',
      status: jobs.length > 0 ? 'live' : 'cached',
      lastSyncedAt: nowIso,
      recordsFetched: jobs.length,
      note:
        jobs.length > 0
          ? `Merged ${jobs.length} live UK NHS biomedical, clinical trial & genomics roles.`
          : 'Using cached baseline.',
    },
    callsMade,
    jobs,
  };
}

async function fetchReedUkJobs(): Promise<{ feed: LiveFeedStatus; callsMade: number; jobs: JobVacancy[] }> {
  const nowIso = new Date().toISOString();
  const reedKey = process.env.REED_API_KEY?.trim();

  if (!reedKey) {
    return {
      feed: {
        source: 'Reed.co.uk UK API (Free · No Card)',
        status: 'needs_key',
        lastSyncedAt: nowIso,
        recordsFetched: 0,
        note: 'Register free at reed.co.uk/developers (no card) and set REED_API_KEY in Secrets.',
      },
      callsMade: 0,
      jobs: [],
    };
  }

  const authHeader = `Basic ${Buffer.from(`${reedKey}:`).toString('base64')}`;
  const queries = [
    'biotechnology',
    'bioinformatics',
    'regulatory affairs pharma',
    'clinical trials',
    'graduate scientist',
    'science placement',
    'year in industry',
    'trainee scientist',
    'biomedical scientist',
    'pharmacology',
    'molecular biology',
    'pharmacovigilance',
    'cell therapy',
  ];
  const jobs: JobVacancy[] = [];
  const seen = new Set<string>();
  let callsMade = 0;

  for (const kw of queries) {
    try {
      const url = `https://www.reed.co.uk/api/1.0/search?keywords=${encodeURIComponent(kw)}&resultsToTake=100`;
      callsMade += 1;
      const res = await fetchWithTimeout(url, { headers: { Authorization: authHeader } });
      if (!res.ok) continue;
      const json = (await res.json()) as {
        results?: Array<{
          jobId: number;
          employerName?: string;
          jobTitle: string;
          locationName?: string;
          minimumSalary?: number;
          maximumSalary?: number;
          date?: string;
          jobUrl?: string;
          jobDescription?: string;
        }>;
      };

      for (const item of json.results ?? []) {
        const cleanTitle = decodeHtmlEntities(item.jobTitle);
        const employer = decodeHtmlEntities(item.employerName) || 'UK Life Science Employer';
        const desc = decodeHtmlEntities((item.jobDescription || '').replace(/<[^>]+>/g, '')).slice(0, 220);
        const loc = decodeHtmlEntities(item.locationName ?? '');
        if (!isLifeScienceInScope(cleanTitle, employer, desc)) continue;

        const id = `REED-${item.jobId}`;
        if (seen.has(id)) continue;
        seen.add(id);

        const cluster = mapLocationToCluster(loc, undefined, undefined, `${cleanTitle} ${desc}`);
        const salary = normalizeAnnualSalaryRange(item.minimumSalary, item.maximumSalary);

        jobs.push({
          id,
          title: cleanTitle,
          employer,
          clusterId: cluster.id,
          clusterName: cluster.name,
          roleFamily: classifyRoleFamily(cleanTitle, desc),
          subSector: classifySubSector(employer, desc),
          seniority: classifySeniority(cleanTitle, desc),
          salaryMinGbp: salary.min,
          salaryMaxGbp: salary.max,
          daysOpen: parseReedDaysOpen(item.date),
          visaSponsorship: /visa|sponsorship/i.test(desc),
          hybridPolicy: /remote/i.test(desc) ? 'Remote UK' : /hybrid/i.test(desc) ? 'Hybrid 3d' : 'On-site Lab',
          skills: [kw],
          postedSource: 'Reed Science',
          applyUrl: sanitizeHttpUrl(item.jobUrl),
          summary: desc || `Live UK posting indexed from Reed.co.uk API (${loc || 'United Kingdom'}).`,
        });
      }
    } catch {
      // Continue across queries
    }
  }

  return {
    feed: {
      source: 'Reed.co.uk UK API (Free · No Card)',
      status: jobs.length > 0 ? 'live' : 'cached',
      lastSyncedAt: nowIso,
      recordsFetched: jobs.length,
      note:
        jobs.length > 0
          ? `Merged ${jobs.length} live UK science roles from Reed.co.uk.`
          : 'REED_API_KEY configured; awaiting reachable network response.',
    },
    callsMade,
    jobs,
  };
}

export async function fetchGoogleJobsUk(force = false): Promise<{ feed: LiveFeedStatus; callsMade: number; jobs: JobVacancy[] }> {
  const nowIso = new Date().toISOString();
  const serpKey = process.env.SERPAPI_API_KEY?.trim();

  if (!serpKey) {
    return {
      feed: {
        source: 'Google Jobs UK / LinkedIn Index (SerpAPI)',
        status: 'needs_key',
        lastSyncedAt: nowIso,
        recordsFetched: 0,
        note: 'Optional: set SERPAPI_API_KEY (2 queries every 48h = ~30 calls/mo, well under 250/mo cap).',
      },
      callsMade: 0,
      jobs: [],
    };
  }

  // Respect SerpAPI 250/month cap: reuse cached Google Jobs for 48h unless manually refreshed (~30 calls/mo)
  if (!force) {
    const prev = getCachedSnapshot();
    const prevFeed = prev.feeds.find((f) => f.source.includes('SerpAPI'));
    const prevJobs = prev.vacancies.filter((v) => v.postedSource === 'Google Jobs (LinkedIn)');
    if (prevFeed && prevJobs.length > 0) {
      const ageMs = Date.now() - Date.parse(prevFeed.lastSyncedAt);
      if (Number.isFinite(ageMs) && ageMs < 48 * 60 * 60 * 1000) {
        return {
          feed: {
            ...prevFeed,
            status: 'cached',
            note: `Reusing ${prevJobs.length} SerpAPI jobs (48h cooldown to stay well under 250/mo cap).`,
          },
          callsMade: 0,
          jobs: prevJobs,
        };
      }
    }
  }

  const queries = [
    'biotech scientist graduate uk',
    'life science industrial placement intern uk',
    'bioinformatics data scientist uk',
    'clinical trial associate research uk',
    'regulatory affairs quality assurance pharma uk',
    'bioprocess cell gene therapy uk',
  ];
  const jobs: JobVacancy[] = [];
  const seen = new Set<string>();
  let callsMade = 0;
  let rateLimited429 = false;
  let unauthorized401 = false;
  let lastHttpStatus: number | null = null;
  let quotaErrorMessage = '';

  for (const kw of queries) {
    try {
      const url = `https://serpapi.com/search.json?engine=google_jobs&q=${encodeURIComponent(
        kw
      )}&location=United+Kingdom&hl=en&gl=uk&api_key=${encodeURIComponent(serpKey)}`;
      callsMade += 1;
      const res = await fetchWithTimeout(url);
      if (!res.ok) {
        lastHttpStatus = res.status;
        if (res.status === 429) {
          rateLimited429 = true;
          break;
        }
        if (res.status === 401 || res.status === 403) {
          unauthorized401 = true;
          break;
        }
        continue;
      }

      const json = (await res.json()) as {
        error?: string;
        jobs_results?: Array<{
          job_id?: string;
          title: string;
          company_name?: string;
          location?: string;
          via?: string;
          description?: string;
          apply_options?: Array<{ link?: string; title?: string }>;
          share_link?: string;
        }>;
      };

      // SerpAPI can return HTTP 200 or 429 with JSON `{ error: "Your account has run out of searches." }`
      if (typeof json.error === 'string' && json.error.trim()) {
        quotaErrorMessage = json.error.trim();
        if (/(out of searches|quota|limit|exceeded|429|credits)/i.test(quotaErrorMessage)) {
          rateLimited429 = true;
          break;
        }
        if (/(invalid api key|unauthorized|forbidden)/i.test(quotaErrorMessage)) {
          unauthorized401 = true;
          break;
        }
      }

      for (const item of json.jobs_results ?? []) {
        const cleanTitle = decodeHtmlEntities(item.title);
        const employer = decodeHtmlEntities(item.company_name) || 'UK Life Science Employer';
        const desc = decodeHtmlEntities(item.description || '').slice(0, 220);
        const loc = decodeHtmlEntities(item.location ?? '');
        if (!isLifeScienceInScope(cleanTitle, employer, desc)) continue;

        const id = `GJOB-${(item.job_id || `${cleanTitle}-${employer}`).slice(0, 36)}`;
        if (seen.has(id)) continue;
        seen.add(id);

        const cluster = mapLocationToCluster(loc, undefined, undefined, `${cleanTitle} ${desc}`);
        const rawUrl = item.apply_options?.[0]?.link || item.share_link;

        jobs.push({
          id,
          title: cleanTitle,
          employer,
          clusterId: cluster.id,
          clusterName: cluster.name,
          roleFamily: classifyRoleFamily(cleanTitle, desc),
          subSector: classifySubSector(employer, desc),
          seniority: classifySeniority(cleanTitle, desc),
          salaryMinGbp: null,
          salaryMaxGbp: null,
          daysOpen: 5,
          visaSponsorship: /visa|sponsorship/i.test(desc),
          hybridPolicy: /remote/i.test(desc) ? 'Remote UK' : /hybrid/i.test(desc) ? 'Hybrid 3d' : 'On-site Lab',
          skills: [item.via ? decodeHtmlEntities(item.via).replace(/^via\s+/i, '') : 'Google Jobs'],
          postedSource: 'Google Jobs (LinkedIn)',
          applyUrl: sanitizeHttpUrl(rawUrl),
          summary: desc || `Indexed from Google Jobs UK (${item.via || 'employer board'}).`,
        });
      }
    } catch {
      // Continue across remaining queries on transient single-query timeouts
    }
  }

  if (jobs.length === 0) {
    // On 429/quota exhaustion reuse cached Google Jobs up to 30 days so late-cycle runs never break
    const fallback = loadPreviousFeedJobs('Google Jobs (LinkedIn)', rateLimited429 ? 720 : 168);
    if (fallback.jobs.length > 0) {
      return {
        feed: {
          source: 'Google Jobs UK / LinkedIn Index (SerpAPI)',
          status: 'cached',
          lastSyncedAt: fallback.lastSyncedAt || nowIso,
          recordsFetched: fallback.jobs.length,
          note: rateLimited429
            ? `SerpAPI monthly quota reached (${lastHttpStatus === 429 ? 'HTTP 429' : 'quota limit'}); skipped cleanly and reusing ${fallback.jobs.length} cached roles until cycle reset.`
            : `SerpAPI temporarily unavailable${lastHttpStatus ? ` (HTTP ${lastHttpStatus})` : ''}; reusing ${fallback.jobs.length} cached UK roles.`,
        },
        callsMade,
        jobs: fallback.jobs,
      };
    }

    const prevFeed = getCachedSnapshot().feeds.find((f) => f.source.includes('SerpAPI'));
    const preservedSyncIso = prevFeed?.lastSyncedAt || nowIso;
    return {
      feed: {
        source: 'Google Jobs UK / LinkedIn Index (SerpAPI)',
        status: 'cached',
        lastSyncedAt: rateLimited429 ? preservedSyncIso : nowIso,
        recordsFetched: 0,
        note: rateLimited429
          ? `SerpAPI monthly 250-search quota reached (${lastHttpStatus === 429 ? 'HTTP 429' : quotaErrorMessage || 'limit'}); skipped gracefully while Direct ATS, Reed, NHS & Jooble keep updating.`
          : unauthorized401
          ? `SerpAPI returned HTTP ${lastHttpStatus || 401}; verify SERPAPI_API_KEY secret.`
          : lastHttpStatus
          ? `SerpAPI returned HTTP ${lastHttpStatus}; skipped cleanly without interrupting other feeds.`
          : 'SERPAPI_API_KEY configured; awaiting reachable network response.',
      },
      callsMade,
      jobs: [],
    };
  }

  return {
    feed: {
      source: 'Google Jobs UK / LinkedIn Index (SerpAPI)',
      status: 'live',
      lastSyncedAt: nowIso,
      recordsFetched: jobs.length,
      note: rateLimited429
        ? `Merged ${jobs.length} UK roles from Google Jobs before hitting monthly 250-search limit (429); remaining queries skipped cleanly.`
        : `Merged ${jobs.length} live UK roles from Google Jobs (including LinkedIn-indexed posts).`,
    },
    callsMade,
    jobs,
  };
}

export interface ApifyLinkedInRawItem {
  id?: string | number;
  title?: string;
  companyName?: string;
  company?: string;
  location?: string;
  workType?: string;
  salary?: string;
  salaryMin?: number;
  salaryMax?: number;
  salaryCurrency?: string;
  salaryPeriod?: string;
  postedTime?: string;
  publishedAt?: string;
  applyUrl?: string;
  jobUrl?: string;
  description?: string;
  scrapingInfo?: { title?: string };
}

function parsePostedTimeDaysOpen(rawTime?: string): number {
  if (!rawTime) return 5;
  const t = rawTime.toLowerCase();
  const numMatch = t.match(/(\d+)/);
  const n = numMatch ? Number(numMatch[1]) : 1;
  if (/hour|minute|just now|today/.test(t)) return 1;
  if (/day/.test(t)) return Math.min(Math.max(1, n), 90);
  if (/week/.test(t)) return Math.min(Math.max(1, n * 7), 90);
  if (/month/.test(t)) return Math.min(Math.max(1, n * 30), 90);
  return 5;
}

export function normalizeApifyLinkedInItem(
  item: ApifyLinkedInRawItem,
  nowIso = new Date().toISOString()
): JobVacancy | null {
  const cleanTitle = decodeHtmlEntities(item.title);
  if (!cleanTitle) return null;

  const employer =
    decodeHtmlEntities(item.companyName || item.company) || 'UK Life Science Employer';
  const loc = decodeHtmlEntities(item.location || '');
  const desc = decodeHtmlEntities((item.description || '').replace(/<[^>]+>/g, '')).slice(0, 220);

  if (loc && !isUkLocation(loc)) return null;
  if (!loc && !isUkLocation(desc)) return null;
  if (!isLifeScienceInScope(cleanTitle, employer, desc)) return null;

  const curr = (item.salaryCurrency || '').trim().toUpperCase();
  const period = (item.salaryPeriod || '').trim().toLowerCase();
  const salaryRaw = decodeHtmlEntities(item.salary || '');
  const isNonGbp =
    (curr !== '' && curr !== 'GBP' && curr !== '£') || /(\$|€|\bUSD\b|\bEUR\b)/i.test(salaryRaw);
  const isSubAnnual =
    /(hour|hr|day|week|month)/i.test(period) ||
    /(\/\s*(hr|hour|day|wk|week|mo|month)|per\s+(hour|day|week|month))/i.test(salaryRaw);

  let salary = { min: null as number | null, max: null as number | null };
  if (!isNonGbp && !isSubAnnual) {
    salary = normalizeAnnualSalaryRange(item.salaryMin, item.salaryMax);
    if (salary.min === null && salary.max === null && /(£|\bgbp\b)/i.test(salaryRaw)) {
      salary = parseSalaryRangeGbp(salaryRaw);
    }
  }

  const daysOpen = item.publishedAt
    ? parseReedDaysOpen(item.publishedAt)
    : parsePostedTimeDaysOpen(item.postedTime);

  const workTypeLower = decodeHtmlEntities(item.workType || '').toLowerCase();
  const hybridPolicy: JobVacancy['hybridPolicy'] =
    /remote/.test(workTypeLower) || /remote uk/i.test(loc)
      ? 'Remote UK'
      : /hybrid/.test(workTypeLower) || /\bhybrid\b/i.test(desc)
      ? 'Hybrid 3d'
      : 'On-site Lab';

  const cluster = mapLocationToCluster(loc, undefined, undefined, `${cleanTitle} ${desc}`);
  const idRaw = String(
    item.id || Buffer.from(`${cleanTitle}-${employer}-${loc}`).toString('base64')
  ).replace(/[^a-zA-Z0-9_-]/g, '');

  const queryTag = decodeHtmlEntities(item.scrapingInfo?.title || '');

  return {
    id: `APIFY-${idRaw.slice(0, 32)}`,
    title: cleanTitle,
    employer,
    clusterId: cluster.id,
    clusterName: cluster.name,
    roleFamily: classifyRoleFamily(cleanTitle, desc),
    subSector: classifySubSector(employer, desc),
    seniority: classifySeniority(cleanTitle, desc),
    salaryMinGbp: salary.min,
    salaryMaxGbp: salary.max,
    daysOpen,
    visaSponsorship: /visa|sponsorship|certificate of sponsorship/i.test(desc),
    hybridPolicy,
    skills: [queryTag || classifyRoleFamily(cleanTitle, desc)],
    postedSource: 'LinkedIn UK',
    applyUrl: sanitizeHttpUrl(item.applyUrl || item.jobUrl),
    summary: desc || `UK opening indexed via LinkedIn (${loc || 'United Kingdom'}).`,
  };
}

async function fetchApifyLinkedInJobs(
  force = false
): Promise<{ feed: LiveFeedStatus; callsMade: number; jobs: JobVacancy[] }> {
  const nowIso = new Date().toISOString();
  const apifyToken = cleanEnvSecret(process.env.APIFY_API_TOKEN);

  if (!apifyToken) {
    return {
      feed: {
        source: 'LinkedIn Jobs UK (Apify)',
        status: 'needs_key',
        lastSyncedAt: nowIso,
        recordsFetched: 0,
        note: 'Set APIFY_API_TOKEN in Secrets (runs bebity/linkedin-jobs-scraper every 48h, max 160 items / $0.25).',
      },
      callsMade: 0,
      jobs: [],
    };
  }

  const cachedFallback = loadPreviousFeedJobs('LinkedIn UK', 168);

  // Never spend Apify credits on dev-server restarts unless CI or explicitly opted in
  const allowApifyInRuntime =
    process.env.GITHUB_ACTIONS === 'true' ||
    process.env.ENABLE_APIFY_IN_DEV === 'true' ||
    force;
  if (!allowApifyInRuntime) {
    return {
      feed: {
        source: 'LinkedIn Jobs UK (Apify)',
        status: 'cached',
        lastSyncedAt: cachedFallback.lastSyncedAt || nowIso,
        recordsFetched: cachedFallback.jobs.length,
        note:
          cachedFallback.jobs.length > 0
            ? `Reusing ${cachedFallback.jobs.length} LinkedIn UK jobs (live Apify runs in GitHub Actions every 48h).`
            : 'Skipped in dev preview to protect Apify $5/mo credit (runs automatically in GitHub Actions every 48h).',
      },
      callsMade: 0,
      jobs: cachedFallback.jobs,
    };
  }

  // Maximise $5/mo free credit safely: 48h cooldown (~15 runs/mo × $0.25 max = $3.75/mo ceiling, leaving $1.25 headroom)
  if (!force) {
    const prev = getCachedSnapshot();
    const prevFeed = prev.feeds.find((f) => f.source.toLowerCase().includes('apify'));
    const prevJobs = prev.vacancies
      .filter((v) => v.postedSource === 'LinkedIn UK')
      .map((v) => {
        const title = decodeHtmlEntities(v.title);
        const employer = decodeHtmlEntities(v.employer);
        const summary = decodeHtmlEntities(v.summary);
        return { ...v, title, employer, summary, roleFamily: classifyRoleFamily(title, summary) };
      })
      .filter(
        (v) =>
          isLifeScienceInScope(v.title, v.employer, v.summary) &&
          !isExplicitlyNonUkJob(v.title, v.employer, v.clusterName, v.summary, v.salaryMaxGbp)
      );
    const prevFeedMs = prevFeed ? Date.parse(prevFeed.lastSyncedAt) : NaN;
    const lastAttemptMs = Math.max(
      getLastProviderAttemptMs('apify'),
      Number.isFinite(prevFeedMs) && prevJobs.length > 0 ? prevFeedMs : 0
    );
    if (lastAttemptMs > 0 && Date.now() - lastAttemptMs < 48 * 60 * 60 * 1000) {
      return {
        feed: {
          source: 'LinkedIn Jobs UK (Apify)',
          status: 'cached',
          lastSyncedAt: prevFeed?.lastSyncedAt || new Date(lastAttemptMs).toISOString(),
          recordsFetched: prevJobs.length,
          note:
            prevJobs.length > 0
              ? `Reusing ${prevJobs.length} LinkedIn UK jobs (48h cooldown to maximise Apify $5/mo credit safely).`
              : '48h cooldown active after recent Apify run attempt.',
        },
        callsMade: 0,
        jobs: prevJobs,
      };
    }
  }

  // Record attempt timestamp immediately before invoking Apify so retries/restarts never double-bill
  recordProviderAttempt('apify');

  // Targeted UK life-science titles (including graduate scientist & industrial placement science)
  // so every paid item in the 160-item / $0.25 cap counts instead of generic sales grad schemes
  const queries = [
    'biotech scientist',
    'clinical research',
    'regulatory affairs',
    'medical affairs',
    'bioinformatics',
    'biomedical scientist',
    'graduate scientist',
    'industrial placement science',
  ];

  const jobs: JobVacancy[] = [];
  const seen = new Set<string>();
  let callsMade = 0;
  let lastHttpStatus: number | null = null;
  let runStatusLabel = '';

  try {
    // Use /runs?waitForFinish=160 so even a partial run returns defaultDatasetId instead of discarding scraped jobs
    const runUrl =
      'https://api.apify.com/v2/acts/bebity~linkedin-jobs-scraper/runs?timeout=180&waitForFinish=160&maxItems=160&maxTotalChargeUsd=0.25';
    callsMade += 1;
    const runRes = await fetchWithTimeout(
      runUrl,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apifyToken}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          titles: queries,
          locations: ['United Kingdom'],
          publishedAt: 'r2592000',
          rows: 25,
          companyProfile: false,
          enrichCompany: false,
        }),
      },
      175_000
    );

    if (runRes.ok) {
      const runJson = (await runRes.json()) as {
        data?: { id?: string; status?: string; defaultDatasetId?: string };
      };
      const datasetId = runJson.data?.defaultDatasetId;
      runStatusLabel = runJson.data?.status || '';

      if (datasetId) {
        const itemsRes = await fetchWithTimeout(
          `https://api.apify.com/v2/datasets/${encodeURIComponent(datasetId)}/items?clean=true&limit=160`,
          {
            headers: {
              Authorization: `Bearer ${apifyToken}`,
              Accept: 'application/json',
            },
          },
          20_000
        );
        if (itemsRes.ok) {
          const items = (await itemsRes.json()) as ApifyLinkedInRawItem[];
          if (Array.isArray(items)) {
            for (const item of items) {
              const normalized = normalizeApifyLinkedInItem(item, nowIso);
              if (!normalized || seen.has(normalized.id)) continue;
              seen.add(normalized.id);
              jobs.push(normalized);
            }
          }
        } else {
          lastHttpStatus = itemsRes.status;
        }
      }
    } else {
      lastHttpStatus = runRes.status;
    }
  } catch {
    // Fallback handled below
  }

  if (jobs.length === 0) {
    if (cachedFallback.jobs.length > 0) {
      return {
        feed: {
          source: 'LinkedIn Jobs UK (Apify)',
          status: 'cached',
          lastSyncedAt: cachedFallback.lastSyncedAt || nowIso,
          recordsFetched: cachedFallback.jobs.length,
          note: `Apify run returned 0 usable roles${
            lastHttpStatus ? ` (HTTP ${lastHttpStatus})` : runStatusLabel ? ` (${runStatusLabel})` : ''
          }; reusing ${cachedFallback.jobs.length} cached LinkedIn UK roles (< 7d old).`,
        },
        callsMade,
        jobs: cachedFallback.jobs,
      };
    }
  }

  return {
    feed: {
      source: 'LinkedIn Jobs UK (Apify)',
      status: jobs.length > 0 ? 'live' : 'cached',
      lastSyncedAt: nowIso,
      recordsFetched: jobs.length,
      note:
        jobs.length > 0
          ? `Merged ${jobs.length} live UK life science & early-career roles from LinkedIn via Apify (48h cooldown, $0.25 cap).`
          : lastHttpStatus
          ? `Apify returned HTTP ${lastHttpStatus}; verify APIFY_API_TOKEN and monthly free credit.`
          : 'APIFY_API_TOKEN configured; awaiting reachable Apify dataset response.',
    },
    callsMade,
    jobs,
  };
}

async function fetchAdzunaUkJobs(force = false): Promise<{ feed: LiveFeedStatus; callsMade: number; jobs: JobVacancy[] }> {
  const nowIso = new Date().toISOString();
  const appId = process.env.ADZUNA_APP_ID?.trim();
  const appKey = process.env.ADZUNA_APP_KEY?.trim();

  if (!appId || !appKey) {
    return {
      feed: {
        source: 'Adzuna UK Life Science API (25 Test Calls Limit)',
        status: 'needs_key',
        lastSyncedAt: nowIso,
        recordsFetched: 0,
        note: 'Optional: set ADZUNA_APP_ID & ADZUNA_APP_KEY in Secrets (guarded: 1 query every 7 days).',
      },
      callsMade: 0,
      jobs: [],
    };
  }

  // Protect 25-call Adzuna test tier: skip ephemeral CI runners unless explicitly opted in
  if (process.env.GITHUB_ACTIONS === 'true' && process.env.ENABLE_ADZUNA_IN_CI !== 'true') {
    return {
      feed: {
        source: 'Adzuna UK Life Science API (25 Test Calls Limit)',
        status: 'cached',
        lastSyncedAt: nowIso,
        recordsFetched: 0,
        note: 'Skipped in daily CI to preserve your 25 test calls (set ENABLE_ADZUNA_IN_CI=true to override).',
      },
      callsMade: 0,
      jobs: [],
    };
  }

  // Reuse cached Adzuna jobs for 7 days unless manually refreshed (spends only 1 call per sync)
  if (!force) {
    const prev = getCachedSnapshot();
    const prevFeed = prev.feeds.find((f) => f.source.includes('Adzuna'));
    const prevJobs = prev.vacancies.filter((v) => v.postedSource === 'Adzuna UK');
    if (prevFeed && prevJobs.length > 0) {
      const ageMs = Date.now() - Date.parse(prevFeed.lastSyncedAt);
      if (Number.isFinite(ageMs) && ageMs < 7 * 24 * 60 * 60 * 1000) {
        return {
          feed: {
            ...prevFeed,
            status: 'cached',
            note: `Reusing ${prevJobs.length} Adzuna UK jobs (7-day cooldown to protect 25 test calls).`,
          },
          callsMade: 0,
          jobs: prevJobs,
        };
      }
    }
  }

  const jobs: JobVacancy[] = [];
  let callsMade = 0;
  try {
    const whatOr = 'biotechnology bioinformatics pharmaceutical regulatory clinical scientist';
    const url = `https://api.adzuna.com/v1/api/jobs/gb/search/1?app_id=${encodeURIComponent(
      appId
    )}&app_key=${encodeURIComponent(appKey)}&results_per_page=50&what_or=${encodeURIComponent(
      whatOr
    )}&content-type=application/json`;
    callsMade += 1;
    const res = await fetchWithTimeout(url);
    if (res.ok) {
      const json = (await res.json()) as {
        results?: Array<{
          id?: string | number;
          title?: string;
          description?: string;
          redirect_url?: string;
          salary_min?: number;
          salary_max?: number;
          created?: string;
          company?: { display_name?: string };
          location?: { display_name?: string };
          latitude?: number;
          longitude?: number;
        }>;
      };

      for (const item of json.results ?? []) {
        if (!item.title) continue;
        const cleanTitle = decodeHtmlEntities(item.title.replace(/<[^>]+>/g, ''));
        const employer = decodeHtmlEntities(item.company?.display_name) || 'UK Life Science Employer';
        const desc = decodeHtmlEntities((item.description || '').replace(/<[^>]+>/g, '')).slice(0, 220);
        const locName = decodeHtmlEntities(item.location?.display_name ?? 'United Kingdom');
        if (!isLifeScienceInScope(cleanTitle, employer, desc)) continue;

        const id = `ADZ-${item.id ?? Buffer.from(cleanTitle).toString('base64').slice(0, 10)}`;
        const cluster = mapLocationToCluster(locName, item.latitude, item.longitude, `${cleanTitle} ${desc}`);
        const createdMs = Date.parse(item.created || nowIso);
        const daysOpen = Math.max(1, Math.round((Date.now() - createdMs) / (1000 * 60 * 60 * 24)));

        const salary = normalizeAnnualSalaryRange(item.salary_min, item.salary_max);

        jobs.push({
          id,
          title: cleanTitle,
          employer,
          clusterId: cluster.id,
          clusterName: cluster.name,
          roleFamily: classifyRoleFamily(cleanTitle, desc),
          subSector: classifySubSector(employer, desc),
          seniority: classifySeniority(cleanTitle, desc),
          salaryMinGbp: salary.min,
          salaryMaxGbp: salary.max,
          daysOpen: Number.isFinite(daysOpen) ? Math.min(daysOpen, 90) : 7,
          visaSponsorship: /visa|sponsorship/i.test(desc),
          hybridPolicy: /remote/i.test(desc) ? 'Remote UK' : /hybrid/i.test(desc) ? 'Hybrid 3d' : 'On-site Lab',
          skills: [classifyRoleFamily(cleanTitle, desc)],
          postedSource: 'Adzuna UK',
          applyUrl: sanitizeHttpUrl(item.redirect_url),
          summary: desc || `UK opening indexed from Adzuna (${locName}).`,
        });
      }
    }
  } catch {
    // Non-blocking fallback
  }

  return {
    feed: {
      source: 'Adzuna UK Life Science API (25 Test Calls Limit)',
      status: jobs.length > 0 ? 'live' : 'cached',
      lastSyncedAt: nowIso,
      recordsFetched: jobs.length,
      note:
        jobs.length > 0
          ? `Merged ${jobs.length} live UK roles using 1 Adzuna test call (cached 7 days).`
          : 'Adzuna keys configured; awaiting reachable response or test quota.',
    },
    callsMade,
    jobs,
  };
}

export function getCachedSnapshot(): SyncedMarketSnapshot {
  const usageList = buildApiUsageList(readUsageFile());
  const snapshotCandidates = [
    CACHE_FILE,
    path.resolve(process.cwd(), 'public', 'data', 'live-snapshot.json'),
  ];
  let best: SyncedMarketSnapshot | null = null;
  let bestTime = -1;

  for (const candidate of snapshotCandidates) {
    try {
      if (fs.existsSync(candidate)) {
        const raw = fs.readFileSync(candidate, 'utf-8');
        const parsed = JSON.parse(raw) as SyncedMarketSnapshot;
        const sanitizedVacancies = Array.isArray(parsed.vacancies)
          ? parsed.vacancies.map((v) => {
              const norm = normalizeAnnualSalaryRange(v.salaryMinGbp, v.salaryMaxGbp);
              return { ...v, salaryMinGbp: norm.min, salaryMaxGbp: norm.max };
            })
          : UK_JOB_VACANCIES;
        const parsedTime = Date.parse(parsed.lastSyncAt || '') || 0;
        if (!best || parsedTime > bestTime) {
          bestTime = parsedTime;
          best = {
            ...parsed,
            vacancies: sanitizedVacancies,
            apiUsage: Array.isArray(parsed.apiUsage) ? parsed.apiUsage : usageList,
          };
        }
      }
    } catch {
      // Try next snapshot candidate
    }
  }
  if (best) return best;

  const now = new Date();
  const next = new Date(now.getTime() + 24 * 60 * 60 * 1000);
  return {
    lastSyncAt: now.toISOString(),
    nextScheduledSyncAt: next.toISOString(),
    feeds: [
      {
        source: 'Direct UK Biotech ATS Feeds (Greenhouse + Lever + Ashby · No Key)',
        status: 'cached',
        lastSyncedAt: now.toISOString(),
        recordsFetched: 0,
        note: 'Baseline loaded; background refresh scheduled.',
      },
      {
        source: 'Jooble UK Life Science API',
        status: process.env.JOOBLE_API_KEY ? 'cached' : 'needs_key',
        lastSyncedAt: now.toISOString(),
        recordsFetched: 0,
        note: process.env.JOOBLE_API_KEY
          ? 'API key configured; queued for refresh.'
          : 'Set JOOBLE_API_KEY in Secrets to enable daily Jooble UK job sync.',
      },
      {
        source: 'Reed.co.uk UK API (Free · No Card)',
        status: process.env.REED_API_KEY ? 'cached' : 'needs_key',
        lastSyncedAt: now.toISOString(),
        recordsFetched: 0,
        note: process.env.REED_API_KEY
          ? 'API key configured; queued for refresh.'
          : 'Register free at reed.co.uk/developers (no card required) and set REED_API_KEY.',
      },
      {
        source: 'Adzuna UK Life Science API (25 Test Calls Limit)',
        status: process.env.ADZUNA_APP_ID && process.env.ADZUNA_APP_KEY ? 'cached' : 'needs_key',
        lastSyncedAt: now.toISOString(),
        recordsFetched: 0,
        note:
          process.env.ADZUNA_APP_ID && process.env.ADZUNA_APP_KEY
            ? 'Adzuna keys configured; guarded by 7-day cooldown.'
            : 'Optional: set ADZUNA_APP_ID & ADZUNA_APP_KEY in Secrets.',
      },
      {
        source: 'Google Jobs UK / LinkedIn Index (SerpAPI)',
        status: process.env.SERPAPI_API_KEY ? 'cached' : 'needs_key',
        lastSyncedAt: now.toISOString(),
        recordsFetched: 0,
        note: process.env.SERPAPI_API_KEY
          ? 'API key configured; queued for refresh.'
          : 'Optional: set SERPAPI_API_KEY to pull LinkedIn & employer posts via Google Jobs UK.',
      },
      {
        source: 'LinkedIn Jobs UK (Apify)',
        status: process.env.APIFY_API_TOKEN ? 'cached' : 'needs_key',
        lastSyncedAt: now.toISOString(),
        recordsFetched: 0,
        note: process.env.APIFY_API_TOKEN
          ? 'API token configured; guarded by 72h cooldown.'
          : 'Set APIFY_API_TOKEN in Secrets to merge LinkedIn UK life science & early-career roles.',
      },
      {
        source: 'NHS Jobs Official UK XML API (Daily · No Key)',
        status: 'cached',
        lastSyncedAt: now.toISOString(),
        recordsFetched: 0,
        note: 'Baseline loaded; background refresh scheduled.',
      },
    ],
    apiUsage: usageList,
    vacancies: UK_JOB_VACANCIES,
  };
}

export async function runLiveSync(force = false): Promise<SyncedMarketSnapshot> {
  if (syncInProgress) {
    return getCachedSnapshot();
  }
  if (!force && Date.now() - lastSyncAttemptMs < 60_000) {
    return getCachedSnapshot();
  }

  syncInProgress = true;
  lastSyncAttemptMs = Date.now();

  try {
    const [
      atsResult,
      nhsJobsResult,
      joobleResult,
      reedResult,
      adzunaResult,
      apifyLinkedInResult,
      googleJobsResult,
    ] = await Promise.all([
      fetchDirectAtsFeeds(),
      fetchNhsJobsUk(),
      fetchJoobleUkJobs(),
      fetchReedUkJobs(),
      fetchAdzunaUkJobs(force),
      fetchApifyLinkedInJobs(force),
      fetchGoogleJobsUk(force),
    ]);

    const apiUsage = recordProviderCalls({
      ats: atsResult.callsMade,
      nhsjobs: nhsJobsResult.callsMade,
      jooble: joobleResult.callsMade,
      reed: reedResult.callsMade,
      adzuna: adzunaResult.callsMade,
      apify: apifyLinkedInResult.callsMade,
      serpapi: googleJobsResult.callsMade,
    });

    const rawLiveJobs = [
      ...atsResult.jobs,
      ...nhsJobsResult.jobs,
      ...joobleResult.jobs,
      ...reedResult.jobs,
      ...adzunaResult.jobs,
      ...apifyLinkedInResult.jobs,
      ...googleJobsResult.jobs,
    ];

    const cleanedLiveJobs = rawLiveJobs
      .map((j) => {
        const title = decodeHtmlEntities(j.title);
        const employer = decodeHtmlEntities(j.employer);
        const summary = decodeHtmlEntities(j.summary);
        const isGrantFunding = /\bfounder in residence\b/i.test(title);
        const salary = isGrantFunding
          ? { min: null, max: null }
          : normalizeAnnualSalaryRange(j.salaryMinGbp, j.salaryMaxGbp);
        return {
          ...j,
          title,
          employer,
          summary,
          roleFamily: classifyRoleFamily(title, summary),
          salaryMinGbp: salary.min,
          salaryMaxGbp: salary.max,
        };
      })
      .filter(
        (j) =>
          isLifeScienceInScope(j.title, j.employer, j.summary) &&
          !isExplicitlyNonUkJob(j.title, j.employer, j.clusterName, j.summary, j.salaryMaxGbp)
      );

    const dedupedLiveJobs = deduplicateVacancies(cleanedLiveJobs);

    // Preserve previous valid cached snapshot if live feeds fail (< 25 live jobs) so the real date stays intact
    if (dedupedLiveJobs.length < 25) {
      if (fs.existsSync(CACHE_FILE)) {
        const prev = getCachedSnapshot();
        if (prev.vacancies.length >= 25) {
          return prev;
        }
      }
      return {
        ...getCachedSnapshot(),
        vacancies: UK_JOB_VACANCIES,
      };
    }

    const combinedVacancies = dedupedLiveJobs;

    const now = new Date();
    let next: Date;
    if (process.env.GITHUB_ACTIONS === 'true') {
      next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 6, 5, 0, 0));
      if (next.getTime() <= now.getTime()) {
        next = new Date(next.getTime() + 24 * 60 * 60 * 1000);
      }
    } else {
      next = new Date(now.getTime() + 24 * 60 * 60 * 1000);
    }

    const snapshot: SyncedMarketSnapshot = {
      lastSyncAt: now.toISOString(),
      nextScheduledSyncAt: next.toISOString(),
      feeds: [
        atsResult.feed,
        nhsJobsResult.feed,
        joobleResult.feed,
        reedResult.feed,
        adzunaResult.feed,
        apifyLinkedInResult.feed,
        googleJobsResult.feed,
      ],
      apiUsage,
      vacancies: combinedVacancies,
    };

    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    fs.writeFileSync(CACHE_FILE, JSON.stringify(snapshot, null, 2), 'utf-8');

    return snapshot;
  } finally {
    syncInProgress = false;
  }
}

export function isSnapshotStale(snapshot: SyncedMarketSnapshot, maxAgeHours = 20): boolean {
  const ts = Date.parse(snapshot.lastSyncAt || '');
  if (!Number.isFinite(ts) || ts <= 0) return true;
  return Date.now() - ts > maxAgeHours * 60 * 60 * 1000;
}

export async function syncCacheFromRemoteIfNewer(): Promise<SyncedMarketSnapshot | null> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    const res = await fetch(`https://boundry.space/data/live-snapshot.json?t=${Date.now()}`, {
      cache: 'no-store',
      headers: { Accept: 'application/json', 'Cache-Control': 'no-cache' },
      signal: controller.signal,
    }).finally(() => clearTimeout(timer));
    if (!res.ok) return null;
    const remote = (await res.json()) as SyncedMarketSnapshot;
    if (!remote || !Array.isArray(remote.vacancies) || remote.vacancies.length < 25) {
      return null;
    }

    const local = getCachedSnapshot();
    const localMs = Date.parse(local.lastSyncAt || '') || 0;
    const remoteMs = Date.parse(remote.lastSyncAt || '') || 0;
    if (remoteMs > localMs) {
      if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
      }
      fs.writeFileSync(CACHE_FILE, JSON.stringify(remote, null, 2), 'utf-8');
      return remote;
    }
    return null;
  } catch {
    return null;
  }
}

const URL_ID_PARAMS = new Set([
  'id',
  'jobid',
  'job_id',
  'gh_jid',
  'ashby_jid',
  'vacancyid',
  'postingid',
  'token',
  'jk',
  'reqid',
  'rid',
]);

export function canonicalApplyUrl(raw?: string): string {
  if (!raw) return '';
  try {
    const u = new URL(raw);
    const idEntries: string[] = [];
    for (const [k, v] of u.searchParams.entries()) {
      const kl = k.toLowerCase();
      if (URL_ID_PARAMS.has(kl) && v.trim()) {
        idEntries.push(`${kl}=${v.trim().toLowerCase()}`);
      }
    }
    idEntries.sort();
    const cleanPath = u.pathname.replace(/\/+$/, '');
    if (cleanPath.length <= 2 && idEntries.length === 0) return '';
    const qs = idEntries.length > 0 ? `?${idEntries.join('&')}` : '';
    return `${u.hostname.replace(/^www\./, '').toLowerCase()}${cleanPath}${qs}`;
  } catch {
    return '';
  }
}

function mergeDuplicateIntoPrimary(primary: JobVacancy, duplicate: JobVacancy): void {
  if (
    (primary.salaryMinGbp == null || primary.salaryMaxGbp == null) &&
    duplicate.salaryMinGbp != null &&
    duplicate.salaryMaxGbp != null
  ) {
    primary.salaryMinGbp = duplicate.salaryMinGbp;
    primary.salaryMaxGbp = duplicate.salaryMaxGbp;
  }
  if (primary.clusterId === 'unspecified' && duplicate.clusterId !== 'unspecified') {
    primary.clusterId = duplicate.clusterId;
    primary.clusterName = duplicate.clusterName;
  }
  if (!primary.applyUrl && duplicate.applyUrl) {
    primary.applyUrl = duplicate.applyUrl;
  }
  if (!primary.visaSponsorship && duplicate.visaSponsorship) {
    primary.visaSponsorship = true;
  }
  if (duplicate.skills.length > 0) {
    const mergedSkills = new Set(primary.skills);
    for (const s of duplicate.skills) {
      if (s && !mergedSkills.has(s) && mergedSkills.size < 4) {
        mergedSkills.add(s);
      }
    }
    primary.skills = [...mergedSkills];
  }
}

// Deduplicate cross-board & same-board overlaps while preserving source priority:
// Direct ATS > NHS Jobs > Jooble > Reed > Adzuna > LinkedIn Apify > Google Jobs
export function deduplicateVacancies(rawLiveJobs: JobVacancy[]): JobVacancy[] {
  const normalizeTitleKey = (title: string) =>
    decodeHtmlEntities(title)
      .toLowerCase()
      .replace(/[–—]/g, '-')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();

  const normalizeEmployerKey = (employer: string) => {
    const clean = decodeHtmlEntities(employer)
      .toLowerCase()
      .replace(/&/g, ' and ')
      .replace(
        /\b(plc|ltd|limited|llc|inc|incorporated|corp|corporation|gmbh|ag|sa|bv|co|group|holdings|uk|europe|international|pharmaceuticals|pharmaceutical|pharma|therapeutics|biosciences|sciences|nhs foundation trust|nhs trust|foundation trust|trust)\b/g,
        ' '
      )
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
    return clean || employer.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  };

  const keptByRoleKey = new Map<string, JobVacancy[]>();
  const keptByUrl = new Map<string, JobVacancy>();
  const dedupedLiveJobs: JobVacancy[] = [];

  for (const sourceJob of rawLiveJobs) {
    const job: JobVacancy = { ...sourceJob, skills: [...sourceJob.skills] };
    const roleKey = `${normalizeTitleKey(job.title)}::${normalizeEmployerKey(job.employer)}`;
    const urlKey = canonicalApplyUrl(job.applyUrl);

    if (urlKey && keptByUrl.has(urlKey)) {
      mergeDuplicateIntoPrimary(keptByUrl.get(urlKey)!, job);
      continue;
    }

    const existingList = keptByRoleKey.get(roleKey) ?? [];
    const matchingExisting = existingList.find((existing) => {
      // Keep separate openings when both specify DIFFERENT UK clusters with different URLs
      const bothNamedDifferentClusters =
        existing.clusterId !== 'unspecified' &&
        job.clusterId !== 'unspecified' &&
        existing.clusterId !== job.clusterId;
      const existingUrl = canonicalApplyUrl(existing.applyUrl);
      if (bothNamedDifferentClusters && urlKey && existingUrl && urlKey !== existingUrl) {
        return false;
      }
      return true;
    });

    if (matchingExisting) {
      mergeDuplicateIntoPrimary(matchingExisting, job);
      if (urlKey && !keptByUrl.has(urlKey)) {
        keptByUrl.set(urlKey, matchingExisting);
      }
      continue;
    }

    existingList.push(job);
    keptByRoleKey.set(roleKey, existingList);
    if (urlKey) keptByUrl.set(urlKey, job);
    dedupedLiveJobs.push(job);
  }

  return dedupedLiveJobs;
}

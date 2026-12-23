import { ENVIRONMENT_CATEGORIES } from './classify.ts';

// What a stored fault means, in the words the owner reads: the app, the push notifications and Discord all
// take their text from here. The rule engine's suggested_action stays as the technical note.
export type PlainFault = 'extension' | 'other' | 'check';
export type PlainIssue = { title: string; what: string; todo: string; fault: PlainFault; fault_label: string };
export type PlainInput = { error_code: string; error_category: string; category: string; fault_origin: string; destination?: string };

type Copy = readonly [title: string, what: string, todo?: string];

const WAIT = 'Τίποτα. Σταματάει μόνο του όταν φτιάξει.';
const USER_SIDE = 'Τίποτα. Δεν διορθώνεται με νέα έκδοση.';
const LOOK = 'Στείλε το στον Claude με το κουμπί «Αντιγραφή» για να βρει την αιτία.';
const FIX = 'Θέλει διόρθωση στο extension. Στείλε το στον Claude με το κουμπί «Αντιγραφή».';

// The extension's error codes and the browsers' reasons for stopping a download.
const BY_CODE: Readonly<Record<string, Copy>> = {
  no_nmm_link: ['Το Nexus δεν έδωσε link για Vortex', 'Ο χρήστης πάτησε λήψη για Vortex, αλλά στην απάντηση του Nexus δεν βρέθηκε link.', LOOK],
  no_download_url: ['Το Nexus δεν έδωσε link για κατέβασμα', 'Ο χρήστης πάτησε λήψη, αλλά στην απάντηση του Nexus δεν βρέθηκε link για το αρχείο.', LOOK],
  timeout: ['Το Nexus άργησε να απαντήσει', 'Το extension περίμενε την απάντηση του Nexus και σταμάτησε όταν πέρασε ο χρόνος.', WAIT],
  network_error: ['Δεν βρέθηκε σύνδεση με το Nexus', 'Κόπηκε το ίντερνετ του χρήστη ή κάτι στον υπολογιστή του μπλόκαρε τη σύνδεση.', USER_SIDE],
  request_failed: ['Απέτυχε ένα αίτημα κατεβάσματος', 'Κάτι πήγε στραβά την ώρα που το extension ετοίμαζε το κατέβασμα.', LOOK],
  background_error: ['Σφάλμα μέσα στο extension', 'Έσπασε το κομμάτι του extension που τρέχει στο παρασκήνιο και κρατάει την ουρά.', FIX],
  uncaught_exception: ['Σφάλμα μέσα στο extension', 'Ένα κομμάτι του κώδικα σταμάτησε ξαφνικά.', FIX],
  unhandled_rejection: ['Σφάλμα μέσα στο extension', 'Μια εργασία του extension απέτυχε χωρίς να το χειριστεί κανείς.', FIX],
  popup_error: ['Σφάλμα στο παράθυρο του extension', 'Κάτι δεν δούλεψε στο μικρό παράθυρο που ανοίγει από το εικονίδιο.', FIX],
  queue_item_failed: ['Δεν κατέβηκε αρχείο από collection', 'Ένα αρχείο της ουράς απέτυχε, και μετά τις προσπάθειες που κάνει μόνο του το extension.', LOOK],
  page_request_failed: ['Δεν άνοιξε η σελίδα του αρχείου', 'Η ουρά ζήτησε από το Nexus τη σελίδα ενός αρχείου και δεν την πήρε.', LOOK],
  server_error: ['Πρόβλημα στο Nexus', 'Το Nexus απάντησε με σφάλμα ή δεν μπορούσε να το φτάσει το Cloudflare. Γίνεται όταν το Nexus είναι πεσμένο.', WAIT],
  nexus_page_changed: ['Η σελίδα του Nexus φαίνεται αλλιώς', 'Το extension δεν βρήκε στη σελίδα αυτό που περίμενε. Ίσως το Nexus την άλλαξε.', LOOK],
  nexus_api_changed: ['Το Nexus απάντησε με άλλον τρόπο', 'Η απάντηση για μια collection δεν είχε αυτό που περίμενε το extension. Ίσως το Nexus την άλλαξε.', LOOK],
  invalid_response: ['Παράξενη απάντηση από το Nexus', 'Το extension δεν μπόρεσε να διαβάσει την απάντηση του Nexus.', LOOK],
  short_file: ['Το αρχείο κατέβηκε μισό', 'Το κατέβασμα σταμάτησε πριν έρθει όλο το αρχείο.', LOOK],
  empty_file: ['Το αρχείο κατέβηκε άδειο', 'Το κατέβασμα τελείωσε αλλά το αρχείο δεν είχε τίποτα μέσα.', LOOK],
  not_a_file: ['Ήρθε σελίδα αντί για αρχείο', 'Το Nexus έστειλε μια σελίδα στη θέση του αρχείου. Συνήθως ζητάει σύνδεση ή έλεγχο.', LOOK],
  download_not_started: ['Ο browser δεν ξεκίνησε το κατέβασμα', 'Το extension έδωσε το αρχείο στον browser και εκείνος αρνήθηκε.', LOOK],
  previous_download_not_retired: ['Ένα παλιό κατέβασμα εμποδίζει την collection', 'Ένα προηγούμενο κατέβασμα δεν έκλεισε και η collection δεν μπορούσε να ξεκινήσει.', LOOK],
  unsafe_download_url: ['Ύποπτο link κατεβάσματος', 'Το Nexus έδωσε link σε διεύθυνση που το extension δεν αναγνωρίζει, και δεν το άνοιξε.', LOOK],
  rate_limited: ['Πάρα πολλά αιτήματα στο Nexus', 'Το Nexus ζήτησε να περιμένει λίγο ο χρήστης.', WAIT],
  access_denied: ['Το Nexus δεν επέτρεψε το κατέβασμα', 'Ο λογαριασμός του χρήστη δεν έχει πρόσβαση σε αυτό το αρχείο.', USER_SIDE],
  account_suspended: ['Το Nexus σταμάτησε για λίγο τις λήψεις', 'Το Nexus έβαλε παύση στον λογαριασμό του χρήστη, συνήθως μετά από πολλές λήψεις μαζί.', USER_SIDE],
  file_not_found: ['Το αρχείο δεν υπάρχει πια', 'Το αρχείο αφαιρέθηκε από το Nexus ή το link ήταν παλιό.', USER_SIDE],
  mod_unavailable: ['Το mod δεν υπάρχει πια', 'Ο δημιουργός ή το Nexus έκρυψε ή έσβησε το mod.', USER_SIDE],
  moderation_hold: ['Το αρχείο περιμένει έλεγχο του Nexus', 'Το Nexus ελέγχει το αρχείο και δεν επιτρέπει ακόμα να κατέβει.', USER_SIDE],
  file_flagged: ['Το Nexus σταμάτησε αυτό το αρχείο', 'Το Nexus σημείωσε το αρχείο ως ύποπτο και δεν το δίνει.', USER_SIDE],
  missing_file: ['Δεν είχε διαλεχτεί αρχείο', 'Ο χρήστης πάτησε λήψη χωρίς να έχει ανοίξει συγκεκριμένο αρχείο.', LOOK],
  invalid_request: ['Λάθος στοιχεία στο αίτημα', 'Το extension ζήτησε κάτι που το Nexus δεν κατάλαβε.', LOOK],
  jdownloader_unreachable: ['Δεν απάντησε το JDownloader', 'Το link στάλθηκε, αλλά το πρόγραμμα δεν επιβεβαίωσε ότι το πήρε.', LOOK],
  save_failed: ['Δεν αποθηκεύτηκε το αρχείο', 'Ο δίσκος ήταν γεμάτος ή ο φάκελος δεν δεχόταν αρχεία.', USER_SIDE],
  requires_login: ['Ο χρήστης δεν είχε συνδεθεί στο Nexus', 'Το κατέβασμα θέλει συνδεδεμένο λογαριασμό.', USER_SIDE],
  cloudflare: ['Το Nexus ζήτησε έλεγχο browser', 'Βγήκε ο έλεγχος «είσαι άνθρωπος;» και το κατέβασμα σταμάτησε εκεί.', USER_SIDE],
  CRASH: ['Ο browser σταμάτησε το κατέβασμα', 'Ο browser το έκοψε χωρίς να πει γιατί. Ο Firefox το κάνει και όταν μπλοκάρει ένα αρχείο.', USER_SIDE],
  NETWORK_FAILED: ['Κόπηκε το ίντερνετ στο κατέβασμα', 'Ο browser σταμάτησε το κατέβασμα γιατί χάθηκε η σύνδεση.', USER_SIDE],
  NETWORK_TIMEOUT: ['Το κατέβασμα κόλλησε', 'Ο browser σταμάτησε το κατέβασμα γιατί δεν ερχόταν τίποτα.', USER_SIDE],
  NETWORK_DISCONNECTED: ['Κόπηκε το ίντερνετ στο κατέβασμα', 'Ο χρήστης έμεινε χωρίς σύνδεση την ώρα που κατέβαζε.', USER_SIDE],
  NETWORK_SERVER_DOWN: ['Δεν απαντούσε ο server του αρχείου', 'Ο browser δεν μπόρεσε να φτάσει τον server που έχει το αρχείο.', WAIT],
  SERVER_FAILED: ['Ο server του αρχείου απάντησε με σφάλμα', 'Ο browser ζήτησε το αρχείο και ο server του Nexus αρνήθηκε.', LOOK],
  SERVER_FORBIDDEN: ['Έληξε το link του αρχείου', 'Ο server δεν δέχτηκε το link. Τα link του Nexus λήγουν μετά από λίγο.', LOOK],
  SERVER_UNAUTHORIZED: ['Έληξε το link του αρχείου', 'Ο server δεν δέχτηκε το link. Τα link του Nexus λήγουν μετά από λίγο.', LOOK],
  SERVER_BAD_CONTENT: ['Το αρχείο δεν υπήρχε στον server', 'Ο browser ζήτησε το αρχείο και ο server είπε ότι δεν υπάρχει.', LOOK],
  FILE_VIRUS_INFECTED: ['Το antivirus έσβησε το αρχείο', 'Το antivirus ή ο browser θεώρησε το αρχείο επικίνδυνο και το αφαίρεσε.', USER_SIDE],
  FILE_BLOCKED: ['Ο browser μπλόκαρε το αρχείο', 'Μια ρύθμιση ασφαλείας στον υπολογιστή του χρήστη δεν επέτρεψε το αρχείο.', USER_SIDE],
  FILE_SECURITY_CHECK_FAILED: ['Δεν πέρασε ο έλεγχος ασφαλείας', 'Ο browser δεν μπόρεσε να ελέγξει το αρχείο και το μπλόκαρε.', USER_SIDE],
  FILE_FAILED: ['Ο browser δεν μπόρεσε να γράψει το αρχείο', 'Κάτι στον δίσκο ή στον φάκελο του χρήστη εμπόδισε το αρχείο.', LOOK],
  PIPELINE_TEST: ['Δοκιμαστική αναφορά', 'Δοκιμή για να φανεί αν φτάνουν οι αναφορές στην εφαρμογή.', 'Τίποτα. Είναι δοκιμή.']
};

// What the rule engine found, for a code that has no text of its own.
const BY_CATEGORY: Readonly<Record<string, Copy>> = {
  SECURITY_BLOCK: ['Μπλοκάρισμα ασφαλείας', 'Το antivirus ή ο browser του χρήστη μπλόκαρε το αρχείο.', USER_SIDE],
  EXTENSION_CONFLICT: ['Μπλέχτηκε άλλο extension', 'Ένα άλλο extension στον browser του χρήστη πήρε τον έλεγχο των κατεβασμάτων.', USER_SIDE],
  HANDOFF_FAILURE: ['Δεν άνοιξε το Vortex', 'Το link δόθηκε, αλλά το πρόγραμμα δεν το πήρε. Συνήθως το Vortex ή το MO2 δεν είναι ανοιχτό.', USER_SIDE],
  API_RATE_LIMIT: BY_CODE.rate_limited!,
  UPSTREAM_SERVER_ERROR: BY_CODE.server_error!,
  API_SCHEMA_MISMATCH: BY_CODE.nexus_api_changed!,
  DOM_SELECTOR_MISSING: BY_CODE.nexus_page_changed!,
  NETWORK_UNREACHABLE: BY_CODE.network_error!,
  NETWORK_TIMEOUT: BY_CODE.timeout!,
  BROWSER_STOPPED: BY_CODE.CRASH!,
  NEXUS_NO_LINK: BY_CODE.no_download_url!,
  EXTENSION_ERROR: BY_CODE.uncaught_exception!
};

// Codes that only say something failed. Where the rules found the cause outside the extension, that is the text.
const GENERIC = new Set(['request_failed', 'queue_item_failed', 'page_request_failed', 'invalid_response', 'background_error',
  'uncaught_exception', 'unhandled_rejection', 'popup_error', 'FILE_FAILED', 'SERVER_FAILED']);
const UNKNOWN: Copy = ['Άγνωστο σφάλμα', 'Το extension έγραψε ένα σφάλμα που δεν έχει ακόμα εξήγηση εδώ.', LOOK];
// Several installations within minutes miss the same thing: the site changed, whatever each one's code says.
const NEXUS_CHANGED: Copy = ['Μάλλον άλλαξε η σελίδα του Nexus', 'Πολλοί χρήστες μαζί δεν βρίσκουν κάτι που υπήρχε στη σελίδα του Nexus.', 'Θέλει γρήγορα νέα έκδοση. Στείλε το στον Claude με το κουμπί «Αντιγραφή».'];

export const FAULT_LABELS: Readonly<Record<PlainFault, string>> = {
  extension: 'Φταίει το extension', other: 'Δεν φταίει το extension', check: 'Θέλει έλεγχο'
};

/** Whether a release could fix it. What it cannot is shown apart and never sends a notification. */
export function isOwnProblem(category: string): boolean {
  return !ENVIRONMENT_CATEGORIES.includes(category);
}

export function isTestReport(value: { error_code: string }): boolean {
  return value.error_code === 'PIPELINE_TEST';
}

const own = <T>(table: Readonly<Record<string, T>>, key: string): T | undefined => Object.hasOwn(table, key) ? table[key] : undefined;

export function plainIssue(value: PlainInput): PlainIssue {
  const fault: PlainFault = !isOwnProblem(value.category) ? 'other' : value.fault_origin === 'extension_bug' ? 'extension' : 'check';
  // Codes arrive as the extension wrote them; the rule engine compares them without case, so does this.
  const byCode = own(BY_CODE, value.error_code) ?? own(BY_CODE, value.error_code.toLowerCase()) ?? own(BY_CODE, value.error_code.toUpperCase());
  const copy = value.category === 'UPSTREAM_BREAKING_CHANGE' ? NEXUS_CHANGED
    : fault === 'other' && GENERIC.has(value.error_code) ? own(BY_CATEGORY, value.category) ?? UNKNOWN
    : byCode ?? own(BY_CATEGORY, value.category) ?? own(BY_CODE, value.error_category) ?? UNKNOWN;
  const [title, what, todo = LOOK] = copy;
  // The same code can have another cause: one the rules found outside the extension needs nothing done.
  return { title, what, todo: fault === 'other' && (todo === LOOK || todo === FIX) ? USER_SIDE : todo, fault, fault_label: FAULT_LABELS[fault] };
}

const fold = (value: string): string => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replaceAll('ς', 'σ');
/** The codes whose text has these words, so a search in the app finds what the app shows. */
export function codesMatching(search: string): string[] {
  const wanted = fold(search.trim());
  if (!wanted) return [];
  return Object.entries(BY_CODE).filter(([, [title, what]]) => fold(`${title} ${what}`).includes(wanted)).map(([code]) => code);
}

const BROWSERS: Readonly<Record<string, string>> = { chrome: 'Chrome', edge: 'Edge', firefox: 'Firefox', safari: 'Safari', opera: 'Opera', brave: 'Brave', other: 'Άλλος browser' };
export const browserName = (value: string): string => own(BROWSERS, value) ?? value;

export const times = (count: number): string => `${greekNumber(count)} ${count === 1 ? 'φορά' : 'φορές'}`;
export const users = (count: number): string => `${greekNumber(count)} ${count === 1 ? 'χρήστης' : 'χρήστες'}`;
export const greekNumber = (value: number): string => String(Math.trunc(value)).replace(/\B(?=(\d{3})+$)/g, '.');

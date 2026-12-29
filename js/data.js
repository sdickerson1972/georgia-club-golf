// ── Course Data ────────────────────────────────────────────────────────────────
const COURSES = {
  Red: {
    name: 'Red Nine', color: '#c0392b',
    par:  [5,4,3,4,4,5,4,3,4],
    hdcp: [5,7,8,6,2,3,1,9,4],
    yards: {
      Black:  [510,350,227,378,463,604,453,184,429],
      Silver: [497,323,178,355,422,554,398,160,410],
      White:  [480,298,154,312,398,530,375,136,377]
    }
  },
  Black: {
    name: 'Black Nine', color: '#2c3e50',
    par:  [5,3,4,4,4,4,5,3,4],
    hdcp: [6,9,1,7,3,2,5,8,4],
    yards: {
      Black:  [562,136,482,385,440,455,628,183,414],
      Silver: [507,122,437,365,391,410,578,168,394],
      White:  [485,109,414,348,365,384,554,146,369]
    }
  },
  Silver: {
    name: 'Silver Nine', color: '#607d8b',
    par:  [5,4,3,4,4,3,5,3,4],
    hdcp: [1,2,6,4,7,9,3,8,5],
    yards: {
      Black:  [604,429,249,444,387,167,557,189,402],
      Silver: [554,410,194,435,368,150,536,168,379],
      White:  [530,382,166,404,345,129,511,143,354]
    }
  }
};

const TEE_COLORS = { Black: '#212121', Silver: '#9e9e9e', White: '#bdbdbd' };
const ADMIN_PIN  = 'Elite';

// ── Scoring helpers ────────────────────────────────────────────────────────────
function getPoints(score, par) {
  if (!score || score <= 0) return null;
  const d = score - par;
  if (d <= -2) return 8;
  if (d === -1) return 4;
  if (d ===  0) return 2;
  if (d ===  1) return 1;
  return 0;
}

function getScoreClass(score, par) {
  if (!score) return '';
  const d = score - par;
  if (d <= -2) return 's-eagle';
  if (d === -1) return 's-birdie';
  if (d ===  0) return '';
  if (d ===  1) return 's-bogey';
  return 's-double';
}

function getScoreLabel(score, par) {
  if (!score) return '';
  const d = score - par;
  if (d <= -2) return 'Eagle' + (d < -2 ? '+' : '');
  if (d === -1) return 'Birdie';
  if (d ===  0) return 'Par';
  if (d ===  1) return 'Bogey';
  if (d ===  2) return 'Double';
  return '+' + d;
}

// ── Handicap / stroke helpers ──────────────────────────────────────────────────
// Nine 1 holes map to odd overall handicaps  (holeHdcp 1→1, 2→3, 3→5 …)
// Nine 2 holes map to even overall handicaps (holeHdcp 1→2, 2→4, 3→6 …)
function getOverallHdcp(nineIndex, holeHdcp) {
  return nineIndex === 0 ? holeHdcp * 2 - 1 : holeHdcp * 2;
}

function playerGetsStroke(playerHdcp, overallHdcp) {
  return playerHdcp >= overallHdcp;
}

// Returns full 18-hole arrays for a round given two nines
function getRoundArrays(nine1, nine2) {
  const pars  = [...COURSES[nine1].par,  ...COURSES[nine2].par];
  const hdcps = [...nineOverallHdcps(nine1, 0), ...nineOverallHdcps(nine2, 1)];
  return { pars, hdcps };
}

// Normalize Firebase arrays — Firebase stores arrays as objects {"0":{...},"1":{...}}
function normalizeArray(val) {
  if (!val) return [];
  if (Array.isArray(val)) return val;
  return Object.keys(val).sort((a,b)=>parseInt(a)-parseInt(b)).map(k=>val[k]);
}

// Today's date string YYYY-MM-DD in local time (not UTC)
function todayStr() {
  const d = new Date();
  const yr  = d.getFullYear();
  const mo  = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${yr}-${mo}-${day}`;
}

// ── Multiple courses ───────────────────────────────────────────────────────────
// Georgia Club (three nines) is the default. Other courses are standard 18-hole
// courses. Each 18-hole course is registered as two "virtual nines" in COURSES
// (key "<id>:F" and "<id>:B") so the rest of the app keeps working unchanged.
const DEFAULT_COURSE_ID = 'georgia';

// Full-course definition:
// { id, name, tees:[{name,color,set}], defaultTee, par:[18], sets:{M:[18],L:[18]}, yards:{tee:[18]} }
const BUILTIN_FULL_COURSES = [
  {
    id: 'tpc-lv', name: 'TPC Las Vegas', defaultTee: 'White',
    par: [4,3,4,5,4,5,3,4,4, 4,4,3,4,4,5,3,4,4],
    sets: {
      'TPC/Blue':    [17,5,1,11,15,9,7,3,13, 12,4,18,2,16,6,14,8,10],
      'Blended/White':[17,11,5,15,7,1,9,3,13, 6,10,18,8,14,2,16,4,12],
      'Ladies':      [15,17,7,5,11,1,13,3,9, 10,6,16,8,12,2,18,4,14]
    },
    tees: [
      { name:'TPC',            color:'#c9a227', set:'TPC/Blue' },
      { name:'Blue',           color:'#1565c0', set:'TPC/Blue' },
      { name:'Blended',        color:'#64b5f6', set:'Blended/White' },
      { name:'White',          color:'#bdbdbd', set:'Blended/White' },
      { name:'Forward Blended',color:'#e57373', set:'Ladies' },
      { name:'Red',            color:'#c62828', set:'Ladies' }
    ],
    yards: {
      'TPC':   [355,193,458,541,367,595,203,454,346, 418,444,173,437,347,604,200,436,445],
      'Blue':  [347,184,447,515,358,581,187,428,338, 406,427,141,402,326,591,187,422,412],
      'Blended':[347,149,362,515,358,538,162,373,338, 406,353,141,342,326,520,157,422,412],
      'White': [296,149,362,470,338,538,162,373,301, 353,353,114,342,316,520,157,371,352],
      'Forward Blended':[296,149,362,470,249,430,162,373,301, 269,353,114,342,258,520,157,371,281],
      'Red':   [271,103,320,427,249,430,112,288,246, 269,325,91,304,258,472,97,326,281]
    }
  },
  {
    id: 'revere-lex', name: 'Revere Golf Club – Lexington', defaultTee: 'Silver',
    par: [4,5,4,3,4,4,5,3,4, 4,5,4,3,4,4,5,3,4],
    sets: {
      'Men':   [18,16,2,14,10,6,8,12,4, 3,5,13,17,1,11,9,15,7],
      'Ladies':[13,9,5,17,11,1,3,15,7, 14,12,6,16,2,10,4,18,8]
    },
    tees: [
      { name:'Black',      color:'#212121', set:'Men' },
      { name:'Gold',       color:'#f2c200', set:'Men' },
      { name:'Silver',     color:'#9e9e9e', set:'Men' },
      { name:'Silver (L)', color:'#9e9e9e', set:'Ladies', yardsFrom:'Silver' },
      { name:'Bronze',     color:'#b0763a', set:'Ladies' }
    ],
    yards: {
      'Black': [390,591,442,182,400,384,489,223,444, 379,625,422,238,422,361,534,166,431],
      'Gold':  [371,561,416,161,377,349,459,181,400, 358,580,398,203,385,342,511,139,399],
      'Silver':[333,511,378,130,332,320,432,154,363, 312,528,384,169,361,308,453,122,351],
      'Bronze':[294,474,338,96,305,291,392,116,318, 275,450,320,124,320,265,405,108,325]
    }
  },
  {
    id: 'reflection-bay', name: 'Reflection Bay', defaultTee: 'White',
    par: [4,4,3,4,4,5,4,3,5, 4,4,5,3,5,4,4,3,4],
    sets: {
      'Men':   [3,9,15,13,1,5,17,7,11, 6,14,18,8,12,2,4,16,10],
      'Women': [3,7,17,11,1,5,15,13,9, 8,16,18,6,10,2,4,12,14]
    },
    tees: [
      { name:'Gold',       color:'#f2c200', set:'Men' },
      { name:'Black',      color:'#212121', set:'Men' },
      { name:'White',      color:'#bdbdbd', set:'Men' },
      { name:'White (W)',  color:'#bdbdbd', set:'Women', yardsFrom:'White' },
      { name:'Combo',      color:'#7cb342', set:'Men' },
      { name:'Silver',     color:'#9e9e9e', set:'Men' },
      { name:'Silver (W)', color:'#9e9e9e', set:'Women', yardsFrom:'Silver' },
      { name:'Bronze',     color:'#b0763a', set:'Women' }
    ],
    yards: {
      'Gold':  [393,389,223,414,457,544,442,164,561, 424,412,596,179,528,455,452,199,429],
      'Black': [382,375,204,407,436,527,415,158,531, 389,401,559,163,512,430,405,182,386],
      'White': [363,325,193,386,406,512,390,148,502, 379,318,519,150,494,391,380,166,369],
      'Combo': [294,312,193,386,387,497,390,135,502, 325,318,519,126,494,366,348,166,369],
      'Silver':[294,312,180,373,387,497,329,135,488, 325,305,472,126,479,366,348,144,331],
      'Bronze':[271,254,153,301,324,403,292,121,448, 289,271,416,120,455,327,300,132,289]
    }
  }
];

// All full courses currently known (built-in + custom loaded from Firebase)
let FULL_COURSES = {};

function nineKey(courseId, half) { return courseId + ':' + (half === 0 ? 'F' : 'B'); }

function registerFullCourse(def) {
  if (!def || !def.id || !def.par) return;
  def.par = normalizeArray(def.par);
  if (def.par.length !== 18) return;
  FULL_COURSES[def.id] = def;
  const tees = normalizeArray(def.tees);
  tees.forEach(t => { if (t && t.name && !TEE_COLORS[t.name]) TEE_COLORS[t.name] = t.color || '#bbb'; });
  const sets = def.sets || {};
  const primarySetName = (tees[0] && tees[0].set && sets[tees[0].set]) ? tees[0].set : Object.keys(sets)[0];
  const primary = normalizeArray(sets[primarySetName]);
  [0, 1].forEach(half => {
    const sl = a => normalizeArray(a).slice(half * 9, half * 9 + 9);
    const yards = {}, teeSet = {};
    tees.forEach(t => {
      const src = (def.yards && (def.yards[t.name] || def.yards[t.yardsFrom])) || [];
      yards[t.name] = sl(src);
      teeSet[t.name] = t.set;
    });
    const setsHalf = {};
    Object.keys(sets).forEach(k => { setsHalf[k] = sl(sets[k]); });
    COURSES[nineKey(def.id, half)] = {
      name: def.name + (half === 0 ? ' – Front' : ' – Back'),
      short: half === 0 ? 'Front' : 'Back',
      color: half === 0 ? '#2e7d32' : '#00695c',
      par: sl(def.par),
      hdcp: sl(primary),          // overall (1-18) hole handicaps, primary set
      overall: true, courseId: def.id,
      hdcpSets: setsHalf, teeSet, yards
    };
  });
}

function registerAllBuiltins() { BUILTIN_FULL_COURSES.forEach(registerFullCourse); }
registerAllBuiltins();

function isFullCourseNine(nine) { return !!(COURSES[nine] && COURSES[nine].overall); }

function courseIdOfNine(nine) {
  return isFullCourseNine(nine) ? COURSES[nine].courseId : DEFAULT_COURSE_ID;
}

// Course list for pickers: Georgia first (default), then the rest alphabetically
function getCourseList() {
  const rest = Object.values(FULL_COURSES)
    .map(c => ({ id: c.id, name: c.name }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return [{ id: DEFAULT_COURSE_ID, name: 'The Georgia Club' }].concat(rest);
}

function getCourseTees(courseId) {
  if (courseId === DEFAULT_COURSE_ID) return ['White', 'Silver', 'Black'];
  const c = FULL_COURSES[courseId];
  return c ? normalizeArray(c.tees).map(t => t.name) : ['White', 'Silver', 'Black'];
}

function getDefaultTee(courseId, preferred) {
  const tees = getCourseTees(courseId);
  if (preferred && tees.indexOf(preferred) >= 0) return preferred;
  if (courseId === DEFAULT_COURSE_ID) return 'White';
  const c = FULL_COURSES[courseId];
  return (c && c.defaultTee && tees.indexOf(c.defaultTee) >= 0) ? c.defaultTee : tees[0];
}

// Overall (1-18) hole handicaps for one nine, for display (primary set)
function nineOverallHdcps(nine, nineIdx) {
  const C = COURSES[nine];
  return C.overall ? C.hdcp.slice() : C.hdcp.map(h => getOverallHdcp(nineIdx, h));
}

// 18 overall hole handicaps that apply to a specific player's tee
function getPlayerHoleHdcps(nine1, nine2, tee) {
  const C1 = COURSES[nine1], C2 = COURSES[nine2];
  if (C1 && C2 && C1.overall && C2.overall) {
    const set = C1.teeSet && C1.teeSet[tee];
    if (set && C1.hdcpSets[set] && C2.hdcpSets[set]) {
      return C1.hdcpSets[set].concat(C2.hdcpSets[set]);
    }
  }
  return getRoundArrays(nine1, nine2).hdcps;
}

// Short label for a round, e.g. "Red + Black" or "TPC Las Vegas"
function roundLabel(nine1, nine2) {
  if (isFullCourseNine(nine1) && isFullCourseNine(nine2) && COURSES[nine1].courseId === COURSES[nine2].courseId) {
    return FULL_COURSES[COURSES[nine1].courseId].name;
  }
  return nineName(nine1) + ' + ' + nineName(nine2);
}

function nineName(nine) {
  return isFullCourseNine(nine) ? (FULL_COURSES[COURSES[nine].courseId].name + ' ' + COURSES[nine].short) : nine;
}

function nineShort(nine) { return (COURSES[nine] && COURSES[nine].short) || nine; }

// ── App State ──────────────────────────────────────────────────────────────────
const state = {
  screen: 'home',
  adminUnlocked: false,
  date: todayStr(),
  courseId: 'georgia',
  nine1: 'Red', nine2: 'Black',
  groupId: 'Group 1',
  groupPlayers: [],
  scores: {},
  roster: [],
  todayGroups: {},
  saveIndicator: '',
  lastUpdated: null,
  lbListener: null,
  lbDate: null,   // date shown on leaderboard (defaults to today on open)
};

// ── Local session persistence ──────────────────────────────────────────────────
// Saves the active round to localStorage so reopening the app or visiting the
// leaderboard and coming back doesn't lose the group setup or scores.
const SESSION_KEY = 'gc_active_round';

function saveSession() {
  try {
    const session = {
      date:         state.date,
      nine1:        state.nine1,
      nine2:        state.nine2,
      groupId:      state.groupId,
      groupPlayers: state.groupPlayers,
      scores:       state.scores,
    };
    localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  } catch (e) { console.warn('Session save failed:', e); }
}

function loadSession() {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return false;
    const s = JSON.parse(raw);
    // Only restore if it's from today
    if (s.date !== todayStr()) {
      localStorage.removeItem(SESSION_KEY);
      return false;
    }
    state.date         = s.date;
    state.nine1        = s.nine1;
    state.nine2        = s.nine2;
    state.courseId     = courseIdOfNine(s.nine1);
    state.groupId      = s.groupId;
    state.groupPlayers = s.groupPlayers || [];
    state.scores       = s.scores || {};
    return state.groupPlayers.length > 0;
  } catch (e) { return false; }
}

function clearSession() {
  try { localStorage.removeItem(SESSION_KEY); } catch (e) {}
}

// ── Firebase helpers ───────────────────────────────────────────────────────────
const FB = {
  rosterKey: () => 'roster',
  groupsKey:  (date) => `rounds/${date}`,
  groupKey:   (date, gid) => `rounds/${date.replace(/\//g,'-')}/${gid.replace(/[\s.#$\[\]\/]/g,'_')}`,

  async saveRoster(roster) {
    await window._dbSet(window._dbRef(window._db, FB.rosterKey()), roster);
  },
  async updateDefaultHdcp(rosterId, hdcp) {
    if (rosterId === null || rosterId === undefined) return;
    const list = normalizeArray(state.roster);
    const idx = list.findIndex(r => r && r.id === rosterId);
    if (idx < 0) return;
    if (list[idx].hdcp === hdcp) return;
    list[idx].hdcp = hdcp;
    state.roster = list;
    try {
      await window._dbSet(window._dbRef(window._db, 'roster/' + idx + '/hdcp'), hdcp);
    } catch (e) { console.warn('Default handicap update failed', e); }
  },
  async loadCourses() {
    try {
      const snap = await window._dbGet(window._dbRef(window._db, 'courses'));
      if (!snap.exists()) return;
      Object.values(snap.val()).forEach(def => { try { registerFullCourse(def); } catch (e) { console.warn('Bad course', e); } });
    } catch (e) { console.warn('Could not load courses:', e); }
  },
  async saveCourse(def) {
    await window._dbSet(window._dbRef(window._db, 'courses/' + def.id), def);
  },
  async deleteCourse(id) {
    await window._dbSet(window._dbRef(window._db, 'courses/' + id), null);
  },
  async loadRoster() {
    const snap = await window._dbGet(window._dbRef(window._db, FB.rosterKey()));
    return snap.exists() ? snap.val() : [];
  },
  async saveGroup(date, groupId, data) {
    await window._dbSet(window._dbRef(window._db, FB.groupKey(date, groupId)), {
      ...data, updatedAt: Date.now()
    });
  },
  async deleteGroup(date, groupId) {
    await window._dbRemove(window._dbRef(window._db, FB.groupKey(date, groupId)));
  },
  // Reserve a group slot immediately so other devices see it as taken
  async claimGroup(date, groupId) {
    const key = FB.groupKey(date, groupId);
    // Only write if not already claimed by someone else
    const snap = await window._dbGet(window._dbRef(window._db, key));
    if (snap.exists()) return false; // already taken
    await window._dbSet(window._dbRef(window._db, key), {
      groupId, claimed: true, claimedAt: Date.now(),
      nine1: null, nine2: null, players: [], scores: {}
    });
    return true;
  },
  async saveGroupData(date, groupId, data) {
    await window._dbSet(window._dbRef(window._db, FB.groupKey(date, groupId)), data);
  },
  async loadGroups(date) {
    const snap = await window._dbGet(window._dbRef(window._db, FB.groupsKey(date)));
    return snap.exists() ? snap.val() : {};
  },
  subscribeGroups(date, callback) {
    const r = window._dbRef(window._db, FB.groupsKey(date));
    return window._dbOnValue(r, snap => callback(snap.exists() ? snap.val() : {}));
  }
};

// ── Render ─────────────────────────────────────────────────────────────────────
function render() {
  const app = document.getElementById('app');
  switch (state.screen) {
    case 'home':
      app.innerHTML = renderHome(state.groupPlayers.length > 0, state.todayGroups); break;
    case 'admin':
      app.innerHTML = state.adminUnlocked ? renderAdmin(state.roster, state.todayGroups) : renderAdminLock(); break;
    case 'setup':
      app.innerHTML = renderSetup(state, state.roster); break;
    case 'scoring':
      app.innerHTML = renderScoring(state); break;
    case 'leaderboard':
      app.innerHTML = renderLeaderboard(state.todayGroups, state.groupId, state.lastUpdated, state.lbDate || todayStr());
      startLbListener(); break;
  }
  attachListeners();
}

// ── Firebase live listener for leaderboard ─────────────────────────────────────
function startLbListener() {
  stopLbListener();
  if (!window._firebaseReady) return;
  // Only auto-subscribe for live updates when viewing today's round
  const viewDate = state.lbDate || todayStr();
  if (viewDate !== todayStr()) return;
  state.lbListener = FB.subscribeGroups(viewDate, (groups) => {
    state.todayGroups = groups || {};
    state.lastUpdated = Date.now();
    if (state.screen === 'leaderboard') {
      try {
        const standings = document.getElementById('pane-standings');
        const skinsPane = document.getElementById('pane-skins');
        if (standings) standings.innerHTML = renderStandings(state.todayGroups, state.groupId);
        if (skinsPane)  skinsPane.innerHTML = renderSkinsTab(state.todayGroups);
        const p = document.querySelector('.header p');
        if (p) p.innerHTML = `Updated ${new Date().toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})} · auto-refreshing`;
      } catch(e) { console.error('Leaderboard live update error:', e); }
    }
  });
}

function stopLbListener() {
  if (typeof state.lbListener === 'function') { state.lbListener(); state.lbListener = null; }
}

// ── Event Listeners ────────────────────────────────────────────────────────────
function attachListeners() {
  const on = (id, ev, fn) => { const el = document.getElementById(id); if (el) el.addEventListener(ev, fn); };

  // ── Home ────────────────────────────────────────────────────────────────────
  on('btn-score', 'click', async () => {
    stopLbListener();
    if (state.groupPlayers.length === 0) { state.courseId = DEFAULT_COURSE_ID; state.nine1 = 'Red'; state.nine2 = 'Black'; }
    // Load today's groups so we can filter out already-assigned players and groups
    try { state.todayGroups = await FB.loadGroups(state.date); } catch(e) { state.todayGroups = {}; }
    // Auto-assign first available group name if current is already taken
    const allGroupNames = ['Group 1','Group 2','Group 3','Group 4','Group 5','Group 6','Group 7','Group 8'];
    const takenGroups = new Set(
      Object.values(state.todayGroups)
        .filter(g => g.groupId !== state.groupId)
        .map(g => g.groupId)
    );
    if (takenGroups.has(state.groupId)) {
      const firstFree = allGroupNames.find(g => !takenGroups.has(g));
      if (firstFree) state.groupId = firstFree;
    }
    // Claim this group in Firebase immediately so other devices see it as taken
    try {
      const claimed = await FB.claimGroup(state.date, state.groupId);
      if (!claimed) {
        // Someone else just claimed it — find next available
        await (async () => {
          state.todayGroups = await FB.loadGroups(state.date);
          const nowTaken = new Set(Object.values(state.todayGroups).map(g=>g.groupId));
          const nextFree = allGroupNames.find(g => !nowTaken.has(g));
          if (nextFree) {
            state.groupId = nextFree;
            await FB.claimGroup(state.date, state.groupId);
          }
        })();
      }
      state.todayGroups = await FB.loadGroups(state.date);
    } catch(e) { console.warn('Could not claim group:', e); }
    state.screen = 'setup'; render();
  });
  on('btn-resume', 'click', async () => {
    stopLbListener();
    try { state.todayGroups = await FB.loadGroups(todayStr()); } catch(e) {}
    state.screen = 'scoring'; render();
  });
  on('btn-end-round', 'click', async () => {
    if (confirm('End the current round? This will clear your group and scores.')) {
      clearSession();
      state.groupPlayers = [];
      state.scores = {};
      state.groupId = 'Group 1';
      state.courseId = DEFAULT_COURSE_ID; state.nine1 = 'Red'; state.nine2 = 'Black';
      // Refresh groups from Firebase so Rejoin panel shows correctly
      try {
        state.todayGroups = await FB.loadGroups(todayStr());
        window._debug_todayGroups = state.todayGroups;
        const groups = Object.values(state.todayGroups);
        console.log('Total groups in Firebase:', groups.length);
        groups.forEach(g => {
          const players = normalizeArray(g.players);
          console.log(`  ${g.groupId}: nine1=${g.nine1} nine2=${g.nine2} players=${players.length} scores=${JSON.stringify(g.scores||{})}`);
        });
      } catch(e) { console.error('Failed to load groups:', e); }
      render();
    }
  });
  // ── Rejoin a group from Firebase ──────────────────────────────────────────
  document.querySelectorAll('[data-rejoin]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const groupId = btn.dataset.rejoin;
      // Find the group in Firebase
      const group = Object.values(state.todayGroups).find(g => g.groupId === groupId);
      if (!group) { showToast('Could not find group — try refreshing'); return; }

      // Load the group's players and scores into state
      const players = normalizeArray(group.players);
      state.groupId      = group.groupId;
      state.nine1        = group.nine1;
      state.nine2        = group.nine2;
      state.courseId     = courseIdOfNine(group.nine1);
      state.groupPlayers = players;
      state.date         = todayStr();

      // Convert Firebase scores object back to array format for scoring screen
      const rawScores = group.scores || {};
      state.scores = {};
      players.forEach((_, gIdx) => {
        const ps = rawScores[gIdx] || rawScores[String(gIdx)] || {};
        state.scores[gIdx] = [];
        // Rebuild as flat array indexed by hole number
        const allPars = [...(COURSES[group.nine1]?.par||[]), ...(COURSES[group.nine2]?.par||[])];
        allPars.forEach((_, hIdx) => {
          const s = parseInt(ps[hIdx] ?? ps[String(hIdx)]) || 0;
          state.scores[gIdx][hIdx] = s > 0 ? String(s) : '';
        });
      });

      saveSession();
      showToast(`Rejoined ${groupId} ✓`);
      state.screen = 'scoring';
      render();
    });
  });

  on('btn-lb', 'click', async () => {
    const hasRound = state.groupPlayers.length > 0;
    const prevGroupId = hasRound ? state.groupId : '';
    state.lbDate = todayStr();  // always reset to today when opening from home
    try { state.todayGroups = await FB.loadGroups(state.lbDate); } catch(e) { state.todayGroups = {}; }
    state.groupId = prevGroupId;
    state.screen = 'leaderboard'; render();
  });
  on('btn-admin', 'click', async () => {
    stopLbListener();
    try { state.todayGroups = await FB.loadGroups(state.date); } catch(e) { state.todayGroups = {}; }
    state.screen = 'admin'; render();
  });

  // ── Admin PIN ──────────────────────────────────────────────────────────────
  const doUnlock = async () => {
    const pin = document.getElementById('admin-pin')?.value || '';
    if (pin !== ADMIN_PIN) { showToast('Incorrect PIN'); return; }
    const btn = document.getElementById('admin-unlock');
    if (btn) { btn.textContent = 'Signing in…'; btn.disabled = true; }
    try {
      await window._authSignIn(window._auth, window._adminEmail, window._adminPassword);
      state.adminUnlocked = true;
      render();
    } catch (e) {
      showToast('PIN correct but Firebase sign-in failed — check admin credentials in index.html');
      console.error('Admin auth error:', e);
      if (btn) { btn.textContent = 'Unlock'; btn.disabled = false; }
    }
  };
  on('admin-unlock', 'click', doUnlock);
  on('admin-pin', 'keydown', e => { if (e.key === 'Enter') doUnlock(); });
  on('admin-back', 'click', async () => {
    // Sign out when leaving admin so roster write access is revoked
    try { await window._authSignOut(window._auth); } catch(e) {}
    state.adminUnlocked = false;
    state.screen = 'home'; render();
  });
  on('add-player', 'click', () => {
    const name = document.getElementById('new-name')?.value.trim() || '';
    const hdcp = parseInt(document.getElementById('new-hdcp')?.value) || 0;
    const tee  = document.getElementById('new-tee')?.value || 'White';
    if (!name) { showToast('Enter a player name'); return; }
    state.roster.push({ id: Date.now() + '' + Math.random(), name, hdcp, tee });
    render();
  });
  document.querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', () => {
    state.roster.splice(parseInt(b.dataset.del), 1); render();
  }));
  on('admin-save', 'click', async () => {
    const user = window._auth?.currentUser;
    if (!user) { showToast('Not signed in — unlock admin first'); return; }
    try {
      await FB.saveRoster(state.roster);
      showToast('Roster saved to cloud ✓');
    } catch (e) {
      showToast('Save failed — check Firebase rules and admin credentials');
      console.error(e);
    }
  });

  // ── Delete entire group — uses Firebase key directly ──────────────────────
  document.querySelectorAll('[data-delete-fb-key]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const fbKey = btn.dataset.deleteFbKey;
      const group = state.todayGroups[fbKey] || {};
      const label = group.groupId || fbKey || 'this group';
      const path = `${FB.groupsKey(state.date)}/${fbKey}`;
      if (!confirm(`Delete ${label}?\nFirebase path: ${path}\n\nThis cannot be undone.`)) return;
      try {
        // Use FB.groupsKey so path is always consistent with how groups are saved
        const path = `${FB.groupsKey(state.date)}/${fbKey}`;
        console.log('Deleting at path:', path);
        await window._dbSet(window._dbRef(window._db, path), null);
        showToast(`${label} deleted`);
        state.todayGroups = await FB.loadGroups(state.date);
        render();
      } catch(e) {
        const msg = e?.message || e?.code || String(e);
        showToast('Delete failed: ' + msg.slice(0, 80));
        console.error('Delete error:', e);
      }
    });
  });

  // ── Remove player from a group — uses Firebase key directly ───────────────
  document.querySelectorAll('[data-remove-player][data-fb-key]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const pIdx  = parseInt(btn.dataset.removePlayer);
      const fbKey = btn.dataset.fbKey;
      const group = state.todayGroups[fbKey];
      if (!group) return;
      const players = Array.isArray(group.players)
        ? group.players
        : Object.keys(group.players||{}).sort((a,b)=>parseInt(a)-parseInt(b)).map(k=>(group.players||{})[k]);
      const playerName = players[pIdx]?.name || 'Player';
      const groupLabel = group.groupId || fbKey;
      if (!confirm(`Remove ${playerName} from ${groupLabel}?`)) return;
      try {
        const newPlayers = players.filter((_, i) => i !== pIdx);
        const newScores = {};
        let newIdx = 0;
        players.forEach((_, oldIdx) => {
          if (oldIdx === pIdx) return;
          newScores[newIdx] = group.scores?.[oldIdx] || group.scores?.[String(oldIdx)] || {};
          newIdx++;
        });
        const path = `${FB.groupsKey(state.date)}/${fbKey}`;
        await window._dbSet(window._dbRef(window._db, path), {
          ...group, players: newPlayers, scores: newScores, updatedAt: Date.now()
        });
        showToast(`${playerName} removed from ${groupLabel}`);
        state.todayGroups = await FB.loadGroups(state.date);
        render();
      } catch(e) { showToast('Remove failed: ' + (e?.message||e)); console.error(e); }
    });
  });

  // ── Setup ───────────────────────────────────────────────────────────────────
  on('setup-back', 'click', async () => {
    clearInterval(window._setupRefreshTimer);
    window._setupRefreshTimer = null;
    // Release group claim if no players were added (just a reservation)
    if (state.groupPlayers.length === 0) {
      try {
        const entry = Object.entries(state.todayGroups).find(([k,g]) => g.groupId === state.groupId);
        if (entry) {
          const [key, grp] = entry;
          if (grp.claimed && normalizeArray(grp.players).length === 0) {
            const path = `${FB.groupsKey(state.date)}/${key}`;
            await window._dbSet(window._dbRef(window._db, path), null);
          }
        }
      } catch(e) {}
    }
    state.screen = 'home'; render();
  });
  on('date-input', 'change', async e => {
    state.date = e.target.value;
    try { state.todayGroups = await FB.loadGroups(state.date); } catch(ex) { state.todayGroups = {}; }
    render();
  });
  on('course-select', 'change', e => {
    const id = e.target.value;
    state.courseId = id;
    if (id === DEFAULT_COURSE_ID) { state.nine1 = 'Red'; state.nine2 = 'Black'; }
    else { state.nine1 = nineKey(id, 0); state.nine2 = nineKey(id, 1); }
    state.groupPlayers.forEach(p => { p.tee = getDefaultTee(id, p.tee); });
    saveSession();
    render();
  });

  // ── Admin: custom courses ──────────────────────────────────────────────────
  function parseNums(txt) { return (String(txt || '').match(/\d+/g) || []).map(Number); }
  function teeColorFor(name) {
    const n = name.toLowerCase();
    const map = [['black','#212121'],['white','#bdbdbd'],['gold','#f2c200'],['blue','#1565c0'],['red','#c62828'],
                 ['green','#2e7d32'],['silver','#9e9e9e'],['bronze','#b0763a'],['combo','#7cb342'],['orange','#ef6c00']];
    for (let i = 0; i < map.length; i++) if (n.indexOf(map[i][0]) >= 0) return map[i][1];
    return '#78909c';
  }
  const safeKey = s => String(s).trim().replace(/[.#$\[\]\/]/g, '-');

  on('course-save', 'click', async () => {
    if (!window._auth?.currentUser) { showToast('Not signed in — unlock admin first'); return; }
    const name = (document.getElementById('c-name')?.value || '').trim();
    if (!name) { showToast('Enter a course name'); return; }
    const par = parseNums(document.getElementById('c-par')?.value);
    if (par.length !== 18) { showToast('Par needs 18 numbers (found ' + par.length + ')'); return; }
    const sets = {};
    const setLines = (document.getElementById('c-sets')?.value || '').split('\n').map(l => l.trim()).filter(Boolean);
    for (let i = 0; i < setLines.length; i++) {
      const idx = setLines[i].indexOf(':');
      if (idx < 1) { showToast('Hole handicap line ' + (i+1) + ' needs "Name: 18 numbers"'); return; }
      const sname = safeKey(setLines[i].slice(0, idx));
      const nums = parseNums(setLines[i].slice(idx + 1));
      const sorted = nums.slice().sort((x, y) => x - y).join(',');
      if (nums.length !== 18 || sorted !== Array.from({length:18}, (_, k) => k + 1).join(',')) {
        showToast('"' + sname + '" must list each of 1–18 exactly once'); return;
      }
      sets[sname] = nums;
    }
    if (Object.keys(sets).length === 0) { showToast('Add at least one hole handicap line'); return; }
    const tees = [], yards = {};
    const teeLines = (document.getElementById('c-tees')?.value || '').split('\n').map(l => l.trim()).filter(Boolean);
    for (let i = 0; i < teeLines.length; i++) {
      const parts = teeLines[i].split('|');
      if (parts.length < 3) { showToast('Tee line ' + (i+1) + ' needs "Tee | Hdcp set | 18 yardages"'); return; }
      const tname = safeKey(parts[0]), sname = safeKey(parts[1]);
      const y = parseNums(parts.slice(2).join(' '));
      if (!sets[sname]) { showToast('Tee "' + tname + '": no hole handicap line named "' + sname + '"'); return; }
      if (y.length !== 18) { showToast('Tee "' + tname + '" needs 18 yardages (found ' + y.length + ')'); return; }
      tees.push({ name: tname, color: teeColorFor(tname), set: sname });
      yards[tname] = y;
    }
    if (tees.length === 0) { showToast('Add at least one tee'); return; }
    const id = state.editCourseId || (name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') + '-c');
    if (!state.editCourseId && (FULL_COURSES[id] || id === DEFAULT_COURSE_ID)) { showToast('A course with that name already exists'); return; }
    const def = { id, name, par, sets, tees, yards, defaultTee: tees[0].name, custom: true };
    try {
      await FB.saveCourse(def);
      registerFullCourse(def);
      state.editCourseId = null; state.editCourseDef = null;
      showToast('Course saved ✓');
      render();
    } catch (e) { showToast('Save failed — check Firebase rules for "courses"'); console.error(e); }
  });
  document.querySelectorAll('[data-course-del]').forEach(btn => btn.addEventListener('click', async () => {
    const id = btn.dataset.courseDel;
    const c = FULL_COURSES[id];
    if (!c || !confirm('Delete ' + c.name + '? Past rounds on this course will no longer display.')) return;
    try {
      await FB.deleteCourse(id);
      delete FULL_COURSES[id];
      delete COURSES[nineKey(id, 0)]; delete COURSES[nineKey(id, 1)];
      if (state.courseId === id) { state.courseId = DEFAULT_COURSE_ID; state.nine1 = 'Red'; state.nine2 = 'Black'; }
      render();
    } catch (e) { showToast('Delete failed — sign in via Admin'); }
  }));
  document.querySelectorAll('[data-course-edit]').forEach(btn => btn.addEventListener('click', () => {
    const c = FULL_COURSES[btn.dataset.courseEdit];
    if (!c) return;
    state.editCourseId = c.id; state.editCourseDef = c;
    render();
    window.scrollTo(0, 0);
  }));
  on('course-cancel-edit', 'click', () => { state.editCourseId = null; state.editCourseDef = null; render(); });

  on('group-select', 'change', async e => {
    const newGroupId = e.target.value;
    // Release old claim and claim new group
    try { state.todayGroups = await FB.loadGroups(state.date); } catch(ex) {}
    const nowTaken = new Set(
      Object.values(state.todayGroups)
        .filter(g => g.groupId !== state.groupId)
        .map(g => g.groupId)
    );
    if (nowTaken.has(newGroupId)) {
      showToast(`${newGroupId} is already taken — choose another group`);
      render(); return;
    }
    // Release old claim if it was just a placeholder (no players yet)
    const oldEntry = Object.entries(state.todayGroups).find(([k,g]) => g.groupId === state.groupId);
    if (oldEntry) {
      const [oldKey, oldGroup] = oldEntry;
      const oldPlayers = normalizeArray(oldGroup.players);
      if (oldGroup.claimed && oldPlayers.length === 0) {
        // Just a reservation — delete it so others can use it
        try {
          const path = `${FB.groupsKey(state.date)}/${oldKey}`;
          await window._dbSet(window._dbRef(window._db, path), null);
        } catch(ex) {}
      }
    }
    state.groupId = newGroupId;
    // Claim the new group
    try {
      await FB.claimGroup(state.date, state.groupId);
      state.todayGroups = await FB.loadGroups(state.date);
    } catch(ex) {}
    render();
  });
  on('add-guest', 'click', async () => {
    const name = document.getElementById('guest-name')?.value.trim() || '';
    const hdcp = parseInt(document.getElementById('guest-hdcp')?.value) || 0;
    const tee  = document.getElementById('guest-tee')?.value || 'White';
    if (!name) { showToast('Enter a guest name'); return; }
    if (state.groupPlayers.length >= 5) { showToast('Group is full (5 players max)'); return; }
    // Check name not already in group
    if (state.groupPlayers.find(p => p.name.toLowerCase() === name.toLowerCase())) {
      showToast(`${name} is already in the group`); return;
    }
    // Guests have no rosterId so they won't be filtered as "taken" for other groups
    state.groupPlayers.push({ rosterId: null, name, hdcp, tee, isGuest: true });
    saveSession();
    // Clear guest fields
    const gn = document.getElementById('guest-name');
    const gh = document.getElementById('guest-hdcp');
    if (gn) gn.value = '';
    if (gh) gh.value = '';
    render();
  });

  on('add-from-roster', 'click', async () => {
    const sel = document.getElementById('roster-pick');
    if (!sel) return;
    const p = state.roster.find(r => r.id === sel.value);
    if (!p || state.groupPlayers.length >= 5) return;
    if (state.groupPlayers.find(gp => gp.rosterId === p.id)) { showToast(`${p.name} already added`); return; }
    // Re-check Firebase to see if player was just added to another group
    try { state.todayGroups = await FB.loadGroups(state.date); } catch(ex) {}
    const takenInOther = Object.values(state.todayGroups).find(g =>
      g.groupId !== state.groupId &&
      normalizeArray(g.players).some(gp => gp.rosterId === p.id)
    );
    if (takenInOther) {
      showToast(`${p.name} is already in ${takenInOther.groupId}`);
      render(); // refresh the list to show updated taken players
      return;
    }
    state.groupPlayers.push({ rosterId: p.id, name: p.name, hdcp: p.hdcp, tee: getDefaultTee(state.courseId, p.tee) });
    saveSession();
    render();
  });
  document.querySelectorAll('[data-rem]').forEach(b => b.addEventListener('click', () => {
    state.groupPlayers.splice(parseInt(b.dataset.rem), 1);
    saveSession();
    render();
  }));
  document.querySelectorAll('[data-gp][data-field]').forEach(inp => {
    inp.addEventListener('change', e => {
      const i = parseInt(e.target.dataset.gp), f = e.target.dataset.field;
      state.groupPlayers[i][f] = f === 'hdcp' ? parseInt(e.target.value) || 0 : e.target.value;
      saveSession();
      if (f === 'hdcp') FB.updateDefaultHdcp(state.groupPlayers[i].rosterId, state.groupPlayers[i].hdcp);
    });
  });
  document.querySelectorAll('[data-nine]').forEach(btn => btn.addEventListener('click', () => {
    const n = btn.dataset.nine;
    if (n === state.nine1) {
      // Deselect nine1 — promote nine2 to nine1, clear nine2
      state.nine1 = state.nine2;
      state.nine2 = null;
    } else if (n === state.nine2) {
      // Deselect nine2 — just clear it
      state.nine2 = null;
    } else if (!state.nine1) {
      // Nothing selected yet — set as nine1
      state.nine1 = n;
    } else if (!state.nine2) {
      // One already selected — set as nine2 (preserves order)
      state.nine2 = n;
    } else {
      // Both already selected — replace nine2 with new selection
      state.nine2 = n;
    }
    saveSession();
    render();
  }));
  // Periodically refresh todayGroups while on setup so taken groups/players stay current
  if (!window._setupRefreshTimer) {
    window._setupRefreshTimer = setInterval(async () => {
      if (state.screen === 'setup') {
        try {
          const fresh = await FB.loadGroups(state.date);
          // Only re-render if something changed
          if (JSON.stringify(fresh) !== JSON.stringify(state.todayGroups)) {
            state.todayGroups = fresh;
            render();
          }
        } catch(e) {}
      } else {
        // Clear timer when not on setup screen
        clearInterval(window._setupRefreshTimer);
        window._setupRefreshTimer = null;
      }
    }, 15000); // refresh every 15 seconds
  }

  on('start-round', 'click', () => {
    clearInterval(window._setupRefreshTimer);
    window._setupRefreshTimer = null;
    state.scores = {};
    saveSession();
    state.groupPlayers.forEach(p => { if (!p.isGuest) FB.updateDefaultHdcp(p.rosterId, p.hdcp); });
    state.screen = 'scoring'; render();
  });

  // ── Scoring ─────────────────────────────────────────────────────────────────

  // Debounced autosave to Firebase — fires 2s after the last score entry
  let autoSaveTimer = null;
  let saveFailCount = 0;

  function setSaveIndicator(msg, isError) {
    state.saveIndicator = msg;
    const ind = document.getElementById('save-indicator');
    if (ind) {
      ind.textContent = msg;
      ind.style.color = isError ? '#ffcc00' : 'rgba(255,255,255,0.7)';
    }
    // Also show/hide the persistent warning banner
    const warn = document.getElementById('save-warn-banner');
    if (warn) warn.style.display = isError ? 'block' : 'none';
  }

  const scheduleAutoSave = () => {
    clearTimeout(autoSaveTimer);
    setSaveIndicator('Saving…', false);
    autoSaveTimer = setTimeout(async () => {
      try {
        await FB.saveGroup(state.date, state.groupId, {
          groupId: state.groupId, nine1: state.nine1, nine2: state.nine2,
          players: state.groupPlayers, scores: state.scores
        });
        saveFailCount = 0;
        setSaveIndicator('Auto-saved ✓ ' + new Date().toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'}), false);
      } catch (e) {
        saveFailCount++;
        setSaveIndicator(`⚠ Save failed (${saveFailCount}x) — tap Save`, true);
        console.warn('Autosave failed:', e);
      }
    }, 2000);
  };

  // Build a lookup: [hole][golfer] -> input element
  // Layout is players-left / holes-across, so advance order is:
  //   next player on same hole → when last player done, first player on next hole
  const inputMap = {};
  document.querySelectorAll('.score-input').forEach(inp => {
    const h = parseInt(inp.dataset.hole);
    const g = parseInt(inp.dataset.golfer);
    if (!inputMap[h]) inputMap[h] = {};
    inputMap[h][g] = inp;
  });
  const numPlayers = state.groupPlayers.length;
  const totalHoles = 18;

  function getNextInput(currentHole, currentGolfer) {
    const nextGolfer = currentGolfer + 1;
    if (nextGolfer < numPlayers && inputMap[currentHole]?.[nextGolfer]) {
      // Next player, same hole
      return inputMap[currentHole][nextGolfer];
    }
    // Last player on this hole — move to first player on next hole
    const nextHole = currentHole + 1;
    if (nextHole < totalHoles && inputMap[nextHole]?.[0]) {
      return inputMap[nextHole][0];
    }
    return null; // end of card
  }

  // Live-update Tot and Pts cells for a given player on a given nine
  // without re-rendering the whole table (which would lose focus)
  function updatePlayerTotals(gIdx, nineIdx) {
    const nine = nineIdx === 0 ? state.nine1 : state.nine2;
    const C    = COURSES[nine];

    let total = 0, pts = 0;
    C.par.forEach((par, hIdx) => {
      const s = parseInt((state.scores[gIdx] || [])[nineIdx * 9 + hIdx]) || 0;
      total += s;
      if (s) pts += getPoints(s, par) || 0;
    });

    const totCell = document.getElementById(`tot-${nineIdx}-${gIdx}`);
    const ptsCell = document.getElementById(`pts-${nineIdx}-${gIdx}`);
    if (totCell) totCell.textContent = total || '';
    if (ptsCell) ptsCell.textContent = pts;

    // Also update grand total cells
    const C1 = COURSES[state.nine1], C2 = COURSES[state.nine2];
    let gtTotal = 0, gtPts = 0;
    [...C1.par, ...C2.par].forEach((par, hIdx) => {
      const s = parseInt((state.scores[gIdx] || [])[hIdx]) || 0;
      if (s) { gtTotal += s; gtPts += getPoints(s, par) || 0; }
    });
    const gtTot = document.getElementById(`sc-tot-${gIdx}`);
    const gtPt  = document.getElementById(`sc-pts-${gIdx}`);
    if (gtTot) gtTot.textContent = gtTotal || '';
    if (gtPt)  gtPt.textContent  = gtPts;
  }

  document.querySelectorAll('.score-input').forEach(inp => {
    // Select all text when tapping into a box so it's easy to correct
    inp.addEventListener('focus', e => e.target.select());

    inp.addEventListener('input', e => {
      const h = parseInt(e.target.dataset.hole);
      const g = parseInt(e.target.dataset.golfer);
      if (!state.scores[g]) state.scores[g] = [];
      state.scores[g][h] = e.target.value;
      const nine = h < 9 ? state.nine1 : state.nine2;
      const par  = COURSES[nine].par[h % 9];
      const s    = parseInt(e.target.value);
      e.target.className = 'score-input ' + (s ? getScoreClass(s, par) : '');

      // Update the Tot and Pts columns live in the DOM
      const nineIdx = h < 9 ? 0 : 1;
      updatePlayerTotals(g, nineIdx);

      // Only advance + autosave once a plausible score is entered (1-15)
      if (s >= 1 && s <= 15) {
        // Auto-advance: next player on same hole, then first player on next hole
        const next = getNextInput(h, g);
        if (next) setTimeout(() => next.focus(), 50);
        // Save session locally and schedule Firebase autosave
        saveSession();
        scheduleAutoSave();
      }
    });
  });

  const doSave = async (thenGo) => {
    setSaveIndicator('Saving…', false);
    const saveLbBtn = document.getElementById('save-lb-btn');
    const saveBtn   = document.getElementById('save-btn');
    if (saveLbBtn) { saveLbBtn.disabled = true; saveLbBtn.textContent = 'Saving…'; }
    if (saveBtn)   { saveBtn.disabled = true; }

    try {
      // Sanitize scores — convert all values to integers, remove nulls/empties
      const cleanScores = {};
      Object.keys(state.scores).forEach(gIdx => {
        cleanScores[gIdx] = {};
        (state.scores[gIdx] || []).forEach((val, hIdx) => {
          const n = parseInt(val);
          if (!isNaN(n) && n > 0) cleanScores[gIdx][hIdx] = n;
        });
      });

      const payload = {
        groupId: state.groupId, nine1: state.nine1, nine2: state.nine2,
        players: state.groupPlayers, scores: cleanScores,
      };

      console.log('Saving payload:', JSON.stringify(payload));
      await FB.saveGroup(state.date, state.groupId, payload);

      // Verify save landed — just check the group exists with our groupId
      // Don't check nine1/scores as timing can cause stale reads
      const verify = await FB.loadGroups(state.date);
      const saved  = Object.values(verify).find(g => g.groupId === state.groupId);
      if (!saved) throw new Error('Data not confirmed in Firebase after save');

      saveFailCount = 0;
      saveSession();
      setSaveIndicator('Saved ✓ ' + new Date().toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'}), false);
      showToast('Scores saved ✓');

      if (thenGo === 'lb') {
        state.todayGroups = verify;
        state.screen = 'leaderboard'; render();
      } else {
        if (saveLbBtn) { saveLbBtn.disabled = false; saveLbBtn.textContent = 'Save & View Leaderboard'; }
        if (saveBtn)   { saveBtn.disabled = false; saveBtn.textContent = 'Save'; }
      }
    } catch (e) {
      const msg = e?.message || e?.code || String(e);
      setSaveIndicator('⚠ Save failed — tap Save to retry', true);
      showToast('Save failed: ' + msg.slice(0, 60));
      console.error('Save error:', e);
      if (saveLbBtn) { saveLbBtn.disabled = false; saveLbBtn.textContent = 'Save & View Leaderboard'; }
      if (saveBtn)   { saveBtn.disabled = false; saveBtn.textContent = 'Save'; }
    }
  };

  on('save-btn',    'click', () => doSave(null));
  on('save-lb-btn', 'click', () => doSave('lb'));

  // ── Edit Nines ─────────────────────────────────────────────────────────────
  on('edit-nines-btn', 'click', () => {
    showEditNinesModal(state, (newNine1, newNine2) => {
      const oldNine1 = state.nine1, oldNine2 = state.nine2;
      const isSwap   = newNine1 === oldNine2 && newNine2 === oldNine1;
      const isChange = newNine1 !== oldNine1 || newNine2 !== oldNine2;
      if (!isChange) return;

      if (isSwap) {
        // Swap order — remap scores: holes 0-8 swap with holes 9-17
        var newScores = {};
        state.groupPlayers.forEach(function(_, gIdx) {
          var oldS = state.scores[gIdx] || [];
          newScores[gIdx] = [];
          for (var h = 0; h < 9; h++) newScores[gIdx][9 + h] = oldS[h] || '';
          for (var h = 0; h < 9; h++) newScores[gIdx][h] = oldS[9 + h] || '';
        });
        state.scores = newScores;
        showToast('Nines swapped — scores remapped ✓');
      } else {
        // Different nines — keep scores, points recalculate from new pars
        showToast('Nines updated — points recalculated ✓');
      }

      state.nine1 = newNine1;
      state.nine2 = newNine2;
      saveSession();
      render();
    });
  });

  on('lb-btn', 'click', async () => {
    state.lbDate = todayStr();
    try { state.todayGroups = await FB.loadGroups(state.lbDate); } catch(e) { state.todayGroups = {}; }
    state.screen = 'leaderboard'; render();
  });
  on('scoring-back', 'click', () => { state.screen = 'setup'; render(); });


  // ── Leaderboard ──────────────────────────────────────────────────────────────
  on('lb-refresh', 'click', async () => {
    try { state.todayGroups = await FB.loadGroups(state.lbDate || todayStr()); } catch(e) { state.todayGroups = {}; }
    state.lastUpdated = Date.now();
    render();
  });

  on('lb-date-pick', 'change', async e => {
    const picked = e.target.value;
    if (!picked) return;
    state.lbDate = picked;
    state.lastUpdated = null;
    stopLbListener();
    try { state.todayGroups = await FB.loadGroups(state.lbDate); } catch(e2) { state.todayGroups = {}; }
    state.lastUpdated = Date.now();
    render();
  });

  on('lb-goto-today', 'click', async () => {
    state.lbDate = todayStr();
    state.lastUpdated = null;
    try { state.todayGroups = await FB.loadGroups(state.lbDate); } catch(e) { state.todayGroups = {}; }
    state.lastUpdated = Date.now();
    render();
  });

  on('lb-home', 'click', async () => {
    stopLbListener();
    try { state.todayGroups = await FB.loadGroups(todayStr()); } catch(e) {}
    state.screen = 'home'; render();
  });
  on('lb-back-scoring', 'click', () => { stopLbListener(); state.screen = 'scoring'; render(); });

  on('tab-standings', 'click', () => {
    document.getElementById('pane-standings').style.display = '';
    document.getElementById('pane-skins').style.display = 'none';
    document.getElementById('tab-standings').classList.add('active');
    document.getElementById('tab-skins').classList.remove('active');
  });
  on('tab-skins', 'click', () => {
    document.getElementById('pane-skins').style.display = '';
    document.getElementById('pane-standings').style.display = 'none';
    document.getElementById('tab-skins').classList.add('active');
    document.getElementById('tab-standings').classList.remove('active');
  });

  // ── Tap a player row to see their group scorecard ──────────────────────────
  // Use event delegation on the app root so it works even after live Firebase
  // updates replace pane-standings innerHTML without re-running attachListeners
  const appEl = document.getElementById('app');
  if (appEl && !appEl._scoreModalDelegated) {
    appEl._scoreModalDelegated = true;
    appEl.addEventListener('click', e => {
      const row = e.target.closest('[data-open-group]');
      if (!row) return;
      const fbKey   = row.dataset.fbKey;
      const groupId = row.dataset.openGroup;
      // Try direct Firebase key lookup first (most reliable), then fall back to groupId match
      const normalize = s => (s || '').toLowerCase().replace(/[^a-z0-9]/g, '_');
      let group = fbKey ? state.todayGroups[fbKey] : null;
      if (!group) {
        group = Object.values(state.todayGroups).find(g =>
          normalize(g.groupId) === normalize(groupId)
        );
      }
      if (group) {
        showGroupModal(group);
      } else {
        console.warn('Group not found. fbKey:', fbKey, 'groupId:', groupId,
          'available keys:', Object.keys(state.todayGroups),
          'available groupIds:', Object.values(state.todayGroups).map(g=>g.groupId));
        showToast('Could not load scorecard — try refreshing the leaderboard');
      }
    });
  }
}

// ── Boot ───────────────────────────────────────────────────────────────────────
async function boot() {
  document.getElementById('app').innerHTML = '<div class="spinner">Loading…</div>';

  const tryBoot = async () => {
    try {
      await FB.loadCourses();
      state.roster = await FB.loadRoster() || [];
      if (!Array.isArray(state.roster)) {
        state.roster = Object.values(state.roster);
      }
    } catch (e) {
      console.warn('Could not load roster:', e);
      state.roster = [];
    }

    // Load today's groups so Rejoin panel shows on home screen
    try { state.todayGroups = await FB.loadGroups(todayStr()); } catch(e) { state.todayGroups = {}; }

    // Restore any in-progress round from today
    const hasSession = loadSession();
    if (hasSession) {
      state.screen = 'home';
    }

    render();
  };

  if (window._firebaseReady) {
    await tryBoot();
  } else {
    document.addEventListener('firebase-ready', tryBoot, { once: true });
    setTimeout(() => {
      const app = document.getElementById('app');
      if (app && app.innerHTML.includes('spinner')) {
        app.innerHTML =
          '<div class="empty-state" style="padding:40px 24px">' +
          '<p style="font-size:16px;font-weight:600;margin-bottom:8px">Connection error</p>' +
          '<p>Firebase did not load. Please check your config in <code>index.html</code> ' +
          'and make sure your databaseURL is correct.</p>' +
          '<button class="btn btn-primary" style="margin-top:16px" onclick="location.reload()">Retry</button>' +
          '</div>';
      }
    }, 8000);
  }
}

boot();

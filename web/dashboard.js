// @ts-check
import { renderProse, prettyOutput } from './stream-format.js';
import { buildQueue, edgePath, entryMark, layoutFlow, newerFirst, sortQueue, splitSeen } from './flow-layout.js';
/** @typedef {import('../src/dashboard-observe.ts').DashboardSnapshot} Snapshot */
/** @typedef {import('../src/dashboard-observe.ts').DashboardNode} Node */
/** @typedef {import('../src/dashboard-observe.ts').DashboardDetail} Detail */
const root = document.getElementById('crew-dashboard');
const el = id => document.getElementById(id);
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
/** @type {Snapshot} */
let snapshot = { nodes: [], workstreams: [], warnings: [] };
/** @type {Detail | null} */
let detail = null;
const state = { stream: '', node: '', session: '', tab: ['output','activity','packet','result','messages'].includes(new URLSearchParams(location.search).get('view')) ? new URLSearchParams(location.search).get('view') : 'output', expanded: false, follow: true, query: '', conversationFollow: true, rawOutput: false, mode: 'canvas', focus: true, open: {}, panel: 'talk', order: 'urgency', entry: '', project: '' };
let events;
let detailHash = '';
let snapshotHash = '';
let wanted = new URLSearchParams(location.search).get('run') || '';
let requestToReview = null;
/** @type {import('../src/console-types.ts').ConsoleQueueItem[]} */
let queueItems = [];
/** @type {import('./flow-layout.js').QueueEntry[]} */
let queueEntries = [];
/** Entries the person dismissed; kept so a node can show as seen and be brought back. */
let dismissedEntries = [];
let seen = { entries: new Set(), streams: new Set() };
const asked = id => queueEntries.some(e => e.nodeId === id && e.request);
const waitingIn = id => queueEntries.filter(e => e.workstreamId === id).length;
const projectOf = id => snapshot.workstreams.find(w => w.id === id)?.project || '';
const cwdProject = cwd => cwd.split('/').filter(Boolean).pop() || cwd;

const node = () => snapshot.nodes.find(n => n.id === state.node);
const group = () => snapshot.workstreams.find(w => w.id === state.stream);
const roleName = n => n.role === 'root' ? (bootstrap?.sessions.find(s => s.rootNodeId === n.id)?.mode === 'cos' ? 'Chief of staff' : bootstrap?.sessions.some(s => s.rootNodeId === n.id) ? 'Advisor' : 'Root session · view only') : n.role;
const hostName = host => ({codex:'Codex',claude:'Claude Code',opencode:'OpenCode'}[host] || host);
const elapsed = at => {
  const ms = Date.now() - Date.parse(at);
  if (!Number.isFinite(ms)) return 'Unknown';
  const m = Math.floor(Math.max(0, ms) / 60_000);
  return m < 1 ? 'Just now' : m < 60 ? `${m}m ago` : m < 1440 ? `${Math.floor(m/60)}h ago` : `${Math.floor(m/1440)}d ago`;
};
const time = at => at && Number.isFinite(Date.parse(at)) ? new Date(at).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit',second:'2-digit'}) : '';
const status = n => asked(n.id) || team?.children.find(c=>c.runId===n.id)?.pendingRequests ? 'Needs your answer' : n.consoleState ? ({starting:'Starting',running:'Running',idle:'Idle',waiting:'Needs your answer',interrupted:'Interrupted',disconnected:'Disconnected',failed:'Failed',closed:'Closed'}[n.consoleState] || n.consoleState) : n.waitingSince ? (dismissedEntries.some(e=>e.nodeId===n.id) ? 'Seen' : 'Needs attention') : ({idle:n.assignment?.status === 'accepted' ? 'Idle · accepted' : n.assignment?.status === 'submitted' ? 'Idle · submitted' : 'Retained idle',running:'Running',done:'Result ready',blocked:'Blocked',failed:'Failed',stalled:'Stalled',stopped:'Stopped',untracked:'Root session'}[n.state] || n.state);
const attention = n => queueEntries.some(e => e.nodeId === n.id) || team?.children.find(c=>c.runId===n.id)?.pendingRequests;
const badge = n => `<span class="cw-status ${attention(n) ? 'attention' : n.state === 'running' ? '' : 'waiting'}"><span class="cw-dot"></span>${esc(status(n))}</span>`;
const host = n => `<span class="cw-host ${n.host==='claude' ? 'claude' : ''}" aria-label="${esc(hostName(n.host))}">${n.host==='claude' ? '✳' : n.host==='codex' ? '›_' : 'o'}</span>`;

function setConnection(ok, label) {
  el('connection').textContent = label;
  el('connection').classList.toggle('cw-disconnected', !ok);
}

function connect() {
  events?.close();
  setConnection(false, 'Connecting…');
  const params = new URLSearchParams();
  if (state.node) params.set('node', state.node);
  if (state.session) {params.set('session', state.session);if(state.node && state.node!==selectedSession()?.rootNodeId)params.set('run',state.node);}
  const source = new EventSource('/api/events' + (params.size ? '?' + params : ''));
  events = source;
  source.onopen = () => { if (events === source) setConnection(true, '● Connected locally'); };
  source.onerror = () => { if (events === source) setConnection(false, 'Disconnected · retrying…'); };
  source.addEventListener('unavailable', () => { if (events === source) setConnection(false, 'Data unavailable · retrying…'); });
  source.addEventListener('update', event => {
    if (events !== source) return;
    try {
      const update = JSON.parse(event.data);
      const nextHash = JSON.stringify(update.snapshot);
      snapshot = update.snapshot;
      queueItems = update.console?.queue || [];
      seenSupported = !!update.console?.seen;
      if (seenSupported) acceptSeen(update.console.seen);
      if (update.console && bootstrap) {
        bootstrap.sessions = update.console.sessions;
        const oldTeam=JSON.stringify(team);
        team=update.console.team?.sessionId===state.session?update.console.team:null;
        if(update.console.childDetail?.child.runId===state.node)acceptChildDetail(update.console.childDetail);
        if(oldTeam!==JSON.stringify(team)){renderSnapshot();renderTeamRequests();renderMemberControls();}
        renderSessions();
        if (update.console.detail?.session.id === state.session) acceptConsoleDetail(update.console.detail);
        else renderSession();
      }
      const current = selectedSession();
      if (!snapshot.nodes.some(n => n.id === state.node)) {
        const preferred = snapshot.nodes.find(n => n.id === (current?.rootNodeId || wanted) || n.name === wanted);
        wanted = '';
        const stream = preferred?.workstreamId || snapshot.workstreams[0]?.id || '';
        const first = preferred || snapshot.nodes.find(n => n.id === stream);
        if (first) { select(first.id); return; }
      }
      setConnection(true, '● Connected locally');
      if (nextHash !== snapshotHash) { snapshotHash = nextHash; renderSnapshot(); }
      const nextDetail = update.detail && update.detail.id === state.node ? update.detail : null;
      const hash = JSON.stringify(nextDetail);
      if (hash !== detailHash) { detailHash = hash; detail = nextDetail; renderDetail(); }
      refreshQueue(); renderFlow(); renderQueue();
      el('observed').textContent = 'Refreshed ' + new Date().toLocaleTimeString();
    } catch { setConnection(false, 'Could not read update'); }
  });
}

function select(id, requestId) {
  const n = snapshot.nodes.find(n=>n.id===id);
  if(!n)return;
  state.node=n.id;state.stream=n.workstreamId;state.panel=n.role==='root'&&selectedSession()?.rootNodeId===n.id?'talk':'inspect';
  requestToReview=requestId?{sessionId:state.session,runId:id,requestId}:null;
  detail=null;childDetail=null;detailHash='';snapshotHash='';childLoad++;
  const url=new URL(location.href);url.searchParams.set('run',id);history.replaceState(null,'',url);
  renderSnapshot();renderDetail();renderMemberControls();if(!state.session)renderSession();connect();loadChildDetail();
}

function renderStreams() {
  const q=state.query.toLowerCase();
  const managedRoots=new Set(bootstrap?.sessions.map(s=>s.rootNodeId) || []);
  const groups=snapshot.workstreams.filter(w=>!managedRoots.has(w.id) && !seen.streams.has(w.id) && (!state.project || w.project===state.project)).filter(w=>!q || (w.name+' '+w.project).toLowerCase().includes(q) || snapshot.nodes.some(n=>n.workstreamId===w.id && n.name.toLowerCase().includes(q)));
  el('workstreams').innerHTML=groups.length ? groups.map(w=>`<button type="button" class="cw-stream" data-stream="${esc(w.id)}" aria-pressed="${w.id===state.stream}"><span class="cw-stream-name">${esc(w.name)}</span><span class="cw-stream-meta ${waitingIn(w.id)?'cw-attn':''}"><span class="cw-dot"></span>${esc(w.project)} · ${waitingIn(w.id) ? `${waitingIn(w.id)} need you` : w.running ? `${w.running} recorded running` : `${w.runs} runs`} · ${esc(elapsed(w.updatedAt))}</span></button>`).join('') : '<p class="cw-sidebar-note">No matching workstreams.</p>';
}

function nodeSummary(n) {
  const children=snapshot.nodes.filter(c=>c.parentId===n.id).length;
  const member=team?.children.find(c=>c.runId===n.id);
  return n.role==='root' ? `${projectOf(n.workstreamId)} · ${roleName(n)} · ${children} direct ${children===1?'member':'members'} · ${hostName(n.host)}` : n.status || `${hostName(n.host)} · ${member?.managed || n.consoleState?'Managed console connection':n.launcher==='herdr'?'Herdr pane':n.launcher==='bg'?'Background session':'Captured process'}`;
}

function renderSnapshot() {
  const active=document.activeElement;
  const focusedNode=active?.getAttribute('data-node');
  const focusedStream=active?.getAttribute('data-stream');
  renderStreams();renderSessions();refreshQueue();renderFlow();renderQueue();renderPanel();
  const w=group(), n=node();
  el('warnings').hidden=!snapshot.warnings.length;
  el('warnings').textContent=snapshot.warnings.join(' ');
  if(!w){
    el('stream-title').textContent='No Crew workstreams yet';
    el('stream-subtitle').textContent='Delegations appear here when the root creates them.';
    el('attention').textContent='Waiting for local Crew records.';
    el('inspect-head').innerHTML='<h3>No member selected</h3>';el('details').innerHTML='<p class="cw-subtitle">The team’s work will appear here.</p>';return;
  }
  el('project').textContent=w.project+' / workstream';
  el('stream-title').textContent=w.name;
  el('stream-age').textContent='Updated '+elapsed(w.updatedAt);
  el('stream-subtitle').textContent=`${w.runs} Crew ${w.runs===1?'member':'members'} · Status comes from recorded Crew state.`;
  el('cwd').textContent=snapshot.nodes.find(n=>n.id===w.id)?.cwd || '';
  el('count').textContent=w.runs+' members';
  const needs=snapshot.nodes.filter(n=>n.workstreamId===w.id && attention(n));
  const attentionMember=team?.children.find(c=>c.runId===needs[0]?.id);
  const attentionLabel=attentionMember?.managed ? (attentionMember.pendingRequests?'Needs your answer here':status(needs[0])) : needs[0]?.waitingSince ? 'Needs attention in its host' : needs[0] ? status(needs[0]) : '';
  el('attention').classList.toggle('cw-clear',!needs.length);
  el('attention').innerHTML=needs.length ? `<span class="cw-attention-copy"><strong>${esc(needs[0].name)}</strong> · ${esc(attentionLabel)}${needs.length>1 ? ` · ${needs.length-1} more` : ''}</span><button type="button" data-node="${esc(needs[0].id)}">Inspect agent ↗</button>` : '<span class="cw-attention-copy">No recorded blockers. Select a member to inspect its work.</span>';
  if(n)el('inspect-head').innerHTML=`<div class="cw-inspect-top">${host(n)}<span class="cw-role">${esc(roleName(n))}</span>${badge(n)}</div><h2>${esc(n.name)}</h2><p class="cw-model">${esc(n.model || hostName(n.host))}${n.effort?' · '+esc(n.effort)+' effort':''}</p><p class="cw-run-id">${esc(n.id)}${n.checks?' · reviews '+esc(n.checks):''}</p>`;
  if(focusedNode || focusedStream) [...root.querySelectorAll('button')].find(b=>focusedNode?b.dataset.node===focusedNode:b.dataset.stream===focusedStream)?.focus({preventScroll:true});
}

let inspectorSelection = '';
function renderDetail() {
  const signature = state.node + '/' + state.tab;
  const preserve = signature === inspectorSelection;
  const selectors = ['.cw-document','.cw-activity-list','#member-output'];
  const scrolls = preserve ? selectors.map(selector => el('details').querySelector(selector)?.scrollTop || 0) : [];
  const expandedTools = preserve ? new Set([...el('details').querySelectorAll('[data-event] details[open]')].map(d => d.closest('[data-event]').dataset.event)) : new Set();
  renderDetailContent();
  if (preserve) {
    selectors.forEach((selector,i) => { const e = el('details').querySelector(selector); if(e)e.scrollTop = scrolls[i]; });
    el('details').querySelectorAll('[data-event] details').forEach(d => d.open = expandedTools.has(d.closest('[data-event]').dataset.event));
    const output=el('member-output'); if(output && state.follow)output.scrollTop=output.scrollHeight;
  }
  inspectorSelection = signature;
  renderQueueEvidence();
}

function renderDetailContent() {
  const n=node();
  root.querySelectorAll('[data-tab]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.tab===state.tab)));
  el('stage').classList.toggle('cw-expanded',state.expanded && state.tab==='output');
  if(!n)return;
  if(!detail){el('details').innerHTML='<p class="cw-subtitle">Reading agent output…</p>';return;}
  const old=el('member-output');
  const scroll=old?.scrollTop || 0;
  const managedOutput=childDetail?.child.runId===n.id?childDetail:null;
  const publicEvents=managedOutput?managedOutput.events:detail.events;
  const displayEvents=managedOutput?publicEvents:publicEvents.map(e=>({...e,kind:e.kind==='message'?'assistant':e.kind==='result'?'tool':e.kind,state:e.kind==='result'?'Output':e.kind==='tool'?'Recorded':undefined}));
  const source=managedOutput?`${hostName(n.host)} managed public stream`:({'codex-session':'Codex transcript','claude-session':'Claude transcript','exec-log':'Captured process output',unavailable:'No output source'})[detail.source];
  const freshness=managedOutput?'Last public event '+elapsed(publicEvents.at(-1)?.at):detail.updatedAt?'Last write '+elapsed(detail.updatedAt):'No recorded output';
  const warnings=detail.warnings.length?`<p class="cw-detail-warning">${esc(detail.warnings.join(' '))}</p>`:'';
  if(state.tab==='output') {
    const raw=publicEvents.map(e=>`${e.at?'['+time(e.at)+'] ':''}${e.title || e.kind}\n${e.text}`).join('\n\n');
    const bounded=raw.length>100_000 ? '[Earlier output omitted]\n'+raw.slice(-100_000) : raw;
    const rows=publicEvents.slice(-150);
    const short=(managedOutput?!!managedOutput.before:detail.truncated) || publicEvents.length>rows.length || raw.length>100_000;
    const toolbar=`<div class="cw-output-toolbar"><span>${esc(source)}</span><div><button type="button" data-raw-output class="cw-output-action" aria-pressed="${state.rawOutput}">${state.rawOutput?'Readable view':'Raw view'}</button><button type="button" data-expand class="cw-output-action">${state.expanded?'↙ Back to crew':'↗ Expand'}</button></div></div>`;
    const empty=detail.source==='unavailable'?'No saved transcript or captured output was found for this session. Existing agents are not restarted or attached to obtain output.':'Waiting for public messages or tool output.';
    const signature=state.node+'/'+state.rawOutput;
    let output=el('member-output');
    if(!output || output.dataset.selection!==signature) {
      el('details').innerHTML=warnings+toolbar+`<div id="member-output" class="cw-member-output" tabindex="0" aria-label="Agent output" data-selection="${esc(signature)}"></div><p class="cw-source-note" id="output-freshness"></p><div class="cw-output-controls"><button type="button" class="cw-play" data-follow aria-pressed="${state.follow}">${state.follow?'↓ Following output':'↓ Follow output'}</button><span class="cw-replay-status">Public transcript · read only</span></div>`;
      output=el('member-output');
      output.addEventListener('scroll',()=>{
        if(output.scrollHeight-output.clientHeight-output.scrollTop>30 && state.follow){state.follow=false;const b=root.querySelector('[data-follow]');b.textContent='↓ Follow output';b.setAttribute('aria-pressed','false');}
      },{passive:true});
    } else {
      el('details').querySelector('.cw-output-toolbar').outerHTML=toolbar;
      const warning=el('details').querySelector('.cw-detail-warning');
      if(warning)warning.remove();
      if(warnings)el('details').insertAdjacentHTML('afterbegin',warnings);
    }
    if(state.rawOutput) output.innerHTML=`<pre id="terminal-text" class="cw-code">${esc(bounded || empty)}</pre>`;
    else syncStream(output,displayEvents.slice(-150),n.name,empty,managedOutput?'Crew input':'You');
    el('output-freshness').textContent=freshness+(short?' · Recent output only':'');
    const follow=root.querySelector('[data-follow]');follow.textContent=state.follow?'↓ Following output':'↓ Follow output';follow.setAttribute('aria-pressed',String(state.follow));
    output.scrollTop=state.follow ? output.scrollHeight : scroll;
  } else if(state.tab==='activity') {
    el('details').innerHTML=warnings+`<p class="cw-source-note">${esc(source)} · ${esc(freshness)} · Latest 35 events</p><div class="cw-activity-list"></div>`;
    syncStream(el('details').querySelector('.cw-activity-list'),displayEvents.slice(-35).reverse(),n.name,'No public activity recorded yet.',managedOutput?'Crew input':'You');
  } else if(state.tab==='messages') {
    el('details').innerHTML=warnings+'<p class="cw-source-note">Mail history · reading here does not consume it.</p>'+(detail.messages.length?detail.messages.slice().reverse().map(m=>`<div class="cw-event"><span class="cw-time">${esc(time(m.at))} · ${esc(m.kind)}</span><strong>${esc(m.from)}</strong><p>${esc(m.text)}</p></div>`).join(''):'<div class="cw-empty"><h3>No messages yet</h3><p>Messages received by this agent will appear here.</p></div>');
  } else {
    const value=detail[state.tab];
    const assignments = n?.assignment ? [...(n.assignmentHistory || []), n.assignment] : [];
    const history = state.tab === 'result' && assignments.length ? `<div class="cw-source-note">${assignments.map(a => `<p>Assignment ${esc(a.id)} · revision ${esc(a.revision)} · ${esc(a.status)}${a.accepted ? ` · accepted by ${esc(a.accepted.by)}` : ''}</p>${a.submissions.map(s => `<p>Submission ${esc(s.ref)}${s.accepted ? ' · accepted by '+esc(s.accepted.by)+' at '+esc(s.accepted.at) : ''}<br>Revision ${esc(s.revision)} · ${esc(s.status)}<br><code>${esc(s.hash)}</code><br><code>${esc(s.result)}</code></p>`).join('')}`).join('')}</div>` : '';
    el('details').innerHTML=warnings+history+(value?`<div class="cw-document cw-prose">${renderProse(value)}</div>`:`<div class="cw-empty"><h3>${state.tab==='packet'?'No Crew packet':'No result yet'}</h3><p>${state.tab==='packet'?'Root sessions receive their instructions in the host app. Select a Crew member to inspect its packet.':'The agent’s recorded result will appear here when it writes one.'}</p></div>`);
  }
}

root.addEventListener('click',event=>{
  const b=event.target.closest('button');if(!b)return;
  if(b.dataset.node){pickNode(b.dataset.node,b.dataset.reviewRequest);return;}
  if(b.dataset.stream){
    state.session='';consoleDetail=null;team=null;childDetail=null;renderTeamRequests();renderMemberControls();updateSelectionUrl();renderSession();
    state.expanded=false;
    const id=snapshot.nodes.find(n=>n.workstreamId===b.dataset.stream && n.role!=='root' && n.state==='running')?.id || b.dataset.stream;
    select(id);return;
  }
  if(b.dataset.tab){state.tab=b.dataset.tab;const url=new URL(location.href);url.searchParams.set('view',state.tab);history.replaceState(null,'',url);}
  else if(b.hasAttribute('data-expand'))state.expanded=!state.expanded;
  else if(b.hasAttribute('data-follow'))state.follow=!state.follow;
  else if(b.hasAttribute('data-raw-output'))state.rawOutput=!state.rawOutput;
  else return;
  const focus=b.hasAttribute('data-expand')?'[data-expand]':b.hasAttribute('data-follow')?'[data-follow]':null;
  renderDetail();if(focus)root.querySelector(focus)?.focus({preventScroll:true});
});
el('workstream-search').addEventListener('input',event=>{state.query=event.target.value;renderStreams();renderSessions();});
window.addEventListener('pagehide',()=>events?.close());
window.addEventListener('pageshow',event=>{if(event.persisted)connect();});

/** @type {import('../src/console-types.ts').ConsoleBootstrap | null} */
let bootstrap = null;
/** @type {import('../src/console-types.ts').ConsoleDetail | null} */
let consoleDetail = null;
let team = null;
let childDetail = null;
let childLoad = 0;
let childActionBusy = false;
let capability = 'loading';
let loadingHistory = false;
let sessionLoading = false;
let consoleLoad = 0;
let launchPending = null;
let actionBusy = false;
const historyBySession = new Map();
const historyCursor = new Map();
const commandLabels = {queued:'Queued · waiting for the current turn', delivered:'Delivered', failed:'Failed', uncertain:'Delivery uncertain · check before sending again', sending:'Sending…'};
const storage = {
  get(key, fallback = '') { try { return sessionStorage.getItem('crew-console:' + key) ?? fallback; } catch { return fallback; } },
  set(key, value) { try { sessionStorage.setItem('crew-console:' + key, value); } catch { /* Private browsing can deny storage. Current drafts remain in the page. */ } }
};
const drafts = new Map();
const pending = new Map();
try { for (const item of JSON.parse(storage.get('pending', '[]'))) if (item?.body?.requestId && item.path) { if (item.state === 'sending') item.state = 'uncertain'; pending.set(item.body.requestId, item); } } catch { /* Ignore corrupt browser state. */ }
const persistPending = () => storage.set('pending', JSON.stringify([...pending.values()].slice(-100)));
state.mode = storage.get('mode', 'canvas') === 'queue' ? 'queue' : 'canvas';
state.focus = storage.get('focus', '1') !== '0';
state.project = storage.get('project', '');
const requestId = () => crypto.randomUUID();
const selectedSession = () => bootstrap?.sessions.find(s => s.id === state.session);
const activeTurn = s => s && ['running','starting','waiting'].includes(s.state);
const setError = (id, text) => { el(id).hidden = !text; el(id).textContent = text || ''; };

let capabilityRefresh = null;
async function refreshCapability() {
  if (!capabilityRefresh) capabilityRefresh = (async () => {
    const next = await api('/api/console');
    if (!next.token || !bootstrap) throw new Error('Reconnect to recover console controls.');
    bootstrap.token = next.token;
  })().finally(() => { capabilityRefresh = null; });
  return capabilityRefresh;
}

async function api(path, body, refreshed = false) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30_000);
  try {
    const response = await fetch(path, {method:body ? 'POST' : 'GET', credentials:'same-origin', cache:'no-store', signal:controller.signal,
      headers:body ? {'Content-Type':'application/json', 'X-Crew-Token':bootstrap.token} : {}, ...(body ? {body:JSON.stringify(body)} : {})});
    let value;
    try { value = await response.json(); } catch { throw Object.assign(new Error('The server returned an unreadable response.'), {uncertain:!!body}); }
    if (body && response.status === 403 && value.code === 'FORBIDDEN' && !refreshed) {
      // Rejection precedes controller effects. Recover a rotated listener token
      // and retry exactly this durable operation, including its original ID.
      await refreshCapability();
      return await api(path, body, true);
    }
    if (!response.ok) throw Object.assign(new Error(value.error || `Request failed (${response.status}).`), {code:value.code, status:response.status, uncertain:!!body && response.status >= 500});
    return value;
  } catch (error) {
    if (!error.status) error.uncertain = !!body;
    throw error;
  } finally { clearTimeout(timeout); }
}

async function loadBootstrap() {
  try {
    const value = await api('/api/console');
    if (!value.token || !Array.isArray(value.sessions) || !Array.isArray(value.providers)) throw new Error('The server’s console contract is incomplete.');
    bootstrap = value;
    capability = 'ready';
    el('capability-note').textContent = 'Launch and talk to managed roots here.';
    el('new-session').disabled = !value.providers.some(p => p.available);
    root.querySelectorAll('[data-new-session]').forEach(b => b.disabled = el('new-session').disabled);
    el('projects').innerHTML = value.projects.map(p => `<option value="${esc(p.cwd)}">${esc(p.name)}</option>`).join('');
    el('launch-host').innerHTML = value.providers.map(p => `<option value="${esc(p.id)}" ${p.available ? '' : 'disabled'}>${esc(p.label)}${p.available ? '' : ' · unavailable'}</option>`).join('');
    el('launch-host').value = value.providers.find(p => p.available)?.id || '';
    updateModels();
    if (!value.providers.some(p => p.available)) el('capability-note').textContent = value.providers.map(p => `${p.label}: ${p.reason || 'unavailable'}`).join(' · ') || 'No local providers available.';
    setError('console-error', '');
    renderSessions();
    return true;
  } catch (error) {
    capability = error.status === 404 ? 'observer' : 'error';
    el('capability-note').textContent = capability === 'observer' ? 'Observer-only server. Launch controls are unavailable.' : 'Console controls unavailable. Reconnect to retry.';
    el('new-session').disabled = true;
    root.querySelectorAll('[data-new-session]').forEach(b => b.disabled = true);
    if (capability !== 'observer') setError('console-error', error.message);
    renderSession();
    return false;
  }
}

function updateSelectionUrl() {
  const url = new URL(location.href);
  if (state.session) url.searchParams.set('session', state.session); else url.searchParams.delete('session');
  if (state.node) url.searchParams.set('run', state.node); else url.searchParams.delete('run');
  history.replaceState(null, '', url);
}

function saveDraft() {
  if (state.session) { drafts.set(state.session, el('message').value); storage.set('draft:' + state.session, el('message').value); }
}

async function selectSession(id) {
  saveDraft();
  const priorSession = state.session, priorNode = state.node;
  const s = bootstrap?.sessions.find(s => s.id === id);
  if (!s) return;
  state.session = id; state.stream = s.rootNodeId;
  state.node = priorSession === id && snapshot.nodes.some(n => n.id === priorNode && n.workstreamId === s.rootNodeId) ? priorNode : (!snapshot.nodes.length && wanted && new URLSearchParams(location.search).get('session') === id ? wanted : s.rootNodeId);
  wanted = '';
  requestToReview=null;
  state.panel = state.node === s.rootNodeId ? 'talk' : 'inspect';
  state.expanded = false; state.conversationFollow = true;
  consoleDetail = null; team=null;childDetail=null;childLoad++;renderTeamRequests();renderMemberControls();detail = null; detailHash = ''; snapshotHash = ''; setError('console-error', '');
  sessionLoading = true;
  el('message').value = drafts.get(id) ?? storage.get('draft:' + id);
  el('conversation').replaceChildren(); el('requests').replaceChildren();
  updateSelectionUrl(); renderSessions(); renderSession(); renderSnapshot(); renderDetail(); connect();
  const load = ++consoleLoad;
  try { const [d,t] = await Promise.all([api(`/api/console/sessions/${encodeURIComponent(id)}`),api(`/api/console/sessions/${encodeURIComponent(id)}/team`)]); if (load === consoleLoad && state.session === id) { team=t;sessionLoading = false; acceptConsoleDetail(d);renderSnapshot();renderTeamRequests();renderMemberControls();loadChildDetail(); } }
  catch (error) { if (load === consoleLoad) { sessionLoading = false; setError('console-error', error.message); renderSession(); } }
}

function renderSessions() {
  const active = document.activeElement?.dataset?.session;
  const q = state.query.toLowerCase();
  const sessions = (bootstrap?.sessions || []).filter(s => !q || `${s.title} ${s.cwd} ${s.host}`.toLowerCase().includes(q)).filter(s => !state.project || cwdProject(s.cwd) === state.project);
  el('sessions').innerHTML = sessions.length ? sessions.map(s => `<button type="button" class="cw-stream" data-session="${esc(s.id)}" aria-pressed="${s.id === state.session}"><span class="cw-stream-name">${esc(s.title)}</span><span class="cw-stream-meta ${s.pendingRequests || s.error ? 'cw-attn' : ''}"><span class="cw-dot"></span>${esc(s.state)}${s.pendingRequests ? ` · ${s.pendingRequests} request${s.pendingRequests === 1 ? '' : 's'}` : ''} · ${esc(hostName(s.host))}</span></button>`).join('') : `<p class="cw-sidebar-note">${q ? 'No matching sessions.' : 'Your managed sessions will stay here.'}</p>`;
  if (active) [...el('sessions').querySelectorAll('button')].find(b => b.dataset.session === active)?.focus({preventScroll:true});
}

function renderSession() {
  const s = selectedSession();
  el('composer').hidden = !s;
  el('pause-notice').hidden = s?.state !== 'interrupted';
  el('view-only').hidden = !!s || !state.stream;
  el('conversation-title').textContent = s?.title || (state.stream ? group()?.name || 'External workstream' : 'What are we building?');
  el('conversation-context').textContent = s ? `${s.mode === 'cos' ? 'Chief of staff' : 'Advisor'} / ${hostName(s.host)}` : state.stream ? 'External · view only' : 'Crew console';
  el('conversation-meta').textContent = s ? `${s.model || 'Host default'}${s.effort ? ' · ' + s.effort : ''} · ${s.cwd}` : state.stream ? 'Observe the team here. Talk to this root in its host app.' : 'Launch a root. Talk here. Follow the whole team on the canvas.';
  el('session-state').textContent = s ? `${s.state}${s.pendingRequests ? ' · needs your answer' : ''}` : '';
  el('older').hidden = !s || !consoleDetail?.before;
  el('older').disabled = loadingHistory || (historyBySession.get(state.session)?.size || 0)>=500;
  if (!s) {
    el('requests').replaceChildren(); el('outbox').replaceChildren(); el('session-actions').replaceChildren();
    if (state.stream) el('conversation').innerHTML = '<div class="cw-welcome"><span class="cw-welcome-mark" aria-hidden="true">↗</span><h2>Following an external root.</h2><p>This workstream was launched outside the console. Select a member in the team pane to inspect its output, mission, result, and mail.</p></div>';
    return;
  }
  el('message').disabled = s.state === 'closed';
  el('send').disabled = ['closed','failed','disconnected','starting'].includes(s.state) || capability !== 'ready';
  el('send').textContent = activeTurn(s) && s.capabilities.activeInput === 'queue' ? 'Queue message' : activeTurn(s) ? 'Send steering' : 'Send';
  el('interrupt-send').hidden = !activeTurn(s) || !s.capabilities.interrupt;
  el('interrupt-send').disabled = s.state === 'starting' || capability !== 'ready';
  el('send-hint').textContent = s.state === 'closed' ? 'Closed · saved conversation' : s.state === 'interrupted' ? 'Root paused; members keep working. Send or resume to continue.' : ['failed','disconnected'].includes(s.state) ? 'Resume the session before sending.' : activeTurn(s) ? s.capabilities.activeInput === 'queue' ? 'Queued input waits for the current turn.' : 'Steering joins the current turn.' : '⌘ / Ctrl + Enter to send';
  const actions = [];
  if (activeTurn(s) && s.capabilities.interrupt) actions.push(['interrupt','Interrupt']);
  if (['idle','interrupted','disconnected','failed'].includes(s.state)) actions.push(['resume','Resume']);
  if (s.state !== 'closed') actions.push(['close','Close']);
  const html = actions.map(([action,label]) => `<button type="button" class="cw-text-button" data-action="${action}" ${actionBusy || capability !== 'ready' ? 'disabled' : ''}>${label}</button>`).join('');
  if (el('session-actions').innerHTML !== html) el('session-actions').innerHTML = html;
  if (s.error) setError('console-error', s.error);
  if (!consoleDetail && sessionLoading) el('conversation').innerHTML = '<p class="cw-subtitle">Loading conversation…</p>';
  renderOutbox();
}

function acceptConsoleDetail(next) {
  if (next.session.id !== state.session || (consoleDetail && next.session.revision < consoleDetail.session.revision)) return;
  const index = bootstrap.sessions.findIndex(s => s.id === next.session.id);
  if (index >= 0) bootstrap.sessions[index] = next.session; else bootstrap.sessions.unshift(next.session);
  const cache = historyBySession.get(state.session) || new Map();
  for (const event of next.events) cache.set(event.id, event);
  if(cache.size>500)for(const e of [...cache.values()].sort((a,b)=>a.sequence-b.sequence).slice(0,cache.size-500))cache.delete(e.id);
  historyBySession.set(state.session, cache);
  if (!historyCursor.has(state.session)) historyCursor.set(state.session, next.before);
  consoleDetail = {...next, before:historyCursor.get(state.session)};
  sessionLoading = false;
  for (const event of next.events) if (event.command && pending.has(event.command.requestId)) {
    Object.assign(pending.get(event.command.requestId), {state:event.command.state, error:event.command.error});
  }
  for (const command of next.commands || []) if (pending.has(command.requestId)) {
    Object.assign(pending.get(command.requestId), {state:command.state, error:command.error});
  }
  persistPending();
  renderSession(); renderSessions(); renderConversation(); renderRequests();
}

function streamHtml(event, speaker, opened, inputLabel) {
  if(event.kind==='tool') return `<details ${opened?'open':''}><summary>${esc(event.title || 'Tool')} <span class="cw-tool-state">· ${esc(event.state || 'Recorded')}</span></summary><div class="cw-tool-actions"><button type="button" class="cw-text-button" data-copy-output>Copy output</button><span role="status"></span></div><pre>${esc(prettyOutput(event.text))}</pre></details>`;
  if(event.kind==='status')return esc(event.text);
  return `<div class="cw-message-header"><strong>${esc(event.kind==='user'?inputLabel:speaker)}</strong><time datetime="${esc(event.at || '')}">${esc(time(event.at))}</time>${event.streaming?'<span class="cw-streaming">Writing…</span>':''}</div><div class="${event.kind==='user'?'cw-message-text':'cw-prose'}">${event.kind==='user'?esc(event.text):renderProse(event.text)}</div>${event.command?`<div class="cw-delivery">${esc(commandLabels[event.command.state])}${event.command.error?' · '+esc(event.command.error):''}</div>`:''}`;
}

function syncStream(container, rows, speaker, empty, inputLabel='You') {
  const ids=new Set(rows.map(e=>e.id));
  container.querySelectorAll(':scope > [data-event]').forEach(e=>{if(!ids.has(e.dataset.event))e.remove();});
  if(!rows.length){container.innerHTML=`<p class="cw-subtitle">${esc(empty)}</p>`;return;}
  container.querySelectorAll(':scope > :not([data-event])').forEach(e=>e.remove());
  const existing=new Map([...container.children].map(e=>[e.dataset.event,e]));
  for(const [index,event] of rows.entries()) {
    let item=existing.get(event.id);
    if(!item){item=document.createElement('article');item.dataset.event=event.id;}
    item.className=event.kind==='tool'?'cw-tool':event.kind==='status'?'cw-status-event':'cw-message cw-'+event.kind;
    const html=streamHtml(event,speaker,item.querySelector('details')?.open,inputLabel);
    if(item._html!==html){item.innerHTML=html;item._html=html;}
    if(container.children[index]!==item)container.insertBefore(item,container.children[index] || null);
  }
}

function renderConversation() {
  if(!consoleDetail)return;
  const thread=el('conversation'),scroll=thread.scrollTop,height=thread.scrollHeight;
  const cache=historyBySession.get(state.session);
  const rows=[...cache.values()].sort((a,b)=>a.sequence-b.sequence);
  syncStream(thread,rows,'Root','Waiting for the root’s first message…');
  if(cache.size>=500)thread.insertAdjacentHTML('afterbegin','<p class="cw-source-note">Recent 500 messages shown. Reload to start a fresh history window.</p>');
  if(loadingHistory)thread.scrollTop=scroll+thread.scrollHeight-height;
  else thread.scrollTop=state.conversationFollow?thread.scrollHeight:scroll;
  el('follow-conversation').hidden=state.conversationFollow;
}

root.addEventListener('click',async event=>{
  const button=event.target.closest('[data-copy-output]');if(!button)return;
  const output=button.closest('details').querySelector('pre').textContent;
  const status=button.nextElementSibling;
  try {await navigator.clipboard.writeText(output);status.textContent='Copied';}
  catch {status.textContent='Copy unavailable. Select the output to copy.';}
});

function renderRequests() {
  if(!consoleDetail)return;
  renderRequestCards(el('requests'),consoleDetail.requests,{sessionId:state.session,title:'Root'});
}

function targetPath(target) {return `/api/console/sessions/${encodeURIComponent(target.sessionId)}`+(target.runId?`/children/${encodeURIComponent(target.runId)}`:'');}

function renderRequestCards(container, requests, target) {
  const scope=target.sessionId+'/'+(target.runId || 'root');
  if(container.dataset.scope!==scope){container.replaceChildren();container.dataset.scope=scope;}
  const ids = new Set(requests.map(r => r.id));
  container.querySelectorAll('[data-request]').forEach(e => { if (!ids.has(e.dataset.request)) e.remove(); });
  for (const r of requests) {
    if ([...container.children].some(e => e.dataset.request === r.id)) continue;
    const card = document.createElement('form'); card.className = 'cw-request'; card.dataset.request = r.id;
    const heading = `<p class="cw-request-owner">${esc(target.title)}</p><div class="cw-eyebrow">${r.kind === 'approval' ? 'Approval needed' : 'Your input needed'}</div><h3>${esc(r.title)}</h3>`;
    if (r.kind === 'approval') card.innerHTML = heading + `<p>${esc(r.description)}</p><div class="cw-request-actions">${r.options.map(o => `<button type="submit" name="option" value="${esc(o.id)}" aria-label="${esc(o.label)}" class="cw-secondary">${esc(o.label)}</button>`).join('')}</div>`;
    else card.innerHTML = heading + r.questions.map((q, qi) => `<fieldset data-question="${esc(q.id)}"><legend>${esc(q.question)}</legend>${(q.options || []).map((o, oi) => `<label class="cw-question-option"><input type="${q.multiSelect ? 'checkbox' : 'radio'}" name="q-${qi}" value="${esc(o.label)}"><span>${esc(o.label)}${o.description ? `<br><span class="cw-muted">${esc(o.description)}</span>` : ''}</span></label>`).join('')}<label class="cw-sr-only" for="answer-${esc((target.prefix || '') + (target.runId || 'root'))}-${esc(r.id)}-${qi}">Written answer: ${esc(q.question)}</label><textarea id="answer-${esc((target.prefix || '') + (target.runId || 'root'))}-${esc(r.id)}-${qi}" name="text-${qi}" rows="2" placeholder="${q.options?.length ? 'Or write your answer…' : 'Your answer…'}"></textarea></fieldset>`).join('') + '<div class="cw-request-actions"><button type="submit" class="cw-primary">Send answers</button></div>';
    card.insertAdjacentHTML('beforeend','<p class="cw-request-status" role="status"></p>');
    const saved=[...pending.values()].find(p=>p.sessionId===target.sessionId && p.runId===target.runId && p.body.pendingRequestId===r.id && p.state!=='failed');
    if(saved){card.querySelectorAll('button,input,textarea').forEach(e=>e.disabled=true);card.querySelector('.cw-request-status').textContent=commandLabels[saved.state];}
    container.append(card);
    card.addEventListener('submit', async event => {
      event.preventDefault();
      if (capability !== 'ready') { card.querySelector('.cw-request-status').textContent = 'Console controls unavailable. Reconnect before answering.'; return; }
      const body = {requestId:requestId(), pendingRequestId:r.id};
      if (r.kind === 'approval') body.option = event.submitter?.value;
      else {
        body.answers = Object.create(null);
        for (const [qi,q] of r.questions.entries()) {
          const fields = card.querySelectorAll('fieldset')[qi];
          const picks = [...fields.querySelectorAll('input:checked')].map(i => i.value);
          const written = fields.querySelector('textarea').value.trim();
          const answer = q.multiSelect ? [...picks, ...(written ? [written] : [])] : written || picks[0];
          if (!answer || (Array.isArray(answer) && !answer.length)) { card.querySelector('.cw-request-status').textContent = 'Answer every question before sending.'; fields.querySelector('textarea').focus(); return; }
          body.answers[q.id] = answer;
        }
      }
      card.querySelectorAll('button,input,textarea').forEach(e => e.disabled = true);
      const item = await mutate(targetPath(target)+'/answers', body, target.sessionId, target.title+' · '+(r.kind === 'approval' ? 'Approval answer' : 'Question answers'),undefined,target.runId);
      if (item.state === 'failed') card.querySelectorAll('button,input,textarea').forEach(e => e.disabled = false);
      card.querySelector('.cw-request-status').textContent = commandLabels[item.state]+(item.error?' · '+item.error:'');
    });
  }
}

function renderTeamRequests() {
  const container=el('team-requests');
  const requests=team?.pendingRequests || [];
  container.hidden=!requests.length;
  container.innerHTML=requests.length?`<h3>Team needs you <span>${requests.length}</span></h3>`+requests.map(({runId,request})=>{
    const c=team.children.find(c=>c.runId===runId);
    return `<button type="button" data-node="${esc(runId)}" data-review-request="${esc(request.id)}" aria-label="Review ${esc(request.kind)} for ${esc(c?.title || runId)} (${esc(runId)})" class="cw-team-request"><span><strong>${esc(c?.title || runId)}</strong><small>${esc(c?.role || 'member')} · ${esc(hostName(c?.host || ''))} · ${esc(runId)}</small></span><span>${esc(request.kind==='approval'?'Approval':'Question')} · ${esc(request.title)} ↗</span></button>`;
  }).join(''):'';
}

async function loadChildDetail() {
  const c=team?.children.find(c=>c.runId===state.node);
  if(!c?.managed)return;
  const load=++childLoad,sessionId=state.session;
  try {
    const next=await api(targetPath({sessionId,runId:c.runId}));
    if(load===childLoad && sessionId===state.session && state.node===c.runId)acceptChildDetail(next);
  } catch(error) {if(load===childLoad)setError('member-notice',error.message);}
}

function acceptChildDetail(next) {
  if(next.child.rootSessionId!==state.session || next.child.runId!==state.node || (childDetail && next.child.revision<childDetail.child.revision))return;
  childDetail=next;
  for(const command of next.commands || [])if(pending.has(command.requestId))Object.assign(pending.get(command.requestId),{state:command.state,error:command.error});
  for(const event of next.events)if(event.command && pending.has(event.command.requestId))Object.assign(pending.get(event.command.requestId),{state:event.command.state,error:event.command.error});
  persistPending();renderOutbox();renderMemberControls();renderDetail();
  if(requestToReview?.sessionId===state.session && requestToReview.runId===next.child.runId) {
    const card=[...el('member-requests').children].find(c=>c.dataset.request===requestToReview.requestId);
    requestToReview=null;
    if(card){card.scrollIntoView({block:'center'});card.tabIndex=-1;(card.querySelector('button:not(:disabled),input:not(:disabled),textarea:not(:disabled)') || card).focus({preventScroll:true});}
  }
}

function renderMemberControls() {
  const container=el('member-controls'),requests=el('member-requests');
  const c=childDetail?.child.runId===state.node?childDetail.child:team?.children.find(c=>c.runId===state.node);
  if(!c) {
    container.replaceChildren();requests.replaceChildren();setError('member-notice','');
    const n=node();
    if(n && n.role!=='root')container.innerHTML='<p class="cw-source-note">View only · This member has no console control connection. Resolve host prompts in its native app.</p>';
    return;
  }
  const actions=[];
  if(c.managed) {
    if(activeTurn(c) && c.capabilities.interrupt)actions.push(['interrupt','Interrupt member']);
    if(['idle','interrupted','disconnected','failed'].includes(c.state))actions.push(['resume','Resume member']);
    if(c.state!=='closed')actions.push(['stop','Stop member']);
  }
  const html=`<p class="cw-member-state"><strong>${esc(c.state)}</strong> · Crew ${esc(c.runState || 'unknown')}${c.assignmentState?' · assignment '+esc(c.assignmentState):''}</p>`+(c.managed?`<div class="cw-session-actions">${actions.map(([action,label])=>`<button type="button" class="cw-text-button" data-child-action="${action}" ${childActionBusy || capability!=='ready'?'disabled':''}>${label}</button>`).join('')}</div>`:'<p class="cw-source-note">View only · This member has no console control connection. Resolve host prompts in its native app.</p>');
  if(container.innerHTML!==html)container.innerHTML=html;
  setError('member-notice',c.error || '');
  if(c.managed && childDetail?.child.runId===c.runId)renderRequestCards(requests,childDetail.requests,{sessionId:state.session,runId:c.runId,title:`${c.title} · ${c.role} · ${hostName(c.host)} · ${c.runId}`});
  else requests.replaceChildren();
}

root.addEventListener('click',async event=>{
  const button=event.target.closest('[data-child-action]');if(!button || childActionBusy)return;
  const c=childDetail?.child.runId===state.node?childDetail.child:team?.children.find(c=>c.runId===state.node);
  if(!c?.managed || capability!=='ready')return;
  const action=button.dataset.childAction;
  if(action==='stop') {
    const confirmed=await confirmAction(`Stop ${c.title}?`,'This stops this member. Its result and output stay available.','Stop member','Keep member');
    if(!confirmed || state.node!==c.runId || state.session!==c.rootSessionId)return;
  }
  childActionBusy=true;renderMemberControls();
  await mutate(targetPath({sessionId:c.rootSessionId,runId:c.runId})+'/actions',{requestId:requestId(),action,revision:c.revision},c.rootSessionId,c.title+' · '+action,undefined,c.runId);
  childActionBusy=false;renderMemberControls();
});

function renderOutbox() {
  const visible = [...pending.values()].filter(item => item.sessionId === state.session && item.state !== 'delivered');
  const focusId = document.activeElement?.dataset?.retry;
  el('outbox').innerHTML = visible.map(item => `<div class="cw-pending"><strong>${esc(commandLabels[item.state])}</strong><p>${esc(item.label)}${item.body.text ? ': ' + esc(item.body.text) : ''}${item.error ? '\n' + esc(item.error) : ''}</p>${['failed','uncertain'].includes(item.state) && selectedSession()?.state !== 'closed' ? `<button type="button" class="cw-text-button" data-retry="${esc(item.body.requestId)}">${item.state === 'uncertain' ? 'Check delivery' : 'Retry ' + esc(item.label.toLowerCase())}</button>` : ''}</div>`).join('');
  if (focusId) [...el('outbox').querySelectorAll('button')].find(b => b.dataset.retry === focusId)?.focus({preventScroll:true});
}

async function mutate(path, body, sessionId, label, previous, runId) {
  const item = previous || {path, body, sessionId, label, ...(runId?{runId}:{})};
  item.state = 'sending'; item.error = ''; pending.set(body.requestId, item); persistPending(); renderOutbox();
  try {
    const result = await api(path, body);
    item.state = result.command.state; item.error = result.command.error || '';
    if(result.child) {
      if(team?.sessionId===sessionId) {
        const index=team.children.findIndex(c=>c.runId===result.child.runId);
        if(index>=0 && team.children[index].revision<=result.child.revision)team.children[index]=result.child;
      }
      if(childDetail?.child.runId===result.child.runId && childDetail.child.revision<=result.child.revision)childDetail.child=result.child;
      renderMemberControls();renderTeamRequests();
    } else {
      const index = bootstrap.sessions.findIndex(s => s.id === result.session.id);
      if (index < 0) bootstrap.sessions.unshift(result.session); else if (bootstrap.sessions[index].revision <= result.session.revision) bootstrap.sessions[index] = result.session;
      renderSessions();
    }
    if (state.session === sessionId) { setError('console-error', ''); renderSession(); }
  } catch (error) { item.state = error.uncertain ? 'uncertain' : 'failed'; item.error = error.message; }
  persistPending(); renderOutbox();
  return item;
}

async function sendMessage(interrupt = false) {
  const s = selectedSession(), text = el('message').value.trim();
  if (!s || !text || el('send').disabled) return;
  const body = {requestId:requestId(), text, ...(interrupt ? {interrupt:true} : {})};
  // The durable outbox owns this text before the network call; keep edits typed during delivery intact.
  el('message').value = ''; saveDraft();
  await mutate(`/api/console/sessions/${encodeURIComponent(s.id)}/messages`, body, s.id, 'Message');
  // Failed text stays in the outbox with an explicit retry; do not put a second copy in the composer.
}

async function action(action) {
  const s = selectedSession();
  if (!s || actionBusy) return;
  if (action === 'close') {
    const confirmed = await confirmAction('Close this session?', 'This stops the root and its Crew team. Saved conversations, results, and workspaces stay available.', 'Close session');
    if (!confirmed || selectedSession()?.id !== s.id) return;
  }
  actionBusy = true; renderSession();
  await mutate(`/api/console/sessions/${encodeURIComponent(s.id)}/actions`, {requestId:requestId(), action, revision:s.revision}, s.id, action[0].toUpperCase() + action.slice(1));
  actionBusy = false; renderSession();
}

function confirmAction(title, copy, button, cancel='Keep session') {
  el('confirm-title').textContent = title; el('confirm-copy').textContent = copy; el('confirm-action').textContent = button; el('confirm-action').setAttribute('aria-label',button);
  const dialog = el('confirm-dialog');const cancelButton=dialog.querySelector('[value=cancel]');cancelButton.textContent=cancel;cancelButton.setAttribute('aria-label',cancel); dialog.returnValue = ''; dialog.showModal();
  return new Promise(resolve => dialog.addEventListener('close', () => resolve(dialog.returnValue === 'confirm'), {once:true}));
}

function updateModels() {
  const provider = bootstrap?.providers.find(p => p.id === el('launch-host').value);
  if (!provider) { el('launch-submit').disabled = true; return; }
  el('launch-submit').disabled = !provider.available;
  const accessLabels = {default:'Host default', workspace:'Workspace writes', full:'Full access'};
  const accessModes = provider.capabilities.accessModes || (provider.id === 'claude' ? ['default','full'] : ['default','workspace','full']);
  const access = el('launch-access').value;
  el('launch-access').innerHTML = accessModes.map(a => `<option value="${esc(a)}">${esc(accessLabels[a])}</option>`).join('');
  el('launch-access').value = accessModes.includes(access) ? access : 'default';
  el('launch-model').innerHTML = '<option value="">Host default</option>' + provider.models.map(m => `<option value="${esc(m.id)}">${esc(m.label)}</option>`).join('');
  el('launch-model').value = provider.models.some(m => m.id === provider.defaultModel) ? provider.defaultModel : '';
  el('provider-note').textContent = !provider.available ? provider.reason || 'Provider unavailable.' : `${provider.capabilities.activeInput === 'queue' ? 'Active messages queue until the turn ends.' : 'Active messages steer the current turn.'}${provider.capabilities.interrupt ? ' Interruption is available.' : ''}`;
  updateEfforts();
}
function updateEfforts() {
  const provider = bootstrap?.providers.find(p => p.id === el('launch-host').value);
  const model = provider?.models.find(m => m.id === el('launch-model').value);
  el('launch-effort').innerHTML = '<option value="">Host default</option>' + (model?.efforts || []).map(e => `<option value="${esc(e)}">${esc(e)}</option>`).join('');
  el('launch-effort').disabled = !model?.efforts?.length;
}
function openLaunch() {
  if (capability !== 'ready' || el('new-session').disabled) return;
  if (!el('launch-cwd').value) el('launch-cwd').value = selectedSession()?.cwd || bootstrap.projects[0]?.cwd || '';
  el('launch-dialog').showModal();
}

el('launch-form').addEventListener('submit', async event => {
  event.preventDefault();
  const form = el('launch-form');
  const data = new FormData(form);
  const payload = launchPending || {requestId:requestId(), cwd:String(data.get('cwd')).trim(), host:data.get('host'), mode:data.get('mode'), prompt:String(data.get('prompt')).trim(), access:data.get('access'),
    ...(data.get('title') ? {title:String(data.get('title')).trim()} : {}), ...(data.get('model') ? {model:data.get('model')} : {}), ...(data.get('effort') ? {effort:data.get('effort')} : {})};
  if (!payload.prompt || !payload.cwd.startsWith('/')) { setError('launch-error','Enter an outcome and an absolute project directory.'); return; }
  form.querySelectorAll('input,textarea,select,button').forEach(e => e.disabled = true);
  setError('launch-error',''); el('launch-submit').textContent = 'Launching…';
  try {
    const result = await api('/api/console/sessions', payload);
    const index = bootstrap.sessions.findIndex(s => s.id === result.session.id);
    if (index < 0) bootstrap.sessions.unshift(result.session); else bootstrap.sessions[index] = result.session;
    launchPending = null; storage.set('launch-pending','');
    el('launch-dialog').close();
    form.reset(); updateModels();
    if (result.command.state !== 'delivered') {
      pending.set(payload.requestId, {path:'/api/console/sessions', body:payload, sessionId:result.session.id, label:'Session launch', state:result.command.state, error:result.command.error || ''}); persistPending();
    }
    await selectSession(result.session.id);
  } catch (error) {
    launchPending = error.uncertain ? payload : null;
    storage.set('launch-pending', launchPending ? JSON.stringify(launchPending) : '');
    setError('launch-error', error.message + (error.uncertain ? ' The launch may have reached the host. Check this same launch before starting another.' : ''));
  } finally {
    form.querySelectorAll('input,textarea,select,button').forEach(e => e.disabled = !!launchPending);
    form.querySelectorAll('[data-close-dialog]').forEach(e => e.disabled = false);
    el('launch-submit').disabled = false;
    el('launch-submit').textContent = launchPending ? 'Check launch' : 'Launch session';
    if (!launchPending) el('launch-effort').disabled = !el('launch-effort').options.length || el('launch-effort').options.length === 1;
  }
});

root.addEventListener('click', async event => {
  const b = event.target.closest('button'); if (!b) return;
  if (b.dataset.session) { await selectSession(b.dataset.session); return; }
  if (b.hasAttribute('data-new-session') || b.id === 'new-session') { openLaunch(); return; }
  if (b.hasAttribute('data-close-dialog')) { el('launch-dialog').close(); return; }
  if (b.dataset.action) { await action(b.dataset.action); return; }
  if (b.dataset.retry) {
    if (b.disabled) return; b.disabled = true;
    const previous = pending.get(b.dataset.retry); if (!previous) return;
    const body = previous.state === 'uncertain' ? previous.body : {...previous.body, requestId:requestId()};
    if (body.revision !== undefined && previous.state !== 'uncertain') body.revision = (previous.runId ? team?.children.find(c=>c.runId===previous.runId)?.revision : selectedSession()?.revision) ?? body.revision;
    pending.delete(previous.body.requestId);
    await mutate(previous.path, body, previous.sessionId, previous.label, {...previous,body});
  }
});
el('composer').addEventListener('submit', event => { event.preventDefault(); sendMessage(); });
el('message').addEventListener('input',saveDraft);
el('message').addEventListener('keydown',event => { if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !event.isComposing) { event.preventDefault(); sendMessage(); } });
el('interrupt-send').addEventListener('click', async () => {
  if (!el('message').value.trim()) { el('message').focus(); return; }
  if (await confirmAction('Interrupt and send?', 'Interrupt the root’s current turn and start a new turn with your message. Delegated members keep working.', 'Interrupt & send')) await sendMessage(true);
});
el('launch-host').addEventListener('change',updateModels);
el('launch-model').addEventListener('change',updateEfforts);
el('conversation').addEventListener('scroll', () => {
  const t = el('conversation');
  state.conversationFollow = t.scrollHeight - t.scrollTop - t.clientHeight < 35;
  el('follow-conversation').hidden = state.conversationFollow;
}, {passive:true});
el('follow-conversation').addEventListener('click', () => { state.conversationFollow = true; el('conversation').scrollTop = el('conversation').scrollHeight; el('follow-conversation').hidden = true; });
el('older').addEventListener('click', async () => {
  if (loadingHistory || !consoleDetail?.before) return;
  const id = state.session, cursor = consoleDetail.before;
  loadingHistory = true; renderSession(); el('older').textContent = 'Loading history…';
  try {
    const older = await api(`/api/console/sessions/${encodeURIComponent(id)}?before=${encodeURIComponent(cursor)}`);
    if (state.session !== id) return;
    const cache = historyBySession.get(id);
    for (const event of older.events) if (!cache.has(event.id) && cache.size<500) cache.set(event.id,event);
    historyCursor.set(id, older.before); consoleDetail.before = older.before;
    renderConversation();
  } catch (error) { if (state.session === id) setError('console-error',error.message); }
  finally { loadingHistory = false; el('older').textContent = '↑ Load older messages'; renderSession(); }
});
el('reconnect').addEventListener('click', async () => {
  const ok = await loadBootstrap();
  if (ok && state.session) await selectSession(state.session); else connect();
});
window.addEventListener('pagehide',saveDraft);


// Canvas, queue and panel. Positions are set through the CSSOM: the page's CSP allows no inline styles.
const FAULT_STATES = new Set(['failed','blocked','stalled']);
const SVG = 'http://www.w3.org/2000/svg';
const flowEls = new Map();
let lastFlow = null;
let queueNumbers = new Map();
let knownEntries = new Map();
let clearedLog = [];
let pickTried = '';
let seenKey = '';
/** False while the running server predates dismissals: the page is read from disk on each load, the server's code is not. */
let seenSupported = false;
let toastTimer = 0;
const canSeen = () => capability === 'ready' && seenSupported;
const RESTART = 'This console server was started before dismissals existed. Restart crew console, then try again.';
/** Visible in either view and either panel, unlike the conversation's own error line. */
function notify(text) {
  const toast = el('toast');
  toast.textContent = text; toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.hidden = true; }, 8000);
}
let queueScope = '';
let nowKey = '';
let panelDrag = null;
const changed = (e, k, v) => { const c = e.__c || (e.__c = {}); if (c[k] === v) return false; c[k] = v; return true; };
const setHtml = (e, html) => { if (changed(e, 'html', html)) e.innerHTML = html; };
const setText = (e, text) => { if (changed(e, 'text', text)) e.textContent = text; };
const waited = at => { const e = elapsed(at); return e === 'Just now' ? '<1m' : e.replace(' ago', '').toLowerCase(); };

function refreshQueue() {
  const split = splitSeen(buildQueue(snapshot.nodes, bootstrap?.sessions || [], queueItems, snapshot.workstreams), seen);
  dismissedEntries = split.dismissed;
  const next = sortQueue(state.project ? split.open.filter(e => e.project === state.project) : split.open, state.order);
  const ids = new Set(next.map(e => e.id)), dismissed = new Set(split.dismissed.map(e => e.id));
  // Changing the project filter empties the list without clearing anything.
  if (queueScope !== state.project) { queueScope = state.project; knownEntries = new Map(); }
  // An entry that was here and is gone was cleared, here or in its host, or dismissed.
  if (snapshot.nodes.length) for (const [id, e] of knownEntries) if (!ids.has(id)) clearedLog.unshift({ id, who: e.who, label: e.label, number: queueNumbers.get(id) || '', how: dismissed.has(id) ? 'dismissed' : 'cleared' });
  clearedLog = clearedLog.slice(0, 30);
  knownEntries = new Map(next.map(e => [e.id, e]));
  queueEntries = next;
  queueNumbers = new Map(sortQueue(next, 'urgency').map((e, i) => [e.id, String(i + 1).padStart(2, '0')]));
}

function toneOf(n) {
  const entry = queueEntries.find(e => e.nodeId === n.id);
  if (entry) return entry.kind === 'fault' ? 'fault' : 'you';
  if (dismissedEntries.some(e => e.nodeId === n.id)) return 'seen';
  if (FAULT_STATES.has(n.state) && n.consoleState !== 'closed') return 'fault';
  return (n.consoleState ? ['running','starting'].includes(n.consoleState) : n.state === 'running') ? 'run' : 'idle';
}

function orderedStreams() {
  const q = state.query.toLowerCase();
  const born = new Map(snapshot.nodes.filter(n => n.id === n.workstreamId).map(n => [n.id, n.createdAt]));
  // A hidden stream comes back on its own only while one of its agents is halted on a request.
  const halted = new Set(queueEntries.filter(e => e.request).map(e => e.workstreamId));
  return snapshot.workstreams.filter(w => (!state.project || w.project === state.project) && (!seen.streams.has(w.id) || halted.has(w.id))).filter(w => !q || (w.name + ' ' + w.project).toLowerCase().includes(q) || snapshot.nodes.some(n => n.workstreamId === w.id && n.name.toLowerCase().includes(q)))
    .slice().sort((a, b) => newerFirst(a.updatedAt, b.updatedAt) || (born.get(b.id) || '').localeCompare(born.get(a.id) || ''));
}

function renderFlow() {
  const field = el('map');
  const seen = new Set();
  const make = (key, tag, parent) => {
    let e = flowEls.get(key);
    if (!e) { e = tag === 'path' || tag === 'svg' ? document.createElementNS(SVG, tag) : document.createElement(tag); flowEls.set(key, e); parent.append(e); }
    seen.add(key);
    return e;
  };
  const cls = (e, value) => { if (changed(e, 'class', value)) e.setAttribute('class', value); };
  const place = (e, b) => { const v = [b.x - b.w / 2, b.y - b.h / 2, b.w, b.h].join(); if (!changed(e, 'box', v)) return; e.style.left = b.x - b.w / 2 + 'px'; e.style.top = b.y - b.h / 2 + 'px'; e.style.width = b.w + 'px'; e.style.height = b.h + 'px'; };
  const lanesLayer = make('layer:lanes', 'div', field), svg = make('layer:svg', 'svg', field), packets = make('layer:packets', 'div', field), nodesLayer = make('layer:nodes', 'div', field);
  cls(lanesLayer, 'cw-layer'); cls(svg, 'cw-links'); cls(packets, 'cw-layer'); cls(nodesLayer, 'cw-layer');
  svg.setAttribute('aria-hidden', 'true');

  const byId = new Map(snapshot.nodes.map(n => [n.id, n]));
  const tones = new Map(snapshot.nodes.map(n => [n.id, toneOf(n)]));
  const below = { you: new Set(), fault: new Set(), run: new Set() };
  for (const n of snapshot.nodes) {
    const set = below[tones.get(n.id)];
    if (!set) continue;
    for (let p = n, guard = 0; p && guard < 50 && !set.has(p.id); p = byId.get(p.parentId), guard++) set.add(p.id);
    set.add(n.workstreamId);
  }
  const flow = lastFlow = layoutFlow(snapshot.nodes, orderedStreams(), { open: state.open, focus: state.focus, hot: new Set(queueEntries.map(e => e.nodeId)) });
  if (changed(field, 'size', flow.width + 'x' + flow.height)) { field.style.width = flow.width + 460 + 'px'; field.style.height = flow.height + 'px'; svg.setAttribute('width', String(flow.width)); svg.setAttribute('height', String(flow.height)); }

  for (const lane of flow.lanes) {
    const e = make('lane:' + lane.id, 'div', lanesLayer);
    if (!e.firstChild) e.innerHTML = '<button type="button" class="cw-lane-toggle"></button>';
    cls(e, 'cw-lane');
    place(e, { x: 186 + (flow.width - 226) / 2, y: lane.top + lane.height / 2, w: flow.width - 226, h: lane.height });
    const toggle = e.firstChild;
    toggle.dataset.lane = lane.id; toggle.hidden = !lane.members;
    setText(toggle, lane.open ? '–' : '+');
    toggle.setAttribute('aria-expanded', String(lane.open));
    toggle.setAttribute('aria-label', (lane.open ? 'Fold ' : 'Unfold ') + (byId.get(lane.id)?.name || 'this stream'));
  }

  const kindOf = target => {
    if (target.startsWith('sum:')) { const lane = snapshot.nodes.filter(n => n.workstreamId === target.slice(4) && n.id !== target.slice(4)).map(n => tones.get(n.id)); return lane.includes('you') ? 'back' : lane.includes('fault') ? 'fault' : lane.includes('run') ? 'fwd' : 'idle'; }
    return below.you.has(target) ? 'back' : below.fault.has(target) ? 'fault' : below.run.has(target) ? 'fwd' : 'idle';
  };
  flow.links.forEach(([from, to], index) => {
    const a = flow.boxes.get(from), b = flow.boxes.get(to);
    if (!a || !b) return;
    const d = edgePath(a, b), kind = kindOf(to), key = from + '>' + to;
    const path = make('edge:' + key, 'path', svg);
    cls(path, 'cw-edge cw-edge-' + kind);
    if (changed(path, 'd', d)) path.setAttribute('d', d);
    if (kind !== 'back' && kind !== 'fwd') return;
    const dot = make('packet:' + key, 'span', packets);
    cls(dot, 'cw-packet' + (kind === 'back' ? ' cw-packet-back' : ''));
    if (changed(dot, 'd', d)) dot.style.offsetPath = "path('" + d + "')";
    if (changed(dot, 'pace', index)) { dot.style.animationDuration = 2.6 + index % 3 * .5 + 's'; dot.style.animationDelay = -(index * .4) + 's'; }
  });

  for (const [id, box] of flow.boxes) {
    if (id === 'you') {
      const e = make('you', 'div', nodesLayer);
      if (!e.firstChild) e.innerHTML = '<strong>You</strong><span></span>';
      cls(e, 'cw-you'); place(e, box);
      setText(e.lastChild, queueEntries.length ? queueEntries.length + ' waiting' : 'all clear');
      continue;
    }
    const e = make('node:' + id, 'button', nodesLayer);
    if (!e.firstChild) { e.type = 'button'; e.innerHTML = '<span class="cw-orb" aria-hidden="true"></span><span class="cw-node-text"><span class="cw-node-title"></span><span class="cw-node-summary"></span></span><span class="cw-badge" hidden></span>'; }
    const title = e.querySelector('.cw-node-title'), summary = e.querySelector('.cw-node-summary'), badge = e.querySelector('.cw-badge');
    place(e, box);
    if (box.kind === 'summary') {
      const members = snapshot.nodes.filter(n => n.workstreamId === box.lane && n.id !== box.lane);
      const count = tone => members.filter(n => tones.get(n.id) === tone).length;
      const first = queueEntries.find(q => q.workstreamId === box.lane && q.nodeId !== box.lane);
      e.dataset.laneOpen = box.lane;
      cls(e, 'cw-node cw-kind-summary cw-tone-' + (count('you') ? 'you' : count('fault') ? 'fault' : count('run') ? 'run' : 'idle'));
      setText(title, members.length + (members.length === 1 ? ' member' : ' members'));
      setText(summary, [count('run') + ' running', count('you') ? count('you') + ' need you' : '', count('fault') ? count('fault') + ' fault' : ''].filter(Boolean).join(' · '));
      e.setAttribute('aria-label', 'Unfold ' + (byId.get(box.lane)?.name || 'this stream'));
      badge.hidden = !first; setText(badge, first ? queueNumbers.get(first.id) || '' : '');
      continue;
    }
    const n = byId.get(id);
    if (!n) continue;
    const on = id === state.node, tone = tones.get(id), entry = queueEntries.find(q => q.nodeId === id);
    e.dataset.node = id;
    cls(e, 'cw-node cw-kind-' + box.kind + ' cw-tone-' + tone + (state.focus && !on && !below.you.has(id) && !below.fault.has(id) ? ' cw-dim' : ''));
    e.setAttribute('aria-pressed', String(on));
    e.setAttribute('aria-label', n.name + ', ' + status(n));
    setText(title, n.name); setText(summary, nodeSummary(n));
    badge.hidden = !entry; setText(badge, entry ? queueNumbers.get(entry.id) || '' : '');
  }
  for (const [key, e] of flowEls) if (!seen.has(key) && key !== 'tether') { e.remove(); flowEls.delete(key); }
  updateTether();
}

/** A dotted line from the selected node to the panel that shows it. */
function updateTether() {
  const svg = flowEls.get('layer:svg');
  if (!svg || !lastFlow) return;
  let path = flowEls.get('tether');
  if (!path) { path = document.createElementNS(SVG, 'path'); path.setAttribute('class', 'cw-edge cw-edge-tether'); flowEls.set('tether', path); }
  if (path.parentNode !== svg) svg.append(path);
  const box = lastFlow.boxes.get(state.node), panel = el('panel');
  let d = '';
  if (box && state.mode === 'canvas' && getComputedStyle(panel).position === 'absolute') {
    const p = panel.getBoundingClientRect(), f = el('map').getBoundingClientRect();
    const sx = box.x + box.w / 2 + 6, tx = p.left - f.left - 4, ty = p.top - f.top + 30;
    if (tx > sx + 24) { const dx = Math.max(40, (tx - sx) * .5); d = 'M ' + sx + ' ' + box.y + ' C ' + (sx + dx) + ' ' + box.y + ', ' + (tx - dx) + ' ' + ty + ', ' + tx + ' ' + ty; }
  }
  if (changed(path, 'd', d)) path.setAttribute('d', d);
}

function renderPanel() {
  el('panel').dataset.panel = state.panel;
  root.querySelectorAll('[data-panel-set]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.panelSet === state.panel)));
}

function applyMode() {
  root.dataset.mode = state.mode;
  el('queue-view').hidden = state.mode !== 'queue';
  root.querySelectorAll('[data-mode-set]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.modeSet === state.mode)));
  el('focus-toggle').setAttribute('aria-pressed', String(state.focus));
  el('focus-toggle').hidden = state.mode !== 'canvas';
  storage.set('mode', state.mode); storage.set('focus', state.focus ? '1' : '0');
  renderFlow(); renderQueue();
}

/** Selects a node wherever it lives: its root's session is opened first when it has one. */
async function pickNode(id, requestId) {
  const n = snapshot.nodes.find(n => n.id === id);
  if (!n) return;
  const owner = bootstrap?.sessions.find(s => s.rootNodeId === n.workstreamId);
  if (owner) {
    if (state.session !== owner.id) { wanted = ''; await selectSession(owner.id); }
    if (id !== owner.rootNodeId || state.node !== id) select(id, requestId);
    else { state.panel = 'talk'; renderPanel(); renderFlow(); }
    return;
  }
  if (state.session) { saveDraft(); state.session = ''; consoleDetail = null; team = null; childDetail = null; renderTeamRequests(); renderMemberControls(); updateSelectionUrl(); renderSession(); }
  select(id, requestId);
}

const currentEntry = () => queueEntries.find(e => e.id === state.entry) || queueEntries[0] || null;
const badgeHtml = e => '<span class="cw-badge' + (e.kind === 'fault' ? ' cw-fault' : '') + '">' + esc(queueNumbers.get(e.id) || '') + '</span>';

function renderQueue() {
  const count = queueEntries.length;
  setText(el('queue-count'), count ? String(count) : '');
  const shown = new Set(orderedStreams().map(w => w.id));
  const working = snapshot.nodes.filter(n => shown.has(n.workstreamId) && toneOf(n) === 'run').length, streams = shown.size;
  setText(el('sitrep'), snapshot.nodes.length
    ? (count ? count + (count === 1 ? ' thing is' : ' things are') + ' waiting on you' : 'Nothing is waiting on you') + ' · ' + working + ' working · ' + streams + (streams === 1 ? ' stream' : ' streams')
    : 'No Crew work yet. Start a session and it flows across this canvas.');
  setHtml(el('queue-rail'), '<strong>Queue</strong>' + (count ? queueEntries.map(e => '<button type="button" class="cw-rail-item" data-entry="' + esc(e.id) + '" aria-current="' + (e.nodeId === state.node) + '" aria-label="' + esc(e.label + ' from ' + e.who) + '">'
    + badgeHtml(e) + '<span><b>' + esc(e.who) + '</b><small>' + esc(e.label.toLowerCase() + ' · ' + (e.project || e.stream) + ' · ' + waited(e.since)) + '</small></span></button>').join('') : '<span>Nothing is waiting on you.</span>'));
  renderProjects(); renderSeenMenu(); renderSeenControls();
  if (state.mode === 'queue') renderQueueView();
}

function renderQueueView() {
  const cur = currentEntry();
  const at = cur ? queueEntries.indexOf(cur) : -1;
  const after = cur ? queueEntries.slice(at + 1).concat(queueEntries.slice(0, at)) : [];
  setText(el('next-count'), after.length ? after.length + ' more' : '');
  setHtml(el('up-next'), after.slice(0, 6).map(e => '<button type="button" class="cw-q-card" data-entry="' + esc(e.id) + '"><span>' + badgeHtml(e) + esc(e.label) + '<small>' + esc(waited(e.since)) + '</small></span><b>' + esc(e.title) + '</b><small>' + esc(e.who + ' · ' + [e.project, e.stream].filter(Boolean).join(' / ')) + '</small></button>').join('')
    || '<p class="cw-subtitle">Nothing else is waiting.</p>');
  setText(el('cleared-count'), String(clearedLog.length));
  setHtml(el('cleared'), clearedLog.slice(0, 8).map(c => '<div class="cw-q-done"><span class="cw-badge">' + esc(c.number) + '</span><span><b>' + esc(c.who) + '</b><small>' + esc(c.label.toLowerCase() + ' ' + c.how) + '</small></span></div>').join(''));
  setText(el('cleared-note'), clearedLog.length ? 'Each one is already on its way back to its agent.' : 'What you clear lands here, newest first.');
  el('wire-out').classList.toggle('cw-live', clearedLog.length > 0);
  el('wire-in').classList.toggle('cw-live', after.length > 0);
  root.querySelectorAll('[data-order]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.order === state.order)));
  const old = staleEntries();
  el('dismiss-old').hidden = !old.length || !canSeen();
  setText(el('dismiss-old'), 'Dismiss ' + old.length + ' older than a day');
  const now = el('queue-now');
  if (!cur) {
    nowKey = '';
    setHtml(now, '<article class="cw-now cw-calm"><h1>All clear.</h1><p>Nothing is waiting on you. Whatever an agent needs next arrives from the right.</p></article>');
    return;
  }
  // Keep the live focus on this entry's node, so its output and its controls load.
  if (state.node !== cur.nodeId && pickTried !== cur.id) { pickTried = cur.id; pickNode(cur.nodeId); }
  if (nowKey !== cur.id) {
    nowKey = cur.id;
    const path = [];
    for (let p = snapshot.nodes.find(n => n.id === cur.nodeId), guard = 0; p && guard < 20; p = snapshot.nodes.find(n => n.id === p.parentId), guard++) path.unshift(p.name);
    now.__c = {};
    now.innerHTML = '<article class="cw-now' + (cur.kind === 'fault' ? ' cw-fault' : '') + '"><div class="cw-now-head">' + badgeHtml(cur) + '<span>' + esc(cur.label) + '</span><span class="cw-tag">' + esc(cur.project || cur.stream) + '</span><span class="cw-mono" id="now-age"></span></div>'
      + '<div class="cw-path"><span>You</span>' + path.map(name => '<i aria-hidden="true"></i><span>' + esc(name) + '</span>').join('') + '</div><h1>' + esc(cur.title) + '</h1><p id="now-copy"></p><div id="now-request"></div>'
      + '<div class="cw-evidence"><div>live output</div><pre id="now-evidence"></pre></div><div class="cw-now-actions" id="now-actions"></div></article>';
  }
  setText(el('now-age'), 'waiting ' + waited(cur.since));
  const member = team?.sessionId === cur.sessionId ? team.children.find(c => c.runId === cur.runId) : null;
  const copy = cur.request ? '' : cur.kind === 'attention' ? 'It is waiting for an answer in its host app. The console can only observe it.'
    : !cur.runId ? 'Resume reconnects this root. Its conversation and its team are retained.'
    : member?.managed ? 'Its files and history are retained. Resume reconnects it from the console; agent mail never does.'
    : 'This member has no console control connection. Resolve it in its host app.';
  setText(el('now-copy'), copy); el('now-copy').hidden = !copy;
  if (cur.request) renderRequestCards(el('now-request'), [cur.request], { sessionId: cur.sessionId, ...(cur.runId ? { runId: cur.runId } : {}), title: cur.who, prefix: 'queue-' });
  const ready = state.node === cur.nodeId && capability === 'ready';
  setHtml(el('now-actions'), (cur.kind === 'fault' && !cur.runId && ready ? '<button type="button" class="cw-go" data-action="resume">Resume session</button>' : '')
    + (cur.kind === 'fault' && member?.managed && ready ? '<button type="button" class="cw-go" data-child-action="resume">Resume member</button><button type="button" class="cw-stop" data-child-action="stop">Stop member</button>' : '')
    + (!cur.request && canSeen() ? '<button type="button" data-seen-mark="' + esc(entryMark(cur)) + '">Dismiss</button>' + (ownsOpenSession(cur.workstreamId) ? '' : '<button type="button" data-seen-hide="' + esc(cur.workstreamId) + '">Hide this stream</button>') : '')
    + '<button type="button" data-open-node="' + esc(cur.nodeId) + '">Open on canvas</button>' + (after.length ? '<button type="button" class="cw-later" data-queue-later>Later</button>' : ''));
  renderQueueEvidence();
}

function renderQueueEvidence() {
  const pre = document.getElementById('now-evidence');
  const cur = currentEntry();
  if (!pre || !cur || state.mode !== 'queue') return;
  const events = state.node !== cur.nodeId ? null : childDetail?.child.runId === state.node ? childDetail.events : detail?.events;
  setText(pre, !events ? 'Reading its output…' : events.length ? events.slice(-4).map(e => (e.at ? time(e.at) + '  ' : '') + (e.title || e.kind) + '\n' + String(e.text || '').slice(-600)).join('\n\n') : 'No public output recorded yet.');
}

root.addEventListener('click', event => {
  const b = event.target.closest('button');
  if (!b) return;
  if (b.dataset.modeSet) { state.mode = b.dataset.modeSet; applyMode(); }
  else if (b.id === 'focus-toggle') { state.focus = !state.focus; state.open = {}; applyMode(); }
  else if (b.dataset.lane) { const lane = lastFlow?.lanes.find(l => l.id === b.dataset.lane); if (lane) { state.open[lane.id] = !lane.open; renderFlow(); } }
  else if (b.dataset.laneOpen) { state.open[b.dataset.laneOpen] = true; renderFlow(); }
  else if (b.dataset.panelSet) { state.panel = b.dataset.panelSet; renderPanel(); }
  else if (b.dataset.order) { state.order = b.dataset.order; state.entry = ''; refreshQueue(); renderQueue(); }
  else if (b.dataset.entry) {
    const entry = queueEntries.find(e => e.id === b.dataset.entry);
    if (!entry) return;
    state.entry = entry.id;
    if (state.mode === 'queue') { renderQueue(); return; }
    if (state.open[entry.workstreamId] === false) delete state.open[entry.workstreamId];
    pickNode(entry.nodeId, entry.request?.id);
  }
  else if (b.dataset.openNode) { state.mode = 'canvas'; applyMode(); pickNode(b.dataset.openNode); }
  else if (b.hasAttribute('data-queue-later')) stepQueue(1);
  else if (b.dataset.seenMark) seenMutate({ mark: [b.dataset.seenMark] });
  else if (b.dataset.seenUnmark) seenMutate({ unmark: [b.dataset.seenUnmark] });
  else if (b.dataset.seenHide) seenMutate({ hide: [b.dataset.seenHide] });
  else if (b.dataset.showStream) seenMutate({ show: [b.dataset.showStream] });
  else if (b.id === 'seen-reset') seenMutate({ reset: true });
  else if (b.id === 'dismiss-old') dismissStale();
});

const ownsOpenSession = id => !!bootstrap?.sessions.some(s => s.rootNodeId === id && s.state !== 'closed');
/** Faults and host-only waits older than a day. Requests never go stale: an agent is halted on each. */
const staleEntries = () => queueEntries.filter(e => !e.request && Date.now() - Date.parse(e.since) > 86_400_000);

function acceptSeen(next) {
  const key = JSON.stringify(next);
  if (key === seenKey) return;
  seenKey = key;
  seen = { entries: new Set(next.entries), streams: new Set(next.streams) };
}
/** Dismissals are stored by the console server, so they outlive this tab and this browser. */
async function seenMutate(change) {
  if (!canSeen()) { notify(capability === 'ready' ? RESTART : 'Console controls are unavailable. Reconnect, then try again.'); return; }
  try {
    acceptSeen((await api('/api/console/seen', { requestId: requestId(), ...change })).seen);
    renderSnapshot();
  } catch (error) { notify(error.status === 404 ? RESTART : 'Could not save that: ' + error.message); }
}
async function dismissStale() {
  const marks = staleEntries().map(entryMark);
  for (let i = 0; i < marks.length; i += 400) await seenMutate({ mark: marks.slice(i, i + 400) });
}

function renderProjects() {
  const counts = new Map();
  for (const w of snapshot.workstreams) counts.set(w.project, (counts.get(w.project) || 0) + 1);
  const select = el('project-filter');
  setHtml(select, '<option value="">All projects</option>' + [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([project, n]) => '<option value="' + esc(project) + '">' + esc(project) + ' · ' + n + '</option>').join(''));
  if (select.value !== state.project) select.value = state.project;
  select.hidden = counts.size < 2 && !state.project;
}
function renderSeenMenu() {
  const hidden = snapshot.workstreams.filter(w => seen.streams.has(w.id));
  el('hidden-label').hidden = !hidden.length;
  setHtml(el('hidden-streams'), hidden.map(w => '<button type="button" class="cw-stream" data-show-stream="' + esc(w.id) + '"><span class="cw-stream-name">' + esc(w.name) + '</span><span class="cw-stream-meta">' + esc(w.project + ' · ' + elapsed(w.updatedAt)) + '</span></button>').join(''));
  const count = dismissedEntries.filter(e => !seen.streams.has(e.workstreamId)).length;
  el('seen-reset').hidden = !count || !canSeen();
  setText(el('seen-reset'), 'Bring back ' + count + ' dismissed ' + (count === 1 ? 'item' : 'items'));
}
function renderSeenControls() {
  const n = node();
  const open = n && queueEntries.find(e => e.nodeId === n.id && !e.request), gone = n && dismissedEntries.find(e => e.nodeId === n.id);
  if (!n || !canSeen()) { setHtml(el('seen-controls'), n && open && capability === 'ready' ? '<p class="cw-source-note">' + esc(RESTART) + '</p>' : ''); return; }
  const hidden = seen.streams.has(n.workstreamId);
  setHtml(el('seen-controls'), (open ? '<button type="button" class="cw-text-button" data-seen-mark="' + esc(entryMark(open)) + '">Mark as seen</button>' : '')
    + (gone && !hidden ? '<button type="button" class="cw-text-button" data-seen-unmark="' + esc(entryMark(gone)) + '">Seen · bring it back</button>' : '')
    + (n.role !== 'root' || ownsOpenSession(n.workstreamId) ? '' : hidden ? '<button type="button" class="cw-text-button" data-show-stream="' + esc(n.workstreamId) + '">Show this stream again</button>' : '<button type="button" class="cw-text-button" data-seen-hide="' + esc(n.workstreamId) + '">Hide this stream</button>'));
}
el('project-filter').addEventListener('change', event => {
  state.project = event.target.value; state.entry = '';
  storage.set('project', state.project);
  renderSnapshot();
});
function stepQueue(dir) {
  if (queueEntries.length < 2) return;
  const at = queueEntries.findIndex(e => e.id === currentEntry()?.id);
  state.entry = queueEntries[(at + dir + queueEntries.length) % queueEntries.length].id;
  renderQueue();
}
document.addEventListener('keydown', event => {
  if (state.mode !== 'queue' || event.metaKey || event.ctrlKey || event.altKey || document.querySelector('dialog[open]')) return;
  if (['INPUT','TEXTAREA','SELECT'].includes(event.target?.tagName)) return;
  if (event.key === 'j') { event.preventDefault(); stepQueue(1); }
  else if (event.key === 'k') { event.preventDefault(); stepQueue(-1); }
  else if (event.key === 'd') { const cur = currentEntry(); if (cur && !cur.request) { event.preventDefault(); seenMutate({ mark: [entryMark(cur)] }); } }
});
el('panel-grip').addEventListener('pointerdown', event => {
  const panel = el('panel');
  const at = (panel.style.translate || '0px 0px').split(' ').map(v => parseFloat(v) || 0);
  panelDrag = { x: event.clientX, y: event.clientY, ox: at[0], oy: at[1] || 0 };
  event.currentTarget.setPointerCapture(event.pointerId);
});
el('panel-grip').addEventListener('pointermove', event => {
  if (!panelDrag) return;
  el('panel').style.translate = panelDrag.ox + event.clientX - panelDrag.x + 'px ' + (panelDrag.oy + event.clientY - panelDrag.y) + 'px';
  updateTether();
});
el('panel-grip').addEventListener('pointerup', () => { panelDrag = null; });
el('plane').addEventListener('scroll', updateTether, {passive:true});
window.addEventListener('resize', updateTether);
applyMode();

(async () => {
  await loadBootstrap();
  try {
    launchPending = JSON.parse(storage.get('launch-pending','null'));
    if (launchPending) {
      el('launch-host').value = launchPending.host; updateModels();
      el('launch-model').value = launchPending.model || ''; updateEfforts();
      for (const [field,value] of Object.entries(launchPending)) { const control = el('launch-form').elements.namedItem(field); if (control && field !== 'model' && field !== 'host') control.value = value; }
      el('advanced').open = true;
      el('launch-submit').textContent = 'Check launch'; el('launch-form').querySelectorAll('input,textarea,select').forEach(e => e.disabled = true); setError('launch-error','A previous launch has uncertain delivery. Check it before starting another.');
    }
  } catch { launchPending = null; }
  const requested = new URLSearchParams(location.search).get('session');
  const selected = bootstrap?.sessions.find(s => s.id === requested) || (!wanted ? bootstrap?.sessions[0] : null);
  if (selected) await selectSession(selected.id); else connect();
})();

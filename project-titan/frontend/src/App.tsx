import { useEffect, useRef, useState } from "react";
import { api } from "./api";

type Message = { id: string; role: "user" | "assistant"; text: string };
type BackendStatusType = "Connecting" | "Ready" | "Ollama offline" | "Model missing" | "Voice unavailable" | "Disconnected";

const welcomeMessage: Message = { id: "greeting", role: "assistant", text: "Hello! I'm TITAN, your AI workspace assistant. Tell me what you want to plan or analyze. I can discuss and draft, but I cannot carry out actions." };
const MAX_RECORDING_MS = 120000;
const MAX_AUDIO_BYTES = 20 * 1024 * 1024;

const navigation = [
  { name: "Overview", icon: "◫" },
  { name: "AI Workspace", icon: "✧" },
  { name: "Projects", icon: "▦" },
  { name: "Tasks", icon: "✓" },
  { name: "Communications", icon: "✉" },
  { name: "Calendar", icon: "▣" },
  { name: "Settings", icon: "⚙" },
];

// Polls one request at a time, so a slow reply can never overwrite a newer one.
function BackendStatus() {
  const [status, setStatus] = useState<BackendStatusType>("Connecting");

  useEffect(() => {
    const controller = new AbortController();
    let timer: number | undefined;
    const check = async () => {
      let next: BackendStatusType = "Disconnected";
      try {
        const data = await api("/health", { timeoutMs: 6000, signal: controller.signal });
        if (data.status === "healthy") next = !data.ollama ? "Ollama offline" : !data.model_ready ? "Model missing" : data.whisper === "unavailable" ? "Voice unavailable" : "Ready";
      } catch { /* stays Disconnected */ }
      if (controller.signal.aborted) return;
      setStatus(next);
      timer = window.setTimeout(check, next === "Ready" ? 30000 : 5000);
    };
    void check();
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, []);

  const color = status === "Ready" ? "#36d69a" : status === "Disconnected" ? "#e46b75" : "#e4aa62";
  return <div className="connection" role="status"><span className="online-dot" style={{ background: color, boxShadow: `0 0 9px ${color}80` }} />Local AI: {status}</div>;
}

type RecordItem = { id: string; title: string; notes: string; date: string; status: string; priority: string };
type WorkspacePage = "Projects" | "Tasks" | "Communications" | "Calendar";
const pageConfig = {
  Projects: { singular: "Project", statuses: ["Planned", "Active", "Completed"], date: "Deadline" },
  Tasks: { singular: "Task", statuses: ["Pending", "In progress", "Completed"], date: "Due date" },
  Communications: { singular: "Draft", statuses: ["Draft", "Ready for review"], date: "Review date" },
  Calendar: { singular: "Event", statuses: ["Scheduled", "Completed", "Cancelled"], date: "Event date" },
};
function sameShape(value: unknown, initial: unknown): boolean {
  if (Array.isArray(initial)) return Array.isArray(value) && value.every(x => !!x && typeof x.id === "string" && typeof x.text === "string" && (x.role === "user" || x.role === "assistant"));
  if (initial && typeof initial === "object") return !!value && typeof value === "object" && Object.entries(initial).every(([k, v]) => Array.isArray(v) ? Array.isArray((value as Record<string, unknown>)[k]) && ((value as Record<string, unknown[]>)[k]).every(isRecord) : typeof (value as Record<string, unknown>)[k] === typeof v);
  return typeof value === typeof initial;
}
function isRecord(x: unknown): boolean {
  return !!x && typeof x === "object" && ["id","title","notes","date","status","priority"].every(k => typeof (x as Record<string, unknown>)[k] === "string");
}
function useTitanStorage<T,>(key: string, initial: T) {
  const [value, setValue] = useState<T>(() => {
    try { const raw = localStorage.getItem(key); if (!raw) return initial; const parsed: unknown = JSON.parse(raw); return sameShape(parsed, initial) ? parsed as T : initial; }
    catch { return initial; }
  });
  const [storageError, setStorageError] = useState(false);
  useEffect(() => {
    try { localStorage.setItem(key, JSON.stringify(value)); setStorageError(false); }
    catch { setStorageError(true); }
  }, [key, value]);
  return { value, setValue, storageError };
}
const dayKeyNow = () => { const t = new Date(); return `${t.getFullYear()}-${String(t.getMonth()+1).padStart(2,"0")}-${String(t.getDate()).padStart(2,"0")}`; };
const isOverdue = (x: RecordItem) => !!x.date && x.date.slice(0,10) < dayKeyNow() && !["Completed","Cancelled","Ready for review"].includes(x.status);
const niceDate = (d: string) => d ? new Date(`${d.slice(0,10)}T00:00`).toLocaleDateString(undefined,{day:"numeric",month:"short",year:"numeric"}) : "No date";

type ViewProps = { items: RecordItem[]; onChange: (items: RecordItem[]) => void };

// Shared record logic. Each page draws it in its own way.
function useRecords(page: WorkspacePage, { items, onChange }: ViewProps) {
  const config = pageConfig[page];
  const blank = (): RecordItem => ({ id: "", title: "", notes: "", date: "", status: config.statuses[0], priority: "Medium" });
  const [draft, setDraft] = useState<RecordItem>(blank);
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("All");
  const [priority, setPriority] = useState("All");
  const [sort, setSort] = useState("Recent");
  const [notice, setNotice] = useState("");
  const visible = items.filter(x => (filter === "All" || x.status === filter) && (priority === "All" || x.priority === priority) && (x.title+" "+x.notes).toLowerCase().includes(search.toLowerCase()));
  if (sort === "Deadline") visible.sort((a,b)=>(a.date||"9999").localeCompare(b.date||"9999"));
  else if (sort === "Name") visible.sort((a,b)=>a.title.localeCompare(b.title));
  else visible.reverse();
  const create = () => { setDraft(blank()); setNotice(""); setOpen(true); };
  const edit = (item: RecordItem) => { setDraft({...item}); setNotice(""); setOpen(true); };
  const close = () => { setDraft(blank()); setOpen(false); };
  const save = () => {
    if (!draft.title.trim()) { setNotice("Add a title before saving."); return false; }
    const item = {...draft, title: draft.title.trim(), id: draft.id || crypto.randomUUID()};
    onChange(draft.id ? items.map(x => x.id === draft.id ? item : x) : [...items, item]);
    setNotice("Saved"); return true;
  };
  const setStatus = (item: RecordItem, status: string) => { onChange(items.map(x => x.id === item.id ? {...x,status} : x)); if (draft.id === item.id) setDraft({...draft,status}); setNotice("Status updated"); };
  const remove = (item: RecordItem) => { if (!window.confirm(`Delete ${item.title}?`)) return; onChange(items.filter(x => x.id !== item.id)); if (draft.id === item.id) close(); setNotice("Deleted"); };
  return { page, config, items, draft, setDraft, open, create, edit, close, save, setStatus, remove, search, setSearch, filter, setFilter, priority, setPriority, sort, setSort, visible, notice, setNotice };
}
type Records = ReturnType<typeof useRecords>;

function Filters({ r, hideStatus }: { r: Records; hideStatus?: boolean }) {
  return <div className="filters">
    <input aria-label="Search" placeholder="Search" value={r.search} onChange={e=>r.setSearch(e.target.value)}/>
    {!hideStatus && <select aria-label="Status filter" value={r.filter} onChange={e=>r.setFilter(e.target.value)}>{["All",...r.config.statuses].map(x=><option key={x} value={x}>{x==="All"?"All statuses":x}</option>)}</select>}
    <select aria-label="Priority filter" value={r.priority} onChange={e=>r.setPriority(e.target.value)}>{["All","High","Medium","Low"].map(x=><option key={x} value={x}>{x==="All"?"All priorities":x}</option>)}</select>
    <select aria-label="Sort" value={r.sort} onChange={e=>r.setSort(e.target.value)}><option value="Recent">Newest first</option><option value="Deadline">By date</option><option value="Name">By name</option></select>
  </div>;
}

function StatusSelect({ r, item }: { r: Records; item: RecordItem }) {
  return <select className="status-select" aria-label={`Status of ${item.title}`} value={item.status} onChange={e=>r.setStatus(item,e.target.value)}>{r.config.statuses.map(x=><option key={x}>{x}</option>)}</select>;
}

function ItemActions({ r, item }: { r: Records; item: RecordItem }) {
  return <div className="row"><button className="btn small" onClick={()=>r.edit(item)}>Edit</button><button className="btn small danger" onClick={()=>r.remove(item)}>Delete</button></div>;
}

function Drawer({ r }: { r: Records }) {
  const { open, close } = r;
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  if (!open) return null;
  const d = r.draft;
  return <div className="scrim" onMouseDown={e=>{if(e.target===e.currentTarget)close();}}>
    <form className="drawer" role="dialog" aria-modal="true" aria-label={`${d.id?"Edit":"New"} ${r.config.singular}`} onSubmit={e=>{e.preventDefault();if(r.save())close();}}>
      <h2>{d.id?"Edit":"New"} {r.config.singular.toLowerCase()}</h2>
      <label>Title<input autoFocus required value={d.title} onChange={e=>r.setDraft({...d,title:e.target.value})}/></label>
      <label>Description<textarea rows={5} value={d.notes} onChange={e=>r.setDraft({...d,notes:e.target.value})}/></label>
      <label>{r.config.date}<input type="date" value={d.date} onChange={e=>r.setDraft({...d,date:e.target.value})}/></label>
      <label>Status<select value={d.status} onChange={e=>r.setDraft({...d,status:e.target.value})}>{r.config.statuses.map(x=><option key={x}>{x}</option>)}</select></label>
      <label>Priority<select value={d.priority} onChange={e=>r.setDraft({...d,priority:e.target.value})}>{["Low","Medium","High"].map(x=><option key={x}>{x}</option>)}</select></label>
      {r.notice && <p role="status" className="warn">{r.notice}</p>}
      <div className="row"><button className="btn primary" type="submit">Save {r.config.singular.toLowerCase()}</button><button className="btn" type="button" onClick={close}>Cancel</button></div>
    </form>
  </div>;
}

/* Projects: portfolio gallery with progress rings */
function ProjectsView(props: ViewProps) {
  const r = useRecords("Projects", props);
  const stage: Record<string, number> = { Planned: 8, Active: 55, Completed: 100 };
  return <div className="view">
    <div className="segments" role="group" aria-label="Project status">{["All",...r.config.statuses].map(s=><button key={s} aria-pressed={r.filter===s} onClick={()=>r.setFilter(s)}>{s}<b>{s==="All"?r.items.length:r.items.filter(x=>x.status===s).length}</b></button>)}</div>
    <div className="toolbar"><Filters r={r} hideStatus/><button className="btn primary" onClick={r.create}>New project</button></div>
    <div className="gallery">
      {r.visible.map(item=><article className={`project ${item.status.toLowerCase()}`} key={item.id}>
        <div className="project-top"><div className="ring" style={{["--p" as string]: stage[item.status] ?? 0}} role="img" aria-label={`Stage: ${item.status}`}><span>{item.status==="Completed"?"✓":item.status==="Active"?"▶":"○"}</span></div>
          <div><h3>{item.title}</h3><span className={`tag ${item.priority.toLowerCase()}`}>{item.priority} priority</span></div></div>
        <p className="notes">{item.notes || "No description yet."}</p>
        <p className={isOverdue(item)?"warn":"muted"}>{isOverdue(item)?"Overdue · ":""}{niceDate(item.date)}</p>
        <div className="project-foot"><StatusSelect r={r} item={item}/><ItemActions r={r} item={item}/></div>
      </article>)}
      {!r.visible.length && <div className="empty"><h3>{r.items.length?"Nothing matches these filters":"No projects yet"}</h3><p className="muted">{r.items.length?"Change the search or filters.":"Create your first project to see it here."}</p></div>}
    </div>
    <Drawer r={r}/>
  </div>;
}

/* Tasks: drag-and-drop board or table */
function TasksView(props: ViewProps) {
  const r = useRecords("Tasks", props);
  const [view, setView] = useState<"Board"|"Table">("Board");
  const [quick, setQuick] = useState("");
  const done = r.items.filter(x=>x.status==="Completed").length;
  const percent = r.items.length ? Math.round(done/r.items.length*100) : 0;
  const add = () => { if (!quick.trim()) return; props.onChange([...r.items, {id:crypto.randomUUID(),title:quick.trim(),notes:"",date:"",status:"Pending",priority:"Medium"}]); setQuick(""); };
  return <div className="view">
    <form className="quick" onSubmit={e=>{e.preventDefault();add();}}><span aria-hidden="true">＋</span><input aria-label="Quick add task" placeholder="Type a task and press Enter" value={quick} onChange={e=>setQuick(e.target.value)}/><button className="btn primary" type="submit" disabled={!quick.trim()}>Add task</button></form>
    <div className="meter"><div><i style={{width:`${percent}%`}}/></div><span>{done} of {r.items.length} done · {r.items.filter(isOverdue).length} overdue</span></div>
    <div className="toolbar"><Filters r={r}/><div className="row"><button className="btn" onClick={()=>setView(view==="Board"?"Table":"Board")}>{view==="Board"?"Table view":"Board view"}</button><button className="btn" onClick={r.create}>Detailed task</button></div></div>
    {view==="Board" ? <div className="board">{r.config.statuses.filter(s=>r.filter==="All"||r.filter===s).map(status=><section className="lane" key={status} onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();const item=r.items.find(x=>x.id===e.dataTransfer.getData("text/plain"));if(item&&item.status!==status)r.setStatus(item,status);}}>
      <h3>{status}<span>{r.visible.filter(x=>x.status===status).length}</span></h3>
      {r.visible.filter(x=>x.status===status).map(item=><article className={`task ${item.priority.toLowerCase()}`} key={item.id} draggable onDragStart={e=>e.dataTransfer.setData("text/plain",item.id)}>
        <h4>{item.title}</h4>{item.notes&&<p className="notes">{item.notes}</p>}
        <p className={isOverdue(item)?"warn":"muted"}>{isOverdue(item)?"Overdue · ":""}{niceDate(item.date)} · {item.priority}</p>
        <StatusSelect r={r} item={item}/><ItemActions r={r} item={item}/></article>)}
      {!r.visible.some(x=>x.status===status)&&<p className="drop-hint">Drop a task here</p>}
    </section>)}</div>
    : <div className="table-wrap"><table><thead><tr><th>Task</th><th>Due</th><th>Priority</th><th>Status</th><th><span className="sr">Actions</span></th></tr></thead><tbody>{r.visible.map(item=><tr key={item.id}><td>{item.title}</td><td className={isOverdue(item)?"warn":""}>{niceDate(item.date)}</td><td><span className={`tag ${item.priority.toLowerCase()}`}>{item.priority}</span></td><td><StatusSelect r={r} item={item}/></td><td><ItemActions r={r} item={item}/></td></tr>)}{!r.visible.length&&<tr><td colSpan={5} className="muted">No tasks to show.</td></tr>}</tbody></table></div>}
    <Drawer r={r}/>
  </div>;
}

/* Communications: inbox-style list with a writing surface */
function CommunicationsView(props: ViewProps) {
  const r = useRecords("Communications", props);
  const d = r.draft;
  const copy = async () => { try { await navigator.clipboard.writeText(d.title+"\n\n"+d.notes); r.setNotice("Draft copied"); } catch { r.setNotice("Clipboard unavailable"); } };
  return <div className="view">
    <p className="banner">Drafts only. Gmail is not connected and nothing is sent automatically. <a href="https://mail.google.com/" target="_blank" rel="noreferrer">Open Gmail ↗</a></p>
    <div className="mail">
      <div className="mail-list"><button className="btn primary" onClick={r.create}>Write new draft</button><Filters r={r}/>
        {r.visible.map(item=><button key={item.id} className="mail-row" aria-current={d.id===item.id} onClick={()=>r.edit(item)}><strong>{item.title}</strong><span>{item.notes.slice(0,70)||"Empty draft"}</span><small className={isOverdue(item)?"warn":""}>{item.status} · {item.priority} · {niceDate(item.date)}</small></button>)}
        {!r.visible.length&&<p className="muted">No drafts to show.</p>}
      </div>
      <form className="paper" onSubmit={e=>{e.preventDefault();const id=d.id||crypto.randomUUID();if(!d.title.trim())return;const item={...d,id,title:d.title.trim()};props.onChange(d.id?r.items.map(x=>x.id===id?item:x):[...r.items,item]);r.setDraft(item);r.setNotice("Draft saved");}}>
        <input className="subject" aria-label="Subject" required placeholder="Subject" value={d.title} onChange={e=>r.setDraft({...d,title:e.target.value})}/>
        <textarea aria-label="Recipient and message" placeholder="To: name&#10;&#10;Write your message" value={d.notes} onChange={e=>r.setDraft({...d,notes:e.target.value})}/>
        <div className="paper-meta"><label>Review date<input type="date" value={d.date} onChange={e=>r.setDraft({...d,date:e.target.value})}/></label><label>Status<select value={d.status} onChange={e=>r.setDraft({...d,status:e.target.value})}>{r.config.statuses.map(x=><option key={x}>{x}</option>)}</select></label><label>Priority<select value={d.priority} onChange={e=>r.setDraft({...d,priority:e.target.value})}>{["Low","Medium","High"].map(x=><option key={x}>{x}</option>)}</select></label></div>
        <div className="row"><button className="btn primary" type="submit">Save draft</button><button className="btn" type="button" disabled={!d.title&&!d.notes} onClick={()=>void copy()}>Copy draft</button>{d.id&&<button className="btn danger" type="button" onClick={()=>r.remove(d)}>Delete</button>}<span role="status" className="muted">{r.notice}</span></div>
      </form>
    </div>
  </div>;
}

/* Calendar: the official Google Calendar, embedded */
function GoogleCalendarView({ calendarId, onSave }: { calendarId: string; onSave: (id: string) => void }) {
  const [input, setInput] = useState(calendarId);
  const [editing, setEditing] = useState(!calendarId);
  const [mode, setMode] = useState("MONTH");
  const [reload, setReload] = useState(0);
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const src = "https://calendar.google.com/calendar/embed?" + new URLSearchParams({ src: calendarId, ctz: zone, mode, showTitle: "0", showPrint: "0" });
  return <div className="view calendar-view">
    <div className="toolbar">
      {calendarId && !editing ? <div className="segments" role="group" aria-label="Calendar view">{[["MONTH","Month"],["WEEK","Week"],["AGENDA","Agenda"]].map(([v,l])=><button key={v} aria-pressed={mode===v} onClick={()=>setMode(v)}>{l}</button>)}</div> : <span/>}
      <div className="row">{calendarId&&!editing&&<><button className="btn" onClick={()=>setReload(reload+1)}>Refresh</button><button className="btn" onClick={()=>setEditing(true)}>Change calendar</button></>}<a className="btn primary" href="https://calendar.google.com/calendar/u/0/r" target="_blank" rel="noreferrer">Add or edit events ↗</a></div>
    </div>
    {editing ? <form className="link-card" onSubmit={e=>{e.preventDefault();const id=input.trim();if(!id)return;onSave(id);setEditing(false);}}>
      <h2>Show your Google Calendar</h2>
      <p className="muted">Enter your Gmail address (or a Calendar ID from Google Calendar settings). Stay signed in to that Google account in this browser. No password is needed here.</p>
      <label>Gmail address or Calendar ID<input required value={input} placeholder="yourname@gmail.com" onChange={e=>setInput(e.target.value)}/></label>
      <div className="row"><button className="btn primary" type="submit">Show calendar</button>{calendarId&&<button className="btn" type="button" onClick={()=>{setInput(calendarId);setEditing(false);}}>Cancel</button>}</div>
    </form> : <>
      <div className="frame"><iframe key={reload} title="Google Calendar" src={src}/></div>
      <p className="muted">Blank or asking for access? Sign in to Google in this browser and allow third-party cookies for calendar.google.com, then press Refresh.</p>
    </>}
  </div>;
}

const styles = `
@import url("https://fonts.googleapis.com/css2?family=Sora:wght@500;600;700&family=IBM+Plex+Sans:wght@400;500;600&display=swap");
:root{color-scheme:dark;--bg:#060912;--panel:#0f192c;--panel2:#15213a;--line:#2b3d5c;--text:#eef3ff;--muted:#9aacc6;--cyan:#4ce8ef;--blue:#397aff;--violet:#6255e9;--green:#36d69a;--orange:#e4aa62;--red:#e46b75;--display:Sora,"Segoe UI",sans-serif}
*{box-sizing:border-box}
html,body,#root{margin:0;padding:0;width:100%;height:100%}
body{background:var(--bg);color:var(--text);font:14px/1.55 "IBM Plex Sans","Segoe UI",sans-serif;overflow:hidden}
h1,h2,h3,h4,p,dl,dd{margin:0}h1,h2,h3,h4{font-family:var(--display);line-height:1.3;overflow-wrap:anywhere}h2{font-size:18px}h3{font-size:15px}h4{font-size:14px}
button,input,select,textarea{font:inherit;color:inherit}button{cursor:pointer}button:disabled{opacity:.45;cursor:not-allowed}
a{color:var(--cyan)}
:focus-visible{outline:2px solid var(--cyan);outline-offset:2px}
input:not([type=checkbox]),select,textarea{min-width:0;padding:10px 12px;background:#0a1324;border:1px solid var(--line);border-radius:10px}
input:focus,select:focus,textarea:focus{border-color:var(--cyan)}
textarea{resize:vertical}
label{display:grid;gap:6px;color:var(--muted);font-size:13px}label input,label select,label textarea{color:var(--text);width:100%}
.titan-shell{height:100dvh;display:flex;flex-direction:column;background:radial-gradient(ellipse at 80% -10%,#1b2c58,transparent 50%),radial-gradient(ellipse at 0 110%,#201648,transparent 45%),var(--bg)}
.rail{display:flex;align-items:center;gap:20px;margin:12px 16px 0;padding:8px 14px;background:#0d1628d9;border:1px solid var(--line);border-radius:18px;box-shadow:0 0 30px #31bde514}
.brand{display:flex;align-items:center;gap:10px;font:700 18px var(--display)}
.brand-logo,.avatar{display:grid;place-items:center;width:36px;height:36px;flex:none;border-radius:11px;background:linear-gradient(140deg,#08bcd4,var(--violet))}
.avatar{border-radius:50%;font-size:12px;font-weight:600}
.rail nav{flex:1;display:flex;justify-content:center;gap:4px;min-width:0;overflow-x:auto;padding:3px}
.nav-item{display:flex;align-items:center;gap:7px;padding:9px 13px;white-space:nowrap;background:none;border:1px solid transparent;border-radius:11px;color:var(--muted)}
.nav-item i{font-style:normal}.nav-item:hover:not(:disabled){color:var(--text);background:#17233b}
.nav-item[aria-current=page]{color:var(--text);border-color:#41d9ed66;background:linear-gradient(120deg,#0b607066,#5342aa55);box-shadow:0 0 18px #31bde530}
.rail-end,.connection{display:flex;align-items:center;gap:10px}.connection{font-size:12px;color:var(--muted)}.online-dot{width:8px;height:8px;border-radius:50%}
.page{flex:1;min-height:0;overflow:auto;padding:24px max(20px,calc((100% - 1320px)/2)) 32px;display:flex;flex-direction:column;gap:20px}
.page>*{flex-shrink:0}.page>.chat,.page>.calendar-view{flex:1 0 480px}
.page-head h1{font-size:30px;letter-spacing:-.5px}.page-head p,.muted{color:var(--muted)}.muted{font-size:13px}.warn{color:var(--orange)}
.row{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
.btn{display:inline-block;padding:9px 15px;background:#17263f;border:1px solid #34466a;border-radius:10px;text-decoration:none;color:var(--text)}
.btn:hover:not(:disabled){border-color:var(--cyan)}.btn.primary{background:linear-gradient(120deg,#087f9a,var(--violet));border-color:transparent;box-shadow:0 0 18px #31bde533}
.btn.small{padding:5px 10px;font-size:12px}.btn.danger{color:#ffb0b6}
.view{display:flex;flex-direction:column;gap:16px}
.toolbar,.filters{display:flex;flex-wrap:wrap;gap:10px;align-items:center}.toolbar{justify-content:space-between}
.tag{display:inline-block;padding:2px 9px;border-radius:20px;font-size:12px;color:var(--cyan);background:#4ce8ef17}.tag.high{color:#ffa9af;background:#e46b7522}.tag.low{color:var(--green);background:#36d69a1c}
.notes{white-space:pre-wrap;overflow-wrap:anywhere;color:#c2cce0;font-size:13px;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
.card{padding:20px;background:#0f192cdd;border:1px solid var(--line);border-radius:18px;display:grid;gap:14px;align-content:start;min-width:0}
/* Overview */
.overview{display:grid;gap:18px}
.hero{display:flex;align-items:center;justify-content:space-between;gap:30px;padding:38px;border-radius:28px;border:1px solid #38598a;background:linear-gradient(115deg,#0e2a41,#171c42 60%,#251b52);overflow:hidden}
.hero>div:first-child{flex:1;display:grid;gap:14px}.hero h1{font-size:clamp(28px,4vw,48px);letter-spacing:-1.5px}
.ask{display:flex;flex-wrap:wrap;gap:10px;max-width:640px}.ask input{flex:1 1 220px}
.orbit{position:relative;width:200px;height:200px;flex:none;display:grid;place-items:center}
.orbit i{position:absolute;inset:0;border-radius:50%;border:1px solid #4ce8ef55;border-top-color:var(--cyan);animation:spin 14s linear infinite}.orbit i:nth-child(2){inset:14%;border-color:#6c7fff55;border-right-color:#a39cff;animation-duration:9s;animation-direction:reverse}.orbit i:nth-child(3){inset:28%;border-style:dashed;animation-duration:22s}
.orbit b{font:700 34px var(--display);text-shadow:0 0 22px var(--cyan)}.orbit.small{width:130px;height:130px}.orbit.live i{animation-duration:2.5s}
@keyframes spin{to{transform:rotate(360deg)}}
.tiles{display:grid;grid-template-columns:repeat(4,1fr);gap:14px}
.tile{display:grid;gap:4px;text-align:left;padding:18px 20px;background:var(--panel);border:1px solid var(--line);border-bottom:3px solid var(--cyan);border-radius:6px 22px 6px 22px}.tile:nth-child(even){border-bottom-color:var(--violet)}.tile:hover{background:var(--panel2)}.tile strong{font:600 28px var(--display)}.tile span{color:var(--muted)}
.overview-lower{display:grid;grid-template-columns:1.6fr 1fr;gap:18px}
.timeline{list-style:none;margin:0;padding:0}.timeline li{display:grid;grid-template-columns:105px 1fr;gap:14px}.timeline time{font-size:12px;padding-top:10px}.timeline button{display:grid;text-align:left;background:none;border:0;border-left:2px solid var(--violet);padding:8px 16px;overflow-wrap:anywhere}.timeline small{color:var(--muted)}
dl div{display:flex;justify-content:space-between;padding:10px 0;border-top:1px solid var(--line)}dd{color:var(--orange)}
/* AI Workspace */
.chat{display:grid;grid-template-columns:250px minmax(0,1fr);gap:18px;min-height:0;height:0}
.chat-side{display:flex;flex-direction:column;align-items:stretch;gap:10px;text-align:center;overflow:auto}.chat-side .orbit{align-self:center;margin:8px}
.console{display:flex;flex-direction:column;min-height:0;background:#0a1222e6;border:1px solid #38598a;border-radius:24px;box-shadow:inset 0 0 60px #397aff12;overflow:hidden}
.chat-messages{flex:1;min-height:0;overflow:auto;display:flex;flex-direction:column;gap:18px;padding:24px}
.message{max-width:78%;display:grid;gap:5px}.message small{color:var(--muted)}.message>div{padding:12px 16px;white-space:pre-wrap;overflow-wrap:anywhere;border-left:2px solid var(--cyan);background:#13203780;border-radius:0 14px 14px 0}
.message.user{align-self:flex-end;justify-items:end}.message.user>div{border:0;border-radius:16px 4px 16px 16px;background:linear-gradient(135deg,#164356,#29356b)}
.thinking{animation:pulse 1.4s ease-in-out infinite}@keyframes pulse{50%{opacity:.4}}
.voice-feedback{padding:0 20px 8px;font-size:13px}.composer{display:flex;flex-wrap:wrap;gap:8px;padding:14px;border-top:1px solid var(--line)}.composer>textarea{flex:1 1 200px;resize:none}
.mic.listening{background:#a62d41}
/* Projects */
.segments{display:flex;flex-wrap:wrap;align-self:flex-start;gap:4px;padding:5px;background:#0a1324;border:1px solid var(--line);border-radius:30px}.segments button{padding:7px 16px;border:0;border-radius:20px;background:none;color:var(--muted)}.segments button[aria-pressed=true]{background:linear-gradient(120deg,#087f9a,var(--violet));color:white}.segments b{margin-left:8px;font-weight:600}
.gallery{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,310px),1fr));gap:18px}
.project{display:flex;flex-direction:column;gap:14px;padding:22px;background:linear-gradient(160deg,var(--panel2),#0b1222);border:1px solid var(--line);border-radius:22px;--accent:var(--violet)}.project.active{--accent:var(--cyan)}.project.completed{--accent:var(--green)}.project:hover{border-color:var(--accent)}
.project-top{display:flex;gap:16px;align-items:center}.ring{width:62px;height:62px;flex:none;border-radius:50%;display:grid;place-items:center;background:conic-gradient(var(--accent) calc(var(--p)*1%),#263653 0);box-shadow:0 0 20px #31bde526}.ring span{width:50px;height:50px;border-radius:50%;display:grid;place-items:center;background:var(--panel);color:var(--accent)}
.project-foot{margin-top:auto;display:flex;flex-wrap:wrap;justify-content:space-between;gap:10px;padding-top:14px;border-top:1px solid var(--line)}
.status-select{padding:5px 8px!important;font-size:12px}
.empty{grid-column:1/-1;text-align:center;padding:60px 20px;border:1px dashed var(--line);border-radius:22px}
/* Tasks */
.quick{display:flex;align-items:center;gap:12px;padding:8px 8px 8px 20px;border:1px solid #41d9ed66;border-radius:40px;background:#0a1324;box-shadow:0 0 28px #31bde51f}.quick input{flex:1;border:0!important;background:none!important}.quick .btn{border-radius:30px}
.meter{display:flex;align-items:center;gap:14px;font-size:13px;color:var(--muted)}.meter>div{flex:1;height:6px;background:#17263f;border-radius:6px}.meter i{display:block;height:100%;border-radius:6px;background:linear-gradient(90deg,var(--cyan),var(--violet))}
.board{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,260px),1fr));gap:16px;align-items:stretch}
.lane{display:flex;flex-direction:column;gap:10px;min-height:260px;padding:4px 12px 12px;border-top:2px solid var(--blue);background:linear-gradient(#397aff14,transparent 180px)}.lane:nth-child(2){border-color:var(--cyan)}.lane:nth-child(3){border-color:var(--green)}.lane h3{display:flex;justify-content:space-between;padding:10px 2px}
.task{display:grid;gap:8px;padding:14px;background:var(--panel);border:1px solid var(--line);border-left:3px solid var(--cyan);border-radius:8px;cursor:grab;overflow-wrap:anywhere}.task.high{border-left-color:var(--red)}.task.low{border-left-color:var(--green)}
.drop-hint{text-align:center;padding:22px;border:1px dashed var(--line);border-radius:8px;color:var(--muted);font-size:13px}
.table-wrap{overflow:auto}table{width:100%;border-collapse:collapse;min-width:620px}th,td{text-align:left;padding:12px;border-bottom:1px solid var(--line)}th{color:var(--muted);font-weight:500;font-size:13px}.sr{position:absolute;clip-path:inset(50%)}
/* Communications */
.banner{padding:10px 16px;border:1px solid #e4aa6255;background:#e4aa6212;border-radius:12px;font-size:13px}
.mail{display:grid;grid-template-columns:minmax(260px,360px) minmax(0,1fr);gap:0;border:1px solid var(--line);border-radius:20px;overflow:hidden;background:#0a1222}
.mail-list{display:flex;flex-direction:column;gap:8px;padding:16px;border-right:1px solid var(--line)}.mail-list .filters>*{flex:1 1 120px}
.mail-row{display:grid;gap:3px;text-align:left;padding:12px;background:none;border:0;border-bottom:1px solid var(--line);overflow-wrap:anywhere}.mail-row span,.mail-row small{color:var(--muted)}.mail-row small.warn{color:var(--orange)}.mail-row[aria-current=true]{background:#397aff26;border-radius:10px}
.paper{display:flex;flex-direction:column;gap:14px;padding:28px;min-width:0}.paper .subject{font:600 22px var(--display);border:0;border-bottom:1px solid var(--line);border-radius:0;background:none}.paper textarea{flex:1;min-height:300px;border:0;background:none;line-height:1.8}.paper-meta{display:flex;flex-wrap:wrap;gap:12px}.paper-meta label{flex:1 1 150px}
/* Calendar */
.calendar-view .frame{flex:1;min-height:560px;padding:8px;background:#fff;border-radius:20px;box-shadow:0 0 0 1px #41d9ed88,0 0 38px #31bde52e}.frame iframe{display:block;width:100%;height:100%;min-height:544px;border:0}
.link-card{width:min(100%,560px);margin:30px auto;display:grid;gap:16px;padding:30px;background:var(--panel);border:1px solid #38598a;border-radius:24px}
/* Settings */
.settings{width:min(100%,940px);display:grid}.settings section{display:grid;grid-template-columns:260px minmax(0,1fr);gap:30px;padding:28px 0;border-top:1px solid var(--line)}.fields{display:grid;gap:14px;overflow-wrap:anywhere}.check{display:flex;align-items:center;gap:10px}
/* Editor */
.scrim{position:fixed;inset:0;z-index:20;display:flex;justify-content:flex-end;background:#02050ccc}.drawer{width:min(100%,440px);height:100%;overflow:auto;display:flex;flex-direction:column;gap:16px;padding:28px;background:#101a2e;border-left:1px solid var(--cyan);box-shadow:-20px 0 60px #31bde526}.drawer>*{flex-shrink:0}
.compact-mode .page{gap:12px;padding-top:14px}.compact-mode .card,.compact-mode .project,.compact-mode .task,.compact-mode .hero{padding:12px}.compact-mode .chat-messages{gap:8px;padding:14px}.compact-mode .settings section{padding:14px 0}
@media(max-width:1150px){.nav-item i{display:none}.rail .connection{display:none}.nav-item{padding:8px 10px}}
@media(max-width:820px){.rail{flex-wrap:wrap;gap:8px;margin:8px 8px 0}.rail nav{order:3;flex-basis:100%;justify-content:flex-start}.rail-end{margin-left:auto}.page{padding:16px}.tiles{grid-template-columns:1fr 1fr}.overview-lower,.mail,.settings section{grid-template-columns:minmax(0,1fr)}.mail-list{border-right:0;border-bottom:1px solid var(--line)}.settings section{gap:14px}.hero{padding:22px}.hero .orbit,.chat-side .orbit,.chat-side .muted{display:none}.chat{grid-template-columns:minmax(0,1fr);grid-template-rows:auto minmax(0,1fr)}.chat-side{flex-direction:row;align-items:center;overflow-x:auto}.chat-side>*{flex:none}.message{max-width:94%}}
@media(prefers-reduced-motion:reduce){*{animation:none!important}}
`;

function App() {
  const calendarId = useTitanStorage("titan.google-calendar.v1", "");
  const [activePage, setActivePage] = useState("Overview");
  const [message, setMessage] = useState("");
  const [isLoading, setIsLoading] = useState(false);

  const chat = useTitanStorage<Message[]>("titan.chat.v1", [welcomeMessage]);
  const messages = chat.value;
  const setMessages = chat.setValue;
  const [chatError, setChatError] = useState("");
  const chatAbort = useRef<AbortController | null>(null);
  const voiceAbort = useRef<AbortController | null>(null);
  const micRequest = useRef(false);
  const mounted = useRef(true);
  const recordingTimer = useRef<number | undefined>(undefined);
  const [isRequestingMic, setIsRequestingMic] = useState(false);

  const records = useTitanStorage<Record<WorkspacePage, RecordItem[]>>("titan.records.v1", { Projects: [], Tasks: [], Communications: [], Calendar: [] });
  const preferences = useTitanStorage("titan.preferences.v1", { name: "", compact: false });
  const voicePreference = useTitanStorage<"en" | "ta">("titan.voice.v1", "en");
  const isChatPage = activePage === "AI Workspace";
  const chatEnd = useRef<HTMLDivElement | null>(null);
  useEffect(() => { if (isChatPage) chatEnd.current?.scrollIntoView({block:"nearest"}); }, [messages, isLoading, isChatPage]);
  // Local Whisper voice-recognition state
  const { value: speechLanguage, setValue: setSpeechLanguage } = voicePreference;
  const [isListening, setIsListening] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [voiceError, setVoiceError] = useState("");

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);

  // Release the microphone and cancel requests when the app closes
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      chatAbort.current?.abort();
      voiceAbort.current?.abort();
      window.clearTimeout(recordingTimer.current);
      const recorder = mediaRecorderRef.current;
      if (recorder && recorder.state !== "inactive") { recorder.onstop = null; recorder.stop(); }
      mediaStreamRef.current?.getTracks().forEach(track => track.stop());
    };
  }, []);

  // Send recorded audio to the local Whisper backend
  const transcribeAudio = async (audioBlob: Blob, extension: string) => {
    const controller = new AbortController();
    voiceAbort.current = controller;
    setIsTranscribing(true);
    setVoiceError("");
    try {
      if (audioBlob.size > MAX_AUDIO_BYTES) throw new Error("Recording is larger than 20 MB. Record a shorter message.");
      const formData = new FormData();
      formData.append("file", audioBlob, `titan-recording.${extension}`);
      formData.append("language", speechLanguage);
      // The first run downloads the model, so allow plenty of time.
      const data = await api("/transcribe", { init: { method: "POST", body: formData }, timeoutMs: 600000, signal: controller.signal });
      const text = typeof data.text === "string" ? data.text.trim() : "";
      if (!text) throw new Error("No speech was detected. Please try speaking again.");
      // Put the recognized text in the input box for review before sending
      setMessage(previous => previous.trim() ? `${previous.trim()} ${text}` : text);
    } catch (error) {
      setVoiceError(error instanceof Error ? error.message : "Voice transcription failed.");
    } finally {
      setIsTranscribing(false);
    }
  };

  const stopRecording = () => {
    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== "inactive") recorder.stop();
  };

  // Start or stop recording
  const toggleVoiceRecognition = async () => {
    if (isListening) { stopRecording(); return; }
    if (isLoading || isTranscribing || micRequest.current) return;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setVoiceError("Audio recording is not supported here. Please use an updated version of Chrome or Edge.");
      return;
    }
    micRequest.current = true; // blocks double clicks while the permission prompt is open
    setIsRequestingMic(true);
    setVoiceError("");
    let stream: MediaStream | null = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      if (!mounted.current) { stream.getTracks().forEach(t => t.stop()); return; }
      const mic = stream;
      mediaStreamRef.current = mic;
      const type = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/mp4"].find(t => MediaRecorder.isTypeSupported(t));
      const recorder = type ? new MediaRecorder(mic, { mimeType: type }) : new MediaRecorder(mic);
      const chunks: Blob[] = [];
      let failed = false;
      const release = () => {
        window.clearTimeout(recordingTimer.current);
        mic.getTracks().forEach(t => t.stop());
        mediaStreamRef.current = null;
        mediaRecorderRef.current = null;
        setIsListening(false);
      };
      recorder.ondataavailable = event => { if (event.data.size > 0) chunks.push(event.data); };
      recorder.onerror = () => { failed = true; release(); setVoiceError("Audio recording failed. Check your microphone and try again."); };
      recorder.onstop = () => {
        release();
        if (failed) return;
        const mimeType = recorder.mimeType || "audio/webm";
        const blob = new Blob(chunks, { type: mimeType });
        if (!blob.size) { setVoiceError("No audio was recorded. Please try again."); return; }
        void transcribeAudio(blob, mimeType.includes("ogg") ? "ogg" : mimeType.includes("mp4") ? "mp4" : "webm");
      };
      mediaRecorderRef.current = recorder;
      recorder.start();
      setIsListening(true);
      recordingTimer.current = window.setTimeout(stopRecording, MAX_RECORDING_MS);
    } catch (error) {
      stream?.getTracks().forEach(t => t.stop());
      mediaStreamRef.current = null;
      mediaRecorderRef.current = null;
      setIsListening(false);
      const name = error instanceof Error ? error.name : "";
      setVoiceError(name === "NotAllowedError" ? "Microphone permission was denied. Allow it in your browser settings." : name === "NotFoundError" ? "No microphone was found." : "The microphone is unavailable.");
    } finally {
      micRequest.current = false;
      setIsRequestingMic(false);
    }
  };

  // Send message and recent conversation history to Ollama
  const sendMessage = async () => {
    const trimmed = message.trim();
    if (!trimmed || chatAbort.current || isListening || isTranscribing) return;
    const controller = new AbortController();
    chatAbort.current = controller;
    const history = messages.filter(m => m.id !== welcomeMessage.id).slice(-20).map(({ role, text }) => ({ role, text }));
    const turn: Message = { id: crypto.randomUUID(), role: "user", text: trimmed };
    setMessages(previous => [...previous, turn]);
    setMessage("");
    setChatError("");
    setIsLoading(true);
    try {
      const data = await api("/chat", { init: { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ message: trimmed, history }) }, timeoutMs: 180000, signal: controller.signal });
      const reply = typeof data.reply === "string" ? data.reply.trim() : "";
      if (!reply) throw new Error("TITAN received an empty reply.");
      setMessages(previous => [...previous, { id: crypto.randomUUID(), role: "assistant", text: reply }]);
    } catch (error) {
      // Take the unanswered turn back out and restore the draft, so retrying never duplicates it.
      setMessages(previous => previous.filter(m => m.id !== turn.id));
      setMessage(trimmed);
      setChatError(error instanceof Error ? error.message : "Something went wrong.");
    } finally {
      chatAbort.current = null;
      setIsLoading(false);
    }
  };

  const all = records.value;
  const upcoming = (["Projects","Tasks","Communications"] as WorkspacePage[])
    .flatMap(page => all[page].filter(x => x.date && !["Completed","Ready for review"].includes(x.status)).map(x => ({...x, page})))
    .sort((a,b) => a.date.localeCompare(b.date)).slice(0,6);
  const openTasks = all.Tasks.filter(x => x.status !== "Completed").length;
  const activeProjects = all.Projects.filter(x => x.status === "Active").length;
  const busyChat = isLoading || isListening || isTranscribing || isRequestingMic;
  const hour = new Date().getHours();
  const greeting = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const name = preferences.value.name.trim();
  const update = (page: WorkspacePage) => (items: RecordItem[]) => records.setValue(previous => ({...previous, [page]: items}));
  const subtitle: Record<string,string> = {
    "AI Workspace": "Plan and analyse with your local model.", Projects: "Your portfolio at a glance.", Tasks: "Drag cards between columns as work moves.",
    Communications: "Write and review before anything leaves.", Calendar: "Your Google Calendar.", Settings: "Preferences, data and safety.",
  };

  return (
    <div className={`titan-shell ${preferences.value.compact ? "compact-mode" : ""}`}>
      <style>{styles}</style>
      <header className="rail">
        <div className="brand"><div className="brand-logo">T</div><span>Titan</span></div>
        <nav aria-label="Main">{navigation.map(item => <button key={item.name} className="nav-item" aria-current={activePage===item.name?"page":undefined} disabled={isListening && item.name!=="AI Workspace"} onClick={()=>setActivePage(item.name)}><i aria-hidden="true">{item.icon}</i><span>{item.name}</span></button>)}</nav>
        <div className="rail-end"><BackendStatus/><div className="avatar">{name.slice(0,2).toUpperCase() || "HP"}</div></div>
      </header>

      <main className={`page page-${activePage.split(" ")[0].toLowerCase()}`}>
        {(chat.storageError || records.storageError || preferences.storageError || voicePreference.storageError || calendarId.storageError) && <p role="alert" className="banner warn">Local save failed. Export your workspace from Settings.</p>}
        {activePage !== "Overview" && <div className="page-head"><h1>{activePage}</h1><p>{subtitle[activePage]}</p></div>}

        {activePage === "Overview" && <div className="overview">
          <section className="hero">
            <div>
              <h1>{greeting}{name ? `, ${name}` : ""}</h1>
              <p>{openTasks} open {openTasks===1?"task":"tasks"} and {activeProjects} active {activeProjects===1?"project":"projects"}.</p>
              <form className="ask" onSubmit={e=>{e.preventDefault();setActivePage("AI Workspace");}}><input aria-label="Ask Titan" placeholder="What should we plan today?" value={message} disabled={busyChat} onChange={e=>setMessage(e.target.value)}/><button className="btn primary" type="submit">Open in AI Workspace</button></form>
            </div>
            <div className="orbit" aria-hidden="true"><i/><i/><i/><b>T</b></div>
          </section>
          <div className="tiles">{[
            {label:"Active projects",value:activeProjects,page:"Projects"},
            {label:"Open tasks",value:openTasks,page:"Tasks"},
            {label:"Drafts to finish",value:all.Communications.filter(x=>x.status==="Draft").length,page:"Communications"},
            {label:"Google Calendar",value:calendarId.value?"Linked":"Not set up",page:"Calendar"},
          ].map(t=><button className="tile" key={t.label} onClick={()=>setActivePage(t.page)}><strong>{t.value}</strong><span>{t.label}</span></button>)}</div>
          <div className="overview-lower">
            <section className="card"><h2>Next deadlines</h2>{upcoming.length ? <ol className="timeline">{upcoming.map(x=><li key={x.page+x.id}><time className={isOverdue(x)?"warn":""}>{niceDate(x.date)}</time><button onClick={()=>setActivePage(x.page)}>{x.title}<small>{x.page} · {x.priority}{isOverdue(x)?" · Overdue":""}</small></button></li>)}</ol> : <p className="muted">Nothing scheduled. Add a date to a project, task or draft.</p>}</section>
            <section className="card"><h2>You are in control</h2><p className="muted">Titan can analyse and plan. It cannot act or change anything outside this app without your approval.</p><dl><div><dt>Task execution</dt><dd>Locked</dd></div><div><dt>External actions</dt><dd>Locked</dd></div><div><dt>Gmail</dt><dd>Not connected</dd></div></dl></section>
          </div>
        </div>}

        {activePage === "AI Workspace" && <div className="chat">
          <aside className="chat-side">
            <div className={`orbit small ${busyChat?"live":""}`} aria-hidden="true"><i/><i/><i/><b>T</b></div>
            <p role="status">{isListening?"Listening":isTranscribing?"Transcribing":isLoading?"Thinking":"Ready"}</p>
            {["Plan my day","Analyze a project","Draft a message"].map(p=><button className="btn" key={p} disabled={busyChat} onClick={()=>setMessage(p)}>{p}</button>)}
            <p className="muted">Runs on Ollama locally. Approval is required before any action.</p>
          </aside>
          <section className="console">
            <div className="chat-messages">
              {messages.map(item=><div key={item.id} className={`message ${item.role}`}><small>{item.role==="assistant"?"Titan":"You"}</small><div>{item.text}</div></div>)}
              {isLoading && <div className="message assistant" aria-live="polite"><small>Titan</small><div className="thinking">Thinking…</div></div>}
              <div ref={chatEnd}/>
            </div>
            {chatError && <p className="voice-feedback warn" role="alert">{chatError} Your message is back in the box. <button className="btn small" disabled={busyChat||!message.trim()} onClick={()=>void sendMessage()}>Retry</button></p>}
            {(isLoading||isTranscribing) && <p className="voice-feedback"><button className="btn small" onClick={()=>(isLoading?chatAbort:voiceAbort).current?.abort()}>Cancel</button></p>}
            {(isListening||isTranscribing||voiceError) && <p className="voice-feedback warn" role="status">{isListening ? speechLanguage==="ta" ? "பதிவு செய்கிறது... முடிந்ததும் microphone button-ஐ மீண்டும் அழுத்துங்கள்." : "Recording. Press the microphone again when finished." : isTranscribing ? "Processing audio with local Whisper…" : voiceError}</p>}
            <form className="composer" onSubmit={e=>{e.preventDefault();void sendMessage();}}>
              <textarea rows={2} maxLength={8000} aria-label="Message" value={message} onChange={e=>setMessage(e.target.value)} onKeyDown={e=>{if(e.key==="Enter"&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();void sendMessage();}}} disabled={busyChat} placeholder="Ask Titan to plan or analyze something (Shift+Enter for a new line)"/>
              <select aria-label="Voice input language" value={speechLanguage} disabled={busyChat} onChange={e=>{setSpeechLanguage(e.target.value as "en"|"ta");setVoiceError("");}}><option value="en">English</option><option value="ta">தமிழ்</option></select>
              <button className={`btn mic ${isListening?"listening":""}`} type="button" disabled={isLoading||isTranscribing||isRequestingMic} onClick={()=>void toggleVoiceRecognition()} aria-label={isListening?"Stop recording":"Start voice recording"}>{isListening?"■":"🎙"}</button>
              <button className="btn primary" type="submit" disabled={busyChat||!message.trim()}>Send</button>
            </form>
          </section>
        </div>}

        {activePage === "Projects" && <ProjectsView items={all.Projects} onChange={update("Projects")}/>}
        {activePage === "Tasks" && <TasksView items={all.Tasks} onChange={update("Tasks")}/>}
        {activePage === "Communications" && <CommunicationsView items={all.Communications} onChange={update("Communications")}/>}
        {activePage === "Calendar" && <GoogleCalendarView calendarId={calendarId.value} onSave={calendarId.setValue}/>}

        {activePage === "Settings" && <div className="settings">
          <section><div><h2>Personal</h2><p className="muted">Saved automatically.</p></div><div className="fields">
            <label>Display name<input value={preferences.value.name} onChange={e=>preferences.setValue({...preferences.value,name:e.target.value})}/></label>
            <label>Default voice language<select value={speechLanguage} disabled={busyChat} onChange={e=>setSpeechLanguage(e.target.value as "en"|"ta")}><option value="en">English</option><option value="ta">தமிழ்</option></select></label>
            <label className="check"><input type="checkbox" checked={preferences.value.compact} onChange={e=>preferences.setValue({...preferences.value,compact:e.target.checked})}/>Compact layout</label></div></section>
          <section><div><h2>Local intelligence and data</h2><p className="muted">Ollama and Whisper through the local Python backend</p></div><div className="fields"><BackendStatus/><div className="row">
            <button className="btn" onClick={()=>{const url=URL.createObjectURL(new Blob([JSON.stringify({version:1,records:all,preferences:preferences.value,voice:speechLanguage,calendarId:calendarId.value,chat:messages},null,2)],{type:"application/json"}));const a=document.createElement("a");a.href=url;a.download="titan-workspace.json";a.click();window.setTimeout(()=>URL.revokeObjectURL(url),1000);}}>Export workspace</button>
            <label className="btn">Import workspace<input type="file" accept="application/json,.json" hidden disabled={busyChat} onChange={async e=>{const input=e.target;const file=input.files?.[0];if(!file)return;try{const data=JSON.parse(await file.text());if(data?.version!==1||!sameShape(data.records,{Projects:[],Tasks:[],Communications:[],Calendar:[]})||!sameShape(data.preferences,{name:"",compact:false})||!sameShape(data.chat,[]))throw new Error();if(!window.confirm("Replace the current workspace with this backup?"))return;records.setValue(data.records);preferences.setValue(data.preferences);setMessages(data.chat);if(data.voice==="en"||data.voice==="ta")setSpeechLanguage(data.voice);if(typeof data.calendarId==="string")calendarId.setValue(data.calendarId);}catch{window.alert("That file is not a valid TITAN backup. Nothing was changed.");}finally{input.value="";}}}/></label>
            <button className="btn danger" disabled={busyChat} onClick={()=>{if(window.confirm("Clear this conversation?")){setMessages([welcomeMessage]);setMessage("");setVoiceError("");setChatError("");}}}>Clear chat</button></div></div></section>
          <section><div><h2>Integrations</h2></div><div className="fields"><p>Google Calendar: {calendarId.value || "not set up"}</p><div className="row"><button className="btn" onClick={()=>setActivePage("Calendar")}>Open calendar</button>{calendarId.value&&<button className="btn danger" onClick={()=>calendarId.setValue("")}>Remove calendar</button>}</div><p>Gmail: not connected</p><div className="row"><a className="btn" href="https://mail.google.com/" target="_blank" rel="noreferrer">Open Gmail ↗</a></div></div></section>
          <section><div><h2>Security</h2></div><div className="fields"><p>Human approval is always required and external AI execution stays locked. Records are stored only in this browser.</p></div></section>
        </div>}
      </main>
    </div>
  );
}

export default App;

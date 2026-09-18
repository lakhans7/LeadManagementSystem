"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import styles from "./page.module.css";

type Lead = { id: string; name: string; email: string; source: string; status: string; owner: string; received_at: string };
type Filter = "overview" | "leads" | "sources" | "automation" | "analytics" | "settings";
const apiURL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8080";
const statuses = ["new", "working", "qualified", "converted", "lost", "junk"];

export default function Home() {
  const [activeView, setActiveView] = useState<Filter>("overview");
  const [leads, setLeads] = useState<Lead[]>([]);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [source, setSource] = useState("");
  const [showModal, setShowModal] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const loadLeads = useCallback(async () => {
    setLoading(true);
    setError("");
    const params = new URLSearchParams({ limit: "50" });
    if (search) params.set("search", search);
    if (status) params.set("status", status);
    if (source) params.set("source", source);
    try {
      const response = await fetch(`${apiURL}/v1/leads?${params}`, { cache: "no-store" });
      if (!response.ok) throw new Error("The API could not load leads");
      const body = await response.json();
      setLeads(body.data ?? []);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not load leads");
    } finally {
      setLoading(false);
    }
  }, [search, source, status]);

  useEffect(() => {
    const refresh = window.setTimeout(() => { void loadLeads(); }, 0);
    return () => window.clearTimeout(refresh);
  }, [loadLeads]);

  function navigate(view: Filter) {
    setActiveView(view);
    document.getElementById(view === "overview" ? "overview" : view)?.scrollIntoView({ behavior: "smooth" });
  }

  async function updateLeadStatus(id: string, nextStatus: string) {
    const response = await fetch(`${apiURL}/v1/leads/${id}/status`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: nextStatus }) });
    if (!response.ok) { setError("Could not update this lead"); return; }
    setLeads((current) => current.map((item) => item.id === id ? { ...item, status: nextStatus } : item));
  }

  return <div className={styles.shell}>
    <aside className={styles.sidebar}>
      <div className={styles.brand}><span className={styles.brandMark}>L</span><span>Leadline</span></div>
      <div className={styles.workspaceLabel}>WORKSPACE</div>
      <button className={styles.workspaceButton}>Acme Growth <span>⌄</span></button>
      <nav className={styles.nav} aria-label="Primary navigation">
        <NavButton active={activeView === "overview"} onClick={() => navigate("overview")} icon="◈">Overview</NavButton>
        <NavButton active={activeView === "leads"} onClick={() => navigate("leads")} icon="↗">Leads <b>{leads.length}</b></NavButton>
        <NavButton active={activeView === "sources"} onClick={() => navigate("sources")} icon="◎">Sources</NavButton>
        <NavButton active={activeView === "automation"} onClick={() => navigate("automation")} icon="⌁">Automation</NavButton>
        <NavButton active={activeView === "analytics"} onClick={() => navigate("analytics")} icon="▥">Analytics</NavButton>
      </nav>
      <div className={styles.sidebarBottom}><NavButton active={activeView === "settings"} onClick={() => navigate("settings")} icon="⚙">Settings</NavButton><div className={styles.userRow}><span className={styles.avatar}>AR</span><span><strong>Asha Rao</strong><small>Administrator</small></span><span className={styles.more}>•••</span></div></div>
    </aside>

    <main className={styles.main} id="overview">
      <header className={styles.header}><div><p className={styles.eyebrow}>Tuesday, September 8, 2026</p><h1>Good morning, Asha</h1></div><div className={styles.headerActions}><button className={styles.iconButton} aria-label="Search" onClick={() => navigate("leads")}>⌕</button><button className={styles.iconButton} aria-label="Notifications" onClick={() => setError("No new notifications")}>♧<i /></button><button className={styles.primaryButton} onClick={() => setShowModal(true)}>＋ Add lead</button></div></header>
      {error && <div className={styles.notice} role="status">{error}<button onClick={() => setError("")} aria-label="Dismiss">×</button></div>}
      <section className={styles.metricGrid} aria-label="Lead metrics"><Metric label="New leads" value={String(leads.filter((item) => item.status === "new").length)} icon="↗" tone="Blue" change="Live from PostgreSQL" /><Metric label="Qualified" value={String(leads.filter((item) => item.status === "qualified").length)} icon="✓" tone="Green" change="Live from PostgreSQL" /><Metric label="Conversion rate" value={leads.length ? `${Math.round((leads.filter((item) => item.status === "converted").length / leads.length) * 100)}%` : "0%"} icon="◒" tone="Amber" change="Based on current leads" /><Metric label="Total leads" value={String(leads.length)} icon="◷" tone="Red" change="Live from PostgreSQL" /></section>
      <section className={styles.contentGrid}><article className={styles.panel} id="analytics"><div className={styles.panelHeader}><div><h2>Lead velocity</h2><p>New leads entering the pipeline</p></div><select aria-label="Time range" defaultValue="7"><option value="7">Last 7 days</option><option value="30">Last 30 days</option></select></div><div className={styles.chart}><div className={styles.yLabels}><span>60</span><span>40</span><span>20</span><span>0</span></div><div className={styles.chartArea}><div className={styles.gridLines}><i /><i /><i /><i /></div><svg viewBox="0 0 680 220" preserveAspectRatio="none" aria-label="Lead velocity chart"><path className={styles.chartFill} d="M0 180 L52 158 L104 166 L156 120 L208 140 L260 108 L312 115 L364 72 L416 94 L468 54 L520 76 L572 42 L624 58 L680 20 L680 220 L0 220 Z" /><path className={styles.chartLine} d="M0 180 L52 158 L104 166 L156 120 L208 140 L260 108 L312 115 L364 72 L416 94 L468 54 L520 76 L572 42 L624 58 L680 20" /></svg><div className={styles.xLabels}><span>Sep 2</span><span>Sep 3</span><span>Sep 4</span><span>Sep 5</span><span>Sep 6</span><span>Sep 7</span><span>Today</span></div></div></div></article><article className={styles.panel} id="sources"><div className={styles.panelHeader}><div><h2>Lead sources</h2><p>Where your leads come from</p></div><button className={styles.textButton} onClick={() => { setSource(""); navigate("leads"); }}>View report →</button></div><div className={styles.sourceList}><Source name="Web forms" count={leads.filter((item) => item.source === "webform").length} percent="37%" color="blue" /><Source name="Facebook" count={leads.filter((item) => item.source === "facebook").length} percent="26%" color="violet" /><Source name="Google Ads" count={leads.filter((item) => item.source === "google").length} percent="19%" color="amber" /><Source name="Events & meetups" count={leads.filter((item) => item.source === "meetup").length} percent="12%" color="green" /><Source name="Calls & email" count={leads.filter((item) => ["call", "email"].includes(item.source)).length} percent="6%" color="red" /></div></article></section>
      <section className={styles.panel} id="leads"><div className={styles.panelHeader}><div><h2>Recent leads</h2><p>{loading ? "Loading from API..." : `${leads.length} leads match the current view`}</p></div><div className={styles.tableActions}><select className={styles.filterButton} value={status} onChange={(event) => setStatus(event.target.value)} aria-label="Filter by status"><option value="">All statuses</option>{statuses.map((item) => <option key={item} value={item}>{title(item)}</option>)}</select><button className={styles.textButton} onClick={() => { setSearch(""); setStatus(""); setSource(""); void loadLeads(); }}>Clear filters</button></div></div><div className={styles.searchRow}><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search by name or email..." aria-label="Search leads" /><select value={source} onChange={(event) => setSource(event.target.value)} aria-label="Filter by source"><option value="">All sources</option><option value="webform">Web form</option><option value="facebook">Facebook</option><option value="google">Google Ads</option><option value="meetup">Meetup</option><option value="call">Call</option><option value="email">Email</option></select></div><div className={styles.tableWrap}><table className={styles.leadsTable}><thead><tr><th>Lead</th><th>Source</th><th>Status</th><th>Owner</th><th>Received</th><th /></tr></thead><tbody>{loading ? <tr><td colSpan={6} className={styles.emptyState}>Loading leads...</td></tr> : leads.length === 0 ? <tr><td colSpan={6} className={styles.emptyState}>No leads yet. Add your first lead to begin.</td></tr> : leads.map((item) => <LeadRow key={item.id} lead={item} onStatusChange={updateLeadStatus} />)}</tbody></table></div></section>
      {activeView === "automation" && <section className={`${styles.panel} ${styles.secondaryPanel}`} id="automation"><h2>Automation</h2><p>Routing and enrichment workflows will appear here. The current API slice is ready for event consumers.</p></section>}
      {activeView === "settings" && <section className={`${styles.panel} ${styles.secondaryPanel}`} id="settings"><h2>Settings</h2><p>Workspace settings and integrations will appear here.</p></section>}
    </main>
    {showModal && <AddLeadModal onClose={() => setShowModal(false)} onCreated={() => { setShowModal(false); void loadLeads(); }} onError={setError} />}
  </div>;
}

function NavButton({ active, onClick, icon, children }: { active: boolean; onClick: () => void; icon: string; children: React.ReactNode }) { return <button className={active ? styles.navItemActive : styles.navItem} onClick={onClick}><span>{icon}</span>{children}</button>; }
function Metric({ label, value, icon, tone, change }: { label: string; value: string; icon: string; tone: string; change: string }) { return <article className={styles.metricCard}><div className={styles.metricTop}><span>{label}</span><span className={styles[`metricIcon${tone}`]}>{icon}</span></div><strong>{value}</strong><p className={styles.positive}>{change}</p></article>; }
function Source({ name, count, percent, color }: { name: string; count: number; percent: string; color: string }) { return <div className={styles.sourceRow}><span className={`${styles.sourceDot} ${styles[color]}`} /><span className={styles.sourceName}>{name}</span><span className={styles.sourceBar}><i className={`${styles[color]} ${styles[`width${percent.replace("%", "") as "37" | "26" | "19" | "12" | "6"}`]}`} /></span><strong>{count}</strong><small>{percent}</small></div>; }
function LeadRow({ lead, onStatusChange }: { lead: Lead; onStatusChange: (id: string, status: string) => void }) { const color = lead.source === "facebook" ? "violet" : lead.source === "google" ? "amber" : lead.source === "meetup" ? "green" : "blue"; return <tr><td><div className={styles.leadName}><span className={styles.leadAvatar}>{lead.name.split(" ").map((part) => part[0]).join("").slice(0, 2)}</span><span><strong>{lead.name}</strong><small>{lead.email}</small></span></div></td><td><span className={`${styles.sourceTag} ${styles[color]}`}>{title(lead.source)}</span></td><td><select className={`${styles.statusTag} ${styles[statusColor(lead.status)]}`} value={lead.status} onChange={(event) => onStatusChange(lead.id, event.target.value)} aria-label={`Status for ${lead.name}`}>{statuses.map((item) => <option key={item} value={item}>{title(item)}</option>)}</select></td><td>{lead.owner}</td><td className={styles.muted}>{relativeTime(lead.received_at)}</td><td className={styles.rowMore}>•••</td></tr>; }
function AddLeadModal({ onClose, onCreated, onError }: { onClose: () => void; onCreated: () => void; onError: (message: string) => void }) { const [form, setForm] = useState({ name: "", email: "", phone: "", source: "webform" }); const [saving, setSaving] = useState(false); async function submit(event: FormEvent) { event.preventDefault(); setSaving(true); try { const response = await fetch(`${apiURL}/v1/leads`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(form) }); if (!response.ok) { const body = await response.json(); throw new Error(body.error ?? "Could not create lead"); } onCreated(); } catch (submitError) { onError(submitError instanceof Error ? submitError.message : "Could not create lead"); } finally { setSaving(false); } } return <div className={styles.modalBackdrop} onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><form className={styles.modal} onSubmit={submit}><div className={styles.modalHeader}><div><p className={styles.eyebrow}>PIPELINE INTAKE</p><h2>Add a lead</h2></div><button type="button" className={styles.closeButton} onClick={onClose}>×</button></div><label>Name<input required value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="Jordan Mitchell" /></label><label>Email<input required type="email" value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} placeholder="jordan@example.com" /></label><label>Phone<input value={form.phone} onChange={(event) => setForm({ ...form, phone: event.target.value })} placeholder="+1 415 555 0138" /></label><label>Source<select value={form.source} onChange={(event) => setForm({ ...form, source: event.target.value })}><option value="webform">Web form</option><option value="facebook">Facebook</option><option value="instagram">Instagram</option><option value="google">Google Ads</option><option value="meetup">Meetup</option><option value="call">Call</option><option value="email">Email</option></select></label><div className={styles.modalActions}><button type="button" className={styles.filterButton} onClick={onClose}>Cancel</button><button className={styles.primaryButton} disabled={saving}>{saving ? "Saving..." : "Create lead"}</button></div></form></div>; }
function title(value: string) { return value.charAt(0).toUpperCase() + value.slice(1).replace("webform", "web form"); }
function statusColor(value: string) { return value === "qualified" || value === "converted" ? "green" : value === "working" ? "amber" : value === "lost" || value === "junk" ? "red" : "blue"; }
function relativeTime(value: string) { const minutes = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 60000)); return minutes < 1 ? "Just now" : minutes < 60 ? `${minutes}m ago` : `${Math.floor(minutes / 60)}h ago`; }

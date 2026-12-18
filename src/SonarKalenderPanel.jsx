import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { supabase } from './supabaseClient';
import Icon from './Icon';
import {
  buildCalendarIcs,
  buildSingleEventIcs,
  downloadIcsFile,
  buildCalendarFeedUrls,
  formatGermanDate,
  getNextBirthdayDate,
  getDaysUntilNextBirthday
} from './utils/contactsCalendarUtils';

const EVENT_CATEGORY_OPTIONS = [
  { value: 'termin', label: 'Termin' },
  { value: 'frist', label: 'Frist' },
  { value: 'wiedervorlage', label: 'Wiedervorlage' },
  { value: 'telefonat', label: 'Telefonat' },
  { value: 'steuer_compliance', label: 'Steuer / Compliance' },
  { value: 'intern', label: 'Intern' }
];

const EVENT_STATUS_OPTIONS = [
  { value: 'planned', label: 'Geplant' },
  { value: 'completed', label: 'Erledigt' },
  { value: 'cancelled', label: 'Abgesagt' }
];

const SUPABASE_BASE_URL =
  import.meta.env.VITE_SUPABASE_URL || 'https://loyzfkxkuyypgteskxkm.supabase.co';

function toLocalDateTimeInput(isoStr) {
  if (!isoStr) return '';
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function defaultStartLocal() {
  const d = new Date();
  d.setMinutes(0, 0, 0);
  d.setHours(d.getHours() + 1);
  return toLocalDateTimeInput(d.toISOString());
}

function defaultEndLocal() {
  const d = new Date();
  d.setMinutes(0, 0, 0);
  d.setHours(d.getHours() + 2);
  return toLocalDateTimeInput(d.toISOString());
}

function getCategoryLabel(val) {
  const found = EVENT_CATEGORY_OPTIONS.find((o) => o.value === val);
  return found ? found.label : val || 'Termin';
}

function getStatusLabel(val) {
  const found = EVENT_STATUS_OPTIONS.find((o) => o.value === val);
  return found ? found.label : val || 'Geplant';
}

function buildIsoFromParts(day, month, year) {
  if (!day || !month) return null;
  const y = year ? Number(year) : 2000;
  return `${y}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

const EMPTY_EVENT_FORM = {
  title: '',
  event_category: 'termin',
  starts_at: '',
  ends_at: '',
  all_day: false,
  location: '',
  description: '',
  contact_id: '',
  reminder_minutes_before: '60',
  status: 'planned'
};

export default function SonarKalenderPanel({ session, theme, showToast, suchbegriff }) {
  const [workspaceId, setWorkspaceId] = useState(null);
  const [events, setEvents] = useState([]);
  const [contacts, setContacts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [busyEventId, setBusyEventId] = useState(null);

  // Eingeklappte Bereiche
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [isFeedOpen, setIsFeedOpen] = useState(false);
  const [editId, setEditId] = useState(null);
  const [form, setForm] = useState({
    ...EMPTY_EVENT_FORM,
    starts_at: defaultStartLocal(),
    ends_at: defaultEndLocal()
  });

  // Filter
  const [categoryFilter, setCategoryFilter] = useState('alle');
  const [showPast, setShowPast] = useState(false);

  // webcal:// Feed-Token (Beschluss 3A)
  const [feedStatus, setFeedStatus] = useState(null);
  const [freshRawToken, setFreshRawToken] = useState('');
  const [feedIncludeBirthdays, setFeedIncludeBirthdays] = useState(true);
  const [feedIncludeTasks, setFeedIncludeTasks] = useState(true);
  const [feedBusy, setFeedBusy] = useState(false);

  // Striktes SONAR-Farbsystem (Papier-Weiss / Schiefer-Dark)
  const isDarkMode = theme.bg === '#121722' || theme.bg === '#020617';
  const primaryBlue = isDarkMode ? '#1E4F8A' : '#0F3D6E';
  const accentBlue = isDarkMode ? '#38BDF8' : '#0F3D6E';
  const softBlueBg = isDarkMode ? 'rgba(56, 189, 248, 0.10)' : '#EBF4FC';
  const dangerRed = isDarkMode ? '#EF4444' : '#DC2626';
  const dangerBorder = isDarkMode ? 'rgba(239, 68, 68, 0.55)' : '#FCA5A5';
  const successGreen = isDarkMode ? '#22C55E' : '#15803D';

  const inputStyle = {
    width: '100%',
    padding: '10px 12px',
    boxSizing: 'border-box',
    border: `1px solid ${theme.inputBorder}`,
    borderRadius: '8px',
    fontSize: '13.5px',
    backgroundColor: theme.inputBg,
    color: theme.textMain,
    outline: 'none'
  };

  const labelStyle = {
    display: 'block',
    textAlign: 'left',
    fontSize: '11.5px',
    fontWeight: 700,
    color: theme.textMuted,
    marginBottom: '5px',
    textTransform: 'uppercase'
  };

  const panelStyle = {
    background: theme.cardBg,
    borderRadius: '12px',
    border: `1px solid ${theme.border}`,
    padding: '18px 20px',
    width: '100%',
    boxSizing: 'border-box'
  };

  const loadAll = useCallback(async () => {
    if (!session?.user?.id) return;
    setLoading(true);
    try {
      const { data: wsId, error: wsErr } = await supabase.rpc('resolve_my_default_contact_workspace_id');
      if (wsErr) throw wsErr;
      const resolvedWs = wsId || null;
      setWorkspaceId(resolvedWs);

      // 1. Kalendereintraege laden
      let evQuery = supabase
        .from('sonar_calendar_events')
        .select('*')
        .order('starts_at', { ascending: true });

      if (resolvedWs) {
        evQuery = evQuery.eq('workspace_id', resolvedWs);
      } else {
        evQuery = evQuery.is('workspace_id', null).eq('owner_user_id', session.user.id);
      }

      const { data: evRows, error: evErr } = await evQuery;
      if (evErr) throw evErr;
      setEvents(evRows || []);

      // 2. Kontakte fuer Zuordnung + Geburtstags-Vorschau laden
      let cQuery = supabase
        .from('sonar_contacts')
        .select('id, display_name, company_name, birth_day, birth_month, birth_year, birthday_opt_in')
        .eq('is_archived', false)
        .order('display_name', { ascending: true });

      if (resolvedWs) {
        cQuery = cQuery.eq('workspace_id', resolvedWs);
      } else {
        cQuery = cQuery.is('workspace_id', null).eq('owner_user_id', session.user.id);
      }

      const { data: cRows } = await cQuery;
      setContacts(cRows || []);

      // 3. webcal:// Feed-Status abrufen (Beschluss 3A)
      const { data: tokenStat } = await supabase.rpc('get_my_calendar_feed_token_status', {
        p_workspace_id: resolvedWs
      });
      if (tokenStat) {
        setFeedStatus(tokenStat);
        if (typeof tokenStat.include_birthdays === 'boolean') {
          setFeedIncludeBirthdays(tokenStat.include_birthdays);
        }
        if (typeof tokenStat.include_tasks_and_deadlines === 'boolean') {
          setFeedIncludeTasks(tokenStat.include_tasks_and_deadlines);
        }
      }
    } catch (err) {
      if (showToast) showToast(`Kalender konnte nicht geladen werden: ${err.message || err}`, 'error');
    } finally {
      setLoading(false);
    }
  }, [session?.user?.id, showToast]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const contactById = useMemo(() => {
    const map = {};
    for (const c of contacts) map[c.id] = c;
    return map;
  }, [contacts]);

  // Naechste Geburtstage (30 Tage) fuer den Kombi-Ueberblick
  const upcomingBirthdays = useMemo(() => {
    const list = [];
    for (const c of contacts) {
      const iso = buildIsoFromParts(c.birth_day, c.birth_month, c.birth_year);
      if (!iso) continue;
      const days = getDaysUntilNextBirthday(iso);
      const nextDate = getNextBirthdayDate(iso);
      if (days !== null && days <= 30 && nextDate) {
        list.push({
          contact: c,
          daysUntil: days,
          nextDate
        });
      }
    }
    return list.sort((a, b) => a.daysUntil - b.daysUntil);
  }, [contacts]);

  const filteredEvents = useMemo(() => {
    const nowStart = new Date();
    nowStart.setHours(0, 0, 0, 0);
    const search = (suchbegriff || '').trim().toLowerCase();

    return events.filter((ev) => {
      if (categoryFilter !== 'alle' && ev.event_category !== categoryFilter) return false;
      if (!showPast && ev.starts_at) {
        const d = new Date(ev.starts_at);
        if (!Number.isNaN(d.getTime()) && d < nowStart && ev.status !== 'planned') {
          return false;
        }
      }
      if (!search) return true;
      const linkedContact = ev.contact_id ? contactById[ev.contact_id]?.display_name : '';
      const haystack = [ev.title, ev.description, ev.location, ev.event_category, linkedContact]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(search);
    });
  }, [events, categoryFilter, showPast, suchbegriff, contactById]);

  const resetForm = (closeAfter = true) => {
    setEditId(null);
    setForm({
      ...EMPTY_EVENT_FORM,
      starts_at: defaultStartLocal(),
      ends_at: defaultEndLocal()
    });
    if (closeAfter) setIsFormOpen(false);
  };

  const openEditEvent = (ev) => {
    setEditId(ev.id);
    setForm({
      title: ev.title || '',
      event_category: ev.event_category || 'termin',
      starts_at: toLocalDateTimeInput(ev.starts_at),
      ends_at: toLocalDateTimeInput(ev.ends_at),
      all_day: Boolean(ev.all_day),
      location: ev.location || '',
      description: ev.description || '',
      contact_id: ev.contact_id || '',
      reminder_minutes_before:
        ev.reminder_minutes_before !== null && ev.reminder_minutes_before !== undefined
          ? String(ev.reminder_minutes_before)
          : '60',
      status: ev.status || 'planned'
    });
    setIsFormOpen(true);
    setIsFeedOpen(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSaveEvent = async (e) => {
    e.preventDefault();
    if (!form.title.trim() || !form.starts_at) {
      if (showToast) showToast('Bitte mindestens Titel und Startzeit angeben.', 'error');
      return;
    }

    const startDate = new Date(form.starts_at);
    const endDate = form.ends_at ? new Date(form.ends_at) : null;
    if (endDate && endDate < startDate) {
      if (showToast) showToast('Die Endzeit darf nicht vor der Startzeit liegen.', 'error');
      return;
    }

    setSaving(true);
    try {
      const payload = {
        title: form.title.trim(),
        event_category: form.event_category || 'termin',
        starts_at: startDate.toISOString(),
        ends_at: endDate ? endDate.toISOString() : null,
        all_day: Boolean(form.all_day),
        location: form.location.trim() || null,
        description: form.description.trim() || null,
        contact_id: form.contact_id || null,
        reminder_minutes_before: form.reminder_minutes_before ? parseInt(form.reminder_minutes_before, 10) : 60,
        status: form.status || 'planned'
      };

      if (editId) {
        const { error } = await supabase
          .from('sonar_calendar_events')
          .update(payload)
          .eq('id', editId);
        if (error) throw error;
        if (showToast) showToast('Termin aktualisiert.', 'success');
      } else {
        const { error } = await supabase.from('sonar_calendar_events').insert([
          {
            ...payload,
            workspace_id: workspaceId,
            owner_user_id: session.user.id
          }
        ]);
        if (error) throw error;
        if (showToast) showToast('Neuer Termin im Kalender gespeichert.', 'success');
      }

      resetForm(true);
      await loadAll();
    } catch (err) {
      if (showToast) showToast(`Termin nicht gespeichert: ${err.message || err}`, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleCompleted = async (ev) => {
    setBusyEventId(ev.id);
    try {
      const nextStatus = ev.status === 'completed' ? 'planned' : 'completed';
      const { error } = await supabase
        .from('sonar_calendar_events')
        .update({ status: nextStatus })
        .eq('id', ev.id);
      if (error) throw error;
      await loadAll();
    } catch (err) {
      if (showToast) showToast(`Status-Wechsel fehlgeschlagen: ${err.message || err}`, 'error');
    } finally {
      setBusyEventId(null);
    }
  };

  const handleDeleteEvent = async (ev) => {
    if (!window.confirm(`Termin "${ev.title}" wirklich loeschen?`)) return;
    setBusyEventId(ev.id);
    try {
      const { error } = await supabase.from('sonar_calendar_events').delete().eq('id', ev.id);
      if (error) throw error;
      if (showToast) showToast('Termin geloescht.', 'success');
      await loadAll();
    } catch (err) {
      if (showToast) showToast(`Loeschen fehlgeschlagen: ${err.message || err}`, 'error');
    } finally {
      setBusyEventId(null);
    }
  };

  const handleDownloadAllIcs = () => {
    if (!filteredEvents.length) {
      if (showToast) showToast('Keine Termine zum Exportieren vorhanden.', 'error');
      return;
    }
    const ics = buildCalendarIcs(filteredEvents, 'SONAR Cockpit Kalender');
    downloadIcsFile(ics, 'sonar-cockpit-kalender.ics');
    if (showToast) showToast(`${filteredEvents.length} Termine als .ics heruntergeladen.`, 'success');
  };

  const handleDownloadSingleIcs = (ev) => {
    const ics = buildSingleEventIcs(ev);
    const slug = (ev.title || 'termin').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40);
    downloadIcsFile(ics, `sonar-${slug || 'termin'}.ics`);
  };

  const handleCreateFeedToken = async () => {
    setFeedBusy(true);
    try {
      const { data, error } = await supabase.rpc('create_my_calendar_feed_token', {
        p_workspace_id: workspaceId,
        p_include_birthdays: feedIncludeBirthdays,
        p_include_tasks_and_deadlines: feedIncludeTasks
      });
      if (error) throw error;
      if (data?.raw_token) {
        setFreshRawToken(data.raw_token);
      }
      if (showToast) {
        showToast('Neuer Handy-/Outlook-Kalender-Link erstellt (alter Link wurde automatisch widerrufen).', 'success');
      }
      await loadAll();
    } catch (err) {
      if (showToast) showToast(`Abo-Link konnte nicht erstellt werden: ${err.message || err}`, 'error');
    } finally {
      setFeedBusy(false);
    }
  };

  const handleRevokeFeedToken = async () => {
    if (!window.confirm('Aktiven Kalender-Abo-Link sofort sperren? Bestehende Handy-Abos erhalten dann keine Updates mehr.')) return;
    setFeedBusy(true);
    try {
      const { error } = await supabase.rpc('revoke_my_calendar_feed_token', {
        p_workspace_id: workspaceId
      });
      if (error) throw error;
      setFreshRawToken('');
      if (showToast) showToast('Kalender-Abo-Link wurde gesperrt.', 'success');
      await loadAll();
    } catch (err) {
      if (showToast) showToast(`Widerruf fehlgeschlagen: ${err.message || err}`, 'error');
    } finally {
      setFeedBusy(false);
    }
  };

  const copyToClipboard = async (text, label) => {
    try {
      await navigator.clipboard.writeText(text);
      if (showToast) showToast(`${label} in die Zwischenablage kopiert.`, 'success');
    } catch (_e) {
      if (showToast) showToast('Kopieren fehlgeschlagen – bitte manuell markieren.', 'error');
    }
  };

  const feedUrls = useMemo(
    () => buildCalendarFeedUrls(SUPABASE_BASE_URL, freshRawToken),
    [freshRawToken]
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', textAlign: 'left' }}>
      {/* --- AKTIONSLEISTE --- */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
          <button
            type="button"
            onClick={() => {
              if (isFormOpen) {
                resetForm(true);
              } else {
                setIsFormOpen(true);
                setIsFeedOpen(false);
              }
            }}
            style={{
              background: isFormOpen ? primaryBlue : theme.cardBg,
              color: isFormOpen ? '#FFFFFF' : accentBlue,
              border: `1px solid ${isFormOpen ? primaryBlue : accentBlue}`,
              borderRadius: '8px',
              padding: '8px 14px',
              fontSize: '12.5px',
              fontWeight: 700,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '7px'
            }}
          >
            <Icon name="note" size={15} />
            <span>{editId ? 'Termin bearbeiten' : '+ Neuer Termin'}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setIsFeedOpen(!isFeedOpen);
              setIsFormOpen(false);
            }}
            style={{
              background: isFeedOpen ? primaryBlue : theme.cardBg,
              color: isFeedOpen ? '#FFFFFF' : theme.textMain,
              border: `1px solid ${isFeedOpen ? primaryBlue : theme.border}`,
              borderRadius: '8px',
              padding: '8px 14px',
              fontSize: '12.5px',
              fontWeight: 700,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '7px'
            }}
          >
            <Icon name="link" size={15} />
            <span>Handy- &amp; Outlook-Abo (webcal)</span>
          </button>

          <button
            type="button"
            onClick={handleDownloadAllIcs}
            style={{
              background: theme.cardBg,
              color: theme.textMain,
              border: `1px solid ${theme.border}`,
              borderRadius: '8px',
              padding: '8px 14px',
              fontSize: '12.5px',
              fontWeight: 700,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '7px'
            }}
          >
            <Icon name="out" size={15} />
            <span>.ics Export</span>
          </button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px', color: theme.textMuted }}>
          <span>Termine: <strong style={{ color: theme.textMain }}>{filteredEvents.length}</strong></span>
          <span>|</span>
          <span>Geburtstage (30 T.): <strong style={{ color: accentBlue }}>{upcomingBirthdays.length}</strong></span>
          <button
            type="button"
            onClick={loadAll}
            title="Aktualisieren"
            style={{
              background: theme.cardBg,
              border: `1px solid ${theme.border}`,
              color: theme.textMuted,
              borderRadius: '7px',
              padding: '6px 8px',
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center'
            }}
          >
            <Icon name="refresh" size={14} />
          </button>
        </div>
      </div>

      {/* --- PANEL 1: TERMIN ANLEGEN / BEARBEITEN --- */}
      {isFormOpen && (
        <form onSubmit={handleSaveEvent} style={panelStyle}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px' }}>
            <h4 style={{ margin: 0, color: accentBlue, fontSize: '15px', fontWeight: 800, display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Icon name="note" size={16} />
              <span>{editId ? 'Kalender-Termin bearbeiten' : 'Neuen Kalender-Termin anlegen'}</span>
            </h4>
            <button
              type="button"
              onClick={() => resetForm(true)}
              style={{ background: 'transparent', border: 'none', color: theme.textMuted, cursor: 'pointer', padding: '4px' }}
            >
              <Icon name="x" size={18} />
            </button>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 200px), 1fr))', gap: '12px' }}>
            <div style={{ gridColumn: '1 / -1' }}>
              <label style={labelStyle}>Titel*</label>
              <input
                required
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
                placeholder="z. B. Fristablauf Einspruch oder Gespraech mit Steuerberater"
                style={inputStyle}
              />
            </div>
            <div>
              <label style={labelStyle}>Kategorie</label>
              <select
                value={form.event_category}
                onChange={(e) => setForm({ ...form, event_category: e.target.value })}
                style={inputStyle}
              >
                {EVENT_CATEGORY_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>{opt.label}</option>
                ))}
              </select>
            </div>
            <div>
              <label style={labelStyle}>Status</label>
              <select
                value={form.status}
                onChange={(e) => setForm({ ...form, status: e.target.value })}
                style={inputStyle}
              >
                {EVENT_STATUS_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>{opt.label}</option>
                ))}
              </select>
            </div>
            <div>
              <label style={labelStyle}>Beginn*</label>
              <input
                required
                type="datetime-local"
                value={form.starts_at}
                onChange={(e) => setForm({ ...form, starts_at: e.target.value })}
                style={inputStyle}
              />
            </div>
            <div>
              <label style={labelStyle}>Ende (optional)</label>
              <input
                type="datetime-local"
                value={form.ends_at}
                onChange={(e) => setForm({ ...form, ends_at: e.target.value })}
                style={inputStyle}
              />
            </div>
            <div>
              <label style={labelStyle}>Ort / Link</label>
              <input
                value={form.location}
                onChange={(e) => setForm({ ...form, location: e.target.value })}
                placeholder="z. B. Kanzlei, Telefon, Zoom"
                style={inputStyle}
              />
            </div>
            <div>
              <label style={labelStyle}>Verknuepfter Kontakt (optional)</label>
              <select
                value={form.contact_id}
                onChange={(e) => setForm({ ...form, contact_id: e.target.value })}
                style={inputStyle}
              >
                <option value="">Kein Kontakt verknuepft</option>
                {contacts.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.display_name}{c.company_name ? ` (${c.company_name})` : ''}
                  </option>
                ))}
              </select>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', paddingTop: '18px' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13px', fontWeight: 700, color: theme.textMain, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={form.all_day}
                  onChange={(e) => setForm({ ...form, all_day: e.target.checked })}
                />
                <span>Ganztaegiger Termin</span>
              </label>
            </div>
            <div style={{ gridColumn: '1 / -1' }}>
              <label style={labelStyle}>Beschreibung / Notiz</label>
              <textarea
                rows={2}
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                style={{ ...inputStyle, resize: 'vertical' }}
              />
            </div>
          </div>

          <div style={{ display: 'flex', gap: '10px', marginTop: '16px', flexWrap: 'wrap' }}>
            <button
              type="submit"
              disabled={saving}
              style={{
                padding: '10px 18px',
                background: primaryBlue,
                color: '#FFFFFF',
                border: `1px solid ${primaryBlue}`,
                borderRadius: '8px',
                cursor: saving ? 'wait' : 'pointer',
                fontWeight: 800,
                fontSize: '13.5px',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px'
              }}
            >
              <Icon name="check" size={15} />
              <span>{saving ? 'Speichere...' : editId ? 'Aenderungen speichern' : 'Termin speichern'}</span>
            </button>
            <button
              type="button"
              onClick={() => resetForm(true)}
              style={{
                padding: '10px 16px',
                background: theme.cardBg,
                color: theme.textMain,
                border: `1px solid ${theme.border}`,
                borderRadius: '8px',
                cursor: 'pointer',
                fontWeight: 700,
                fontSize: '13.5px'
              }}
            >
              Abbrechen
            </button>
          </div>
        </form>
      )}

      {/* --- PANEL 2: HANDY- & OUTLOOK-KALENDER-ABO (BESCHLUSS 3A: WEBCAL SHA-256) --- */}
      {isFeedOpen && (
        <div style={panelStyle}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
            <h4 style={{ margin: 0, color: accentBlue, fontSize: '15px', fontWeight: 800, display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Icon name="link" size={16} />
              <span>Live-Kalender-Abo fuer iPhone, Android &amp; Outlook (Read-Only)</span>
            </h4>
            <button
              type="button"
              onClick={() => setIsFeedOpen(false)}
              style={{ background: 'transparent', border: 'none', color: theme.textMuted, cursor: 'pointer', padding: '4px' }}
            >
              <Icon name="x" size={18} />
            </button>
          </div>

          <p style={{ margin: '0 0 12px 0', fontSize: '12.5px', color: theme.textMuted }}>
            Der Abo-Link ist per SHA-256 geschuetzt und laesst sich jederzeit mit einem Klick widerrufen. Der Klartext-Link wird aus Sicherheitsgruenden nur direkt nach der Neuerstellung angezeigt.
          </p>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '14px', marginBottom: '14px' }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: '7px', fontSize: '13px', fontWeight: 600, color: theme.textMain, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={feedIncludeBirthdays}
                onChange={(e) => setFeedIncludeBirthdays(e.target.checked)}
              />
              <span>Geburtstage im Feed einschliessen</span>
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: '7px', fontSize: '13px', fontWeight: 600, color: theme.textMain, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={feedIncludeTasks}
                onChange={(e) => setFeedIncludeTasks(e.target.checked)}
              />
              <span>Fristen &amp; Aufgaben einschliessen</span>
            </label>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'center' }}>
            <button
              type="button"
              disabled={feedBusy}
              onClick={handleCreateFeedToken}
              style={{
                padding: '9px 15px',
                background: primaryBlue,
                color: '#FFFFFF',
                border: `1px solid ${primaryBlue}`,
                borderRadius: '8px',
                cursor: feedBusy ? 'wait' : 'pointer',
                fontWeight: 700,
                fontSize: '13px'
              }}
            >
              {feedBusy
                ? 'Erstelle...'
                : feedStatus?.has_active_token
                  ? 'Neuen Abo-Link generieren (alten ersetzen)'
                  : 'Persoenlichen Abo-Link erstellen'}
            </button>

            {feedStatus?.has_active_token && (
              <button
                type="button"
                disabled={feedBusy}
                onClick={handleRevokeFeedToken}
                style={{
                  padding: '9px 14px',
                  background: theme.cardBg,
                  color: dangerRed,
                  border: `1px solid ${dangerBorder}`,
                  borderRadius: '8px',
                  cursor: 'pointer',
                  fontWeight: 700,
                  fontSize: '13px'
                }}
              >
                Aktiven Link sperren
              </button>
            )}
          </div>

          {feedStatus?.has_active_token && (
            <div style={{ marginTop: '12px', fontSize: '12px', color: theme.textMuted }}>
              Aktiver Token: <strong style={{ color: theme.textMain }}>{feedStatus.token_hint}</strong>
              {feedStatus.last_accessed_at ? ` · Letzter Abruf: ${formatGermanDate(feedStatus.last_accessed_at, true)}` : ' · Noch kein externer Abruf'}
            </div>
          )}

          {freshRawToken && feedUrls.webcalUrl && (
            <div style={{ marginTop: '14px', padding: '12px', borderRadius: '8px', border: `1px solid ${accentBlue}`, background: softBlueBg, display: 'flex', flexDirection: 'column', gap: '8px' }}>
              <div style={{ fontSize: '12.5px', fontWeight: 700, color: accentBlue }}>
                Dein neuer Kalender-Link (jetzt kopieren – wird beim Neuladen ausgeblendet):
              </div>
              <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                <input readOnly value={feedUrls.webcalUrl} style={{ ...inputStyle, flex: '1 1 280px', fontFamily: 'monospace', fontSize: '12px' }} />
                <button
                  type="button"
                  onClick={() => copyToClipboard(feedUrls.webcalUrl, 'webcal:// Link')}
                  style={{
                    padding: '9px 13px',
                    background: primaryBlue,
                    color: '#FFFFFF',
                    border: `1px solid ${primaryBlue}`,
                    borderRadius: '8px',
                    cursor: 'pointer',
                    fontWeight: 700,
                    fontSize: '12px'
                  }}
                >
                  webcal:// kopieren
                </button>
                <button
                  type="button"
                  onClick={() => copyToClipboard(feedUrls.httpsUrl, 'HTTPS-Link')}
                  style={{
                    padding: '9px 13px',
                    background: theme.cardBg,
                    color: theme.textMain,
                    border: `1px solid ${theme.border}`,
                    borderRadius: '8px',
                    cursor: 'pointer',
                    fontWeight: 700,
                    fontSize: '12px'
                  }}
                >
                  HTTPS kopieren
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* --- KOMBI-VORSCHAU: NAECHSTE GEBURTSTAGE (30 TAGE) --- */}
      {upcomingBirthdays.length > 0 && (
        <div style={{ ...panelStyle, padding: '14px 18px' }}>
          <div style={{ fontSize: '12px', fontWeight: 800, color: accentBlue, textTransform: 'uppercase', marginBottom: '8px', display: 'flex', alignItems: 'center', gap: '7px' }}>
            <Icon name="user" size={14} />
            <span>Anstehende Geburtstage in den naechsten 30 Tagen ({upcomingBirthdays.length})</span>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
            {upcomingBirthdays.map(({ contact, daysUntil, nextDate }) => (
              <div
                key={contact.id}
                style={{
                  padding: '6px 11px',
                  borderRadius: '8px',
                  border: `1px solid ${theme.border}`,
                  background: theme.inputBg,
                  fontSize: '12px',
                  color: theme.textMain
                }}
              >
                <strong>{contact.display_name}</strong> · {formatGermanDate(nextDate)} (
                {daysUntil === 0 ? 'Heute' : `in ${daysUntil} T.`})
                {contact.birthday_opt_in ? ' · Gruss aktiv' : ''}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* --- FILTERZEILE --- */}
      <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between' }}>
        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          style={{ ...inputStyle, width: 'auto', minWidth: '190px' }}
        >
          <option value="alle">Alle Kategorien ({events.length})</option>
          {EVENT_CATEGORY_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>{opt.label}</option>
          ))}
        </select>

        <label style={{ display: 'flex', alignItems: 'center', gap: '7px', fontSize: '12.5px', fontWeight: 600, color: theme.textMuted, cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={showPast}
            onChange={(e) => setShowPast(e.target.checked)}
          />
          <span>Vergangene / erledigte Termine anzeigen</span>
        </label>
      </div>

      {/* --- TERMINLISTE --- */}
      <div style={{ borderRadius: '12px', border: `1px solid ${theme.border}`, overflow: 'hidden', background: theme.cardBg }}>
        {loading ? (
          <div style={{ padding: '24px', textAlign: 'center', fontSize: '13.5px', color: theme.textMuted }}>
            Kalender wird geladen...
          </div>
        ) : filteredEvents.length === 0 ? (
          <div style={{ padding: '24px', textAlign: 'center', fontSize: '13.5px', color: theme.textMuted }}>
            Keine Termine im aktuellen Filter vorhanden.
          </div>
        ) : (
          filteredEvents.map((ev) => {
            const isBusy = busyEventId === ev.id;
            const isDone = ev.status === 'completed';
            const linkedContact = ev.contact_id ? contactById[ev.contact_id] : null;

            return (
              <div
                key={ev.id}
                style={{
                  borderBottom: `1px solid ${theme.border}`,
                  padding: '14px 18px',
                  display: 'flex',
                  flexWrap: 'wrap',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: '12px',
                  opacity: isDone ? 0.65 : 1
                }}
              >
                <div style={{ flex: '1 1 280px', minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', marginBottom: '4px' }}>
                    <span
                      style={{
                        fontSize: '11px',
                        fontWeight: 700,
                        textTransform: 'uppercase',
                        padding: '2px 8px',
                        borderRadius: '6px',
                        background: softBlueBg,
                        color: accentBlue
                      }}
                    >
                      {getCategoryLabel(ev.event_category)}
                    </span>
                    <strong
                      style={{
                        fontSize: '14.5px',
                        color: theme.textMain,
                        textDecoration: isDone ? 'line-through' : 'none'
                      }}
                    >
                      {ev.title}
                    </strong>
                    <span style={{ fontSize: '11.5px', color: isDone ? successGreen : theme.textMuted, fontWeight: 600 }}>
                      ({getStatusLabel(ev.status)})
                    </span>
                  </div>

                  <div style={{ fontSize: '12.5px', color: theme.textMuted, display: 'flex', flexWrap: 'wrap', gap: '12px' }}>
                    <span>
                      <strong>Datum:</strong> {formatGermanDate(ev.starts_at, !ev.all_day)}
                      {ev.all_day ? ' (Ganztaegig)' : ''}
                    </span>
                    {ev.location && <span><strong>Ort:</strong> {ev.location}</span>}
                    {linkedContact && <span><strong>Kontakt:</strong> {linkedContact.display_name}</span>}
                  </div>

                  {ev.description && (
                    <div style={{ fontSize: '12.5px', color: theme.textMain, marginTop: '5px' }}>
                      {ev.description}
                    </div>
                  )}
                </div>

                <div style={{ display: 'flex', gap: '7px', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => handleToggleCompleted(ev)}
                    style={{
                      padding: '7px 11px',
                      borderRadius: '8px',
                      fontSize: '12px',
                      fontWeight: 700,
                      cursor: 'pointer',
                      background: theme.cardBg,
                      color: isDone ? theme.textMuted : successGreen,
                      border: `1px solid ${isDone ? theme.border : successGreen}`,
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '5px'
                    }}
                  >
                    <Icon name="check" size={13} />
                    <span>{isDone ? 'Wieder oeffnen' : 'Erledigt'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleDownloadSingleIcs(ev)}
                    title="Als .ics herunterladen"
                    style={{
                      padding: '7px 10px',
                      borderRadius: '8px',
                      fontSize: '12px',
                      fontWeight: 700,
                      cursor: 'pointer',
                      background: theme.cardBg,
                      color: theme.textMain,
                      border: `1px solid ${theme.border}`,
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '5px'
                    }}
                  >
                    <Icon name="out" size={13} />
                    <span>.ics</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => openEditEvent(ev)}
                    style={{
                      padding: '7px 11px',
                      borderRadius: '8px',
                      fontSize: '12px',
                      fontWeight: 700,
                      cursor: 'pointer',
                      background: theme.cardBg,
                      color: accentBlue,
                      border: `1px solid ${accentBlue}`,
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '5px'
                    }}
                  >
                    <Icon name="note" size={13} />
                    <span>Bearbeiten</span>
                  </button>

                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => handleDeleteEvent(ev)}
                    style={{
                      padding: '7px 10px',
                      borderRadius: '8px',
                      fontSize: '12px',
                      fontWeight: 700,
                      cursor: 'pointer',
                      background: theme.cardBg,
                      color: dangerRed,
                      border: `1px solid ${dangerBorder}`,
                      display: 'inline-flex',
                      alignItems: 'center'
                    }}
                  >
                    <Icon name="trash" size={13} />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

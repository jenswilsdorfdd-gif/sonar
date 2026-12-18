import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { supabase } from './supabaseClient';
import Icon from './Icon';
import {
  parseContactsFileContent,
  getDaysUntilNextBirthday,
  formatGermanDate
} from './utils/contactsCalendarUtils';

const ROLE_OPTIONS = [
  { value: 'kunde', label: 'Kunde / Mandant' },
  { value: 'partner', label: 'Partner' },
  { value: 'dienstleister', label: 'Dienstleister' },
  { value: 'steuerberater', label: 'Steuerberater' },
  { value: 'rechtsanwalt', label: 'Rechtsanwalt' },
  { value: 'versicherung', label: 'Versicherung' },
  { value: 'lieferant', label: 'Lieferant' },
  { value: 'mitarbeiter', label: 'Mitarbeiter' },
  { value: 'kontakt', label: 'Allgemeiner Kontakt' },
  { value: 'behoerde', label: 'Behoerde (Gruss-Sperre)' },
  { value: 'gericht', label: 'Gericht (Gruss-Sperre)' },
  { value: 'inkasso', label: 'Inkasso (Gruss-Sperre)' },
  { value: 'gegner', label: 'Gegner (Gruss-Sperre)' }
];

const BLOCKED_BIRTHDAY_ROLES = new Set(['gegner', 'behoerde', 'gericht', 'inkasso']);

const EMPTY_FORM = {
  salutation: '',
  first_name: '',
  last_name: '',
  display_name: '',
  company_name: '',
  department: '',
  job_title: '',
  contact_role: 'kunde',
  email: '',
  phone: '',
  mobile: '',
  fax: '',
  street: '',
  postal_code: '',
  city: '',
  country: 'Deutschland',
  birth_day: '',
  birth_month: '',
  birth_year: '',
  notes: ''
};

const DEFAULT_BIRTHDAY_SETTINGS = {
  is_enabled: true,
  dispatch_mode: 'preview_24h',
  send_hour_cet: 8,
  leap_day_rule: 'march_1',
  sender_display_name: '',
  reply_to_email: '',
  notify_preview_email: '',
  subject_template: 'Herzlichen Glueckwunsch zum Geburtstag, {{anrede_name}}',
  body_template:
    'Guten Tag {{anrede_name}},\n\nwir wuenschen Ihnen zu Ihrem heutigen Geburtstag alles Gute, viel Gesundheit und weiterhin viel Erfolg fuer das neue Lebensjahr.\n\nMit freundlichen Gruessen\n{{absender_name}}'
};

function mapParsedRoleToSqlRole(category) {
  const raw = String(category || '').trim().toLowerCase();
  const valid = new Set(ROLE_OPTIONS.map((r) => r.value));
  if (valid.has(raw)) return raw;
  if (raw === 'interessent') return 'kontakt';
  if (raw === 'privat' || raw === 'sonstiges') return 'kontakt';
  return 'kontakt';
}

function buildIsoFromParts(day, month, year) {
  if (!day || !month) return null;
  const y = year ? Number(year) : 2000;
  const mm = String(month).padStart(2, '0');
  const dd = String(day).padStart(2, '0');
  return `${y}-${mm}-${dd}`;
}

function formatBirthdayParts(day, month, year) {
  if (!day || !month) return '-';
  const dd = String(day).padStart(2, '0');
  const mm = String(month).padStart(2, '0');
  return year ? `${dd}.${mm}.${year}` : `${dd}.${mm}.`;
}

function getRoleLabel(roleValue) {
  const found = ROLE_OPTIONS.find((r) => r.value === roleValue);
  return found ? found.label : roleValue || 'Kontakt';
}

export default function SonarAdressbuchPanel({ session, theme, showToast, suchbegriff }) {
  const [workspaceId, setWorkspaceId] = useState(null);
  const [contacts, setContacts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [busyContactId, setBusyContactId] = useState(null);

  // Eingeklappte Bereiche (analog zu GegnerCrm.jsx)
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [isImportOpen, setIsImportOpen] = useState(false);
  const [isBirthdaySettingsOpen, setIsBirthdaySettingsOpen] = useState(false);
  const [expandedId, setExpandedId] = useState(null);

  // Filter
  const [localSearch, setLocalSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('alle');

  // Formular-State
  const [editId, setEditId] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);

  // CSV / vCard Import-State
  const fileInputRef = useRef(null);
  const [importPreview, setImportPreview] = useState(null);
  const [importing, setImporting] = useState(false);

  // Geburtstags-Einstellungen (Beschluss 2A)
  const [settingsId, setSettingsId] = useState(null);
  const [bdaySettings, setBdaySettings] = useState(DEFAULT_BIRTHDAY_SETTINGS);
  const [savingSettings, setSavingSettings] = useState(false);
  const [dispatchLog, setDispatchLog] = useState([]);

  // Striktes SONAR-Farbsystem (Papier-Weiss / Schiefer-Dark)
  const isDarkMode = theme.bg === '#121722' || theme.bg === '#020617';
  const primaryBlue = isDarkMode ? '#1E4F8A' : '#0F3D6E';
  const accentBlue = isDarkMode ? '#38BDF8' : '#0F3D6E';
  const softBlueBg = isDarkMode ? 'rgba(56, 189, 248, 0.10)' : '#EBF4FC';
  const dangerRed = isDarkMode ? '#EF4444' : '#DC2626';
  const dangerBorder = isDarkMode ? 'rgba(239, 68, 68, 0.55)' : '#FCA5A5';
  const successGreen = isDarkMode ? '#22C55E' : '#15803D';
  const successBg = isDarkMode ? 'rgba(34, 197, 94, 0.12)' : '#F0FDF4';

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

      // 1. Kontakte laden (strikt im eigenen Scope)
      let contactsQuery = supabase
        .from('sonar_contacts')
        .select('*')
        .eq('is_archived', false)
        .order('display_name', { ascending: true });

      if (resolvedWs) {
        contactsQuery = contactsQuery.eq('workspace_id', resolvedWs);
      } else {
        contactsQuery = contactsQuery.is('workspace_id', null).eq('owner_user_id', session.user.id);
      }

      const { data: contactRows, error: cErr } = await contactsQuery;
      if (cErr) throw cErr;
      setContacts(contactRows || []);

      // 2. Geburtstags-Einstellungen laden
      let settingsQuery = supabase
        .from('sonar_birthday_settings')
        .select('*')
        .eq('mandant_firma', '__DEFAULT__')
        .limit(1);

      if (resolvedWs) {
        settingsQuery = settingsQuery.eq('workspace_id', resolvedWs);
      } else {
        settingsQuery = settingsQuery.is('workspace_id', null).eq('owner_user_id', session.user.id);
      }

      const { data: settingRows, error: sErr } = await settingsQuery;
      if (!sErr && settingRows && settingRows.length > 0) {
        const s = settingRows[0];
        setSettingsId(s.id);
        setBdaySettings({
          is_enabled: Boolean(s.is_enabled),
          dispatch_mode: s.dispatch_mode || 'preview_24h',
          send_hour_cet: Number(s.send_hour_cet || 8),
          leap_day_rule: s.leap_day_rule || 'march_1',
          sender_display_name: s.sender_display_name || '',
          reply_to_email: s.reply_to_email || '',
          notify_preview_email: s.notify_preview_email || session.user.email || '',
          subject_template: s.subject_template || DEFAULT_BIRTHDAY_SETTINGS.subject_template,
          body_template: s.body_template || DEFAULT_BIRTHDAY_SETTINGS.body_template
        });
      } else {
        setSettingsId(null);
        setBdaySettings({
          ...DEFAULT_BIRTHDAY_SETTINGS,
          notify_preview_email: session.user.email || ''
        });
      }

      // 3. Letzte Versand-/Freigabe-Protokolle laden
      let logQuery = supabase
        .from('sonar_birthday_dispatch_log')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(12);

      if (resolvedWs) {
        logQuery = logQuery.eq('workspace_id', resolvedWs);
      } else {
        logQuery = logQuery.is('workspace_id', null).eq('owner_user_id', session.user.id);
      }

      const { data: logRows } = await logQuery;
      setDispatchLog(logRows || []);
    } catch (err) {
      if (showToast) {
        showToast(`Adressbuch konnte nicht geladen werden: ${err.message || err}`, 'error');
      }
    } finally {
      setLoading(false);
    }
  }, [session?.user?.id, session?.user?.email, showToast]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const effectiveSearch = (localSearch || suchbegriff || '').trim().toLowerCase();

  const filteredContacts = useMemo(() => {
    return contacts.filter((c) => {
      if (roleFilter !== 'alle' && c.contact_role !== roleFilter) return false;
      if (!effectiveSearch) return true;
      const haystack = [
        c.display_name,
        c.first_name,
        c.last_name,
        c.company_name,
        c.email,
        c.phone,
        c.mobile,
        c.city,
        c.notes,
        c.contact_role
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(effectiveSearch);
    });
  }, [contacts, roleFilter, effectiveSearch]);

  const currentYear = new Date().getFullYear();

  const upcomingBirthdaysCount = useMemo(() => {
    return contacts.filter((c) => {
      const iso = buildIsoFromParts(c.birth_day, c.birth_month, c.birth_year);
      if (!iso) return false;
      const days = getDaysUntilNextBirthday(iso);
      return days !== null && days <= 14;
    }).length;
  }, [contacts]);

  const resetForm = (closeAfter = true) => {
    setEditId(null);
    setForm(EMPTY_FORM);
    if (closeAfter) setIsFormOpen(false);
  };

  const openEditForm = (c) => {
    setEditId(c.id);
    setForm({
      salutation: c.salutation || '',
      first_name: c.first_name || '',
      last_name: c.last_name || '',
      display_name: c.display_name || '',
      company_name: c.company_name || '',
      department: c.department || '',
      job_title: c.job_title || '',
      contact_role: c.contact_role || 'kontakt',
      email: c.email || '',
      phone: c.phone || '',
      mobile: c.mobile || '',
      fax: c.fax || '',
      street: c.street || '',
      postal_code: c.postal_code || '',
      city: c.city || '',
      country: c.country || 'Deutschland',
      birth_day: c.birth_day ? String(c.birth_day) : '',
      birth_month: c.birth_month ? String(c.birth_month) : '',
      birth_year: c.birth_year ? String(c.birth_year) : '',
      notes: c.notes || ''
    });
    setIsFormOpen(true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSaveContact = async (e) => {
    e.preventDefault();
    const builtDisplay =
      form.display_name.trim() ||
      [form.first_name.trim(), form.last_name.trim()].filter(Boolean).join(' ') ||
      form.company_name.trim() ||
      form.email.trim();

    if (!builtDisplay) {
      if (showToast) showToast('Bitte mindestens Name, Firma oder E-Mail angeben.', 'error');
      return;
    }

    const bDay = form.birth_day ? parseInt(form.birth_day, 10) : null;
    const bMonth = form.birth_month ? parseInt(form.birth_month, 10) : null;
    const bYear = form.birth_year ? parseInt(form.birth_year, 10) : null;

    if ((bDay && !bMonth) || (!bDay && bMonth)) {
      if (showToast) showToast('Fuer den Geburtstag bitte Tag und Monat gemeinsam angeben.', 'error');
      return;
    }

    setSaving(true);
    try {
      const payload = {
        salutation: form.salutation.trim() || null,
        first_name: form.first_name.trim() || null,
        last_name: form.last_name.trim() || null,
        display_name: builtDisplay,
        company_name: form.company_name.trim() || null,
        department: form.department.trim() || null,
        job_title: form.job_title.trim() || null,
        contact_role: form.contact_role || 'kontakt',
        email: form.email.trim() || null,
        phone: form.phone.trim() || null,
        mobile: form.mobile.trim() || null,
        fax: form.fax.trim() || null,
        street: form.street.trim() || null,
        postal_code: form.postal_code.trim() || null,
        city: form.city.trim() || null,
        country: form.country.trim() || 'Deutschland',
        birth_day: bDay,
        birth_month: bMonth,
        birth_year: bYear,
        notes: form.notes.trim() || null
      };

      if (editId) {
        const { error } = await supabase
          .from('sonar_contacts')
          .update(payload)
          .eq('id', editId);
        if (error) throw error;
        if (showToast) showToast('Kontakt aktualisiert.', 'success');
      } else {
        const { error } = await supabase.from('sonar_contacts').insert([
          {
            ...payload,
            workspace_id: workspaceId,
            owner_user_id: session.user.id,
            import_source: 'manual'
          }
        ]);
        if (error) throw error;
        if (showToast) showToast('Neuer Kontakt im Adressbuch gespeichert.', 'success');
      }

      resetForm(true);
      await loadAll();
    } catch (err) {
      if (showToast) showToast(`Speichern fehlgeschlagen: ${err.message || err}`, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteContact = async (contact) => {
    if (!window.confirm(`Kontakt "${contact.display_name}" wirklich loeschen?`)) return;
    setBusyContactId(contact.id);
    try {
      const { error } = await supabase.from('sonar_contacts').delete().eq('id', contact.id);
      if (error) throw error;
      if (showToast) showToast('Kontakt geloescht.', 'success');
      if (expandedId === contact.id) setExpandedId(null);
      await loadAll();
    } catch (err) {
      if (showToast) showToast(`Loeschen fehlgeschlagen: ${err.message || err}`, 'error');
    } finally {
      setBusyContactId(null);
    }
  };

  const handleToggleBirthdayOptIn = async (contact) => {
    setBusyContactId(contact.id);
    try {
      const nextOptIn = !contact.birthday_opt_in;
      const { error } = await supabase.rpc('set_sonar_contact_birthday_opt_in', {
        p_contact_id: contact.id,
        p_opt_in: nextOptIn,
        p_basis: 'geschaeftspartner'
      });
      if (error) throw error;
      if (showToast) {
        showToast(
          nextOptIn
            ? `Geburtstagsgruss fuer ${contact.display_name} aktiviert (Gegner-Check bestanden).`
            : `Geburtstagsgruss fuer ${contact.display_name} deaktiviert.`,
          'success'
        );
      }
      await loadAll();
    } catch (err) {
      if (showToast) showToast(err.message || 'Opt-in konnte nicht geaendert werden.', 'error');
    } finally {
      setBusyContactId(null);
    }
  };

  const handleReviewBirthdayYear = async (contact, action) => {
    setBusyContactId(contact.id);
    try {
      const { error } = await supabase.rpc('review_sonar_contact_birthday_year', {
        p_contact_id: contact.id,
        p_action: action,
        p_year: currentYear
      });
      if (error) throw error;
      if (showToast) {
        showToast(
          action === 'approve'
            ? `Versand fuer ${contact.display_name} (${currentYear}) freigegeben.`
            : `Versand fuer ${contact.display_name} in ${currentYear} gestoppt.`,
          'success'
        );
      }
      await loadAll();
    } catch (err) {
      if (showToast) showToast(err.message || 'Freigabe-Aktion fehlgeschlagen.', 'error');
    } finally {
      setBusyContactId(null);
    }
  };

  const handleFileSelected = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = parseContactsFileContent(file.name, text);

      // Direktes Mapping auf das exakte SQL-Schema von bulk_import_sonar_contacts
      const mapped = (parsed.contacts || []).map((c) => {
        let birthDay = null;
        let birthMonth = null;
        let birthYear = null;
        if (c.birthday && /^\d{4}-\d{2}-\d{2}$/.test(c.birthday)) {
          const [y, m, d] = c.birthday.split('-').map((n) => parseInt(n, 10));
          birthYear = y;
          birthMonth = m;
          birthDay = d;
        }
        const disp =
          [c.first_name, c.last_name].filter(Boolean).join(' ').trim() ||
          c.company ||
          c.email ||
          'Unbenannter Kontakt';

        return {
          salutation: c.salutation || null,
          first_name: c.first_name || null,
          last_name: c.last_name || null,
          display_name: disp,
          company_name: c.company || null,
          job_title: c.job_title || null,
          contact_role: mapParsedRoleToSqlRole(c.category),
          email: c.email || null,
          phone: c.phone || null,
          mobile: c.mobile || null,
          fax: c.fax || null,
          street: c.street || null,
          postal_code: c.postal_code || null,
          city: c.city || null,
          country: c.country || 'Deutschland',
          birth_day: birthDay,
          birth_month: birthMonth,
          birth_year: birthYear,
          notes: c.notes || null
        };
      });

      setImportPreview({
        fileName: file.name,
        source: parsed.format === 'vcf' ? 'vcard' : 'csv',
        contacts: mapped,
        skipped: parsed.skipped || 0,
        warnings: parsed.warnings || []
      });
    } catch (err) {
      if (showToast) showToast(`Datei konnte nicht gelesen werden: ${err.message || err}`, 'error');
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleRunBulkImport = async () => {
    if (!importPreview || !importPreview.contacts.length) return;
    setImporting(true);
    try {
      const { data, error } = await supabase.rpc('bulk_import_sonar_contacts', {
        p_contacts: importPreview.contacts,
        p_workspace_id: workspaceId,
        p_import_source: importPreview.source,
        p_mandant_firma: null
      });
      if (error) throw error;
      if (showToast) {
        showToast(
          `Import abgeschlossen: ${data?.inserted_count || 0} neu, ${data?.updated_count || 0} aktualisiert, ${data?.skipped_count || 0} uebersprungen (Opt-in standardmaessig AUS).`,
          'success'
        );
      }
      setImportPreview(null);
      setIsImportOpen(false);
      await loadAll();
    } catch (err) {
      if (showToast) showToast(`Import fehlgeschlagen: ${err.message || err}`, 'error');
    } finally {
      setImporting(false);
    }
  };

  const handleSaveBirthdaySettings = async (e) => {
    e.preventDefault();
    setSavingSettings(true);
    try {
      const payload = {
        workspace_id: workspaceId,
        owner_user_id: session.user.id,
        mandant_firma: '__DEFAULT__',
        is_enabled: Boolean(bdaySettings.is_enabled),
        dispatch_mode: bdaySettings.dispatch_mode,
        send_hour_cet: Number(bdaySettings.send_hour_cet || 8),
        leap_day_rule: bdaySettings.leap_day_rule,
        sender_display_name: bdaySettings.sender_display_name.trim() || null,
        reply_to_email: bdaySettings.reply_to_email.trim() || null,
        notify_preview_email: bdaySettings.notify_preview_email.trim() || null,
        subject_template: bdaySettings.subject_template.trim() || DEFAULT_BIRTHDAY_SETTINGS.subject_template,
        body_template: bdaySettings.body_template.trim() || DEFAULT_BIRTHDAY_SETTINGS.body_template,
        updated_by_email: session.user.email || null,
        updated_at: new Date().toISOString()
      };

      if (settingsId) {
        const { error } = await supabase
          .from('sonar_birthday_settings')
          .update(payload)
          .eq('id', settingsId);
        if (error) throw error;
      } else {
        const { data, error } = await supabase
          .from('sonar_birthday_settings')
          .insert([payload])
          .select('id')
          .single();
        if (error) throw error;
        if (data?.id) setSettingsId(data.id);
      }

      if (showToast) showToast('Geburtstagsgruss-Einstellungen gespeichert.', 'success');
      await loadAll();
    } catch (err) {
      if (showToast) showToast(`Einstellungen nicht gespeichert: ${err.message || err}`, 'error');
    } finally {
      setSavingSettings(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', textAlign: 'left' }}>
      {/* --- AKTIONSLEISTE: NEUER KONTAKT / IMPORT / GEBURTSTAGS-REGELN --- */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
          <button
            type="button"
            onClick={() => {
              if (isFormOpen) {
                resetForm(true);
              } else {
                setIsFormOpen(true);
                setIsImportOpen(false);
                setIsBirthdaySettingsOpen(false);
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
            <Icon name="user" size={15} />
            <span>{editId ? 'Kontakt bearbeiten' : '+ Neuer Kontakt'}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setIsImportOpen(!isImportOpen);
              setIsFormOpen(false);
              setIsBirthdaySettingsOpen(false);
            }}
            style={{
              background: isImportOpen ? primaryBlue : theme.cardBg,
              color: isImportOpen ? '#FFFFFF' : theme.textMain,
              border: `1px solid ${isImportOpen ? primaryBlue : theme.border}`,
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
            <Icon name="in" size={15} />
            <span>CSV / vCard Import</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setIsBirthdaySettingsOpen(!isBirthdaySettingsOpen);
              setIsFormOpen(false);
              setIsImportOpen(false);
            }}
            style={{
              background: isBirthdaySettingsOpen ? primaryBlue : theme.cardBg,
              color: isBirthdaySettingsOpen ? '#FFFFFF' : theme.textMain,
              border: `1px solid ${isBirthdaySettingsOpen ? primaryBlue : theme.border}`,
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
            <Icon name="send" size={15} />
            <span>
              Geburtstags-Regeln ({bdaySettings.dispatch_mode === 'auto_send' ? 'Automatik' : '24h-Freigabe'})
            </span>
          </button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px', color: theme.textMuted }}>
          <span>Kontakte: <strong style={{ color: theme.textMain }}>{contacts.length}</strong></span>
          <span>|</span>
          <span>Geburtstage (14 Tage): <strong style={{ color: accentBlue }}>{upcomingBirthdaysCount}</strong></span>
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

      {/* --- PANEL 1: KONTAKT ANLEGEN / BEARBEITEN --- */}
      {isFormOpen && (
        <form onSubmit={handleSaveContact} style={panelStyle}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px' }}>
            <h4 style={{ margin: 0, color: accentBlue, fontSize: '15px', fontWeight: 800, display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Icon name="user" size={16} />
              <span>{editId ? 'Kontakt bearbeiten' : 'Neuen Adressbuch-Kontakt anlegen'}</span>
            </h4>
            <button
              type="button"
              onClick={() => resetForm(true)}
              style={{ background: 'transparent', border: 'none', color: theme.textMuted, cursor: 'pointer', padding: '4px' }}
            >
              <Icon name="x" size={18} />
            </button>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 190px), 1fr))', gap: '12px' }}>
            <div>
              <label style={labelStyle}>Rolle</label>
              <select
                value={form.contact_role}
                onChange={(e) => setForm({ ...form, contact_role: e.target.value })}
                style={inputStyle}
              >
                {ROLE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>{opt.label}</option>
                ))}
              </select>
            </div>
            <div>
              <label style={labelStyle}>Anrede</label>
              <input
                value={form.salutation}
                onChange={(e) => setForm({ ...form, salutation: e.target.value })}
                placeholder="z. B. Herr / Frau"
                style={inputStyle}
              />
            </div>
            <div>
              <label style={labelStyle}>Vorname</label>
              <input
                value={form.first_name}
                onChange={(e) => setForm({ ...form, first_name: e.target.value })}
                style={inputStyle}
              />
            </div>
            <div>
              <label style={labelStyle}>Nachname</label>
              <input
                value={form.last_name}
                onChange={(e) => setForm({ ...form, last_name: e.target.value })}
                style={inputStyle}
              />
            </div>
            <div>
              <label style={labelStyle}>Firma / Organisation</label>
              <input
                value={form.company_name}
                onChange={(e) => setForm({ ...form, company_name: e.target.value })}
                style={inputStyle}
              />
            </div>
            <div>
              <label style={labelStyle}>Anzeigename (optional)</label>
              <input
                value={form.display_name}
                onChange={(e) => setForm({ ...form, display_name: e.target.value })}
                placeholder="Wird sonst automatisch gebildet"
                style={inputStyle}
              />
            </div>
            <div>
              <label style={labelStyle}>E-Mail</label>
              <input
                type="email"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                style={inputStyle}
              />
            </div>
            <div>
              <label style={labelStyle}>Telefon</label>
              <input
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
                style={inputStyle}
              />
            </div>
            <div>
              <label style={labelStyle}>Mobil</label>
              <input
                value={form.mobile}
                onChange={(e) => setForm({ ...form, mobile: e.target.value })}
                style={inputStyle}
              />
            </div>
            <div>
              <label style={labelStyle}>Fax</label>
              <input
                value={form.fax}
                onChange={(e) => setForm({ ...form, fax: e.target.value })}
                style={inputStyle}
              />
            </div>
            <div>
              <label style={labelStyle}>Strasse</label>
              <input
                value={form.street}
                onChange={(e) => setForm({ ...form, street: e.target.value })}
                style={inputStyle}
              />
            </div>
            <div>
              <label style={labelStyle}>PLZ</label>
              <input
                value={form.postal_code}
                onChange={(e) => setForm({ ...form, postal_code: e.target.value })}
                style={inputStyle}
              />
            </div>
            <div>
              <label style={labelStyle}>Ort</label>
              <input
                value={form.city}
                onChange={(e) => setForm({ ...form, city: e.target.value })}
                style={inputStyle}
              />
            </div>
            <div>
              <label style={labelStyle}>Geburtstag (Tag / Monat / Jahr)</label>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1.3fr', gap: '6px' }}>
                <input
                  type="number"
                  min={1}
                  max={31}
                  placeholder="TT"
                  value={form.birth_day}
                  onChange={(e) => setForm({ ...form, birth_day: e.target.value })}
                  style={inputStyle}
                />
                <input
                  type="number"
                  min={1}
                  max={12}
                  placeholder="MM"
                  value={form.birth_month}
                  onChange={(e) => setForm({ ...form, birth_month: e.target.value })}
                  style={inputStyle}
                />
                <input
                  type="number"
                  min={1900}
                  max={2100}
                  placeholder="JJJJ"
                  value={form.birth_year}
                  onChange={(e) => setForm({ ...form, birth_year: e.target.value })}
                  style={inputStyle}
                />
              </div>
            </div>
            <div style={{ gridColumn: '1 / -1' }}>
              <label style={labelStyle}>Notizen</label>
              <textarea
                rows={2}
                value={form.notes}
                onChange={(e) => setForm({ ...form, notes: e.target.value })}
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
              <span>{saving ? 'Speichere...' : editId ? 'Aenderungen speichern' : 'Kontakt speichern'}</span>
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

      {/* --- PANEL 2: CSV / VCARD MASSENIMPORT --- */}
      {isImportOpen && (
        <div style={panelStyle}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
            <h4 style={{ margin: 0, color: accentBlue, fontSize: '15px', fontWeight: 800, display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Icon name="in" size={16} />
              <span>Kontakte importieren (CSV oder vCard .vcf)</span>
            </h4>
            <button
              type="button"
              onClick={() => setIsImportOpen(false)}
              style={{ background: 'transparent', border: 'none', color: theme.textMuted, cursor: 'pointer', padding: '4px' }}
            >
              <Icon name="x" size={18} />
            </button>
          </div>

          <p style={{ margin: '0 0 12px 0', fontSize: '12.5px', color: theme.textMuted }}>
            Dubletten werden automatisch per E-Mail oder Name+Firma zusammengeführt. DSGVO-Schutz: Geburtstagsgruesse bleiben beim Import immer ausgeschaltet.
          </p>

          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,.vcf,.vcard,text/csv,text/vcard"
            onChange={handleFileSelected}
            style={{ fontSize: '13px', color: theme.textMain }}
          />

          {importPreview && (
            <div style={{ marginTop: '14px', padding: '12px', borderRadius: '8px', border: `1px solid ${theme.border}`, background: theme.inputBg }}>
              <div style={{ fontSize: '13px', fontWeight: 700, color: theme.textMain, marginBottom: '6px' }}>
                Datei: {importPreview.fileName} ({importPreview.source.toUpperCase()}) — {importPreview.contacts.length} Kontakte erkannt
                {importPreview.skipped > 0 ? `, ${importPreview.skipped} leere Zeilen uebersprungen` : ''}
              </div>
              {importPreview.warnings.map((w, i) => (
                <div key={i} style={{ fontSize: '12px', color: dangerRed, marginBottom: '4px' }}>
                  {w}
                </div>
              ))}
              {importPreview.contacts.length > 0 && (
                <div style={{ marginTop: '10px', display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    disabled={importing}
                    onClick={handleRunBulkImport}
                    style={{
                      padding: '9px 16px',
                      background: primaryBlue,
                      color: '#FFFFFF',
                      border: `1px solid ${primaryBlue}`,
                      borderRadius: '8px',
                      cursor: importing ? 'wait' : 'pointer',
                      fontWeight: 700,
                      fontSize: '13px'
                    }}
                  >
                    {importing ? 'Importiere...' : `${importPreview.contacts.length} Kontakte jetzt importieren`}
                  </button>
                  <button
                    type="button"
                    onClick={() => setImportPreview(null)}
                    style={{
                      padding: '9px 14px',
                      background: theme.cardBg,
                      color: theme.textMain,
                      border: `1px solid ${theme.border}`,
                      borderRadius: '8px',
                      cursor: 'pointer',
                      fontWeight: 700,
                      fontSize: '13px'
                    }}
                  >
                    Verwerfen
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* --- PANEL 3: GEBURTSTAGS-EINSTELLUNGEN (BESCHLUSS 2A) --- */}
      {isBirthdaySettingsOpen && (
        <form onSubmit={handleSaveBirthdaySettings} style={panelStyle}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
            <h4 style={{ margin: 0, color: accentBlue, fontSize: '15px', fontWeight: 800, display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Icon name="send" size={16} />
              <span>Geburtstagsgruss-Automatik &amp; 24h-Freigabe</span>
            </h4>
            <button
              type="button"
              onClick={() => setIsBirthdaySettingsOpen(false)}
              style={{ background: 'transparent', border: 'none', color: theme.textMuted, cursor: 'pointer', padding: '4px' }}
            >
              <Icon name="x" size={18} />
            </button>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 210px), 1fr))', gap: '12px' }}>
            <div>
              <label style={labelStyle}>Versand-Modus</label>
              <select
                value={bdaySettings.dispatch_mode}
                onChange={(e) => setBdaySettings({ ...bdaySettings, dispatch_mode: e.target.value })}
                style={inputStyle}
              >
                <option value="preview_24h">24h-Vorab-Freigabe (empfohlen)</option>
                <option value="auto_send">Vollautomatik (nur aktive Opt-ins)</option>
              </select>
            </div>
            <div>
              <label style={labelStyle}>29.02. in Nicht-Schaltjahren</label>
              <select
                value={bdaySettings.leap_day_rule}
                onChange={(e) => setBdaySettings({ ...bdaySettings, leap_day_rule: e.target.value })}
                style={inputStyle}
              >
                <option value="march_1">Am 01.03. versenden (Standard)</option>
                <option value="feb_28">Am 28.02. versenden</option>
              </select>
            </div>
            <div>
              <label style={labelStyle}>Absendername</label>
              <input
                value={bdaySettings.sender_display_name}
                onChange={(e) => setBdaySettings({ ...bdaySettings, sender_display_name: e.target.value })}
                placeholder="z. B. Ihr Team"
                style={inputStyle}
              />
            </div>
            <div>
              <label style={labelStyle}>Vorab-Warnung an E-Mail</label>
              <input
                type="email"
                value={bdaySettings.notify_preview_email}
                onChange={(e) => setBdaySettings({ ...bdaySettings, notify_preview_email: e.target.value })}
                style={inputStyle}
              />
            </div>
            <div>
              <label style={labelStyle}>Antwort-Adresse (Reply-To)</label>
              <input
                type="email"
                value={bdaySettings.reply_to_email}
                onChange={(e) => setBdaySettings({ ...bdaySettings, reply_to_email: e.target.value })}
                placeholder="Keine @in.sonar-hub.de Adresse"
                style={inputStyle}
              />
            </div>
            <div style={{ display: 'flex', alignItems: 'center', paddingTop: '18px' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13px', fontWeight: 700, color: theme.textMain, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={bdaySettings.is_enabled}
                  onChange={(e) => setBdaySettings({ ...bdaySettings, is_enabled: e.target.checked })}
                />
                <span>Geburtstags-Worker fuer diesen Bereich aktiv</span>
              </label>
            </div>
            <div style={{ gridColumn: '1 / -1' }}>
              <label style={labelStyle}>Betreff-Vorlage (Platzhalter: {'{{anrede_name}}'})</label>
              <input
                value={bdaySettings.subject_template}
                onChange={(e) => setBdaySettings({ ...bdaySettings, subject_template: e.target.value })}
                style={inputStyle}
              />
            </div>
            <div style={{ gridColumn: '1 / -1' }}>
              <label style={labelStyle}>Grusstext-Vorlage (Platzhalter: {'{{anrede_name}}'}, {'{{absender_name}}'})</label>
              <textarea
                rows={4}
                value={bdaySettings.body_template}
                onChange={(e) => setBdaySettings({ ...bdaySettings, body_template: e.target.value })}
                style={{ ...inputStyle, resize: 'vertical' }}
              />
            </div>
          </div>

          <div style={{ marginTop: '14px', display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
            <button
              type="submit"
              disabled={savingSettings}
              style={{
                padding: '9px 16px',
                background: primaryBlue,
                color: '#FFFFFF',
                border: `1px solid ${primaryBlue}`,
                borderRadius: '8px',
                cursor: savingSettings ? 'wait' : 'pointer',
                fontWeight: 700,
                fontSize: '13px'
              }}
            >
              {savingSettings ? 'Speichere...' : 'Einstellungen speichern'}
            </button>
          </div>

          {dispatchLog.length > 0 && (
            <div style={{ marginTop: '16px', borderTop: `1px solid ${theme.border}`, paddingTop: '12px' }}>
              <div style={{ fontSize: '12px', fontWeight: 700, color: theme.textMuted, textTransform: 'uppercase', marginBottom: '8px' }}>
                Letzte Protokoll-Eintraege ({dispatchLog.length})
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                {dispatchLog.slice(0, 6).map((entry) => (
                  <div
                    key={entry.id}
                    style={{
                      fontSize: '12px',
                      color: theme.textMain,
                      display: 'flex',
                      justifyContent: 'space-between',
                      gap: '10px',
                      padding: '6px 10px',
                      borderRadius: '6px',
                      background: theme.inputBg
                    }}
                  >
                    <span>
                      <strong>{entry.event_type}</strong> — {entry.recipient_email || '-'} {entry.details ? `(${entry.details})` : ''}
                    </span>
                    <span style={{ color: theme.textMuted, whiteSpace: 'nowrap' }}>
                      {formatGermanDate(entry.created_at, true)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </form>
      )}

      {/* --- FILTERZEILE --- */}
      <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center' }}>
        <div style={{ position: 'relative', flex: '1 1 240px' }}>
          <input
            value={localSearch}
            onChange={(e) => setLocalSearch(e.target.value)}
            placeholder="Adressbuch durchsuchen (Name, Firma, E-Mail, Ort)..."
            style={{ ...inputStyle, paddingLeft: '36px' }}
          />
          <div style={{ position: 'absolute', left: '11px', top: '50%', transform: 'translateY(-50%)', color: theme.textMuted, pointerEvents: 'none' }}>
            <Icon name="search" size={15} />
          </div>
        </div>
        <select
          value={roleFilter}
          onChange={(e) => setRoleFilter(e.target.value)}
          style={{ ...inputStyle, width: 'auto', minWidth: '185px' }}
        >
          <option value="alle">Alle Rollen ({contacts.length})</option>
          {ROLE_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>{opt.label}</option>
          ))}
        </select>
      </div>

      {/* --- KONTAKTLISTE --- */}
      <div style={{ borderRadius: '12px', border: `1px solid ${theme.border}`, overflow: 'hidden', background: theme.cardBg }}>
        {loading ? (
          <div style={{ padding: '24px', textAlign: 'center', fontSize: '13.5px', color: theme.textMuted }}>
            Adressbuch wird geladen...
          </div>
        ) : filteredContacts.length === 0 ? (
          <div style={{ padding: '24px', textAlign: 'center', fontSize: '13.5px', color: theme.textMuted }}>
            Keine Kontakte im aktuellen Filter gefunden.
          </div>
        ) : (
          filteredContacts.map((c) => {
            const isExpanded = expandedId === c.id;
            const isBusy = busyContactId === c.id;
            const bdayIso = buildIsoFromParts(c.birth_day, c.birth_month, c.birth_year);
            const daysUntil = bdayIso ? getDaysUntilNextBirthday(bdayIso) : null;
            const isBlockedRole = BLOCKED_BIRTHDAY_ROLES.has(c.contact_role);
            const isUnsubscribed = Boolean(c.birthday_unsubscribed_at);

            return (
              <div
                key={c.id}
                style={{
                  borderBottom: `1px solid ${theme.border}`,
                  borderLeft: isExpanded ? `4px solid ${accentBlue}` : '4px solid transparent',
                  background: isExpanded ? softBlueBg : theme.cardBg
                }}
              >
                <div
                  onClick={() => setExpandedId(isExpanded ? null : c.id)}
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'minmax(200px, 2.5fr) minmax(140px, 1.5fr) minmax(180px, 2fr) minmax(130px, 1.4fr) 36px',
                    gap: '12px',
                    alignItems: 'center',
                    padding: '13px 16px',
                    cursor: 'pointer'
                  }}
                >
                  <div style={{ overflow: 'hidden' }}>
                    <div style={{ fontWeight: 700, fontSize: '14px', color: accentBlue, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {c.display_name}
                    </div>
                    <div style={{ fontSize: '12px', color: theme.textMuted, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {c.company_name ? `${c.company_name} · ` : ''}{getRoleLabel(c.contact_role)}
                    </div>
                  </div>

                  <div style={{ fontSize: '12.5px', color: theme.textMain, display: 'flex', alignItems: 'center', gap: '6px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    <Icon name="phone" size={13} style={{ color: theme.textMuted }} />
                    <span>{c.phone || c.mobile || '-'}</span>
                  </div>

                  <div style={{ fontSize: '12.5px', color: theme.textMain, display: 'flex', alignItems: 'center', gap: '6px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    <Icon name="mail" size={13} style={{ color: theme.textMuted }} />
                    <span>{c.email || '-'}</span>
                  </div>

                  <div style={{ fontSize: '12px' }}>
                    {c.birth_day && c.birth_month ? (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                        <span style={{ color: theme.textMain, fontWeight: 600 }}>
                          {formatBirthdayParts(c.birth_day, c.birth_month, c.birth_year)}
                          {daysUntil !== null && daysUntil <= 14 ? ` (in ${daysUntil} T.)` : ''}
                        </span>
                        <span
                          style={{
                            fontSize: '11px',
                            fontWeight: 700,
                            color: isUnsubscribed || isBlockedRole ? dangerRed : c.birthday_opt_in ? successGreen : theme.textMuted
                          }}
                        >
                          {isUnsubscribed
                            ? 'Widerrufen'
                            : isBlockedRole
                              ? 'Gesperrt (Rolle)'
                              : c.birthday_opt_in
                                ? 'Gruss aktiv'
                                : 'Gruss aus'}
                        </span>
                      </div>
                    ) : (
                      <span style={{ color: theme.textMuted }}>-</span>
                    )}
                  </div>

                  <div style={{ textAlign: 'center', color: isExpanded ? accentBlue : theme.textMuted }}>
                    <Icon name={isExpanded ? 'down' : 'right'} size={18} />
                  </div>
                </div>

                {isExpanded && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    style={{
                      background: theme.cardBg,
                      borderTop: `1px dashed ${theme.border}`,
                      padding: '14px 18px',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '12px'
                    }}
                  >
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 200px), 1fr))', gap: '10px', fontSize: '12.5px', color: theme.textMain }}>
                      <div><strong>Adresse:</strong> {[c.street, [c.postal_code, c.city].filter(Boolean).join(' '), c.country].filter(Boolean).join(', ') || '-'}</div>
                      <div><strong>Mobil / Fax:</strong> {[c.mobile, c.fax ? `Fax: ${c.fax}` : ''].filter(Boolean).join(' · ') || '-'}</div>
                      <div><strong>Quelle:</strong> {c.import_source || 'manual'}</div>
                      {c.notes && <div style={{ gridColumn: '1 / -1' }}><strong>Notizen:</strong> {c.notes}</div>}
                    </div>

                    {/* GEBURTSTAGS-OPT-IN & 24H-FREIGABE */}
                    <div
                      style={{
                        display: 'flex',
                        flexWrap: 'wrap',
                        gap: '8px',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        paddingTop: '10px',
                        borderTop: `1px solid ${theme.border}`
                      }}
                    >
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center' }}>
                        <button
                          type="button"
                          disabled={isBusy || isBlockedRole || isUnsubscribed}
                          onClick={() => handleToggleBirthdayOptIn(c)}
                          style={{
                            padding: '7px 12px',
                            borderRadius: '8px',
                            fontSize: '12px',
                            fontWeight: 700,
                            cursor: isBusy || isBlockedRole || isUnsubscribed ? 'not-allowed' : 'pointer',
                            opacity: isBlockedRole || isUnsubscribed ? 0.55 : 1,
                            background: c.birthday_opt_in ? successBg : theme.inputBg,
                            color: c.birthday_opt_in ? successGreen : theme.textMain,
                            border: `1px solid ${c.birthday_opt_in ? successGreen : theme.border}`,
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '6px'
                          }}
                        >
                          <Icon name={c.birthday_opt_in ? 'unlock' : 'lock'} size={13} />
                          <span>
                            {c.birthday_opt_in ? 'Geburtstagsgruss: AKTIV (ausschalten)' : 'Geburtstagsgruss aktivieren (Opt-in)'}
                          </span>
                        </button>

                        {c.birthday_opt_in && daysUntil !== null && daysUntil <= 7 && (
                          <>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleReviewBirthdayYear(c, 'approve')}
                              style={{
                                padding: '7px 12px',
                                borderRadius: '8px',
                                fontSize: '12px',
                                fontWeight: 700,
                                cursor: 'pointer',
                                background: primaryBlue,
                                color: '#FFFFFF',
                                border: `1px solid ${primaryBlue}`
                              }}
                            >
                              {c.birthday_approved_year === currentYear ? `Freigegeben (${currentYear})` : `Fuer ${currentYear} freigeben`}
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleReviewBirthdayYear(c, 'skip')}
                              style={{
                                padding: '7px 12px',
                                borderRadius: '8px',
                                fontSize: '12px',
                                fontWeight: 700,
                                cursor: 'pointer',
                                background: theme.cardBg,
                                color: theme.textMain,
                                border: `1px solid ${theme.border}`
                              }}
                            >
                              {c.birthday_skip_year === currentYear ? `Fuer ${currentYear} gestoppt` : `${currentYear} aussetzen`}
                            </button>
                          </>
                        )}
                      </div>

                      <div style={{ display: 'flex', gap: '8px' }}>
                        <button
                          type="button"
                          onClick={() => openEditForm(c)}
                          style={{
                            padding: '7px 12px',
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
                          onClick={() => handleDeleteContact(c)}
                          style={{
                            padding: '7px 12px',
                            borderRadius: '8px',
                            fontSize: '12px',
                            fontWeight: 700,
                            cursor: 'pointer',
                            background: theme.cardBg,
                            color: dangerRed,
                            border: `1px solid ${dangerBorder}`,
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '5px'
                          }}
                        >
                          <Icon name="trash" size={13} />
                          <span>Loeschen</span>
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

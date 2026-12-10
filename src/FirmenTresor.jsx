import React, { useState, useEffect } from 'react';
import { supabase } from './supabaseClient';
import Icon from './Icon';
import { syncToGithub, extractFilename, cleanVal } from './utils';
import {
  RECHTSFORMEN,
  REQUIRED_VAULT_DOCUMENTS,
  WZ_BRANCHEN_KATALOG,
  calculateKSchGFTE,
  findMatchingBranches
} from './config/sonarComplianceRules';
import { isFullAccessSession } from './config/authRoles';
import MandantSignaturePad from './MandantSignaturePad';

const OWNER_USER_ID = 'ea175141-2c03-4f93-ba1b-392570229cb2';
const OWNER_DEFAULT_FAX = '035185074535';
const MAX_LOGO_SIZE_BYTES = 2 * 1024 * 1024; // 2 MB

const DEFAULT_COMPLIANCE_PROFILE = {
  rechtsform: 'GmbH',
  compliance_disabled: false,
  wz_code: '70.22.0',
  wz_label: '70.22.0 – Unternehmensberatung, Management, Agentur & Verwaltung',
  logo_url: '',
  wirtschafts_id: '',
  transparenzregister_nr: '',
  ihk_hwk_nr: '',
  lucid_nr: '',
  headcount_total: 0,
  headcount_parttime_20: 0,
  headcount_parttime_30: 0,
  headcount_fulltime: 0,
  has_tax_advisor: true,
  tax_advisor_name: '',
  tax_advisor_contact: '',
  tax_advisor_phone: '',
  tax_advisor_email: '',
  tax_advisor_address: '',
  tax_advisor_prepares_annual: true,
  uses_external_creatives: false,
  ships_physical_goods: false,
  is_hazardous_branch: false,
  befreit_181_bgb: false,
  additional_banks: [],
  last_pulse_check_at: null
};

export default function FirmenTresor({ session, theme, mandanten, ladeDaten, showToast, suchbegriff }) {
  const isOwnerUser = session?.user?.id === OWNER_USER_ID;
  const hasFullAccess = isFullAccessSession(session);

  const [companySlotState, setCompanySlotState] = useState(null);
  const [slotRequestSending, setSlotRequestSending] = useState(false);

  const [laedt, setLaedt] = useState(false);
  const [logoUploading, setLogoUploading] = useState(false);
  const [uploadingMandantId, setUploadingMandantId] = useState(null);
  const [editMandantId, setEditMandantId] = useState(null);
  const [expandedId, setExpandedId] = useState(null);

  // Kompakte Startansicht: Formular & Bestandsliste standardmäßig eingeklappt
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [isListOpen, setIsListOpen] = useState(false);

  useEffect(() => {
    if (suchbegriff && suchbegriff.trim() !== '') {
      setIsListOpen(true);
    }
  }, [suchbegriff]);

  useEffect(() => {
    let active = true;
    const fetchSlotState = async () => {
      if (!session?.user?.id) return;
      try {
        const { data, error } = await supabase.rpc('get_my_company_slot_state', {
          p_user_id: session.user.id
        });
        if (!error && data && active) {
          setCompanySlotState(data);
        }
      } catch (_e) {
        // Stilles Fallback
      }
    };
    fetchSlotState();
    return () => {
      active = false;
    };
  }, [session?.user?.id, mandanten.length]);

  const formatMobileMandantTitle = (firmenname, rechtsform) => {
    const fn = String(firmenname || '').trim();
    const rf = String(rechtsform || '').trim();
    if (!rf) return fn;
    if (fn.toLowerCase().includes(`(${rf.toLowerCase()})`)) return fn;
    return `${fn} (${rf})`;
  };

  const handleRequestExtraCompanySlot = async () => {
    if (!session?.user?.id || slotRequestSending) return;
    setSlotRequestSending(true);
    try {
      const nowIso = new Date().toISOString();
      const userEmail = session.user.email || '';
      const primaryMandant = mandanten[0] || null;
      const senderCompany = m_firmenname.trim() || primaryMandant?.firmenname || 'Mandant';
      const senderName = m_ansprechpartner.trim() || primaryMandant?.ansprechpartner || userEmail;
      const usedCnt = companySlotState?.used_companies ?? mandanten.length;
      const effLim = companySlotState?.effective_limit ?? 1;
      const tierLbl = String(companySlotState?.tier_id || 'bronze').toUpperCase();

      const msgText = [
        'ANFRAGE: ZUSÄTZLICHER EINZEL-FIRMEN-SLOT IM REITER „MEINE FIRMA“',
        '============================================================',
        `Account-E-Mail:      ${userEmail}`,
        `Ansprechpartner:     ${senderName}`,
        `Bestehendes Konto:   ${primaryMandant?.firmenname || '-'}`,
        `Gewünschte Firma:    ${m_firmenname.trim() || '(Noch nicht eingetragen)'}`,
        `Aktueller Tarif:     ${tierLbl} (${usedCnt} / ${effLim} Firmen-Slots belegt)`,
        'Bitte 1 weiteren Einzel-Firmen-Slot (extra_company_slots) freischalten.'
      ].join('\n');

      const { error } = await supabase.from('support_tickets').insert([
        {
          user_id: session.user.id,
          user_email: userEmail,
          user_name: senderName,
          user_firma: senderCompany,
          ticket_type: 'sales_upgrade',
          subject: `[FIRMEN-SLOT ANFRAGE] Weiteres Unternehmen im Tresor (${senderCompany})`,
          status: 'open',
          messages: [
            {
              id: 'msg_' + Date.now(),
              sender: 'user',
              sender_name: senderName,
              text: msgText,
              created_at: nowIso
            }
          ],
          unread_by_owner: true,
          unread_by_user: false,
          created_at: nowIso,
          updated_at: nowIso
        }
      ]);
      if (error) throw new Error(error.message);
      showToast('Anfrage für weiteren Einzel-Firmen-Slot wurde an den Support übermittelt – wir schalten ihn kurzfristig frei!', 'success');
    } catch (err) {
      showToast('Anfrage konnte nicht gesendet werden: ' + (err.message || err), 'error');
    } finally {
      setSlotRequestSending(false);
    }
  };

  // Welches fehlende Pflichtdokument im Formular bzw. in der Mandantenliste gerade per Klick aufgeklappt ist
  const [selectedMissingDocId, setSelectedMissingDocId] = useState(null);
  const [expandedRowMissingDoc, setExpandedRowMissingDoc] = useState({});

  // 1. Allgemeine Kontaktdaten & Firmen-Logo
  const [m_firmenname, setM_firmenname] = useState('');
  const [m_ansprechpartner, setM_ansprechpartner] = useState('');
  const [m_adresse, setM_adresse] = useState('');
  const [m_telefon, setM_telefon] = useState('');
  const [m_fax, setM_fax] = useState(isOwnerUser ? OWNER_DEFAULT_FAX : '');
  const [m_email, setM_email] = useState('');
  const [m_signatur_url, setM_signatur_url] = useState('');
  const [m_logo_url, setM_logo_url] = useState('');

  // 2. Gewerbe-, Register- & Steuernummern
  const [m_steuernummer, setM_steuernummer] = useState('');
  const [m_ust_id, setM_ust_id] = useState('');
  const [m_wirtschafts_id, setM_wirtschafts_id] = useState('');
  const [m_betriebsnummer, setM_betriebsnummer] = useState('');
  const [m_vbg_nummer, setM_vbg_nummer] = useState('');
  const [m_handelsregister, setM_handelsregister] = useState('');
  const [m_transparenzregister_nr, setM_transparenzregister_nr] = useState('');
  const [m_ihk_hwk_nr, setM_ihk_hwk_nr] = useState('');
  const [m_lucid_nr, setM_lucid_nr] = useState('');
  const [m_ust_intervall, setM_ust_intervall] = useState('Vierteljährlich');
  const [m_dauerfrist, setM_dauerfrist] = useState(false);

  // 3. Bankverbindungen (Hauptkonto + beliebig viele weitere Bankverbindungen)
  const [m_iban, setM_iban] = useState('');
  const [m_bank_name, setM_bank_name] = useState('');
  const [m_additional_banks, setM_additional_banks] = useState([]);

  // 4. Compliance-, Branchen- & Mitarbeiter-Profil
  const [m_rechtsform, setM_rechtsform] = useState('GmbH');
  const [m_compliance_disabled, setM_compliance_disabled] = useState(false);
  const [m_wz_code, setM_wz_code] = useState('70.22.0');
  const [m_wz_search, setM_wz_search] = useState('');
  const [m_headcount_total, setM_headcount_total] = useState(0);
  const [m_headcount_parttime_20, setM_headcount_parttime_20] = useState(0);
  const [m_headcount_parttime_30, setM_headcount_parttime_30] = useState(0);
  const [m_headcount_fulltime, setM_headcount_fulltime] = useState(0);
  const [m_has_tax_advisor, setM_has_tax_advisor] = useState(false);
  const [m_tax_advisor_name, setM_tax_advisor_name] = useState('');
  const [m_tax_advisor_contact, setM_tax_advisor_contact] = useState('');
  const [m_tax_advisor_phone, setM_tax_advisor_phone] = useState('');
  const [m_tax_advisor_email, setM_tax_advisor_email] = useState('');
  const [m_tax_advisor_address, setM_tax_advisor_address] = useState('');
  const [m_tax_advisor_prepares_annual, setM_tax_advisor_prepares_annual] = useState(true);
  const [m_sync_tax_advisor_crm, setM_sync_tax_advisor_crm] = useState(true);
  const [m_uses_external_creatives, setM_uses_external_creatives] = useState(false);
  const [m_ships_physical_goods, setM_ships_physical_goods] = useState(false);
  const [m_is_hazardous_branch, setM_is_hazardous_branch] = useState(false);
  const [m_befreit_181_bgb, setM_befreit_181_bgb] = useState(false);
  const [m_last_pulse_check_at, setM_last_pulse_check_at] = useState(null);

  // Neue Dateien vor dem Upload + zugehörige Beschriftungen
  const [m_dateien, setM_dateien] = useState([]);
  const [m_dateien_labels, setM_dateien_labels] = useState([]);

  // Bereits beim Mandanten gespeicherte Dokumente [{ cleanUrl, label, rawEntry }]
  const [m_existing_docs, setM_existing_docs] = useState([]);

  // Stufe 6.4b: Striktes SONAR-3-Farben-System (Standard = Blau, Hinweis = Webseiten-Orange, Gefahr/Löschen = Rot)
  const isDarkMode = theme.bg === '#121722' || theme.bg === '#020617';
  const primaryBlue = isDarkMode ? '#1E4F8A' : '#0F3D6E';
  const accentBlue = isDarkMode ? '#38BDF8' : '#0F3D6E';
  const softBlueBg = isDarkMode ? 'rgba(56, 189, 248, 0.12)' : '#EBF4FC';
  const orangeAccent = isDarkMode ? '#F97316' : '#C2410C';
  const orangeSoftBg = isDarkMode ? 'rgba(249, 115, 22, 0.14)' : '#FFF7ED';
  const orangeBorder = isDarkMode ? 'rgba(249, 115, 22, 0.55)' : '#FDBA74';
  const dangerRed = isDarkMode ? '#EF4444' : '#DC2626';
  const dangerBorder = isDarkMode ? 'rgba(239, 68, 68, 0.55)' : '#FCA5A5';

  const checkboxStyle = {
    width: '16px',
    height: '16px',
    accentColor: primaryBlue,
    cursor: 'pointer',
    flexShrink: 0
  };

  const inputStyle = {
    width: '100%',
    padding: '11px 12px',
    boxSizing: 'border-box',
    border: `1px solid ${theme.inputBorder}`,
    borderRadius: '8px',
    fontSize: '14px',
    backgroundColor: theme.inputBg,
    color: theme.textMain,
    outline: 'none'
  };
  const labelStyle = {
    display: 'block',
    textAlign: 'left',
    fontSize: '12px',
    fontWeight: 700,
    color: theme.textMuted,
    marginBottom: '6px',
    textTransform: 'uppercase'
  };
  const h4StyleTresor = {
    margin: '0',
    color: theme.textMain,
    borderBottom: `1px solid ${theme.border}`,
    paddingBottom: '8px',
    fontSize: '16px',
    fontWeight: 700
  };
  const panelStyle = {
    background: theme.cardBg,
    borderRadius: '12px',
    border: `1px solid ${theme.border}`,
    padding: '20px',
    width: '100%',
    wordBreak: 'break-word',
    boxSizing: 'border-box'
  };

  const outlineDangerBtnStyle = {
    background: theme.cardBg,
    border: `1px solid ${dangerBorder}`,
    color: dangerRed,
    padding: '9px 14px',
    borderRadius: '8px',
    cursor: 'pointer',
    fontSize: '12px',
    fontWeight: 700,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '6px',
    textAlign: 'center',
    boxSizing: 'border-box'
  };

  const outlineOrangeBtnStyle = {
    background: orangeSoftBg,
    border: `1px solid ${orangeBorder}`,
    color: orangeAccent,
    padding: '9px 14px',
    borderRadius: '8px',
    cursor: 'pointer',
    fontSize: '12px',
    fontWeight: 700,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '6px',
    textAlign: 'center',
    boxSizing: 'border-box'
  };

  const outlineAccentBtnStyle = {
    background: theme.cardBg,
    border: `1px solid ${accentBlue}`,
    color: accentBlue,
    padding: '9px 14px',
    borderRadius: '8px',
    cursor: 'pointer',
    fontSize: '12px',
    fontWeight: 700,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '6px',
    textAlign: 'center',
    boxSizing: 'border-box'
  };

  const listGrid = '2.5fr 2fr 3fr 2.5fr 50px';

  // Liest das compliance_profile eines Mandanten sicher mit Fallbacks aus
  const getSafeComplianceProfile = (m) => {
    const raw = m && typeof m.compliance_profile === 'object' && m.compliance_profile !== null
      ? m.compliance_profile
      : {};
    const rf = raw.rechtsform || 'GmbH';
    return {
      ...DEFAULT_COMPLIANCE_PROFILE,
      ...raw,
      rechtsform: rf,
      compliance_disabled: rf === 'Privat' ? Boolean(raw.compliance_disabled ?? true) : Boolean(raw.compliance_disabled),
      wz_code: raw.wz_code || (rf === 'Privat' ? '00.00.0' : '70.22.0'),
      wz_label: raw.wz_label || '',
      logo_url: cleanVal(m?.logo_url) || cleanVal(raw.logo_url) || '',
      wirtschafts_id: cleanVal(raw.wirtschafts_id) || '',
      transparenzregister_nr: cleanVal(raw.transparenzregister_nr) || '',
      ihk_hwk_nr: cleanVal(raw.ihk_hwk_nr) || '',
      lucid_nr: cleanVal(raw.lucid_nr) || '',
      headcount_total: Number(raw.headcount_total || 0),
      headcount_parttime_20: Number(raw.headcount_parttime_20 || 0),
      headcount_parttime_30: Number(raw.headcount_parttime_30 || 0),
      headcount_fulltime: Number(raw.headcount_fulltime || 0),
      has_tax_advisor: raw.has_tax_advisor !== undefined ? Boolean(raw.has_tax_advisor) : true,
      tax_advisor_name: cleanVal(raw.tax_advisor_name) || '',
      tax_advisor_contact: cleanVal(raw.tax_advisor_contact) || '',
      tax_advisor_phone: cleanVal(raw.tax_advisor_phone) || '',
      tax_advisor_email: cleanVal(raw.tax_advisor_email) || '',
      tax_advisor_address: cleanVal(raw.tax_advisor_address) || '',
      tax_advisor_prepares_annual: raw.tax_advisor_prepares_annual !== undefined ? Boolean(raw.tax_advisor_prepares_annual) : true,
      uses_external_creatives: Boolean(raw.uses_external_creatives),
      ships_physical_goods: Boolean(raw.ships_physical_goods),
      is_hazardous_branch: Boolean(raw.is_hazardous_branch),
      befreit_181_bgb: Boolean(raw.befreit_181_bgb),
      additional_banks: Array.isArray(raw.additional_banks) ? raw.additional_banks : [],
      last_pulse_check_at: raw.last_pulse_check_at || null
    };
  };

  // Organischer Firmen-Logo-Upload unter MEINE FIRMA (PNG, JPG, WebP, SVG bis max. 2 MB)
  // Speichert im bestehenden Bucket 'dokumente' und bei bearbeitetem Bestands-Mandanten sofort live in compliance_profile.logo_url
  const handleMandantLogoUpload = async (e) => {
    const file = e.target.files?.[0];
    const uid = session?.user?.id;
    if (!file || !uid) return;

    const isAllowedImage =
      /^image\/(png|jpeg|jpg|webp|svg\+xml)$/i.test(file.type) ||
      /\.(png|jpe?g|webp|svg)$/i.test(file.name);

    if (!isAllowedImage) {
      showToast('Bitte wähle für das Firmen-Logo eine Bilddatei im Format PNG, JPG, WebP oder SVG.', 'warning');
      e.target.value = '';
      return;
    }

    if (file.size > MAX_LOGO_SIZE_BYTES) {
      showToast('Das Firmen-Logo darf maximal 2 MB groß sein.', 'warning');
      e.target.value = '';
      return;
    }

    setLogoUploading(true);
    try {
      const safeName = file.name.replace(/[^a-zA-Z0-9.-]/g, '_');
      const storagePath = `logos/logo_${uid.slice(0, 8)}_${Date.now()}_${safeName}`;
      const { error: upErr } = await supabase.storage
        .from('dokumente')
        .upload(storagePath, file, { upsert: true, contentType: file.type || undefined });

      if (upErr) throw new Error(upErr.message);

      const { data: pubData } = supabase.storage.from('dokumente').getPublicUrl(storagePath);
      const publicLogoUrl = String(pubData?.publicUrl || '').trim();
      if (!publicLogoUrl) throw new Error('Öffentliche Logo-URL konnte nicht erzeugt werden.');

      setM_logo_url(publicLogoUrl);

      // Falls ein bestehendes Unternehmen bearbeitet wird: sofort in compliance_profile.logo_url sichern -> Header-Badge aktualisiert sich sofort!
      if (editMandantId) {
        const currentRow = mandanten.find((x) => x.id === editMandantId);
        const currentCp = getSafeComplianceProfile(currentRow);
        const nextCp = { ...currentCp, logo_url: publicLogoUrl };
        const { error: dbErr } = await supabase
          .from('mandanten')
          .update({ compliance_profile: nextCp })
          .eq('id', editMandantId)
          .eq('user_id', uid);

        if (!dbErr) {
          ladeDaten();
        }
      }

      showToast('Firmen-Logo hochgeladen und für die Cockpit-Kopfzeile hinterlegt.', 'success');
    } catch (err) {
      showToast('Logo-Upload fehlgeschlagen: ' + (err.message || err), 'error');
    } finally {
      setLogoUploading(false);
      e.target.value = '';
    }
  };

  const handleRemoveMandantLogo = async () => {
    const uid = session?.user?.id;
    setM_logo_url('');
    if (editMandantId && uid) {
      try {
        const currentRow = mandanten.find((x) => x.id === editMandantId);
        const currentCp = getSafeComplianceProfile(currentRow);
        const nextCp = { ...currentCp, logo_url: null };
        const { error: dbErr } = await supabase
          .from('mandanten')
          .update({ compliance_profile: nextCp })
          .eq('id', editMandantId)
          .eq('user_id', uid);
        if (!dbErr) {
          ladeDaten();
        }
      } catch (_e) {}
    }
    showToast('Firmen-Logo entfernt (Cockpit-Kopfzeile zeigt bei 1 Firma wieder die Initialen).', 'success');
  };

  const getCleanDefaultLabel = (filenameOrUrl) => {
    const rawFile = extractFilename(String(filenameOrUrl || '').split('#')[0]);
    const withoutPrefix = rawFile.replace(/^(m|h)_\d+_/, '');
    const withoutExt = withoutPrefix.replace(/\.[^/.]+$/, '');
    return withoutExt.replace(/_/g, ' ').trim() || rawFile;
  };

  const parseDocEntry = (rawUrlStr) => {
    const str = String(rawUrlStr || '').trim();
    if (!str) return { cleanUrl: '', label: 'Dokument', rawEntry: '' };
    const [cleanUrl, hashPart] = str.split('#');
    let customLabel = '';
    if (hashPart && hashPart.startsWith('label=')) {
      try {
        customLabel = decodeURIComponent(hashPart.replace(/^label=/, '')).trim();
      } catch (_e) {
        customLabel = hashPart.replace(/^label=/, '').trim();
      }
    }
    const fallbackLabel = getCleanDefaultLabel(cleanUrl);
    return {
      cleanUrl,
      label: customLabel || fallbackLabel,
      rawEntry: str
    };
  };

  const buildDocUrlWithLabel = (cleanUrl, labelText) => {
    const base = String(cleanUrl || '').split('#')[0].trim();
    const cleanLabel = String(labelText || '').trim();
    if (!cleanLabel) return base;
    return `${base}#label=${encodeURIComponent(cleanLabel)}`;
  };

  // Prüft für eine Rechtsform + Mitarbeiterzahl alle relevanten Pflichtdokumente
  const evaluateVaultCompliance = (rechtsform, headcountTotal, parsedDocsList, complianceDisabled = false) => {
    if (complianceDisabled || rechtsform === 'Privat') {
      return {
        requiredList: [],
        missingList: [],
        presentCount: 0,
        totalRequired: 0,
        allComplete: true
      };
    }

    const rf = rechtsform || 'GmbH';
    const hc = Number(headcountTotal || 0);
    const docs = Array.isArray(parsedDocsList) ? parsedDocsList : [];

    const requiredDocs = REQUIRED_VAULT_DOCUMENTS.filter(
      (reqDoc) => reqDoc.appliesTo.includes(rf) && hc >= Number(reqDoc.minHeadcount || 0)
    );

    const results = requiredDocs.map((reqDoc) => {
      const targetHashLow = String(reqDoc.labelHash || '').toLowerCase();
      const matchedDoc = docs.find((d) => {
        const lblLow = String(d.label || '').toLowerCase();
        const rawLow = String(d.rawEntry || '').toLowerCase();
        return (
          lblLow === targetHashLow ||
          lblLow.includes(targetHashLow) ||
          rawLow.includes(`#label=${encodeURIComponent(reqDoc.labelHash).toLowerCase()}`) ||
          rawLow.includes(`#label=${targetHashLow}`)
        );
      });
      return {
        ...reqDoc,
        isPresent: Boolean(matchedDoc),
        matchedDoc: matchedDoc || null
      };
    });

    const missingList = results.filter((r) => !r.isPresent);
    const presentCount = results.filter((r) => r.isPresent).length;
    return {
      requiredList: results,
      missingList,
      presentCount,
      totalRequired: results.length,
      allComplete: missingList.length === 0
    };
  };

  const findUnloeschbarRuleForDoc = (docLabel) => {
    const lblLow = String(docLabel || '').toLowerCase();
    if (!lblLow) return null;
    const ruleMatch = REQUIRED_VAULT_DOCUMENTS.find(
      (reqDoc) =>
        reqDoc.unloeschbar &&
        (lblLow === reqDoc.labelHash.toLowerCase() || lblLow.includes(reqDoc.labelHash.toLowerCase()))
    );
    if (ruleMatch) return ruleMatch;
    if (lblLow.includes('gesellschafterbeschluss')) {
      return {
        title: 'Gesellschafterbeschluss (Boardroom-Archiv)',
        legalBasis: '§ 48 Abs. 3 GmbHG, § 8 Abs. 3 Satz 2 KStG',
        riskWarning: 'UNLÖSCHBARES ORGAN-DOKUMENT: Gesellschafterbeschlüsse dienen als zwingender Nachweis gegenüber Finanzamt (vGA-Abwehr) und Insolvenzverwalter!'
      };
    }
    return null;
  };

  const gefilterteMandanten = mandanten.filter((m) => {
    if (!suchbegriff || !suchbegriff.trim()) return true;
    const s = suchbegriff.toLowerCase();
    const cp = getSafeComplianceProfile(m);
    const fName = (m.firmenname || '').toLowerCase();
    const ans = (m.ansprechpartner || '').toLowerCase();
    const mail = (m.email || '').toLowerCase();
    const adr = (m.adresse || '').toLowerCase();
    const fx = (m.fax || '').toLowerCase();
    const extraNums = `${cp.wirtschafts_id} ${cp.transparenzregister_nr} ${cp.ihk_hwk_nr} ${cp.lucid_nr} ${cp.wz_code}`.toLowerCase();
    const docsText = (m.dokument_url || '')
      .split(',')
      .filter(Boolean)
      .map((u) => parseDocEntry(u).label.toLowerCase())
      .join(' ');
    return (
      fName.includes(s) ||
      ans.includes(s) ||
      mail.includes(s) ||
      adr.includes(s) ||
      fx.includes(s) ||
      extraNums.includes(s) ||
      docsText.includes(s)
    );
  });

  const ladeInFormularMandant = (m) => {
    setIsFormOpen(true);
    setEditMandantId(m.id);
    setM_firmenname(cleanVal(m.firmenname) || '');
    setM_ansprechpartner(cleanVal(m.ansprechpartner) || '');
    setM_adresse(cleanVal(m.adresse) || '');
    setM_telefon(cleanVal(m.telefon) || '');
    setM_fax(cleanVal(m.fax) || (isOwnerUser ? OWNER_DEFAULT_FAX : ''));
    setM_email(cleanVal(m.email) || '');
    setM_signatur_url(cleanVal(m.signatur_url) || '');
    setM_steuernummer(cleanVal(m.steuernummer) || '');
    setM_ust_id(cleanVal(m.ust_id) || '');
    setM_betriebsnummer(cleanVal(m.betriebsnummer) || '');
    setM_vbg_nummer(cleanVal(m.vbg_nummer) || '');
    setM_handelsregister(cleanVal(m.handelsregister) || '');
    setM_iban(cleanVal(m.iban) || '');
    setM_bank_name(cleanVal(m.bank_name) || '');
    setM_ust_intervall(m.ust_intervall || 'Vierteljährlich');
    setM_dauerfrist(m.dauerfrist || false);

    const cp = getSafeComplianceProfile(m);
    setM_logo_url(cp.logo_url || '');
    setM_rechtsform(cp.rechtsform);
    setM_compliance_disabled(cp.compliance_disabled);
    setM_wz_code(cp.wz_code);
    setM_wirtschafts_id(cp.wirtschafts_id);
    setM_transparenzregister_nr(cp.transparenzregister_nr);
    setM_ihk_hwk_nr(cp.ihk_hwk_nr);
    setM_lucid_nr(cp.lucid_nr);
    setM_headcount_total(cp.headcount_total);
    setM_headcount_parttime_20(cp.headcount_parttime_20);
    setM_headcount_parttime_30(cp.headcount_parttime_30);
    setM_headcount_fulltime(cp.headcount_fulltime);
    setM_has_tax_advisor(cp.has_tax_advisor);
    setM_tax_advisor_name(cp.tax_advisor_name || '');
    setM_tax_advisor_contact(cp.tax_advisor_contact || '');
    setM_tax_advisor_phone(cp.tax_advisor_phone || '');
    setM_tax_advisor_email(cp.tax_advisor_email || '');
    setM_tax_advisor_address(cp.tax_advisor_address || '');
    setM_tax_advisor_prepares_annual(cp.tax_advisor_prepares_annual);
    setM_sync_tax_advisor_crm(true);
    setM_uses_external_creatives(cp.uses_external_creatives);
    setM_ships_physical_goods(cp.ships_physical_goods);
    setM_is_hazardous_branch(cp.is_hazardous_branch);
    setM_befreit_181_bgb(cp.befreit_181_bgb);
    setM_additional_banks(cp.additional_banks);
    setM_last_pulse_check_at(cp.last_pulse_check_at);
    setSelectedMissingDocId(null);

    if (m.dokument_url) {
      const parsedList = m.dokument_url
        .split(',')
        .map((u) => u.trim())
        .filter(Boolean)
        .map((u) => parseDocEntry(u));
      setM_existing_docs(parsedList);
    } else {
      setM_existing_docs([]);
    }

    setM_dateien([]);
    setM_dateien_labels([]);
    if (document.getElementById('tresor-datei-upload')) document.getElementById('tresor-datei-upload').value = '';

    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const resetMandantForm = (closeForm = true) => {
    if (closeForm) setIsFormOpen(false);
    setEditMandantId(null);
    setM_firmenname('');
    setM_ansprechpartner('');
    setM_adresse('');
    setM_telefon('');
    setM_fax(isOwnerUser ? OWNER_DEFAULT_FAX : '');
    setM_email('');
    setM_signatur_url('');
    setM_logo_url('');
    setM_steuernummer('');
    setM_ust_id('');
    setM_wirtschafts_id('');
    setM_betriebsnummer('');
    setM_vbg_nummer('');
    setM_handelsregister('');
    setM_transparenzregister_nr('');
    setM_ihk_hwk_nr('');
    setM_lucid_nr('');
    setM_iban('');
    setM_bank_name('');
    setM_additional_banks([]);
    setM_ust_intervall('Vierteljährlich');
    setM_dauerfrist(false);
    setM_rechtsform('GmbH');
    setM_compliance_disabled(false);
    setM_wz_code('70.22.0');
    setM_wz_search('');
    setM_headcount_total(0);
    setM_headcount_parttime_20(0);
    setM_headcount_parttime_30(0);
    setM_headcount_fulltime(0);
    setM_has_tax_advisor(false);
    setM_tax_advisor_name('');
    setM_tax_advisor_contact('');
    setM_tax_advisor_phone('');
    setM_tax_advisor_email('');
    setM_tax_advisor_address('');
    setM_tax_advisor_prepares_annual(true);
    setM_sync_tax_advisor_crm(true);
    setM_uses_external_creatives(false);
    setM_ships_physical_goods(false);
    setM_is_hazardous_branch(false);
    setM_befreit_181_bgb(false);
    setM_last_pulse_check_at(null);
    setSelectedMissingDocId(null);
    setM_dateien([]);
    setM_dateien_labels([]);
    setM_existing_docs([]);
    if (document.getElementById('tresor-datei-upload')) document.getElementById('tresor-datei-upload').value = '';
  };

  // Weitere Bankverbindung hinzufügen / bearbeiten / löschen
  const handleAddBankAccount = () => {
    setM_additional_banks((prev) => [...prev, { bank_name: '', iban: '', note: '' }]);
  };

  const handleUpdateBankAccount = (idx, field, value) => {
    setM_additional_banks((prev) =>
      prev.map((item, i) => (i === idx ? { ...item, [field]: value } : item))
    );
  };

  const handleRemoveBankAccount = (idx) => {
    setM_additional_banks((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleNeuerDateiUploadSelect = (e) => {
    const selectedFiles = Array.from(e.target.files || []);
    setM_dateien(selectedFiles);
    setM_dateien_labels(selectedFiles.map((f) => getCleanDefaultLabel(f.name)));
  };

  const handleTargetedLabelUpload = async (mId, currentUrls, requiredLabelHash, e) => {
    const file = e.target.files?.[0];
    if (!file || !mId) return;

    setUploadingMandantId(mId);
    const matchMandant = mandanten.find((x) => x.id === mId);
    const fName = matchMandant ? matchMandant.firmenname : (m_firmenname || 'Allgemein');

    try {
      const sichererDateiname = file.name.replace(/[^a-zA-Z0-9.-]/g, '_');
      const dateiName = `m_${Date.now()}_${sichererDateiname}`;
      const { error: uploadError } = await supabase.storage.from('dokumente').upload(dateiName, file);

      if (!uploadError) {
        const { data: linkData } = supabase.storage.from('dokumente').getPublicUrl(dateiName);
        const newUrlWithLabel = buildDocUrlWithLabel(linkData.publicUrl, requiredLabelHash);
        const updatedUrls = currentUrls ? `${currentUrls},${newUrlWithLabel}` : newUrlWithLabel;

        await supabase.from('mandanten').update({ dokument_url: updatedUrls }).eq('id', mId);
        if (isOwnerUser) {
          await syncToGithub(
            `${requiredLabelHash}_${sichererDateiname}.md`,
            `Pflichtdokument (${requiredLabelHash}) für ${fName}`,
            linkData.publicUrl,
            'tresor_pflicht_doc',
            showToast
          );
        }

        if (editMandantId === mId) {
          setM_existing_docs((prev) => [...prev, parseDocEntry(newUrlWithLabel)]);
        }

        setSelectedMissingDocId(null);
        ladeDaten();
        showToast(`Pflichtdokument mit Label "${requiredLabelHash}" im Tresor gesichert.`, 'success');
      } else {
        showToast('Fehler beim Upload: ' + uploadError.message, 'error');
      }
    } catch (err) {
      showToast('Upload-Fehler: ' + (err.message || err), 'error');
    } finally {
      setUploadingMandantId(null);
      e.target.value = '';
    }
  };

  const speichereMandant = async (e) => {
    e.preventDefault();
    if (
      !editMandantId &&
      m_rechtsform !== 'Privat' &&
      !hasFullAccess &&
      companySlotState &&
      !companySlotState.is_unlimited &&
      !companySlotState.can_add_company
    ) {
      showToast(
        `Firmen-Kontingent erreicht (${companySlotState.used_companies} von ${companySlotState.effective_limit} Unternehmen belegt). Bitte nutze oben den Button „+ Weiteren Einzel-Firmen-Slot anfragen“ oder wähle „Privat“.`,
        'warning'
      );
      return;
    }
    setLaedt(true);

    let alleUrls = [];
    if (m_dateien && m_dateien.length > 0) {
      for (let i = 0; i < m_dateien.length; i++) {
        const f = m_dateien[i];
        const customLabel = (m_dateien_labels[i] || '').trim() || getCleanDefaultLabel(f.name);
        const isMd = f.name.toLowerCase().endsWith('.md');

        if (isMd) {
          const mdInhalt = await f.text();
          const baseInfo = `Stammdokument (${customLabel}) aus Firmen-Tresor. Firma: ${m_firmenname}`;
          await supabase.from('wissensdatenbank').insert([
            {
              user_id: session.user.id,
              datei_name: `${customLabel} (${f.name})`,
              firma: m_firmenname || 'Allgemein',
              inhalt_text: `${baseInfo}\n\n${mdInhalt.substring(0, 3000)}...`,
              dokument_url: null
            }
          ]);
          if (isOwnerUser) {
            await syncToGithub(f.name, mdInhalt, null, null, showToast);
          }
        } else {
          const sichererDateiname = f.name.replace(/[^a-zA-Z0-9.-]/g, '_');
          const dateiName = `m_${Date.now()}_${i}_${sichererDateiname}`;
          const { error: uploadError } = await supabase.storage.from('dokumente').upload(dateiName, f);
          if (!uploadError) {
            const { data: linkData } = supabase.storage.from('dokumente').getPublicUrl(dateiName);
            const labeledUrl = buildDocUrlWithLabel(linkData.publicUrl, customLabel);
            alleUrls.push(labeledUrl);
          }
        }
      }
    }

    const existingUrlsWithUpdatedLabels = m_existing_docs
      .filter((d) => d && d.cleanUrl)
      .map((d) => buildDocUrlWithLabel(d.cleanUrl, d.label));

    const combinedUrlArray = [...existingUrlsWithUpdatedLabels, ...alleUrls];
    const finalDocs = combinedUrlArray.length > 0 ? combinedUrlArray.join(',') : null;

    const computedSumHeadcount =
      Number(m_headcount_parttime_20 || 0) +
      Number(m_headcount_parttime_30 || 0) +
      Number(m_headcount_fulltime || 0);
    const effectiveTotalHeadcount = Math.max(Number(m_headcount_total || 0), computedSumHeadcount);

    const matchedBranchObj = WZ_BRANCHEN_KATALOG.find((b) => b.code === m_wz_code);
    const cleanAdditionalBanks = (m_additional_banks || []).filter(
      (b) => (b.iban && b.iban.trim()) || (b.bank_name && b.bank_name.trim())
    );

    const updatedComplianceProfile = {
      rechtsform: m_rechtsform || 'GmbH',
      compliance_disabled: m_rechtsform === 'Privat' ? true : Boolean(m_compliance_disabled),
      wz_code: m_wz_code || '70.22.0',
      wz_label: matchedBranchObj ? matchedBranchObj.label : m_wz_code,
      logo_url: m_logo_url && m_logo_url.trim() ? m_logo_url.trim() : null,
      wirtschafts_id: m_wirtschafts_id.trim(),
      transparenzregister_nr: m_transparenzregister_nr.trim(),
      ihk_hwk_nr: m_ihk_hwk_nr.trim(),
      lucid_nr: m_lucid_nr.trim(),
      headcount_total: effectiveTotalHeadcount,
      headcount_parttime_20: Number(m_headcount_parttime_20 || 0),
      headcount_parttime_30: Number(m_headcount_parttime_30 || 0),
      headcount_fulltime: Number(m_headcount_fulltime || 0),
      has_tax_advisor: Boolean(m_has_tax_advisor),
      tax_advisor_name: m_has_tax_advisor ? m_tax_advisor_name.trim() : '',
      tax_advisor_contact: m_has_tax_advisor ? m_tax_advisor_contact.trim() : '',
      tax_advisor_phone: m_has_tax_advisor ? m_tax_advisor_phone.trim() : '',
      tax_advisor_email: m_has_tax_advisor ? m_tax_advisor_email.trim() : '',
      tax_advisor_address: m_has_tax_advisor ? m_tax_advisor_address.trim() : '',
      tax_advisor_prepares_annual: Boolean(m_has_tax_advisor && m_tax_advisor_prepares_annual),
      uses_external_creatives: Boolean(m_uses_external_creatives),
      ships_physical_goods: Boolean(m_ships_physical_goods),
      is_hazardous_branch: Boolean(m_is_hazardous_branch),
      befreit_181_bgb: Boolean(m_befreit_181_bgb),
      additional_banks: cleanAdditionalBanks,
      last_pulse_check_at: m_last_pulse_check_at || new Date().toISOString()
    };

    const payload = {
      user_id: session.user.id,
      firmenname: m_firmenname,
      ansprechpartner: m_ansprechpartner,
      adresse: m_adresse,
      telefon: m_telefon,
      fax: m_fax,
      email: m_email,
      steuernummer: m_steuernummer,
      ust_id: m_ust_id,
      betriebsnummer: m_betriebsnummer,
      vbg_nummer: m_vbg_nummer,
      handelsregister: m_handelsregister,
      iban: m_iban,
      bank_name: m_bank_name,
      ust_intervall: m_ust_intervall,
      dauerfrist: m_dauerfrist,
      signatur_url: m_signatur_url ? m_signatur_url.trim() : null,
      dokument_url: finalDocs,
      compliance_profile: updatedComplianceProfile
    };

    if (editMandantId) {
      const { error: updErr } = await supabase.from('mandanten').update(payload).eq('id', editMandantId);
      if (updErr) {
        showToast('Fehler beim Speichern: ' + updErr.message, 'error');
        setLaedt(false);
        return;
      }
      showToast('Änderungen im Firmen-Tresor gespeichert.', 'success');
    } else {
      const { error: insErr } = await supabase.from('mandanten').insert([payload]);
      if (insErr) {
        showToast(insErr.message || 'Fehler beim Anlegen der Firma.', 'error');
        setLaedt(false);
        return;
      }
      showToast('Neues Unternehmen unter MEINE FIRMA angelegt.', 'success');
    }

    // Optional: Steuerberater-Kanzlei direkt gleichzeitig im Kontakte-CRM hinterlegen (Duplikat-sicher)
    if (m_has_tax_advisor && m_sync_tax_advisor_crm && m_tax_advisor_name.trim()) {
      try {
        const cleanStbName = m_tax_advisor_name.trim();
        const { data: existingCrm } = await supabase
          .from('gegner')
          .select('id, name')
          .eq('user_id', session.user.id);

        const alreadyInCrm = (existingCrm || []).some(
          (g) => String(g.name || '').trim().toLowerCase() === cleanStbName.toLowerCase()
        );

        if (!alreadyInCrm) {
          const contactNote = [
            {
              abteilung: m_tax_advisor_prepares_annual
                ? 'Steuerberatung & Jahresabschluss'
                : 'Steuerberatung',
              name: m_tax_advisor_contact.trim(),
              telefon: m_tax_advisor_phone.trim(),
              email: m_tax_advisor_email.trim()
            }
          ];
          await supabase.from('gegner').insert([
            {
              user_id: session.user.id,
              name: cleanStbName,
              adresse: m_tax_advisor_address.trim() || null,
              fax: null,
              email: m_tax_advisor_email.trim() || null,
              notizen: JSON.stringify(contactNote)
            }
          ]);
        }
      } catch (crmErr) {
        console.warn('Hinweis bei Steuerberater-CRM-Anlage:', crmErr);
      }
    }
    resetMandantForm();
    ladeDaten();
    setLaedt(false);
  };

  const loescheMandant = async (id) => {
    if (!window.confirm('Firma komplett aus dem Tresor löschen?')) return;
    await supabase.from('mandanten').delete().eq('id', id);
    ladeDaten();
    showToast('Firma aus Tresor gelöscht.', 'success');
  };

  const handleNachtragUploadMandant = async (mId, currentUrls, e) => {
    const file = e.target.files[0];
    if (!file) return;

    const defaultLabel = getCleanDefaultLabel(file.name);
    const inputLabel = window.prompt(
      'Wie soll dieses Stammdokument beschriftet werden (z.B. "Gewerbeanmeldung", "Handelsregisterauszug", "Stammkapital-Einzahlungsnachweis")?',
      defaultLabel
    );
    const chosenLabel = inputLabel !== null && inputLabel.trim() !== '' ? inputLabel.trim() : defaultLabel;

    setUploadingMandantId(mId);

    const isMd = file.name.toLowerCase().endsWith('.md');
    const matchMandant = mandanten.find((x) => x.id === mId);
    const fName = matchMandant ? matchMandant.firmenname : 'Allgemein';

    if (isMd) {
      const mdInhalt = await file.text();
      const baseInfo = `Nachträgliches Stammdokument (${chosenLabel}). Firma: ${fName}`;
      await supabase.from('wissensdatenbank').insert([
        {
          user_id: session.user.id,
          datei_name: `${chosenLabel} (${file.name})`,
          firma: fName,
          inhalt_text: `${baseInfo}\n\n${mdInhalt.substring(0, 3000)}...`,
          dokument_url: null
        }
      ]);
      if (isOwnerUser) {
        await syncToGithub(file.name, mdInhalt, null, null, showToast);
      }
      ladeDaten();
      showToast(`Stammdokument "${chosenLabel}" angehängt.`, 'success');
    } else {
      const sichererDateiname = file.name.replace(/[^a-zA-Z0-9.-]/g, '_');
      const dateiName = `m_${Date.now()}_${sichererDateiname}`;
      const { error: uploadError } = await supabase.storage.from('dokumente').upload(dateiName, file);
      if (!uploadError) {
        const { data: linkData } = supabase.storage.from('dokumente').getPublicUrl(dateiName);
        const newUrlWithLabel = buildDocUrlWithLabel(linkData.publicUrl, chosenLabel);
        const updatedUrls = currentUrls ? `${currentUrls},${newUrlWithLabel}` : newUrlWithLabel;
        await supabase.from('mandanten').update({ dokument_url: updatedUrls }).eq('id', mId);

        if (editMandantId === mId) {
          setM_existing_docs((prev) => [...prev, parseDocEntry(newUrlWithLabel)]);
        }

        ladeDaten();
        showToast(`Stammdokument "${chosenLabel}" angehängt.`, 'success');
      } else {
        showToast('Fehler beim Upload: ' + uploadError.message, 'error');
      }
    }
    setUploadingMandantId(null);
    e.target.value = '';
  };

  const loescheDateiAusMandant = async (mId, aktuelleUrls, urlZumLoeschen) => {
    const cleanTarget = String(urlZumLoeschen || '').split('#')[0].trim();
    const urlArray = (aktuelleUrls || '')
      .split(',')
      .map((u) => u.trim())
      .filter(Boolean);
    const targetEntryRaw = urlArray.find((u) => String(u).split('#')[0].trim() === cleanTarget);
    const parsedTarget = targetEntryRaw ? parseDocEntry(targetEntryRaw) : { label: '' };

    const unloeschbarRule = findUnloeschbarRuleForDoc(parsedTarget.label);
    if (unloeschbarRule) {
      const confirmWord = window.prompt(
        `GESETZLICHE LÖSCH-SPERRE (${unloeschbarRule.title} | ${unloeschbarRule.legalBasis}):\n\n` +
        `${unloeschbarRule.riskWarning}\n\n` +
        `Um dieses Dokument dennoch unwiderruflich aus dem Tresor zu entfernen, tippe bitte exakt das Wort LOESCHEN ein:`
      );
      if (confirmWord !== 'LOESCHEN') {
        showToast('Löschvorgang abgebrochen – Pflichtdokument bleibt geschützt im Tresor.', 'warning');
        return;
      }
    } else {
      if (!window.confirm('Diese Datei wirklich aus dem Firmen-Profil entfernen?')) return;
    }

    const neueUrls = urlArray.filter((url) => String(url).split('#')[0].trim() !== cleanTarget);
    const neuerUrlString = neueUrls.length > 0 ? neueUrls.join(',') : null;
    const { error: dbError } = await supabase.from('mandanten').update({ dokument_url: neuerUrlString }).eq('id', mId);
    if (!dbError) {
      try {
        const parts = decodeURIComponent(cleanTarget).split('/');
        const fileName = parts[parts.length - 1];
        await supabase.storage.from('dokumente').remove([fileName]);
      } catch (_e) {}
      if (editMandantId === mId) {
        setM_existing_docs((prev) => prev.filter((d) => d.cleanUrl !== cleanTarget));
      }
      ladeDaten();
      showToast('Datei erfolgreich aus Tresor entfernt.', 'success');
    } else {
      showToast('Fehler beim Entfernen der Datei: ' + dbError.message, 'error');
    }
  };

  // Live-Berechnung des Vollzeit-Richtwerts nach § 23 KSchG
  const currentFormKSchGRichtwert = calculateKSchGFTE(
    m_headcount_parttime_20,
    m_headcount_parttime_30,
    m_headcount_fulltime
  );
  const isFormKSchGTriggered = currentFormKSchGRichtwert > 10.0;

  // Live-Soll/Ist-Abgleich für das aktuelle Formular
  const currentFormVaultEval = evaluateVaultCompliance(
    m_rechtsform,
    Math.max(
      Number(m_headcount_total || 0),
      Number(m_headcount_parttime_20 || 0) + Number(m_headcount_parttime_30 || 0) + Number(m_headcount_fulltime || 0)
    ),
    m_existing_docs,
    m_rechtsform === 'Privat' || m_compliance_disabled
  );

  const selectedMissingDocObj = currentFormVaultEval.missingList.find((d) => d.id === selectedMissingDocId) || null;
  const filteredBranches = findMatchingBranches(m_wz_search);

  return (
    <div>
      <style>{`
        .tresor-desktop-only {
          display: initial;
        }
        .tresor-mobile-only {
          display: none !important;
        }
        .tresor-desktop-header {
          display: grid;
          grid-template-columns: ${listGrid};
          gap: 15px;
          padding: 14px 20px;
          font-weight: 700;
          font-size: 12px;
          text-transform: uppercase;
          text-align: left;
        }
        .tresor-main-row {
          display: grid;
          grid-template-columns: ${listGrid};
          gap: 15px;
          align-items: center;
          width: 100%;
        }
        .tresor-expanded-grid {
          display: grid;
          grid-template-columns: 2.5fr 3fr 2.5fr auto;
          gap: 20px;
          align-items: start;
        }
        .tresor-add-bank-grid {
          display: grid;
          grid-template-columns: 1.2fr 1.6fr 1fr auto;
          gap: 10px;
          align-items: end;
        }

        @media (max-width: 768px) {
          .tresor-desktop-only {
            display: none !important;
          }
          .tresor-mobile-only {
            display: flex !important;
          }
          .tresor-desktop-header {
            display: none !important;
          }
          .tresor-main-row {
            display: flex !important;
            flex-direction: column !important;
            align-items: stretch !important;
            gap: 8px !important;
          }
          .tresor-mobile-top {
            display: flex !important;
            justify-content: space-between !important;
            align-items: center !important;
            width: 100% !important;
          }
          .tresor-expanded-grid {
            display: flex !important;
            flex-direction: column !important;
            gap: 12px !important;
          }
          .tresor-expanded-grid > div {
            width: 100% !important;
          }
          .tresor-add-bank-grid {
            grid-template-columns: 1fr !important;
          }
          .tresor-delete-btn {
            width: 100% !important;
            justify-content: center !important;
            min-height: 42px !important;
          }
        }
      `}</style>

      {/* --- KLICKBARE KOPFLEISTE: NEUES UNTERNEHMEN / BEARBEITUNGSMASKE --- */}
      <div
        onClick={() => {
          if (isFormOpen) {
            resetMandantForm(true);
          } else {
            setIsFormOpen(true);
          }
        }}
        style={{
          background: theme.cardBg,
          border: `1px solid ${isFormOpen ? accentBlue : theme.border}`,
          borderRadius: '12px',
          padding: '14px 20px',
          marginBottom: isFormOpen ? '14px' : '16px',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '10px',
          cursor: 'pointer',
          userSelect: 'none',
          transition: 'border-color 0.15s ease'
        }}
      >
        <h2 style={{ margin: 0, color: theme.textMain, textAlign: 'left', display: 'flex', alignItems: 'center', gap: '10px', fontSize: '16.5px', fontWeight: 800 }}>
          <Icon name="building" size={20} style={{ color: accentBlue }} />
          <span>
            {editMandantId
              ? `Firma / Person im Tresor bearbeiten${m_firmenname ? `: ${m_firmenname}` : ''}`
              : 'Neue Firma / Person im Tresor anlegen'}
          </span>
        </h2>

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            if (isFormOpen) {
              resetMandantForm(true);
            } else {
              setIsFormOpen(true);
            }
          }}
          style={{
            background: isFormOpen ? primaryBlue : theme.cardBg,
            color: isFormOpen ? '#FFFFFF' : accentBlue,
            border: `1px solid ${isFormOpen ? primaryBlue : accentBlue}`,
            borderRadius: '8px',
            padding: '7px 13px',
            fontSize: '12.5px',
            fontWeight: 700,
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            transition: 'all 0.15s ease'
          }}
        >
          <span>{isFormOpen ? 'Zuklappen' : '+ Neu anlegen / Öffnen'}</span>
          <Icon name={isFormOpen ? 'down' : 'right'} size={15} />
        </button>
      </div>

      {isFormOpen && (
      <form onSubmit={speichereMandant} style={{ ...panelStyle, marginBottom: '20px' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '22px', textAlign: 'left' }}>
          {!hasFullAccess && companySlotState && !companySlotState.is_unlimited && (
            <div
              style={{
                padding: '12px 16px',
                borderRadius: '10px',
                background: !editMandantId && m_rechtsform !== 'Privat' && !companySlotState.can_add_company ? orangeSoftBg : theme.inputBg,
                border: `1px solid ${!editMandantId && m_rechtsform !== 'Privat' && !companySlotState.can_add_company ? orangeBorder : theme.border}`,
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: '10px'
              }}
            >
              <div style={{ fontSize: '12.5px', color: theme.textMain }}>
                <strong>Unternehmens-Slots im Tresor:</strong> {companySlotState.used_companies} von {companySlotState.effective_limit} gewerblichen Unternehmen belegt
                {companySlotState.extra_slots > 0 ? ` (inkl. +${companySlotState.extra_slots} Zusatz-Slot)` : ''}.
                <span style={{ color: theme.textMuted }}> (Rechtsform „Privat“ belegt keinen Firmen-Slot.)</span>
              </div>
              {(!companySlotState.can_add_company && !editMandantId && m_rechtsform !== 'Privat') && (
                <button
                  type="button"
                  disabled={slotRequestSending}
                  onClick={handleRequestExtraCompanySlot}
                  style={{
                    background: primaryBlue,
                    color: '#FFFFFF',
                    border: `1px solid ${primaryBlue}`,
                    borderRadius: '8px',
                    padding: '8px 14px',
                    fontSize: '12px',
                    fontWeight: 800,
                    cursor: slotRequestSending ? 'wait' : 'pointer'
                  }}
                >
                  {slotRequestSending ? 'Sende Anfrage...' : '+ Weiteren Einzel-Firmen-Slot anfragen'}
                </button>
              )}
            </div>
          )}

          {/* 1. ALLGEMEINE KONTAKTDATEN, RECHTSFORM & FIRMEN-LOGO */}
          <div
            data-help="tresor_stammdaten_1"
            style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))', gap: '20px' }}
          >
            <div style={{ gridColumn: '1 / -1' }}>
              <h4 style={h4StyleTresor}>1. Allgemeine Kontaktdaten, Rechtsform &amp; Firmen-Logo</h4>
            </div>

            <div>
              <label style={labelStyle}>Firma / Name*</label>
              <input required value={m_firmenname} onChange={(e) => setM_firmenname(e.target.value)} style={inputStyle} />
            </div>

            <div>
              <label style={labelStyle}>Rechtsform*</label>
              <select
                value={m_rechtsform}
                onChange={(e) => {
                  const val = e.target.value;
                  setM_rechtsform(val);
                  if (val === 'Privat') {
                    setM_compliance_disabled(true);
                    setM_wz_code('00.00.0');
                  } else {
                    setM_compliance_disabled(false);
                  }
                }}
                style={inputStyle}
              >
                {RECHTSFORMEN.map((rf) => (
                  <option key={rf.id} value={rf.id}>
                    {rf.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label style={labelStyle}>
                {m_rechtsform === 'Einzelunternehmen' || m_rechtsform === 'e.K.'
                  ? 'Geschäftsinhaber / Ansprechpartner'
                  : m_rechtsform === 'Privat'
                  ? 'Vor- und Nachname'
                  : 'Geschäftsführer / Ansprechpartner'}
              </label>
              <input value={m_ansprechpartner} onChange={(e) => setM_ansprechpartner(e.target.value)} style={inputStyle} />
            </div>

            <div>
              <label style={labelStyle}>Adresse (Sitz / Zustellanschrift)</label>
              <input value={m_adresse} onChange={(e) => setM_adresse(e.target.value)} style={inputStyle} />
            </div>

            <div>
              <label style={labelStyle}>Telefon</label>
              <input value={m_telefon} onChange={(e) => setM_telefon(e.target.value)} style={inputStyle} />
            </div>

            <div>
              <label style={labelStyle}>Faxnummer</label>
              <input value={m_fax} onChange={(e) => setM_fax(e.target.value)} placeholder="z. B. 035185074535" style={inputStyle} />
            </div>

            <div>
              <label style={labelStyle}>E-Mail</label>
              <input value={m_email} onChange={(e) => setM_email(e.target.value)} style={inputStyle} />
            </div>

            {/* ORGANISCHER FIRMEN-LOGO-UPLOAD FÜR HEADER-BADGE & UNTERNEHMENSPROFIL */}
            {m_rechtsform !== 'Privat' && (
              <div
                style={{
                  gridColumn: '1 / -1',
                  padding: '14px 16px',
                  borderRadius: '10px',
                  background: theme.inputBg,
                  border: `1px dashed ${m_logo_url ? accentBlue : theme.border}`,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  flexWrap: 'wrap',
                  gap: '14px'
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flex: '1 1 260px', minWidth: 0 }}>
                  {m_logo_url ? (
                    <div
                      style={{
                        width: '60px',
                        height: '42px',
                        borderRadius: '8px',
                        border: `1px solid ${theme.border}`,
                        background: isDarkMode ? '#141A26' : '#FFFFFF',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        padding: '4px',
                        flexShrink: 0
                      }}
                    >
                      <img
                        src={m_logo_url}
                        alt="Firmen-Logo Vorschau"
                        style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }}
                      />
                    </div>
                  ) : (
                    <div
                      style={{
                        width: '42px',
                        height: '42px',
                        borderRadius: '8px',
                        background: softBlueBg,
                        border: `1px solid ${accentBlue}`,
                        color: accentBlue,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        flexShrink: 0
                      }}
                    >
                      <Icon name="building" size={19} />
                    </div>
                  )}
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: '13px', fontWeight: 800, color: theme.textMain }}>
                      Eigenes Firmen-Logo für Ihre Cockpit-Kopfzeile (optional)
                    </div>
                    <div style={{ fontSize: '12px', color: theme.textMuted, lineHeight: 1.45, marginTop: '2px' }}>
                      Wird oben links neben „SONAR COCKPIT“ eingeblendet (PNG, JPG, WebP oder SVG bis max. 2 MB; ohne Logo werden bei 1 Firma Ihre Initialen gezeigt).
                    </div>
                  </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                  <label
                    style={{
                      background: m_logo_url ? theme.cardBg : primaryBlue,
                      color: m_logo_url ? accentBlue : '#FFFFFF',
                      border: `1px solid ${m_logo_url ? accentBlue : primaryBlue}`,
                      borderRadius: '8px',
                      padding: '9px 14px',
                      fontSize: '12.5px',
                      fontWeight: 800,
                      cursor: logoUploading ? 'wait' : 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px'
                    }}
                  >
                    <Icon name="upload" size={14} />
                    <span>
                      {logoUploading
                        ? 'Lädt hoch...'
                        : m_logo_url
                          ? 'Logo ändern'
                          : 'Firmen-Logo hochladen'}
                    </span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/svg+xml,.png,.jpg,.jpeg,.webp,.svg"
                      disabled={logoUploading}
                      onChange={handleMandantLogoUpload}
                      style={{ display: 'none' }}
                    />
                  </label>

                  {m_logo_url && (
                    <button
                      type="button"
                      onClick={handleRemoveMandantLogo}
                      style={outlineDangerBtnStyle}
                    >
                      <Icon name="trash" size={14} />
                      <span>Logo entfernen</span>
                    </button>
                  )}
                </div>
              </div>
            )}

            <MandantSignaturePad
              session={session}
              mandantId={editMandantId}
              value={m_signatur_url}
              onChange={setM_signatur_url}
              isOwnerUser={isOwnerUser}
              theme={theme}
              showToast={showToast}
            />
          </div>

          {/* 2. STEUERBERATER-ABFRAGE (WIE IN ELSTER) & STEUER-/REGISTERNUMMERN */}
          <div
            data-help="tresor_steuern_wz_2"
            style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))', gap: '20px' }}
          >
            <div style={{ gridColumn: '1 / -1', marginTop: '4px' }}>
              <h4 style={h4StyleTresor}>2. Steuerliche Vertretung (ELSTER-Abfrage), Register- &amp; Steuernummern</h4>
            </div>

            {/* PROMINENTE ELSTER-WEICHE VORNE: HABEN SIE EINEN STEUERBERATER? */}
            {m_rechtsform !== 'Privat' && (
              <div
                style={{
                  gridColumn: '1 / -1',
                  padding: '16px 18px',
                  borderRadius: '10px',
                  background: theme.inputBg,
                  border: `1px solid ${m_has_tax_advisor ? accentBlue : theme.border}`,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '14px'
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
                  <div>
                    <div style={{ fontSize: '14px', fontWeight: 800, color: theme.textMain }}>
                      Haben Sie einen Steuerberater / steuerlichen Berater? (Mitwirkungsangabe wie in ELSTER)
                    </div>
                    <div style={{ fontSize: '12px', color: theme.textMuted, marginTop: '2px' }}>
                      Steuert automatisch die gesetzlichen Abgabe- und Erinnerungsfristen für Steuererklärungen (§ 149 AO) und Jahresabschluss-Hinterlegung (§ 325 HGB).
                    </div>
                  </div>

                  <div style={{ display: 'inline-flex', borderRadius: '8px', overflow: 'hidden', border: `1px solid ${accentBlue}` }}>
                    <button
                      type="button"
                      onClick={() => {
                        setM_has_tax_advisor(true);
                        setM_tax_advisor_prepares_annual(true);
                      }}
                      style={{
                        padding: '8px 16px',
                        border: 'none',
                        cursor: 'pointer',
                        fontSize: '12.5px',
                        fontWeight: 700,
                        background: m_has_tax_advisor ? primaryBlue : theme.cardBg,
                        color: m_has_tax_advisor ? '#FFFFFF' : theme.textMain
                      }}
                    >
                      Ja, Steuerberater vorhanden
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setM_has_tax_advisor(false);
                        setM_tax_advisor_prepares_annual(false);
                      }}
                      style={{
                        padding: '8px 16px',
                        border: 'none',
                        borderLeft: `1px solid ${accentBlue}`,
                        cursor: 'pointer',
                        fontSize: '12.5px',
                        fontWeight: 700,
                        background: !m_has_tax_advisor ? primaryBlue : theme.cardBg,
                        color: !m_has_tax_advisor ? '#FFFFFF' : theme.textMain
                      }}
                    >
                      Nein, wir machen das selbst
                    </button>
                  </div>
                </div>

                {m_has_tax_advisor ? (
                  <>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 200px), 1fr))', gap: '12px' }}>
                      <div>
                        <label style={labelStyle}>Steuerberater / Kanzleiname</label>
                        <input
                          type="text"
                          value={m_tax_advisor_name}
                          onChange={(e) => setM_tax_advisor_name(e.target.value)}
                          placeholder="z. B. Muster Steuerberatungsgesellschaft mbH"
                          style={inputStyle}
                        />
                      </div>
                      <div>
                        <label style={labelStyle}>Ansprechpartner / Bearbeiter</label>
                        <input
                          type="text"
                          value={m_tax_advisor_contact}
                          onChange={(e) => setM_tax_advisor_contact(e.target.value)}
                          placeholder="z. B. StB Herr Mustermann"
                          style={inputStyle}
                        />
                      </div>
                      <div>
                        <label style={labelStyle}>Telefon Kanzlei</label>
                        <input
                          type="text"
                          value={m_tax_advisor_phone}
                          onChange={(e) => setM_tax_advisor_phone(e.target.value)}
                          placeholder="z. B. 0351 / 123456"
                          style={inputStyle}
                        />
                      </div>
                      <div>
                        <label style={labelStyle}>E-Mail Kanzlei</label>
                        <input
                          type="email"
                          value={m_tax_advisor_email}
                          onChange={(e) => setM_tax_advisor_email(e.target.value)}
                          placeholder="kanzlei@steuerberater.de"
                          style={inputStyle}
                        />
                      </div>
                      <div style={{ gridColumn: '1 / -1' }}>
                        <label style={labelStyle}>Anschrift der Steuerkanzlei (optional)</label>
                        <input
                          type="text"
                          value={m_tax_advisor_address}
                          onChange={(e) => setM_tax_advisor_address(e.target.value)}
                          placeholder="Straße Hausnr., PLZ Ort"
                          style={inputStyle}
                        />
                      </div>
                    </div>

                    <div
                      style={{
                        padding: '12px 14px',
                        borderRadius: '8px',
                        background: m_tax_advisor_prepares_annual ? softBlueBg : orangeSoftBg,
                        border: `1px solid ${m_tax_advisor_prepares_annual ? accentBlue : orangeBorder}`,
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '10px'
                      }}
                    >
                      <label style={{ display: 'flex', alignItems: 'center', gap: '10px', fontSize: '13.5px', fontWeight: 700, color: theme.textMain, cursor: 'pointer' }}>
                        <input
                          type="checkbox"
                          checked={m_tax_advisor_prepares_annual}
                          onChange={(e) => setM_tax_advisor_prepares_annual(e.target.checked)}
                          style={checkboxStyle}
                        />
                        <span>Macht dieser Steuerberater auch Ihre Jahresabschlüsse &amp; betrieblichen Steuererklärungen?</span>
                      </label>

                      <div style={{ fontSize: '12px', color: m_tax_advisor_prepares_annual ? accentBlue : orangeAccent, fontWeight: 700 }}>
                        {m_tax_advisor_prepares_annual
                          ? 'Gesetzliche Beratungsfrist aktiv (§ 149 Abs. 3 AO): Jahresabschluss & Steuererklärungen sind erst bis Ende Februar des übernächsten Jahres fällig (Wiedervorlage erscheint maximal 3 Monate vor Abgabe).'
                          : 'Ohne Jahresabschluss-Mandat beim Steuerberater gilt die verkürzte Eigenfrist: Steuererklärungen bis 31.07. des Folgejahres (§ 149 Abs. 2 AO) und Register-Einreichung bis 31.12. des Folgejahres (§ 325 HGB).'}
                      </div>

                      {m_tax_advisor_name.trim() !== '' && (
                        <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px', color: theme.textMuted, cursor: 'pointer', paddingTop: '6px', borderTop: `1px dashed ${theme.border}` }}>
                          <input
                            type="checkbox"
                            checked={m_sync_tax_advisor_crm}
                            onChange={(e) => setM_sync_tax_advisor_crm(e.target.checked)}
                            style={checkboxStyle}
                          />
                          <span>Steuerberater-Kanzlei beim Speichern gleichzeitig mit Kontaktdaten im Reiter KONTAKTE anlegen</span>
                        </label>
                      )}
                    </div>
                  </>
                ) : (
                  <div style={{ fontSize: '12px', color: theme.textMuted, padding: '10px 12px', borderRadius: '8px', background: theme.cardBg, border: `1px solid ${theme.border}` }}>
                    <strong style={{ color: theme.textMain }}>Eigenerstellung ohne Steuerberater:</strong> Gesetzliche Abgabefrist für betriebliche Steuererklärungen ist der <strong>31.07. des Folgejahres</strong> (§ 149 Abs. 2 AO), Hinterlegung/Offenlegung des Jahresabschlusses im Unternehmensregister bis <strong>31.12. des Folgejahres</strong> (§ 325 Abs. 1a HGB). Erinnerungen erscheinen maximal 3 Monate vor Fristablauf.
                  </div>
                )}
              </div>
            )}

            <div>
              <label style={labelStyle}>Steuernummer (Finanzamt)</label>
              <input value={m_steuernummer} onChange={(e) => setM_steuernummer(e.target.value)} style={inputStyle} />
            </div>

            <div>
              <label style={labelStyle}>Umsatzsteuer-IdNr. (§ 27a UStG)</label>
              <input value={m_ust_id} onChange={(e) => setM_ust_id(e.target.value)} placeholder="z. B. DE123456789" style={inputStyle} />
            </div>

            <div>
              <label style={labelStyle}>Wirtschafts-IdNr. (§ 139c AO)</label>
              <input value={m_wirtschafts_id} onChange={(e) => setM_wirtschafts_id(e.target.value)} placeholder="z. B. DE123456789-00001" style={inputStyle} />
            </div>

            <div>
              <label style={labelStyle}>USt-Voranmeldungs-Intervall</label>
              <select value={m_ust_intervall} onChange={(e) => setM_ust_intervall(e.target.value)} style={inputStyle}>
                <option value="Monatlich">Monatlich</option>
                <option value="Vierteljährlich">Vierteljährlich</option>
                <option value="Jährlich">Jährlich (Keine Voranmeldung)</option>
              </select>
            </div>

            <div>
              <label style={labelStyle}>Dauerfristverlängerung (DFV)</label>
              <select value={m_dauerfrist ? 'true' : 'false'} onChange={(e) => setM_dauerfrist(e.target.value === 'true')} style={inputStyle}>
                <option value="false">Nein</option>
                <option value="true">Ja (+1 Monat Frist)</option>
              </select>
            </div>

            <div>
              <label style={labelStyle}>Handels-/Gesellschaftsregister</label>
              <input value={m_handelsregister} onChange={(e) => setM_handelsregister(e.target.value)} placeholder="z. B. AG Dresden HRB 43220" style={inputStyle} />
            </div>

            <div>
              <label style={labelStyle}>Transparenzregister-Nummer</label>
              <input value={m_transparenzregister_nr} onChange={(e) => setM_transparenzregister_nr(e.target.value)} style={inputStyle} />
            </div>

            <div>
              <label style={labelStyle}>Betriebsnummer (Agentur für Arbeit)</label>
              <input value={m_betriebsnummer} onChange={(e) => setM_betriebsnummer(e.target.value)} style={inputStyle} />
            </div>

            <div>
              <label style={labelStyle}>BG-Mitgliedsnummer (VBG / BG BAU etc.)</label>
              <input value={m_vbg_nummer} onChange={(e) => setM_vbg_nummer(e.target.value)} style={inputStyle} />
            </div>

            <div>
              <label style={labelStyle}>IHK- / Handwerkskammer-Nr.</label>
              <input value={m_ihk_hwk_nr} onChange={(e) => setM_ihk_hwk_nr(e.target.value)} style={inputStyle} />
            </div>

            <div>
              <label style={labelStyle}>LUCID-Verpackungsregister-Nr.</label>
              <input value={m_lucid_nr} onChange={(e) => setM_lucid_nr(e.target.value)} placeholder="z. B. DE1234567890123" style={inputStyle} />
            </div>

            {/* WZ-2008 BRANCHENKENNZAHL-AUSWAHL & SUCHHILFE */}
            <div style={{ gridColumn: '1 / -1', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 240px), 1fr))', gap: '15px' }}>
              <div>
                <label style={labelStyle}>Branchenkennzahl (WZ 2008) per Stichwort ermitteln</label>
                <input
                  type="text"
                  value={m_wz_search}
                  onChange={(e) => {
                    const val = e.target.value;
                    setM_wz_search(val);
                    const matches = findMatchingBranches(val);
                    if (matches.length > 0) {
                      setM_wz_code(matches[0].code);
                      if (matches[0].isSchwarzArbG) setM_is_hazardous_branch(true);
                    }
                  }}
                  placeholder="Stichwort tippen (z. B. Handwerk, Elektro, IT, Bau, Gastro)..."
                  style={inputStyle}
                />
              </div>
              <div>
                <label style={labelStyle}>Amtliche Branchenkennzahl (für Fördermittel &amp; BG-Pflichten)</label>
                <select
                  value={m_wz_code}
                  onChange={(e) => {
                    const code = e.target.value;
                    setM_wz_code(code);
                    const found = WZ_BRANCHEN_KATALOG.find((b) => b.code === code);
                    if (found && found.isSchwarzArbG) {
                      setM_is_hazardous_branch(true);
                    }
                  }}
                  style={inputStyle}
                >
                  {filteredBranches.map((b) => (
                    <option key={b.code} value={b.code}>
                      {b.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {/* 3. BANKVERBINDUNGEN (HAUPTKONTO + WEITERE KONTEN) */}
          <div
            data-help="tresor_banken_3"
            style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))', gap: '20px' }}
          >
            <div style={{ gridColumn: '1 / -1', marginTop: '4px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px', borderBottom: `1px solid ${theme.border}`, paddingBottom: '8px' }}>
              <h4 style={{ margin: 0, color: theme.textMain, fontSize: '16px', fontWeight: 700 }}>
                3. Bankverbindungen (Geschäftskonten)
              </h4>
              <button type="button" onClick={handleAddBankAccount} style={outlineAccentBtnStyle}>
                + Weitere Bankverbindung hinzufügen
              </button>
            </div>

            <div>
              <label style={labelStyle}>Hauptbank (Name des Kreditinstituts)</label>
              <input value={m_bank_name} onChange={(e) => setM_bank_name(e.target.value)} placeholder="z. B. Commerzbank / Sparkasse" style={inputStyle} />
            </div>

            <div>
              <label style={labelStyle}>Hauptkonto IBAN</label>
              <input value={m_iban} onChange={(e) => setM_iban(e.target.value)} placeholder="DE..." style={inputStyle} />
            </div>

            {m_additional_banks.length > 0 && (
              <div style={{ gridColumn: '1 / -1', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                {m_additional_banks.map((bankRow, idx) => (
                  <div
                    key={idx}
                    className="tresor-add-bank-grid"
                    style={{
                      padding: '12px',
                      borderRadius: '8px',
                      background: theme.inputBg,
                      border: `1px solid ${theme.border}`
                    }}
                  >
                    <div>
                      <label style={labelStyle}>Bank {idx + 2} (Kreditinstitut)</label>
                      <input
                        value={bankRow.bank_name || ''}
                        onChange={(e) => handleUpdateBankAccount(idx, 'bank_name', e.target.value)}
                        placeholder="Name der Bank"
                        style={inputStyle}
                      />
                    </div>
                    <div>
                      <label style={labelStyle}>IBAN {idx + 2}</label>
                      <input
                        value={bankRow.iban || ''}
                        onChange={(e) => handleUpdateBankAccount(idx, 'iban', e.target.value)}
                        placeholder="DE..."
                        style={inputStyle}
                      />
                    </div>
                    <div>
                      <label style={labelStyle}>Bezeichnung / Zweck</label>
                      <input
                        value={bankRow.note || ''}
                        onChange={(e) => handleUpdateBankAccount(idx, 'note', e.target.value)}
                        placeholder="z. B. Tagesgeld / Steuerkonto"
                        style={inputStyle}
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRemoveBankAccount(idx)}
                      style={{ ...outlineDangerBtnStyle, height: '42px' }}
                      title="Bankverbindung entfernen"
                    >
                      <Icon name="trash" size={14} /> Entfernen
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* 4. MITARBEITER-STRUKTUR & COMPLIANCE-PARAMETER */}
          <div
            data-help="tresor_mitarbeiter_4"
            style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))', gap: '20px' }}
          >
            <div style={{ gridColumn: '1 / -1', marginTop: '4px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px', borderBottom: `1px solid ${theme.border}`, paddingBottom: '8px' }}>
              <h4 style={{ margin: 0, color: theme.textMain, fontSize: '16px', fontWeight: 700 }}>
                4. Mitarbeiter-Struktur &amp; Compliance-Einstellungen
              </h4>
              <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px', color: theme.textMain, cursor: 'pointer', fontWeight: 700 }}>
                <input
                  type="checkbox"
                  checked={m_compliance_disabled}
                  onChange={(e) => setM_compliance_disabled(e.target.checked)}
                  style={checkboxStyle}
                />
                <span>Compliance-Überwachung für diesen Eintrag deaktivieren (z. B. für Privat)</span>
              </label>
            </div>

            {!m_compliance_disabled && m_rechtsform !== 'Privat' && (
              <>
                <div>
                  <label style={labelStyle}>Teilzeit bis 20 Std./Woche (Zählfaktor 0,5)</label>
                  <input
                    type="number"
                    min="0"
                    value={m_headcount_parttime_20}
                    onChange={(e) => {
                      const v = Math.max(0, parseInt(e.target.value || '0', 10));
                      setM_headcount_parttime_20(v);
                      const newSum = v + Number(m_headcount_parttime_30 || 0) + Number(m_headcount_fulltime || 0);
                      if (newSum > Number(m_headcount_total || 0)) setM_headcount_total(newSum);
                    }}
                    style={inputStyle}
                  />
                </div>

                <div>
                  <label style={labelStyle}>Teilzeit bis 30 Std./Woche (Zählfaktor 0,75)</label>
                  <input
                    type="number"
                    min="0"
                    value={m_headcount_parttime_30}
                    onChange={(e) => {
                      const v = Math.max(0, parseInt(e.target.value || '0', 10));
                      setM_headcount_parttime_30(v);
                      const newSum = Number(m_headcount_parttime_20 || 0) + v + Number(m_headcount_fulltime || 0);
                      if (newSum > Number(m_headcount_total || 0)) setM_headcount_total(newSum);
                    }}
                    style={inputStyle}
                  />
                </div>

                <div>
                  <label style={labelStyle}>Vollzeit über 30 Std./Woche (Zählfaktor 1,0)</label>
                  <input
                    type="number"
                    min="0"
                    value={m_headcount_fulltime}
                    onChange={(e) => {
                      const v = Math.max(0, parseInt(e.target.value || '0', 10));
                      setM_headcount_fulltime(v);
                      const newSum = Number(m_headcount_parttime_20 || 0) + Number(m_headcount_parttime_30 || 0) + v;
                      if (newSum > Number(m_headcount_total || 0)) setM_headcount_total(newSum);
                    }}
                    style={inputStyle}
                  />
                </div>

                <div>
                  <label style={labelStyle}>Gesamtkopfzahl Beschäftigte (inkl. Minijobs)</label>
                  <input
                    type="number"
                    min="0"
                    value={m_headcount_total}
                    onChange={(e) => setM_headcount_total(Math.max(0, parseInt(e.target.value || '0', 10)))}
                    style={inputStyle}
                  />
                </div>

                <div style={{ gridColumn: '1 / -1' }}>
                  <label style={labelStyle}>
                    Vollzeit-Richtwert nach Kündigungsschutzgesetz (§ 23 Abs. 1 Satz 4 KSchG – Grenze für Kleinbetriebe: max. 10,00)
                  </label>
                  <div
                    style={{
                      padding: '12px 14px',
                      borderRadius: '8px',
                      fontWeight: 700,
                      fontSize: '13px',
                      backgroundColor: isFormKSchGTriggered ? orangeSoftBg : softBlueBg,
                      border: `1px solid ${isFormKSchGTriggered ? orangeBorder : accentBlue}`,
                      color: isFormKSchGTriggered ? orangeAccent : accentBlue,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      flexWrap: 'wrap',
                      gap: '10px'
                    }}
                  >
                    <span>Berechneter Vollzeit-Richtwert: {currentFormKSchGRichtwert.toFixed(2)} von max. 10,00</span>
                    <span>
                      {isFormKSchGTriggered
                        ? 'Achtung: Über 10,00 – Allgemeiner Kündigungsschutz (§ 1 KSchG) ist aktiv'
                        : 'Bis 10,00 – Kleinbetriebs-Regelung (kein allgemeiner Kündigungsschutz nach § 23 KSchG)'}
                    </span>
                  </div>
                </div>

                <div
                  style={{
                    gridColumn: '1 / -1',
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 240px), 1fr))',
                    gap: '12px',
                    padding: '14px',
                    borderRadius: '8px',
                    background: theme.inputBg,
                    border: `1px solid ${theme.border}`
                  }}
                >
                  <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12.5px', color: theme.textMain, cursor: 'pointer' }}>
                    <input type="checkbox" checked={m_befreit_181_bgb} onChange={(e) => setM_befreit_181_bgb(e.target.checked)} style={checkboxStyle} />
                    <span>Befreiung vom Selbstkontrahierungsverbot (§ 181 BGB) liegt vor</span>
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12.5px', color: theme.textMain, cursor: 'pointer' }}>
                    <input type="checkbox" checked={m_uses_external_creatives} onChange={(e) => setM_uses_external_creatives(e.target.checked)} style={checkboxStyle} />
                    <span>Beauftragt externe Kreative / Agenturen (KSK-Meldung 31.03.)</span>
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12.5px', color: theme.textMain, cursor: 'pointer' }}>
                    <input type="checkbox" checked={m_ships_physical_goods} onChange={(e) => setM_ships_physical_goods(e.target.checked)} style={checkboxStyle} />
                    <span>Versendet physische Waren / Pakete (LUCID-Verpackungsregister)</span>
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12.5px', color: theme.textMain, cursor: 'pointer' }}>
                    <input type="checkbox" checked={m_is_hazardous_branch} onChange={(e) => setM_is_hazardous_branch(e.target.checked)} style={checkboxStyle} />
                    <span>Branche nach § 2a SchwarzArbG (Bau, Handwerk, Gastro, Logistik)</span>
                  </label>
                </div>
              </>
            )}
          </div>

          {/* 5. PFLICHTDOKUMENTE & ALLGEMEINER STAMMDOKUMENTEN-UPLOAD */}
          <div
            data-help="tresor_dokumente_5"
            style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}
          >
            {!m_compliance_disabled && m_rechtsform !== 'Privat' && (
              <div style={{ padding: '16px', borderRadius: '8px', border: `1px solid ${theme.border}`, background: theme.inputBg }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px', marginBottom: '12px' }}>
                  <div>
                    <div style={{ fontSize: '14px', fontWeight: 700, color: theme.textMain }}>
                      Fehlende Pflichtdokumente für „{m_rechtsform}“ ({currentFormVaultEval.missingList.length} offen)
                    </div>
                    <div style={{ fontSize: '12px', color: theme.textMuted, marginTop: '2px' }}>
                      Klicke auf einen Button, um die gesetzliche Anforderung einzusehen und das Dokument direkt hochzuladen.
                    </div>
                  </div>
                  <span
                    style={{
                      padding: '5px 12px',
                      borderRadius: '6px',
                      fontSize: '12px',
                      fontWeight: 700,
                      backgroundColor: currentFormVaultEval.allComplete ? softBlueBg : orangeSoftBg,
                      color: currentFormVaultEval.allComplete ? accentBlue : orangeAccent,
                      border: `1px solid ${currentFormVaultEval.allComplete ? accentBlue : orangeBorder}`
                    }}
                  >
                    {currentFormVaultEval.presentCount} von {currentFormVaultEval.totalRequired} hinterlegt
                  </span>
                </div>

                {currentFormVaultEval.missingList.length === 0 ? (
                  <div style={{ fontSize: '13px', color: accentBlue, fontWeight: 700 }}>
                    Alle vorgesehenen Pflichtdokumente für diese Rechtsform sind vollständig im Tresor hinterlegt.
                  </div>
                ) : (
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 220px), 1fr))', gap: '10px' }}>
                    {currentFormVaultEval.missingList.map((missingDoc) => {
                      const isSelected = selectedMissingDocId === missingDoc.id;
                      const lines = (missingDoc.shortBtnTitle || missingDoc.title).split('\n');
                      return (
                        <button
                          key={missingDoc.id}
                          type="button"
                          onClick={() => setSelectedMissingDocId(isSelected ? null : missingDoc.id)}
                          style={{
                            ...outlineOrangeBtnStyle,
                            width: '100%',
                            minHeight: '54px',
                            padding: '8px 12px',
                            flexDirection: 'column',
                            justifyContent: 'center',
                            alignItems: 'center',
                            lineHeight: '1.35',
                            borderWidth: isSelected ? '2px' : '1px'
                          }}
                        >
                          <span style={{ display: 'block', fontWeight: 700, fontSize: '12px' }}>{lines[0]}</span>
                          <span style={{ display: 'block', fontSize: '11px', opacity: 0.85 }}>{lines[1] || `#${missingDoc.labelHash}`}</span>
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* AUFKLAPP-DETAILFENSTER FÜR DEN GEKLICKTEN BUTTON */}
                {selectedMissingDocObj && (
                  <div
                    style={{
                      marginTop: '14px',
                      padding: '14px 16px',
                      borderRadius: '8px',
                      border: `1px solid ${orangeBorder}`,
                      background: theme.cardBg,
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      flexWrap: 'wrap',
                      gap: '14px'
                    }}
                  >
                    <div style={{ flex: '1 1 min(100%, 320px)' }}>
                      <div style={{ fontSize: '14px', fontWeight: 700, color: theme.textMain }}>
                        {selectedMissingDocObj.title}
                      </div>
                      <div style={{ fontSize: '12px', color: theme.textMuted, marginTop: '4px' }}>
                        Gesetzliche Grundlage: {selectedMissingDocObj.legalBasis} | Tresor-Kennzeichnung: #{selectedMissingDocObj.labelHash}
                      </div>
                      <div style={{ fontSize: '12px', color: theme.textMain, marginTop: '6px', lineHeight: '1.45' }}>
                        Hinweis: {selectedMissingDocObj.riskWarning}
                      </div>
                    </div>

                    <div>
                      {editMandantId ? (
                        <label style={{ ...outlineAccentBtnStyle, cursor: uploadingMandantId === editMandantId ? 'wait' : 'pointer' }}>
                          <Icon name="paperclip" size={14} />
                          <span>
                            {uploadingMandantId === editMandantId
                              ? 'Lädt hoch...'
                              : `Datei für [${selectedMissingDocObj.labelHash}] hochladen`}
                          </span>
                          <input
                            type="file"
                            style={{ display: 'none' }}
                            disabled={uploadingMandantId === editMandantId}
                            onChange={(e) => {
                              const currentRow = mandanten.find((x) => x.id === editMandantId);
                              handleTargetedLabelUpload(
                                editMandantId,
                                currentRow?.dokument_url || '',
                                selectedMissingDocObj.labelHash,
                                e
                              );
                            }}
                          />
                        </label>
                      ) : (
                        <span style={{ fontSize: '12px', color: theme.textMuted }}>
                          Bitte Mandant zuerst speichern oder Datei unten im Upload-Feld auswählen.
                        </span>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            <div>
              <label style={{ ...labelStyle, display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Icon name="paperclip" size={16} /> Weitere Stammdokumente hochladen &amp; verwalten
              </label>
              <input
                id="tresor-datei-upload"
                type="file"
                multiple
                onChange={handleNeuerDateiUploadSelect}
                style={{ ...inputStyle, border: `1px dashed ${accentBlue}`, cursor: 'pointer', padding: '10px' }}
              />

              {m_dateien.length > 0 && (
                <div style={{ marginTop: '12px', padding: '12px', background: theme.inputBg, border: `1px solid ${accentBlue}`, borderRadius: '8px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                  <div style={{ fontSize: '12px', fontWeight: 700, color: accentBlue, textTransform: 'uppercase' }}>
                    Neue Datei(en) vor dem Speichern beschriften ({m_dateien.length}):
                  </div>
                  {m_dateien.map((fileObj, idx) => (
                    <div key={idx} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))', gap: '10px', alignItems: 'center' }}>
                      <span style={{ fontSize: '12px', color: theme.textMuted, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={fileObj.name}>
                        Originaldatei: {fileObj.name}
                      </span>
                      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                        <select
                          value=""
                          onChange={(e) => {
                            if (!e.target.value) return;
                            const chosen = e.target.value;
                            setM_dateien_labels((prev) => prev.map((lbl, i) => (i === idx ? chosen : lbl)));
                          }}
                          style={{ ...inputStyle, width: 'auto', flex: '1 1 190px', padding: '8px 10px', fontSize: '12px' }}
                        >
                          <option value="">-- Pflicht-Label wählen --</option>
                          {REQUIRED_VAULT_DOCUMENTS.map((d) => (
                            <option key={d.id} value={d.labelHash}>
                              {d.labelHash}
                            </option>
                          ))}
                        </select>
                        <input
                          type="text"
                          value={m_dateien_labels[idx] || ''}
                          onChange={(e) => {
                            const val = e.target.value;
                            setM_dateien_labels((prev) => prev.map((lbl, i) => (i === idx ? val : lbl)));
                          }}
                          placeholder="Bezeichnung eingeben..."
                          style={{ ...inputStyle, flex: '1 1 200px', padding: '8px 10px', fontSize: '13px', borderColor: accentBlue }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {editMandantId && m_existing_docs.length > 0 && (
                <div style={{ marginTop: '12px', padding: '12px', background: theme.inputBg, border: `1px solid ${theme.border}`, borderRadius: '8px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                  <div style={{ fontSize: '12px', fontWeight: 700, color: theme.textMain, textTransform: 'uppercase' }}>
                    Bereits hinterlegte Stammdokumente ({m_existing_docs.length}):
                  </div>
                  {m_existing_docs.map((docItem, idx) => {
                    const lockedRule = findUnloeschbarRuleForDoc(docItem.label);
                    return (
                      <div key={idx} style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                        <select
                          value=""
                          onChange={(e) => {
                            if (!e.target.value) return;
                            const newLbl = e.target.value;
                            setM_existing_docs((prev) => prev.map((item, i) => (i === idx ? { ...item, label: newLbl } : item)));
                          }}
                          style={{ ...inputStyle, width: 'auto', flex: '1 1 190px', padding: '8px 10px', fontSize: '12px' }}
                        >
                          <option value="">-- Pflicht-Label setzen --</option>
                          {REQUIRED_VAULT_DOCUMENTS.map((d) => (
                            <option key={d.id} value={d.labelHash}>
                              {d.labelHash}
                            </option>
                          ))}
                        </select>
                        <input
                          type="text"
                          value={docItem.label}
                          onChange={(e) => {
                            const newLbl = e.target.value;
                            setM_existing_docs((prev) => prev.map((item, i) => (i === idx ? { ...item, label: newLbl } : item)));
                          }}
                          placeholder="Bezeichnung..."
                          style={{ ...inputStyle, flex: '1 1 220px', padding: '8px 10px', fontSize: '13px' }}
                        />
                        {lockedRule && (
                          <span
                            style={{
                              fontSize: '11px',
                              padding: '6px 10px',
                              borderRadius: '6px',
                              border: `1px solid ${theme.border}`,
                              color: theme.textMuted,
                              fontWeight: 700
                            }}
                            title={lockedRule.riskWarning}
                          >
                            Löschgeschützt
                          </span>
                        )}
                        <a
                          href={docItem.cleanUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          style={{ ...outlineAccentBtnStyle, textDecoration: 'none', padding: '8px 12px' }}
                          title={extractFilename(docItem.cleanUrl)}
                        >
                          <Icon name="file" size={14} /> Dokument öffnen
                        </a>
                        <button
                          type="button"
                          onClick={() => {
                            const currentMandant = mandanten.find((x) => x.id === editMandantId);
                            loescheDateiAusMandant(editMandantId, currentMandant?.dokument_url || '', docItem.cleanUrl);
                          }}
                          style={{ ...outlineDangerBtnStyle, padding: '8px 10px' }}
                          title={lockedRule ? 'Geschütztes Pflichtdokument (erfordert LOESCHEN-Bestätigung)' : 'Dokument löschen'}
                        >
                          <Icon name="trash" size={13} />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', gap: '10px', marginTop: '24px', flexWrap: 'wrap' }}>
          <button
            type="submit"
            disabled={laedt}
            style={{
              padding: '12px 18px',
              background: primaryBlue,
              color: '#FFFFFF',
              border: `1px solid ${primaryBlue}`,
              borderRadius: '8px',
              cursor: laedt ? 'wait' : 'pointer',
              fontWeight: 800,
              fontSize: '14px',
              flex: '1 1 auto',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '8px'
            }}
          >
            {laedt ? 'Speichere...' : editMandantId ? <><Icon name="check" size={16} /> Änderungen speichern</> : '+ Mandant im Tresor ablegen'}
          </button>
          <button
            type="button"
            onClick={() => resetMandantForm(true)}
            style={{
              padding: '12px 18px',
              background: theme.cardBg,
              color: theme.textMain,
              border: `1px solid ${theme.border}`,
              borderRadius: '8px',
              cursor: 'pointer',
              fontWeight: 700,
              fontSize: '14px',
              flex: '1 1 auto'
            }}
          >
            {editMandantId ? 'Abbrechen & schließen' : 'Eingabemaske schließen'}
          </button>
        </div>
      </form>
      )}

      {/* --- KLICKBARE KOPFLEISTE: GESPEICHERTE FIRMEN & EINTRÄGE --- */}
      <div
        onClick={() => setIsListOpen(!isListOpen)}
        style={{
          background: theme.cardBg,
          border: `1px solid ${isListOpen ? accentBlue : theme.border}`,
          borderRadius: '12px',
          padding: '14px 20px',
          marginBottom: isListOpen ? '14px' : '0',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '10px',
          cursor: 'pointer',
          userSelect: 'none',
          transition: 'border-color 0.15s ease'
        }}
      >
        <h3 style={{ margin: 0, color: theme.textMain, textAlign: 'left', display: 'flex', alignItems: 'center', gap: '10px', fontSize: '16.5px', fontWeight: 800 }}>
          <Icon name="archive" size={20} style={{ color: accentBlue }} />
          <span>Gespeicherte Firmen &amp; Einträge ({gefilterteMandanten.length})</span>
        </h3>

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setIsListOpen(!isListOpen);
          }}
          style={{
            background: isListOpen ? primaryBlue : theme.cardBg,
            color: isListOpen ? '#FFFFFF' : accentBlue,
            border: `1px solid ${isListOpen ? primaryBlue : accentBlue}`,
            borderRadius: '8px',
            padding: '7px 13px',
            fontSize: '12.5px',
            fontWeight: 700,
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            transition: 'all 0.15s ease'
          }}
        >
          <span>{isListOpen ? 'Zuklappen' : 'Anzeigen'}</span>
          <Icon name={isListOpen ? 'down' : 'right'} size={15} />
        </button>
      </div>

      {isListOpen && (
      <div
        data-help="tresor_liste_overview"
        style={{ borderRadius: '12px', border: `1px solid ${theme.border}`, overflow: 'hidden', background: theme.cardBg, width: '100%', boxSizing: 'border-box' }}
      >
        <div style={{ width: '100%' }}>
          <div className="tresor-desktop-header" style={{ background: theme.inputBg, borderBottom: `1px solid ${theme.border}`, color: theme.textMuted }}>
            <div>Firma / Mandant</div>
            <div>Kontakt</div>
            <div>Steuern, Register &amp; Bank</div>
            <div>Dokumente &amp; Pflicht-Status</div>
            <div style={{ textAlign: 'center' }}>Aktion</div>
          </div>

          {gefilterteMandanten.map((m) => {
            const isExpanded = expandedId === m.id;
            const isActive = editMandantId === m.id;
            const parsedDocs = m.dokument_url
              ? m.dokument_url
                  .split(',')
                  .map((u) => u.trim())
                  .filter(Boolean)
                  .map((u) => parseDocEntry(u))
              : [];
            const numDocs = parsedDocs.length;
            const displayFax = cleanVal(m.fax) || (isOwnerUser ? OWNER_DEFAULT_FAX : '');

            const cp = getSafeComplianceProfile(m);
            const rowRichtwert = calculateKSchGFTE(cp.headcount_parttime_20, cp.headcount_parttime_30, cp.headcount_fulltime);
            const vaultEval = evaluateVaultCompliance(cp.rechtsform, cp.headcount_total, parsedDocs, cp.compliance_disabled);
            const activeRowMissingId = expandedRowMissingDoc[m.id] || null;
            const activeRowMissingObj = vaultEval.missingList.find((d) => d.id === activeRowMissingId) || null;

            return (
              <div
                key={m.id}
                style={{
                  padding: '15px 20px',
                  cursor: 'pointer',
                  borderBottom: `1px solid ${theme.border}`,
                  borderLeft: (isExpanded || isActive) ? `4px solid ${accentBlue}` : '4px solid transparent',
                  background: (isExpanded || isActive) ? softBlueBg : theme.cardBg,
                  transition: 'background-color 0.15s ease, border-color 0.15s ease',
                  margin: 0,
                  textAlign: 'left',
                  width: '100%',
                  boxSizing: 'border-box'
                }}
                onClick={() => {
                  ladeInFormularMandant(m);
                  setExpandedId(isExpanded ? null : m.id);
                }}
              >
                <div className="tresor-main-row">
                  {/* SPALTE 1 DESKTOP */}
                  <div className="tresor-desktop-only" style={{ overflow: 'hidden' }}>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '7px', flexWrap: 'wrap' }}>
                        {cp.logo_url && (
                          <img
                            src={cp.logo_url}
                            alt=""
                            style={{
                              height: '20px',
                              maxWidth: '52px',
                              objectFit: 'contain',
                              borderRadius: '3px',
                              flexShrink: 0
                            }}
                          />
                        )}
                        <strong style={{ color: accentBlue, fontSize: '14px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          {m.firmenname}
                        </strong>
                        <span
                          style={{
                            fontSize: '10.5px',
                            padding: '2px 6px',
                            borderRadius: '5px',
                            background: theme.inputBg,
                            border: `1px solid ${theme.border}`,
                            color: theme.textMain,
                            fontWeight: 700
                          }}
                        >
                          {cp.rechtsform}
                          {!cp.compliance_disabled && cp.rechtsform !== 'Privat' ? ` • ${cp.headcount_total} MA` : ''}
                        </span>
                        {cp.logo_url && (
                          <span
                            style={{
                              fontSize: '10.5px',
                              padding: '2px 6px',
                              borderRadius: '5px',
                              background: softBlueBg,
                              border: `1px solid ${accentBlue}`,
                              color: accentBlue,
                              fontWeight: 700
                            }}
                          >
                            Logo aktiv
                          </span>
                        )}
                        {(cleanVal(m.signatur_url) || isOwnerUser) && (
                          <span
                            style={{
                              fontSize: '10.5px',
                              padding: '2px 6px',
                              borderRadius: '5px',
                              background: softBlueBg,
                              border: `1px solid ${accentBlue}`,
                              color: accentBlue,
                              fontWeight: 700,
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '3px'
                            }}
                          >
                            <Icon name="check" size={10} />
                            <span>{cleanVal(m.signatur_url) ? 'Signatur' : 'Standard-Signatur'}</span>
                          </span>
                        )}
                      </div>
                      <span style={{ fontSize: '11.5px', color: theme.textMuted, display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <Icon name="user" size={11} /> {cleanVal(m.ansprechpartner) || '-'}
                      </span>
                    </div>
                  </div>

                  {/* SPALTE 1 MOBIL */}
                  <div className="tresor-mobile-only tresor-mobile-top">
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '7px', flexWrap: 'wrap' }}>
                        {cp.logo_url && (
                          <img
                            src={cp.logo_url}
                            alt=""
                            style={{ height: '18px', maxWidth: '48px', objectFit: 'contain', borderRadius: '3px' }}
                          />
                        )}
                        <strong style={{ color: accentBlue, fontSize: '14px' }}>
                          {formatMobileMandantTitle(m.firmenname, cp.rechtsform)}
                        </strong>
                      </div>
                      <span style={{ fontSize: '11.5px', color: theme.textMuted, display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <Icon name="user" size={11} /> {cleanVal(m.ansprechpartner) || '-'}
                      </span>
                    </div>
                    <div style={{ color: (isExpanded || isActive) ? accentBlue : theme.textMuted, paddingLeft: '8px' }}>
                      <Icon name={isExpanded ? 'down' : 'right'} size={20} />
                    </div>
                  </div>

                  {/* SPALTE 2: KONTAKT */}
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', overflow: 'hidden' }}>
                    <span style={{ fontSize: '12px', color: theme.textMain, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <Icon name="phone" size={12} style={{ color: theme.textMuted, flexShrink: 0 }} /> {cleanVal(m.telefon) || '-'}
                    </span>
                    {displayFax && (
                      <span style={{ fontSize: '12px', color: theme.textMain, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', display: 'flex', alignItems: 'center', gap: '6px' }}>
                        FAX: {displayFax}
                      </span>
                    )}
                    <span style={{ fontSize: '12px', color: theme.textMain, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <Icon name="mail" size={12} style={{ color: theme.textMuted, flexShrink: 0 }} /> {cleanVal(m.email) || '-'}
                    </span>
                  </div>

                  {/* SPALTE 3: STEUERN, REGISTER & BANK */}
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '3px', overflow: 'hidden' }}>
                    <span style={{ fontSize: '12px', color: theme.textMain, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      St-Nr: {cleanVal(m.steuernummer) || '-'} | USt-Id: {cleanVal(m.ust_id) || '-'}
                    </span>
                    <span style={{ fontSize: '11.5px', color: theme.textMuted, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      HR: {cleanVal(m.handelsregister) || '-'} | WZ: {cp.wz_code || '-'}
                    </span>
                    <span style={{ fontSize: '11.5px', color: theme.textMain, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      IBAN: {cleanVal(m.iban) || '-'}
                      {cp.additional_banks.length > 0 ? ` (+${cp.additional_banks.length} weitere)` : ''}
                    </span>
                  </div>

                  {/* SPALTE 4: DOKUMENTE & PFLICHT-STATUS */}
                  <div style={{ fontSize: '12px', color: theme.textMuted, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                        <span style={{ color: accentBlue, fontWeight: 700 }}>
                          {numDocs} {numDocs === 1 ? 'Dokument' : 'Dokumente'}
                        </span>
                        {!cp.compliance_disabled && cp.rechtsform !== 'Privat' && (
                          <span
                            style={{
                              fontSize: '10.5px',
                              padding: '1px 6px',
                              borderRadius: '5px',
                              fontWeight: 700,
                              background: vaultEval.allComplete ? softBlueBg : orangeSoftBg,
                              border: `1px solid ${vaultEval.allComplete ? accentBlue : orangeBorder}`,
                              color: vaultEval.allComplete ? accentBlue : orangeAccent
                            }}
                          >
                            {vaultEval.allComplete
                              ? 'Pflichtdokumente komplett'
                              : `${vaultEval.missingList.length} Pflichtdok. offen`}
                          </span>
                        )}
                      </div>
                      {numDocs > 0 && (
                        <span style={{ fontSize: '11.5px', color: theme.textMain, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          {parsedDocs.map((d) => d.label).join(', ')}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* SPALTE 5 DESKTOP */}
                  <div className="tresor-desktop-only" style={{ color: (isExpanded || isActive) ? accentBlue : theme.textMuted, textAlign: 'center' }}>
                    <Icon name={isExpanded ? 'down' : 'right'} size={20} />
                  </div>
                </div>

                {/* AUFGEKLAPPTER BEREICH */}
                {isExpanded && (
                  <div
                    style={{ marginTop: '15px', paddingTop: '15px', borderTop: `1px solid ${theme.border}`, cursor: 'default' }}
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div className="tresor-expanded-grid">
                      {/* SPALTE 1: ADRESSE, BRANCHE & KÜNDIGUNGSSCHUTZ-RICHTWERT */}
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                        <span style={{ fontSize: '12px', color: theme.textMain }}>{cleanVal(m.adresse) || '-'}</span>
                        {displayFax && <span style={{ fontSize: '12px', color: theme.textMain }}>Fax: {displayFax}</span>}
                        <div style={{ marginTop: '4px', fontSize: '11.5px', color: theme.textMain, fontWeight: 700 }}>
                          USt-Turnus: <span style={{ color: accentBlue }}>{m.ust_intervall || 'Vierteljährlich'} {m.dauerfrist ? '(DFV)' : ''}</span>
                        </div>
                        {cp.rechtsform !== 'Privat' && (
                          <div style={{ fontSize: '11.5px', color: theme.textMain }}>
                            <span style={{ color: theme.textMuted }}>Steuerberater:</span>{' '}
                            <strong>
                              {cp.has_tax_advisor
                                ? `${cp.tax_advisor_name || 'Ja'}${cp.tax_advisor_prepares_annual ? ' (inkl. Jahresabschluss)' : ' (ohne JA)'}`
                                : 'Nein (Eigenerstellung)'}
                            </strong>
                          </div>
                        )}
                        {!cp.compliance_disabled && cp.rechtsform !== 'Privat' && (
                          <div style={{ fontSize: '11.5px', color: rowRichtwert > 10 ? orangeAccent : accentBlue, fontWeight: 700 }}>
                            Kündigungsschutz-Richtwert (§ 23 KSchG): {rowRichtwert.toFixed(2)} / 10,00
                          </div>
                        )}
                      </div>

                      {/* SPALTE 2: ALLE NUMMERN & WEITERE BANKVERBINDUNGEN */}
                      <div style={{ fontSize: '11.5px', color: theme.textMain, display: 'flex', flexDirection: 'column', gap: '8px' }}>
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: '6px' }}>
                          <div><span style={{ color: theme.textMuted }}>Steuernr.:</span> {cleanVal(m.steuernummer) || '-'}</div>
                          <div><span style={{ color: theme.textMuted }}>USt-IdNr.:</span> {cleanVal(m.ust_id) || '-'}</div>
                          <div><span style={{ color: theme.textMuted }}>W-IdNr.:</span> {cp.wirtschafts_id || '-'}</div>
                          <div><span style={{ color: theme.textMuted }}>HR-Nr.:</span> {cleanVal(m.handelsregister) || '-'}</div>
                          <div><span style={{ color: theme.textMuted }}>Betriebsnr.:</span> {cleanVal(m.betriebsnummer) || '-'}</div>
                          <div><span style={{ color: theme.textMuted }}>BG-Nr.:</span> {cleanVal(m.vbg_nummer) || '-'}</div>
                          <div><span style={{ color: theme.textMuted }}>Transparenzreg.:</span> {cp.transparenzregister_nr || '-'}</div>
                          <div><span style={{ color: theme.textMuted }}>IHK/HWK:</span> {cp.ihk_hwk_nr || '-'}</div>
                          <div><span style={{ color: theme.textMuted }}>LUCID-Nr.:</span> {cp.lucid_nr || '-'}</div>
                          <div><span style={{ color: theme.textMuted }}>WZ-Branche:</span> {cp.wz_code || '-'}</div>
                        </div>

                        <div style={{ borderTop: `1px solid ${theme.border}`, paddingTop: '6px', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                          <div>
                            <span style={{ color: theme.textMuted }}>Hauptbank:</span> {cleanVal(m.bank_name) || '-'} ({cleanVal(m.iban) || '-'})
                          </div>
                          {cp.additional_banks.map((b, bIdx) => (
                            <div key={bIdx}>
                              <span style={{ color: theme.textMuted }}>Bank {bIdx + 2}{b.note ? ` (${b.note})` : ''}:</span> {b.bank_name || '-'} ({b.iban || '-'})
                            </div>
                          ))}
                        </div>
                      </div>

                      {/* SPALTE 3: BEREITS HINTERLEGTE DOKUMENTE */}
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                        {parsedDocs.map((docObj, idx) => {
                          const lockedRule = findUnloeschbarRuleForDoc(docObj.label);
                          return (
                            <div
                              key={idx}
                              style={{
                                display: 'inline-flex',
                                alignItems: 'stretch',
                                background: theme.cardBg,
                                borderRadius: '6px',
                                overflow: 'hidden',
                                border: `1px solid ${theme.border}`,
                                width: 'fit-content',
                                maxWidth: '100%'
                              }}
                            >
                              <a
                                href={docObj.cleanUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                style={{
                                  textDecoration: 'none',
                                  display: 'flex',
                                  alignItems: 'center',
                                  gap: '6px',
                                  padding: '5px 8px',
                                  fontSize: '11.5px',
                                  fontWeight: 700,
                                  color: theme.textMain,
                                  whiteSpace: 'nowrap',
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis'
                                }}
                                title={`${docObj.label} (${extractFilename(docObj.cleanUrl)})`}
                              >
                                <Icon name="file" size={12} style={{ color: accentBlue }} /> {docObj.label}
                              </a>
                              <button
                                type="button"
                                onClick={() => loescheDateiAusMandant(m.id, m.dokument_url, docObj.cleanUrl)}
                                style={{
                                  background: 'transparent',
                                  border: 'none',
                                  borderLeft: `1px solid ${theme.border}`,
                                  padding: '0 6px',
                                  cursor: 'pointer',
                                  color: theme.textMuted
                                }}
                                title={lockedRule ? 'Geschütztes Pflichtdokument (erfordert LOESCHEN-Bestätigung)' : 'Datei löschen'}
                              >
                                <Icon name="x" size={11} />
                              </button>
                            </div>
                          );
                        })}
                        {uploadingMandantId === m.id ? (
                          <span style={{ fontSize: '11.5px', color: accentBlue }}>Upload läuft...</span>
                        ) : (
                          <label
                            style={{
                              cursor: 'pointer',
                              fontSize: '11.5px',
                              background: theme.cardBg,
                              padding: '5px 10px',
                              borderRadius: '6px',
                              border: `1px dashed ${accentBlue}`,
                              display: 'inline-block',
                              color: accentBlue,
                              fontWeight: 700,
                              width: 'fit-content'
                            }}
                          >
                            + Datei anhängen
                            <input type="file" style={{ display: 'none' }} onChange={(e) => handleNachtragUploadMandant(m.id, m.dokument_url, e)} />
                          </label>
                        )}
                      </div>

                      {/* SPALTE 4: LÖSCHEN-BUTTON */}
                      <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                        <button
                          type="button"
                          className="tresor-delete-btn"
                          onClick={() => loescheMandant(m.id)}
                          style={outlineDangerBtnStyle}
                          title="Mandant löschen"
                        >
                          <Icon name="trash" size={14} /> Mandant aus Tresor löschen
                        </button>
                      </div>
                    </div>

                    {/* FEHLENDE PFLICHTDOKUMENTE UNTEN IM AUFGEKLAPPTEN BEREICH */}
                    {!cp.compliance_disabled && cp.rechtsform !== 'Privat' && !vaultEval.allComplete && (
                      <div style={{ marginTop: '14px', paddingTop: '12px', borderTop: `1px solid ${theme.border}` }}>
                        <div style={{ fontSize: '12px', fontWeight: 700, color: theme.textMain, marginBottom: '10px' }}>
                          Fehlende Pflichtdokumente ({vaultEval.missingList.length}) – Klick auf Button öffnet Details &amp; Direkt-Upload:
                        </div>
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 210px), 1fr))', gap: '8px' }}>
                          {vaultEval.missingList.map((missingDoc) => {
                            const isSelected = activeRowMissingId === missingDoc.id;
                            const lines = (missingDoc.shortBtnTitle || missingDoc.title).split('\n');
                            return (
                              <button
                                key={missingDoc.id}
                                type="button"
                                onClick={() =>
                                  setExpandedRowMissingDoc((prev) => ({
                                    ...prev,
                                    [m.id]: isSelected ? null : missingDoc.id
                                  }))
                                }
                                style={{
                                  ...outlineOrangeBtnStyle,
                                  width: '100%',
                                  minHeight: '50px',
                                  padding: '7px 10px',
                                  flexDirection: 'column',
                                  justifyContent: 'center',
                                  alignItems: 'center',
                                  lineHeight: '1.3',
                                  borderWidth: isSelected ? '2px' : '1px'
                                }}
                              >
                                <span style={{ display: 'block', fontWeight: 700, fontSize: '11.5px' }}>{lines[0]}</span>
                                <span style={{ display: 'block', fontSize: '10.5px', opacity: 0.85 }}>{lines[1] || `#${missingDoc.labelHash}`}</span>
                              </button>
                            );
                          })}
                        </div>

                        {activeRowMissingObj && (
                          <div
                            style={{
                              marginTop: '10px',
                              padding: '12px 14px',
                              borderRadius: '8px',
                              border: `1px solid ${orangeBorder}`,
                              background: theme.cardBg,
                              display: 'flex',
                              justifyContent: 'space-between',
                              alignItems: 'center',
                              flexWrap: 'wrap',
                              gap: '12px'
                            }}
                          >
                            <div style={{ flex: '1 1 min(100%, 300px)' }}>
                              <div style={{ fontSize: '13px', fontWeight: 700, color: theme.textMain }}>
                                {activeRowMissingObj.title} ({activeRowMissingObj.legalBasis})
                              </div>
                              <div style={{ fontSize: '11.5px', color: theme.textMuted, marginTop: '4px' }}>
                                {activeRowMissingObj.riskWarning}
                              </div>
                            </div>
                            <label style={{ ...outlineAccentBtnStyle, cursor: uploadingMandantId === m.id ? 'wait' : 'pointer' }}>
                              <Icon name="paperclip" size={14} />
                              <span>
                                {uploadingMandantId === m.id
                                  ? 'Lädt hoch...'
                                  : `Jetzt hochladen [${activeRowMissingObj.labelHash}]`}
                              </span>
                              <input
                                type="file"
                                style={{ display: 'none' }}
                                disabled={uploadingMandantId === m.id}
                                onChange={(e) => handleTargetedLabelUpload(m.id, m.dokument_url, activeRowMissingObj.labelHash, e)}
                              />
                            </label>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
      )}
    </div>
  );
}

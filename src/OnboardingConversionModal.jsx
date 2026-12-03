// src/OnboardingConversionModal.jsx
// DEMO-CONVERSION-BANNER (AB 5 AKTEN), 10-AKTEN-WEICHE, 1-KLICK-PRIORITÄTS-RÜCKRUF &
// KOMBI-ONBOARDING-FORMULAR (PAKET 1: MANAGED SAAS vs. PAKET 2: ENTERPRISE / BYOK)
// Speichert zentral in public.customer_onboarding (für das Management-Cockpit),
// erzeugt sofort ein Prioritäts-Ticket im Support-Center und versendet E-Mail-Alarm via sonar-send-email.

import React, { useState, useEffect, useCallback } from 'react';
import { supabase } from './supabaseClient';
import Icon from './Icon';
import { getActiveLegalOperator } from './config/sonarLegalConfig';
import { isFullAccessSession } from './config/authRoles';

const DEMO_BANNER_THRESHOLD = 5;
const DEMO_HARD_LIMIT = 10;

export default function OnboardingConversionModal({
  session,
  theme,
  isDarkMode,
  akten = [],
  mandanten = [],
  showToast
}) {
  const hasFullAccess = isFullAccessSession(session);
  const userId = session?.user?.id || null;
  const userEmail = (session?.user?.email || '').trim().toLowerCase();
  const legalOp = getActiveLegalOperator();

  // --- CONVERSION- & ONBOARDING-SERVERSTATUS ---
  const [loadedOnce, setLoadedOnce] = useState(false);
  const [serverDemoCount, setServerDemoCount] = useState(0);
  const [onboardingRow, setOnboardingRow] = useState(null);

  // --- UI-STEUERUNG (MODAL & AKTIVER TAB: 'callback' | 'onboarding') ---
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [activeMode, setActiveMode] = useState('callback');
  const [submitting, setSubmitting] = useState(false);
  const [desktopHelpSplit, setDesktopHelpSplit] = useState(false);

  // --- TAB 1: 1-KLICK-BERATUNGSTERMIN / RÜCKRUF (PRIORITÄTS-LEAD) ---
  const [cbName, setCbName] = useState('');
  const [cbCompany, setCbCompany] = useState('');
  const [cbPhone, setCbPhone] = useState('');
  const [cbSlot, setCbSlot] = useState('Schnellstmöglich (Priorität)');
  const [cbNote, setCbNote] = useState('');

  // --- TAB 2: KOMBI-ONBOARDING (PAKET 1: SAAS MANAGED vs. PAKET 2: ENTERPRISE / BYOK) ---
  const [selectedPackage, setSelectedPackage] = useState('saas_managed');
  const [partnerRef, setPartnerRef] = useState('');

  // Vertrags- & Rechnungsdaten
  const [companyName, setCompanyName] = useState('');
  const [legalForm, setLegalForm] = useState('GmbH');
  const [contactPerson, setContactPerson] = useState('');
  const [contactRole, setContactRole] = useState('Geschäftsführung');
  const [billingStreet, setBillingStreet] = useState('');
  const [billingZip, setBillingZip] = useState('');
  const [billingCity, setBillingCity] = useState('');
  const [billingCountry, setBillingCountry] = useState('Deutschland');
  const [billingEmail, setBillingEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [ustId, setUstId] = useState('');
  const [steuernummer, setSteuernummer] = useState('');
  const [handelsregister, setHandelsregister] = useState('');

  // E-Mail- (Inbound/Outbound) & Mitarbeiter-Postfächer
  const [primaryDomain, setPrimaryDomain] = useState('');
  const [emailOutboundMode, setEmailOutboundMode] = useState('custom_domain_dns');
  const [desiredMailboxes, setDesiredMailboxes] = useState([
    { person_or_dept: 'Zentrale / Geschäftsführung', email: '' }
  ]);
  const [showEmailExplainBox, setShowEmailExplainBox] = useState(true);

  // Fax-Wünsche
  const [desiredFaxSenderName, setDesiredFaxSenderName] = useState('');
  const [existingFaxNumber, setExistingFaxNumber] = useState('');
  const [needsNewFaxNumber, setNeedsNewFaxNumber] = useState(false);

  // Paket 2: Enterprise / BYOK Felder
  const [byokTransferMode, setByokTransferMode] = useState('in_onboarding_call'); // 'in_onboarding_call' | 'direct_entry'
  const [byokAiProvider, setByokAiProvider] = useState('gemini_and_claude');
  const [byokGeminiKey, setByokGeminiKey] = useState('');
  const [byokClaudeKey, setByokClaudeKey] = useState('');
  const [byokSupabaseUrl, setByokSupabaseUrl] = useState('');
  const [byokMailProvider, setByokMailProvider] = useState('Resend / Eigener SMTP');
  const [byokMailApiOrHost, setByokMailApiOrHost] = useState('');
  const [byokFaxProvider, setByokFaxProvider] = useState('Simple-Fax / Sipgate');

  // Bestätigungen & Hinweise
  const [avvRequested, setAvvRequested] = useState(true);
  const [agbAccepted, setAgbAccepted] = useState(false);
  const [customerNotes, setCustomerNotes] = useState('');
  const [keepDemoDataWish, setKeepDemoDataWish] = useState('behalten'); // 'behalten' | 'frisch_starten'

  // Überwacht ein aktives 1/3-Desktop-Hilfe-Dock für saubere Modal-Zentrierung
  useEffect(() => {
    const checkSplit = () => {
      if (typeof window === 'undefined' || typeof document === 'undefined') return;
      setDesktopHelpSplit(
        window.innerWidth > 1024 && document.body.classList.contains('sonar-live-help-desktop')
      );
    };
    checkSplit();
    window.addEventListener('resize', checkSplit);
    let obs = null;
    if (typeof document !== 'undefined' && document.body) {
      obs = new MutationObserver(checkSplit);
      obs.observe(document.body, { attributes: true, attributeFilter: ['class'] });
    }
    return () => {
      window.removeEventListener('resize', checkSplit);
      if (obs) obs.disconnect();
    };
  }, []);

  // Eigene echte Akten im Frontend (ohne schreibgeschützte MUSTER-Showcase-Akten)
  const ownLocalAktenCount = Array.isArray(akten)
    ? akten.filter((a) => !a?.is_demo_showcase).length
    : 0;

  const effectiveDemoCount = Math.max(serverDemoCount, ownLocalAktenCount);

  // Vorbefüllung aus gespeichertem Onboarding-Datensatz, B2B-Anfrage, Reiter WIR & Auth-Metadaten
  const hydrateFormFields = useCallback(
    (prefillObj = {}, existingRow = null) => {
      const meta = session?.user?.user_metadata || {};
      const firstMandant = Array.isArray(mandanten) && mandanten.length > 0 ? mandanten[0] : null;
      let savedAffiliate = '';
      try {
        savedAffiliate = window.localStorage.getItem('sonar_affiliate_ref') || '';
      } catch (_e) {}

      const fallbackName =
        existingRow?.contact_person ||
        existingRow?.callback_contact_name ||
        prefillObj?.name ||
        meta?.full_name ||
        meta?.name ||
        firstMandant?.ansprechpartner ||
        '';

      const fallbackCompany =
        existingRow?.company_name ||
        prefillObj?.company ||
        meta?.firma ||
        firstMandant?.firmenname ||
        '';

      const fallbackPhone =
        existingRow?.phone ||
        existingRow?.callback_phone ||
        prefillObj?.phone ||
        meta?.telefon ||
        firstMandant?.telefon ||
        '';

      const fallbackEmail = existingRow?.billing_email || prefillObj?.email || userEmail || '';
      const fallbackRef =
        existingRow?.partner_ref_code || prefillObj?.partner_ref || savedAffiliate || '';

      setCbName((prev) => prev || fallbackName);
      setCbCompany((prev) => prev || fallbackCompany);
      setCbPhone((prev) => prev || fallbackPhone);
      if (existingRow?.callback_preferred_slot) setCbSlot(existingRow.callback_preferred_slot);
      if (existingRow?.callback_note) setCbNote(existingRow.callback_note);

      setPartnerRef((prev) => prev || fallbackRef);
      if (existingRow?.selected_package) setSelectedPackage(existingRow.selected_package);

      setCompanyName((prev) => prev || fallbackCompany);
      if (existingRow?.legal_form) setLegalForm(existingRow.legal_form);
      setContactPerson((prev) => prev || fallbackName);
      if (existingRow?.contact_role) setContactRole(existingRow.contact_role);

      // Straße / PLZ / Ort ggf. aus erstem Mandanten-Eintrag ableiten
      if (existingRow?.billing_street) {
        setBillingStreet(existingRow.billing_street);
      } else if (firstMandant?.adresse && !billingStreet) {
        const parts = String(firstMandant.adresse).split(',');
        if (parts[0]) setBillingStreet(parts[0].trim());
        if (parts[1]) {
          const zipMatch = parts[1].trim().match(/^(\d{4,5})\s+(.*)$/);
          if (zipMatch) {
            setBillingZip((prev) => prev || zipMatch[1]);
            setBillingCity((prev) => prev || zipMatch[2]);
          } else {
            setBillingCity((prev) => prev || parts[1].trim());
          }
        }
      }

      if (existingRow?.billing_zip) setBillingZip(existingRow.billing_zip);
      if (existingRow?.billing_city) setBillingCity(existingRow.billing_city);
      if (existingRow?.billing_country) setBillingCountry(existingRow.billing_country);
      setBillingEmail((prev) => prev || fallbackEmail);
      setPhone((prev) => prev || fallbackPhone);

      setUstId((prev) => prev || existingRow?.ust_id || firstMandant?.ust_id || '');
      setSteuernummer((prev) => prev || existingRow?.steuernummer || firstMandant?.steuernummer || '');
      setHandelsregister((prev) => prev || existingRow?.handelsregister || firstMandant?.handelsregister || '');

      const domainGuess =
        existingRow?.primary_domain ||
        (userEmail && !/(gmail\.com|googlemail\.com|gmx\.|web\.de|outlook\.|hotmail\.|icloud\.com|yahoo\.|t-online\.de)$/i.test(userEmail)
          ? userEmail.split('@')[1]
          : '');
      setPrimaryDomain((prev) => prev || domainGuess || '');

      if (existingRow?.email_outbound_mode) setEmailOutboundMode(existingRow.email_outbound_mode);
      if (Array.isArray(existingRow?.desired_mailboxes) && existingRow.desired_mailboxes.length > 0) {
        setDesiredMailboxes(existingRow.desired_mailboxes);
      } else {
        setDesiredMailboxes((prev) => {
          if (prev.length === 1 && !prev[0].email && userEmail) {
            return [{ person_or_dept: fallbackName || 'Geschäftsführung', email: userEmail }];
          }
          return prev;
        });
      }

      setDesiredFaxSenderName((prev) => prev || existingRow?.desired_fax_sender_name || fallbackCompany || '');
      setExistingFaxNumber((prev) => prev || existingRow?.existing_fax_number || firstMandant?.fax || '');
      if (typeof existingRow?.needs_new_fax_number === 'boolean') {
        setNeedsNewFaxNumber(existingRow.needs_new_fax_number);
      }

      if (existingRow?.byok_config && typeof existingRow.byok_config === 'object') {
        const bc = existingRow.byok_config;
        if (bc.transfer_mode) setByokTransferMode(bc.transfer_mode);
        if (bc.ai_provider) setByokAiProvider(bc.ai_provider);
        if (bc.supabase_url) setByokSupabaseUrl(bc.supabase_url);
        if (bc.mail_provider) setByokMailProvider(bc.mail_provider);
        if (bc.mail_api_or_host) setByokMailApiOrHost(bc.mail_api_or_host);
        if (bc.fax_provider) setByokFaxProvider(bc.fax_provider);
      }

      if (typeof existingRow?.avv_requested === 'boolean') setAvvRequested(existingRow.avv_requested);
      if (typeof existingRow?.agb_accepted === 'boolean') setAgbAccepted(existingRow.agb_accepted);
      if (existingRow?.customer_notes) setCustomerNotes(existingRow.customer_notes);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [session?.user, userEmail, mandanten]
  );

  const fetchConversionState = useCallback(async () => {
    if (!userId || hasFullAccess) return;
    try {
      const { data, error } = await supabase.rpc('get_my_demo_conversion_state');
      if (!error && data) {
        const srvCount = Number(data.effective_demo_count || 0);
        setServerDemoCount(srvCount);
        const row = data.onboarding || null;
        setOnboardingRow(row);
        hydrateFormFields(data.prefill || {}, row);

        // Falls Admin das Vorschalt-Gate ("Jetzt geht's los!") aktiviert hat -> sofort im Onboarding-Tab öffnen
        if (row?.onboarding_gate_required && !row?.onboarding_completed) {
          setActiveMode('onboarding');
          setIsModalOpen(true);
        }
      }
    } catch (err) {
      console.warn('Hinweis beim Laden des Demo-Conversion-Status:', err);
    } finally {
      setLoadedOnce(true);
    }
  }, [userId, hasFullAccess, hydrateFormFields]);

  useEffect(() => {
    fetchConversionState();
  }, [fetchConversionState, ownLocalAktenCount]);

  // Echtzeit-Überwachung für public.customer_onboarding (falls Admin im Management-Tool das Gate schaltet)
  useEffect(() => {
    if (!userId || hasFullAccess) return;
    const channel = supabase
      .channel(`sonar_customer_onboarding_${userId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'customer_onboarding',
          filter: `user_id=eq.${userId}`
        },
        (payload) => {
          if (payload?.new) {
            setOnboardingRow(payload.new);
            if (payload.new.onboarding_gate_required && !payload.new.onboarding_completed) {
              setActiveMode('onboarding');
              setIsModalOpen(true);
            }
          }
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [userId, hasFullAccess]);

  // Globaler Event-Listener (ermöglicht das Öffnen auch aus AktenFormular bei 10/10 Limit)
  useEffect(() => {
    if (typeof window === 'undefined' || hasFullAccess) return;
    const handleOpenEvent = (ev) => {
      const requestedMode = ev?.detail?.mode === 'onboarding' ? 'onboarding' : 'callback';
      setActiveMode(requestedMode);
      setIsModalOpen(true);
    };
    window.addEventListener('sonar:open-upgrade-modal', handleOpenEvent);
    return () => window.removeEventListener('sonar:open-upgrade-modal', handleOpenEvent);
  }, [hasFullAccess]);

  // Einmalige sanfte Öffnung der Gesprächs-/Upgrade-Weiche beim erstmaligen Erreichen von 10/10 Akten
  useEffect(() => {
    if (!loadedOnce || hasFullAccess || !userId) return;
    const alreadyActed = Boolean(onboardingRow?.onboarding_completed || onboardingRow?.callback_requested);
    if (effectiveDemoCount >= DEMO_HARD_LIMIT && !alreadyActed) {
      const storageKey = `sonar_10_weiche_shown_${userId}`;
      try {
        if (!window.sessionStorage.getItem(storageKey)) {
          window.sessionStorage.setItem(storageKey, '1');
          setActiveMode('callback');
          setIsModalOpen(true);
        }
      } catch (_e) {}
    }
  }, [loadedOnce, hasFullAccess, userId, effectiveDemoCount, onboardingRow]);

  // 1-Klick-Übernahme vorhandener Stammdaten aus dem Reiter "WIR"
  const applyFirstMandantToOnboarding = () => {
    if (!Array.isArray(mandanten) || mandanten.length === 0) return;
    const m = mandanten[0];
    if (m.firmenname) setCompanyName(m.firmenname);
    if (m.ansprechpartner) setContactPerson(m.ansprechpartner);
    if (m.telefon) setPhone(m.telefon);
    if (m.email) setBillingEmail(m.email);
    if (m.ust_id) setUstId(m.ust_id);
    if (m.steuernummer) setSteuernummer(m.steuernummer);
    if (m.handelsregister) setHandelsregister(m.handelsregister);
    if (m.fax) setExistingFaxNumber(m.fax);
    if (m.firmenname && !desiredFaxSenderName) setDesiredFaxSenderName(m.firmenname);
    if (m.adresse) {
      const parts = String(m.adresse).split(',');
      if (parts[0]) setBillingStreet(parts[0].trim());
      if (parts[1]) {
        const zm = parts[1].trim().match(/^(\d{4,5})\s+(.*)$/);
        if (zm) {
          setBillingZip(zm[1]);
          setBillingCity(zm[2]);
        } else {
          setBillingCity(parts[1].trim());
        }
      }
    }
    if (typeof showToast === 'function') {
      showToast(`Stammdaten von „${m.firmenname}“ aus Reiter WIR übernommen.`, 'success');
    }
  };

  // Hilfsfunktion: Erzeugt Prioritäts-Ticket im Support-Center + sendet sofortige Lead-Mail an Vertrieb & Technik
  const dispatchPriorityLeadAlert = async ({ subject, messageText, senderName, senderCompany }) => {
    const nowIso = new Date().toISOString();
    const firstMsg = {
      id: 'msg_' + Date.now(),
      sender: 'user',
      sender_name: senderName || userEmail,
      text: messageText,
      created_at: nowIso
    };

    // 1. Direkt in public.support_tickets eintragen (lässt rotes Support-Badge bei Nico & Jens sofort aufleuchten)
    try {
      const { error: stErr } = await supabase.from('support_tickets').insert([
        {
          user_id: userId,
          user_email: userEmail,
          user_name: senderName || null,
          user_firma: senderCompany || null,
          ticket_type: 'sales_upgrade',
          subject,
          status: 'open',
          messages: [firstMsg],
          unread_by_owner: true,
          unread_by_user: false,
          created_at: nowIso,
          updated_at: nowIso
        }
      ]);
      if (stErr) {
        await supabase.rpc('mirror_lead_to_support_tickets', {
          p_subject: subject,
          p_message: messageText
        });
      }
    } catch (_ticketErr) {
      try {
        await supabase.rpc('mirror_lead_to_support_tickets', {
          p_subject: subject,
          p_message: messageText
        });
      } catch (_ignore) {}
    }

    // 2. Sofortige E-Mail-Benachrichtigung über sonar-send-email
    try {
      const primaryRecipient = legalOp?.adminNotifyEmail || legalOp?.contactEmail || 'mail@agenturbooster.de';
      const recipients = Array.from(
        new Set([primaryRecipient, 'post@wilsdorf.org'].map((r) => String(r || '').trim().toLowerCase()).filter(Boolean))
      );

      await supabase.functions.invoke('sonar-send-email', {
        body: {
          to: recipients,
          subject: `${subject} (${senderCompany || userEmail})`,
          text: messageText,
          isOwnerAccount: false,
          isFullAccessAccount: true,
          userLoginEmail: legalOp?.contactEmail || 'mail@agenturbooster.de',
          unsereFirma: legalOp?.supportMailSignOffCompany || 'SONAR Cockpit',
          skipPdfAttachment: true,
          skipOwnerCc: true
        }
      });
    } catch (mailErr) {
      console.warn('Hinweis beim Versand der Prioritäts-Lead-Mail:', mailErr);
    }
  };

  // --- SUBMIT TAB 1: 1-KLICK-BERATUNGSTERMIN & RÜCKRUF ---
  const handleCallbackSubmit = async (e) => {
    e.preventDefault();
    if (!cbName.trim() || !cbPhone.trim()) {
      showToast('Bitte gib deinen Namen und deine Telefonnummer für den Rückruf an.', 'warning');
      return;
    }

    setSubmitting(true);
    try {
      const nowIso = new Date().toISOString();
      const alreadyOnboarded = Boolean(onboardingRow?.onboarding_completed);

      const upsertPayload = {
        user_id: userId,
        account_email: userEmail,
        request_type: alreadyOnboarded ? 'both' : 'callback_request',
        lead_status: alreadyOnboarded ? (onboardingRow?.lead_status || 'onboarding_eingereicht') : 'termin_angefragt',
        callback_requested: true,
        callback_requested_at: nowIso,
        callback_contact_name: cbName.trim(),
        callback_phone: cbPhone.trim(),
        callback_preferred_slot: cbSlot,
        callback_note: cbNote.trim() || null,
        demo_akten_count_at_request: effectiveDemoCount,
        company_name: cbCompany.trim() || onboardingRow?.company_name || null,
        contact_person: onboardingRow?.contact_person || cbName.trim(),
        phone: onboardingRow?.phone || cbPhone.trim(),
        billing_email: onboardingRow?.billing_email || userEmail,
        partner_ref_code: partnerRef.trim() || null
      };

      const { data: savedRow, error: dbErr } = await supabase
        .from('customer_onboarding')
        .upsert(upsertPayload, { onConflict: 'user_id' })
        .select('*')
        .single();

      if (dbErr) throw new Error(dbErr.message);
      setOnboardingRow(savedRow);

      const leadSummary = [
        '🔥 PRIORITÄTS-LEAD: BERATUNGSTERMIN / RÜCKRUF ANGEFORDERT',
        '==========================================================',
        `Ansprechpartner: ${cbName.trim()}`,
        `Unternehmen:     ${cbCompany.trim() || '-'}`,
        `Telefonnummer:   ${cbPhone.trim()}`,
        `Account-E-Mail:  ${userEmail}`,
        `Wunsch-Zeitraum: ${cbSlot}`,
        `Demo-Fortschritt:${effectiveDemoCount} / ${DEMO_HARD_LIMIT} Test-Vorgängen`,
        partnerRef ? `Partner-Ref:     ${partnerRef}` : null,
        cbNote.trim() ? `\nNachricht / Schwerpunkt:\n${cbNote.trim()}` : null
      ]
        .filter(Boolean)
        .join('\n');

      await dispatchPriorityLeadAlert({
        subject: `[PRIORITÄTS-RÜCKRUF] ${cbCompany.trim() || cbName.trim()}`,
        messageText: leadSummary,
        senderName: cbName.trim(),
        senderCompany: cbCompany.trim()
      });

      setIsModalOpen(false);
      showToast(
        'Vielen Dank! Ihre Termin- & Rückrufanfrage ist als Prioritäts-Lead eingegangen – wir melden uns kurzfristig bei Ihnen.',
        'success'
      );
    } catch (err) {
      console.error('Fehler beim Senden der Rückrufanfrage:', err);
      showToast('Rückrufanfrage konnte nicht gespeichert werden: ' + (err.message || err), 'error');
    } finally {
      setSubmitting(false);
    }
  };

  // --- SUBMIT TAB 2: KOMBI-ONBOARDING (MANAGED SAAS ODER ENTERPRISE / BYOK) ---
  const handleOnboardingSubmit = async (e) => {
    e.preventDefault();

    if (!companyName.trim() || !contactPerson.trim() || !billingStreet.trim() || !billingZip.trim() || !billingCity.trim() || !billingEmail.trim() || !phone.trim()) {
      showToast('Bitte fülle alle mit * markierten Vertrags- & Rechnungspflichtfelder aus.', 'warning');
      return;
    }

    if (!agbAccepted) {
      showToast('Bitte bestätige unten die verbindliche Übermittlung für Vertrag & Einrichtung.', 'warning');
      return;
    }

    setSubmitting(true);
    try {
      const nowIso = new Date().toISOString();
      const cleanedMailboxes = desiredMailboxes
        .map((m) => ({
          person_or_dept: String(m.person_or_dept || '').trim(),
          email: String(m.email || '').trim().toLowerCase()
        }))
        .filter((m) => m.person_or_dept || m.email);

      const byokPayload =
        selectedPackage === 'enterprise_byok'
          ? {
              transfer_mode: byokTransferMode,
              ai_provider: byokAiProvider,
              gemini_key_hint: byokTransferMode === 'direct_entry' ? byokGeminiKey.trim() : null,
              claude_key_hint: byokTransferMode === 'direct_entry' ? byokClaudeKey.trim() : null,
              supabase_url: byokSupabaseUrl.trim() || null,
              mail_provider: byokMailProvider.trim() || null,
              mail_api_or_host: byokMailApiOrHost.trim() || null,
              fax_provider: byokFaxProvider.trim() || null
            }
          : {};

      const combinedCustomerNotes = [
        `Testdaten-Wunsch: ${keepDemoDataWish === 'behalten' ? 'Bisherige Akten & Stammdaten übernehmen' : 'Sauber bei 0 starten'}`,
        customerNotes.trim() ? customerNotes.trim() : null
      ]
        .filter(Boolean)
        .join(' | ');

      const upsertPayload = {
        user_id: userId,
        account_email: userEmail,
        onboarding_completed: true,
        request_type: onboardingRow?.callback_requested ? 'both' : 'onboarding',
        lead_status: 'onboarding_eingereicht',
        demo_akten_count_at_request: effectiveDemoCount,
        selected_package: selectedPackage,
        pricing_summary:
          selectedPackage === 'saas_managed'
            ? {
                package_label: 'Paket 1: Managed SaaS (SONAR Cloud)',
                setup_fee_eur: 3500,
                monthly_fee_eur: 250,
                early_bird_free_months: 6
              }
            : {
                package_label: 'Paket 2: Enterprise / Eigenbetrieb (BYOK)',
                pricing_mode: 'individual_enterprise'
              },
        partner_ref_code: partnerRef.trim() || null,
        company_name: companyName.trim(),
        legal_form: legalForm,
        contact_person: contactPerson.trim(),
        contact_role: contactRole.trim() || null,
        billing_street: billingStreet.trim(),
        billing_zip: billingZip.trim(),
        billing_city: billingCity.trim(),
        billing_country: billingCountry.trim() || 'Deutschland',
        billing_email: billingEmail.trim().toLowerCase(),
        phone: phone.trim(),
        ust_id: ustId.trim() || null,
        steuernummer: steuernummer.trim() || null,
        handelsregister: handelsregister.trim() || null,
        primary_domain: primaryDomain.trim().toLowerCase() || null,
        email_outbound_mode: emailOutboundMode,
        desired_mailboxes: cleanedMailboxes,
        desired_fax_sender_name: desiredFaxSenderName.trim() || companyName.trim(),
        existing_fax_number: existingFaxNumber.trim() || null,
        needs_new_fax_number: Boolean(needsNewFaxNumber),
        byok_config: byokPayload,
        avv_requested: Boolean(avvRequested),
        agb_accepted: true,
        customer_notes: combinedCustomerNotes,
        submitted_at: nowIso
      };

      const { data: savedRow, error: dbErr } = await supabase
        .from('customer_onboarding')
        .upsert(upsertPayload, { onConflict: 'user_id' })
        .select('*')
        .single();

      if (dbErr) throw new Error(dbErr.message);
      setOnboardingRow(savedRow);

      const pkgLabel =
        selectedPackage === 'saas_managed'
          ? 'PAKET 1: MANAGED SAAS (3.500 € Setup • Early-Bird 6 Monate 0 €, danach 250 €/Monat)'
          : 'PAKET 2: ENTERPRISE / EIGENBETRIEB (BYOK – Eigene Infrastruktur / Keys)';

      const onboardingSummary = [
        '🚀 VOLLVERSION-ONBOARDING EINGEREICHT (BEREIT FÜR MANAGEMENT-TOOL & RECHNUNG)',
        '==============================================================================',
        `Gewähltes Paket:   ${pkgLabel}`,
        `Unternehmen:       ${companyName.trim()} (${legalForm})`,
        `Ansprechpartner:   ${contactPerson.trim()} (${contactRole || '-'})`,
        `Rechnungsadresse:  ${billingStreet.trim()}, ${billingZip.trim()} ${billingCity.trim()} (${billingCountry})`,
        `Rechnungs-E-Mail:  ${billingEmail.trim()}`,
        `Telefon:           ${phone.trim()}`,
        `USt-IdNr. / StNr.: ${ustId.trim() || '-'} / ${steuernummer.trim() || '-'}`,
        `Handelsregister:   ${handelsregister.trim() || '-'}`,
        '',
        '--- E-MAIL- & MITARBEITER-EINRICHTUNG ---',
        `Haupt-Domain:      ${primaryDomain.trim() || '-'}`,
        `Versand-Modus:     ${emailOutboundMode === 'custom_domain_dns' ? 'Eigene Domain via SPF/DKIM' : 'Sofort-Start (Name + Reply-To)'}`,
        `Postfächer (${cleanedMailboxes.length}):   ${cleanedMailboxes.map((m) => `${m.person_or_dept}: ${m.email}`).join(' | ') || '-'}`,
        '',
        '--- CLOUD-FAX-EINRICHTUNG ---',
        `Fax-Kopfzeile:     ${desiredFaxSenderName.trim() || companyName.trim()}`,
        `Bestehendes Fax:   ${existingFaxNumber.trim() || '-'}`,
        `Neue Faxnummer:    ${needsNewFaxNumber ? 'JA, gewünscht' : 'Nein'}`,
        selectedPackage === 'enterprise_byok'
          ? `\n--- ENTERPRISE / BYOK ---\nÜbergabe-Modus: ${byokTransferMode} | KI: ${byokAiProvider} | Mail: ${byokMailProvider} | Fax: ${byokFaxProvider}`
          : null,
        `\nAVV gewünscht:     ${avvRequested ? 'Ja' : 'Nein'}`,
        `Hinweise:          ${combinedCustomerNotes}`
      ]
        .filter(Boolean)
        .join('\n');

      await dispatchPriorityLeadAlert({
        subject: `[VOLLVERSION-ONBOARDING] ${companyName.trim()} (${selectedPackage === 'saas_managed' ? 'Managed SaaS' : 'Enterprise/BYOK'})`,
        messageText: onboardingSummary,
        senderName: contactPerson.trim(),
        senderCompany: companyName.trim()
      });

      setIsModalOpen(false);
      showToast(
        'Onboarding erfolgreich übermittelt! Ihre Daten liegen jetzt im Management-System zur Rechnungsstellung und Einrichtung bereit.',
        'success'
      );
    } catch (err) {
      console.error('Fehler beim Speichern des Onboardings:', err);
      showToast('Onboarding konnte nicht gespeichert werden: ' + (err.message || err), 'error');
    } finally {
      setSubmitting(false);
    }
  };

  // Vollzugänge (Jens & Nico) sehen weder Demo-Banner noch Demo-Limits
  if (hasFullAccess || !userId) return null;

  // Wenn Account bereits auf produktiv "aktiv" oder "eingerichtet" geschaltet wurde, nichts mehr einblenden
  if (onboardingRow?.lead_status === 'aktiv' || onboardingRow?.lead_status === 'eingerichtet') {
    return null;
  }

  const isMandatoryGate = Boolean(onboardingRow?.onboarding_gate_required && !onboardingRow?.onboarding_completed);
  const isOnboardingDone = Boolean(onboardingRow?.onboarding_completed);
  const isCallbackDone = Boolean(onboardingRow?.callback_requested);
  const isLimitReached = effectiveDemoCount >= DEMO_HARD_LIMIT;
  const showConversionBanner =
    isMandatoryGate ||
    isOnboardingDone ||
    isCallbackDone ||
    effectiveDemoCount >= DEMO_BANNER_THRESHOLD;

  const modalInputStyle = {
    width: '100%',
    padding: '10px 12px',
    borderRadius: '8px',
    border: `1px solid ${theme.inputBorder || '#334155'}`,
    background: theme.inputBg || '#020617',
    color: theme.textMain || '#ffffff',
    fontSize: '13.5px',
    outline: 'none',
    boxSizing: 'border-box'
  };

  const modalLabelStyle = {
    display: 'block',
    fontSize: '11.5px',
    fontWeight: 800,
    color: theme.textMuted || '#94a3b8',
    textTransform: 'uppercase',
    marginBottom: '5px',
    letterSpacing: '0.3px',
    textAlign: 'left'
  };

  return (
    <>
      {/* --- 1. INLINE DEMO-CONVERSION-BANNER (AB 5 AKTEN) & 10-AKTEN-WEICHE IM DASHBOARD --- */}
      {showConversionBanner && (
        <div
          data-help="demo_conversion_banner"
          style={{
            marginBottom: '18px',
            padding: '16px 20px',
            borderRadius: '12px',
            background: isOnboardingDone
              ? isDarkMode
                ? 'rgba(16, 185, 129, 0.12)'
                : '#ecfdf5'
              : isLimitReached
                ? isDarkMode
                  ? 'linear-gradient(135deg, rgba(245, 158, 11, 0.18), rgba(14, 165, 233, 0.14))'
                  : '#fffbeb'
                : isDarkMode
                  ? 'linear-gradient(135deg, rgba(0, 229, 255, 0.11), rgba(16, 185, 129, 0.10))'
                  : '#f0f9ff',
            border: isOnboardingDone
              ? '1.5px solid #10b981'
              : isLimitReached
                ? '2px solid #f59e0b'
                : `1.5px solid ${theme.accent}`,
            color: theme.textMain,
            display: 'flex',
            flexDirection: 'column',
            gap: '12px',
            textAlign: 'left',
            boxShadow: isDarkMode ? '0 8px 24px rgba(0,0,0,0.35)' : '0 4px 14px rgba(0,0,0,0.06)'
          }}
        >
          {isOnboardingDone ? (
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flex: '1 1 280px' }}>
                <Icon name="check" size={20} style={{ color: '#10b981', flexShrink: 0 }} />
                <div style={{ fontSize: '13.5px', lineHeight: 1.45 }}>
                  <strong style={{ color: '#10b981' }}>Vollversions-Onboarding übermittelt:</strong> Ihre Vertrags- und Einrichtungsdaten liegen unserem Team vor. Nach Rechnungsfreigabe / Zahlungseingang schalten wir Ihre Produktivumgebung (inkl. E-Mail &amp; Cloud-Fax) umgehend frei.
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setActiveMode('onboarding');
                  setIsModalOpen(true);
                }}
                style={{
                  background: 'transparent',
                  border: '1px solid #10b981',
                  color: '#10b981',
                  borderRadius: '8px',
                  padding: '8px 14px',
                  fontSize: '12.5px',
                  fontWeight: 800,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap'
                }}
              >
                Angaben einsehen / anpassen
              </button>
            </div>
          ) : (
            <>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                  <span
                    style={{
                      background: isLimitReached ? '#f59e0b' : theme.accent,
                      color: '#020617',
                      padding: '3px 10px',
                      borderRadius: '999px',
                      fontSize: '11.5px',
                      fontWeight: 900,
                      letterSpacing: '0.4px',
                      textTransform: 'uppercase'
                    }}
                  >
                    {isLimitReached
                      ? `10 / ${DEMO_HARD_LIMIT} Test-Vorgängen erreicht`
                      : `Demo-Fortschritt: ${Math.min(effectiveDemoCount, DEMO_HARD_LIMIT)} / ${DEMO_HARD_LIMIT} Test-Vorgängen`}
                  </span>

                  {isCallbackDone && (
                    <span
                      style={{
                        background: 'rgba(16, 185, 129, 0.18)',
                        border: '1px solid #10b981',
                        color: '#10b981',
                        padding: '3px 10px',
                        borderRadius: '999px',
                        fontSize: '11.5px',
                        fontWeight: 800
                      }}
                    >
                      ✓ Rückruf-Wunsch eingegangen
                    </span>
                  )}
                </div>

                {/* Kompakte Fortschrittsleiste */}
                <div style={{ width: '160px', height: '7px', background: isDarkMode ? '#020617' : '#cbd5e1', borderRadius: '999px', overflow: 'hidden' }}>
                  <div
                    style={{
                      width: `${Math.min(100, Math.round((effectiveDemoCount / DEMO_HARD_LIMIT) * 100))}%`,
                      height: '100%',
                      background: isLimitReached ? '#f59e0b' : '#10b981',
                      transition: 'width 0.3s ease'
                    }}
                  />
                </div>
              </div>

              <div style={{ fontSize: '13.5px', lineHeight: 1.55, color: theme.textMain }}>
                {isLimitReached ? (
                  <>
                    <strong>Ihr Testkontingent von 10 Vorgängen ist ausgeschöpft – Ihre bisherigen Akten bleiben selbstverständlich einsehbar.</strong>{' '}
                    Wechseln Sie jetzt nahtlos in den Echtbetrieb: ohne Muster-Wasserzeichen, mit freier Zwischenablage, Dual-KI (Gemini Pro &amp; Claude Sonnet), Anbindung Ihrer eigenen Mitarbeiter-E-Mail-Adressen und integriertem Cloud-Fax.
                  </>
                ) : (
                  <>
                    <strong>Überzeugt vom Workflow im SONAR Cockpit?</strong>{' '}
                    Sichern Sie sich jetzt Ihren kurzen Beratungstermin zur Einrichtung Ihrer eigenen Firmen-E-Mails &amp; Fax-Anbindung – oder starten Sie direkt das Onboarding für die Vollversion (inkl. Early-Bird-Vorteil für die ersten 20 Mandanten).
                  </>
                )}
              </div>

              <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center' }}>
                <button
                  type="button"
                  onClick={() => {
                    setActiveMode('callback');
                    setIsModalOpen(true);
                  }}
                  style={{
                    background: '#10b981',
                    color: '#020617',
                    border: 'none',
                    borderRadius: '8px',
                    padding: '10px 16px',
                    fontSize: '13px',
                    fontWeight: 900,
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '7px',
                    boxShadow: '0 4px 12px rgba(16, 185, 129, 0.3)'
                  }}
                >
                  <Icon name="phone" size={15} />
                  <span>{isCallbackDone ? 'Termin-Angaben ansehen / ändern' : 'Beratungstermin / Rückruf anfordern (1 Klick)'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setActiveMode('onboarding');
                    setIsModalOpen(true);
                  }}
                  style={{
                    background: isDarkMode ? '#0f172a' : '#ffffff',
                    color: theme.accent,
                    border: `1.5px solid ${theme.accent}`,
                    borderRadius: '8px',
                    padding: '10px 16px',
                    fontSize: '13px',
                    fontWeight: 800,
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '7px'
                  }}
                >
                  <Icon name="check" size={15} />
                  <span>Direkt Vollversion &amp; Onboarding starten</span>
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {/* --- 2. MODAL: 1-KLICK-RÜCKRUF & KOMBI-ONBOARDING (MANAGED SAAS / ENTERPRISE BYOK) --- */}
      {(isModalOpen || isMandatoryGate) && (
        <div
          data-sonar-modal-root="true"
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            bottom: 0,
            right: desktopHelpSplit ? '33.333%' : 0,
            backgroundColor: 'rgba(2, 6, 23, 0.86)',
            backdropFilter: 'blur(4px)',
            zIndex: 10075,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '16px'
          }}
        >
          <div
            style={{
              width: '100%',
              maxWidth: activeMode === 'callback' && !isMandatoryGate ? '580px' : '860px',
              maxHeight: '92dvh',
              background: theme.cardBg || '#0f172a',
              border: `1.5px solid ${theme.accent}`,
              borderRadius: '16px',
              boxShadow: '0 24px 60px rgba(0, 0, 0, 0.75)',
              display: 'flex',
              flexDirection: 'column',
              overflow: 'hidden',
              color: theme.textMain
            }}
          >
            {/* MODAL HEADER */}
            <div
              style={{
                padding: '16px 22px',
                borderBottom: `1px solid ${theme.border}`,
                background: isDarkMode ? '#020617' : '#f8fafc',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: '12px',
                flexWrap: 'wrap'
              }}
            >
              <div style={{ textAlign: 'left' }}>
                <div style={{ fontSize: '16px', fontWeight: 900, color: theme.textMain, display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <Icon name="signal" size={18} style={{ color: theme.accent }} />
                  <span>
                    {isMandatoryGate
                      ? 'Jetzt geht’s los: Einrichtungs- & Vertrags-Onboarding'
                      : 'SONAR COCKPIT – Beratung & Wechsel in die Vollversion'}
                  </span>
                </div>
                <div style={{ fontSize: '12px', color: theme.textMuted, marginTop: '2px' }}>
                  {isMandatoryGate
                    ? 'Bitte vervollständigen Sie einmalig Ihre Angaben für Rechnungsstellung sowie E-Mail- & Fax-Einrichtung.'
                    : 'Unverbindlicher Rückruf mit Priorität oder direktes Onboarding (SaaS Managed vs. Enterprise / BYOK)'}
                </div>
              </div>

              {!isMandatoryGate && (
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  style={{
                    background: 'transparent',
                    border: `1px solid ${theme.border}`,
                    color: theme.textMuted,
                    borderRadius: '8px',
                    padding: '6px 12px',
                    fontSize: '13px',
                    fontWeight: 'bold',
                    cursor: 'pointer'
                  }}
                >
                  ✕ Schließen
                </button>
              )}
            </div>

            {/* UMSCHALTER ZWISCHEN TAB 1 (1-KLICK-RÜCKRUF) & TAB 2 (KOMBI-ONBOARDING) */}
            {!isMandatoryGate && (
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                  gap: '8px',
                  padding: '12px 22px',
                  borderBottom: `1px solid ${theme.border}`,
                  background: theme.cardBg
                }}
              >
                <button
                  type="button"
                  onClick={() => setActiveMode('callback')}
                  style={{
                    padding: '10px 14px',
                    borderRadius: '8px',
                    border: activeMode === 'callback' ? '2px solid #10b981' : `1px solid ${theme.border}`,
                    background: activeMode === 'callback' ? 'rgba(16, 185, 129, 0.14)' : 'transparent',
                    color: activeMode === 'callback' ? '#10b981' : theme.textMuted,
                    fontWeight: 900,
                    fontSize: '13px',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '7px'
                  }}
                >
                  <Icon name="phone" size={15} />
                  <span>1. Beratungstermin / Rückruf (15 Sek.)</span>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveMode('onboarding')}
                  style={{
                    padding: '10px 14px',
                    borderRadius: '8px',
                    border: activeMode === 'onboarding' ? `2px solid ${theme.accent}` : `1px solid ${theme.border}`,
                    background: activeMode === 'onboarding' ? 'rgba(0, 229, 255, 0.12)' : 'transparent',
                    color: activeMode === 'onboarding' ? theme.accent : theme.textMuted,
                    fontWeight: 900,
                    fontSize: '13px',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '7px'
                  }}
                >
                  <Icon name="check" size={15} />
                  <span>2. Direkt Onboarding &amp; Paket wählen</span>
                </button>
              </div>
            )}

            {/* SCROLLBARER BODY */}
            <div style={{ padding: '20px 22px', overflowY: 'auto', flex: 1, textAlign: 'left' }}>
              {activeMode === 'callback' && !isMandatoryGate ? (
                /* =========================================================
                   TAB 1: 1-KLICK-TERMIN- & RÜCKRUFANFRAGE (PRIORITÄTS-LEAD)
                   ========================================================= */
                <form onSubmit={handleCallbackSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                  <div
                    style={{
                      padding: '12px 14px',
                      borderRadius: '10px',
                      background: 'rgba(16, 185, 129, 0.1)',
                      border: '1px solid rgba(16, 185, 129, 0.4)',
                      fontSize: '13px',
                      lineHeight: 1.5
                    }}
                  >
                    <strong style={{ color: '#10b981' }}>Persönliche Kurzberatung ohne Warteschleife:</strong>{' '}
                    Prüfen Sie kurz Ihre vorausgefüllten Kontaktdaten und klicken Sie auf Absenden. Ihre Anfrage geht sofort als Prioritäts-Lead an unsere Projektleitung (inkl. Klärung Ihrer E-Mail-/Mitarbeiter-Einbindung, Fax-Anbindung und Early-Bird-Konditionen).
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '12px' }}>
                    <div>
                      <label style={modalLabelStyle}>Ihr Name *</label>
                      <input
                        type="text"
                        required
                        value={cbName}
                        onChange={(e) => setCbName(e.target.value)}
                        placeholder="Vor- und Nachname"
                        style={modalInputStyle}
                      />
                    </div>
                    <div>
                      <label style={modalLabelStyle}>Unternehmen / Kanzlei</label>
                      <input
                        type="text"
                        value={cbCompany}
                        onChange={(e) => setCbCompany(e.target.value)}
                        placeholder="Firmenname"
                        style={modalInputStyle}
                      />
                    </div>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '12px' }}>
                    <div>
                      <label style={modalLabelStyle}>Telefonnummer für Rückruf *</label>
                      <input
                        type="text"
                        required
                        value={cbPhone}
                        onChange={(e) => setCbPhone(e.target.value)}
                        placeholder="+49 ..."
                        style={modalInputStyle}
                      />
                    </div>
                    <div>
                      <label style={modalLabelStyle}>Account-E-Mail</label>
                      <input
                        type="text"
                        readOnly
                        value={userEmail}
                        style={{ ...modalInputStyle, opacity: 0.75 }}
                      />
                    </div>
                  </div>

                  <div>
                    <label style={modalLabelStyle}>Wann passt Ihnen unser Rückruf am besten?</label>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                      {[
                        'Schnellstmöglich (Priorität)',
                        'Vormittags (09:00 – 12:00 Uhr)',
                        'Nachmittags (13:00 – 17:00 Uhr)',
                        'Spätnachmittag (ab 17:00 Uhr)'
                      ].map((slot) => (
                        <button
                          key={slot}
                          type="button"
                          onClick={() => setCbSlot(slot)}
                          style={{
                            padding: '7px 12px',
                            borderRadius: '999px',
                            border: cbSlot === slot ? '1.5px solid #10b981' : `1px solid ${theme.border}`,
                            background: cbSlot === slot ? 'rgba(16, 185, 129, 0.16)' : 'transparent',
                            color: cbSlot === slot ? '#10b981' : theme.textMain,
                            fontSize: '12px',
                            fontWeight: 800,
                            cursor: 'pointer'
                          }}
                        >
                          {slot}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label style={modalLabelStyle}>Optionale Frage / Schwerpunkt (z. B. Anzahl Mitarbeiter-Postfächer)</label>
                    <textarea
                      rows={3}
                      value={cbNote}
                      onChange={(e) => setCbNote(e.target.value)}
                      placeholder="Optional: z. B. Einbindung von 4 Mitarbeiter-E-Mail-Adressen, Übernahme bisheriger Test-Akten..."
                      style={{ ...modalInputStyle, resize: 'vertical' }}
                    />
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap', paddingTop: '6px' }}>
                    <button
                      type="button"
                      onClick={() => setActiveMode('onboarding')}
                      style={{
                        background: 'transparent',
                        border: 'none',
                        color: theme.accent,
                        fontSize: '12.5px',
                        fontWeight: 'bold',
                        textDecoration: 'underline',
                        cursor: 'pointer',
                        padding: 0
                      }}
                    >
                      Oder direkt Einrichtungs- &amp; Vertragsdaten ausfüllen →
                    </button>

                    <button
                      type="submit"
                      disabled={submitting}
                      style={{
                        background: '#10b981',
                        color: '#020617',
                        border: 'none',
                        borderRadius: '10px',
                        padding: '12px 22px',
                        fontSize: '14px',
                        fontWeight: 900,
                        cursor: submitting ? 'wait' : 'pointer',
                        boxShadow: '0 6px 18px rgba(16, 185, 129, 0.35)'
                      }}
                    >
                      {submitting ? 'Sende Prioritäts-Anfrage...' : 'Jetzt Rückruf mit Priorität anfordern'}
                    </button>
                  </div>
                </form>
              ) : (
                /* =========================================================
                   TAB 2: KOMBI-ONBOARDING (MANAGED SAAS vs. ENTERPRISE / BYOK)
                   ========================================================= */
                <form onSubmit={handleOnboardingSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
                  {/* PAKET-WEICHE */}
                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px', flexWrap: 'wrap', gap: '8px' }}>
                      <span style={{ fontSize: '13px', fontWeight: 900, color: theme.accent, textTransform: 'uppercase' }}>
                        1. Betriebsmodell / Paket wählen
                      </span>
                      {mandanten.length > 0 && (
                        <button
                          type="button"
                          onClick={applyFirstMandantToOnboarding}
                          style={{
                            background: 'transparent',
                            border: `1px dashed ${theme.accent}`,
                            color: theme.accent,
                            borderRadius: '6px',
                            padding: '4px 10px',
                            fontSize: '11.5px',
                            fontWeight: 800,
                            cursor: 'pointer'
                          }}
                        >
                          ↻ Firmendaten aus Reiter „WIR“ einfügen
                        </button>
                      )}
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '12px' }}>
                      {/* PAKET 1: MANAGED SAAS */}
                      <div
                        onClick={() => setSelectedPackage('saas_managed')}
                        style={{
                          padding: '14px 16px',
                          borderRadius: '12px',
                          border: selectedPackage === 'saas_managed' ? '2px solid #10b981' : `1px solid ${theme.border}`,
                          background: selectedPackage === 'saas_managed' ? 'rgba(16, 185, 129, 0.11)' : theme.inputBg,
                          cursor: 'pointer',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '6px'
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                          <strong style={{ fontSize: '14px', color: theme.textMain }}>
                            Paket 1: Managed SaaS (Done-for-You)
                          </strong>
                          <span style={{ background: '#10b981', color: '#020617', padding: '2px 8px', borderRadius: '999px', fontSize: '10.5px', fontWeight: 900 }}>
                            EMPFOHLEN
                          </span>
                        </div>
                        <div style={{ fontSize: '12.5px', color: theme.textMuted, lineHeight: 1.45 }}>
                          Mandantenisoliert auf unserer gewarteten Infrastruktur – inkl. Updates, Dual-KI, E-Mail-Inbound/Outbound &amp; Cloud-Fax-Setup. Keine eigenen API-Keys nötig.
                        </div>
                        <div style={{ marginTop: '4px', paddingTop: '8px', borderTop: `1px dashed ${theme.border}`, fontSize: '12px', color: theme.textMain, fontWeight: 700 }}>
                          • 3.500 € netto einmalige Komplett-Einrichtung<br />
                          • <span style={{ color: '#10b981' }}>Early-Bird (erste 20 Kunden): 6 Monate 0 €/Monat</span>, danach 250 € netto/Monat
                        </div>
                      </div>

                      {/* PAKET 2: ENTERPRISE / BYOK */}
                      <div
                        onClick={() => setSelectedPackage('enterprise_byok')}
                        style={{
                          padding: '14px 16px',
                          borderRadius: '12px',
                          border: selectedPackage === 'enterprise_byok' ? `2px solid ${theme.accent}` : `1px solid ${theme.border}`,
                          background: selectedPackage === 'enterprise_byok' ? 'rgba(0, 229, 255, 0.10)' : theme.inputBg,
                          cursor: 'pointer',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '6px'
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                          <strong style={{ fontSize: '14px', color: theme.textMain }}>
                            Paket 2: Enterprise / Eigenbetrieb (BYOK)
                          </strong>
                          <span style={{ border: `1px solid ${theme.accent}`, color: theme.accent, padding: '2px 8px', borderRadius: '999px', fontSize: '10.5px', fontWeight: 800 }}>
                            DEDIZIERT
                          </span>
                        </div>
                        <div style={{ fontSize: '12.5px', color: theme.textMuted, lineHeight: 1.45 }}>
                          Auslagerung auf eigene Cloud-/Datenbank-Instanz mit Ihren eigenen API-Schlüsseln (Gemini, Claude, Mail/SMTP, Storage). Ideal für größere Gruppen &amp; Kanzleien.
                        </div>
                        <div style={{ marginTop: '4px', paddingTop: '8px', borderTop: `1px dashed ${theme.border}`, fontSize: '12px', color: theme.textMain, fontWeight: 700 }}>
                          • Dediziertes Einzel-Deployment (Bring Your Own Key)<br />
                          • Individuelle Projekt- &amp; Wartungsvereinbarung
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* SEKTION 2: VERTRAGS- & RECHNUNGSDATEN */}
                  <div style={{ padding: '16px', borderRadius: '12px', background: theme.inputBg, border: `1px solid ${theme.border}`, display: 'flex', flexDirection: 'column', gap: '12px' }}>
                    <div style={{ fontSize: '13px', fontWeight: 900, color: theme.accent, textTransform: 'uppercase' }}>
                      2. Vertrags- &amp; Rechnungsstammdaten
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '10px' }}>
                      <div style={{ gridColumn: 'span 2' }}>
                        <label style={modalLabelStyle}>Unternehmens- / Kanzleiname *</label>
                        <input type="text" required value={companyName} onChange={(e) => setCompanyName(e.target.value)} placeholder="z. B. Muster GmbH" style={modalInputStyle} />
                      </div>
                      <div>
                        <label style={modalLabelStyle}>Rechtsform</label>
                        <select value={legalForm} onChange={(e) => setLegalForm(e.target.value)} style={modalInputStyle}>
                          {['GmbH', 'UG (haftungsbeschränkt)', 'GmbH & Co. KG', 'AG', 'Einzelunternehmen / Freiberufler', 'GbR / PartG', 'Sonstige'].map((rf) => (
                            <option key={rf} value={rf}>{rf}</option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '10px' }}>
                      <div>
                        <label style={modalLabelStyle}>Ansprechpartner (Vertrag) *</label>
                        <input type="text" required value={contactPerson} onChange={(e) => setContactPerson(e.target.value)} placeholder="Vor- und Nachname" style={modalInputStyle} />
                      </div>
                      <div>
                        <label style={modalLabelStyle}>Funktion / Rolle</label>
                        <input type="text" value={contactRole} onChange={(e) => setContactRole(e.target.value)} placeholder="z. B. Geschäftsführer" style={modalInputStyle} />
                      </div>
                      <div>
                        <label style={modalLabelStyle}>Telefonnummer *</label>
                        <input type="text" required value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+49 ..." style={modalInputStyle} />
                      </div>
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '10px' }}>
                      <div style={{ gridColumn: 'span 2' }}>
                        <label style={modalLabelStyle}>Straße &amp; Hausnummer *</label>
                        <input type="text" required value={billingStreet} onChange={(e) => setBillingStreet(e.target.value)} placeholder="Musterstraße 12" style={modalInputStyle} />
                      </div>
                      <div>
                        <label style={modalLabelStyle}>PLZ *</label>
                        <input type="text" required value={billingZip} onChange={(e) => setBillingZip(e.target.value)} placeholder="01067" style={modalInputStyle} />
                      </div>
                      <div>
                        <label style={modalLabelStyle}>Ort *</label>
                        <input type="text" required value={billingCity} onChange={(e) => setBillingCity(e.target.value)} placeholder="Dresden" style={modalInputStyle} />
                      </div>
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '10px' }}>
                      <div>
                        <label style={modalLabelStyle}>Rechnungs-E-Mail *</label>
                        <input type="text" required value={billingEmail} onChange={(e) => setBillingEmail(e.target.value)} placeholder="buchhaltung@firma.de" style={modalInputStyle} />
                      </div>
                      <div>
                        <label style={modalLabelStyle}>USt-IdNr. (optional)</label>
                        <input type="text" value={ustId} onChange={(e) => setUstId(e.target.value)} placeholder="DE123456789" style={modalInputStyle} />
                      </div>
                      <div>
                        <label style={modalLabelStyle}>Handelsregister (optional)</label>
                        <input type="text" value={handelsregister} onChange={(e) => setHandelsregister(e.target.value)} placeholder="HRB ..." style={modalInputStyle} />
                      </div>
                    </div>
                  </div>

                  {/* SEKTION 3: E-MAIL-EINRICHTUNG FÜR FIRMA & MITARBEITER (INKL. EXPLIZITER KUNDEN-ERKLÄRUNG) */}
                  <div style={{ padding: '16px', borderRadius: '12px', background: theme.inputBg, border: `1px solid ${theme.border}`, display: 'flex', flexDirection: 'column', gap: '12px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                      <span style={{ fontSize: '13px', fontWeight: 900, color: theme.accent, textTransform: 'uppercase' }}>
                        3. Eigene Firmen- &amp; Mitarbeiter-E-Mails im Cockpit
                      </span>
                      <button
                        type="button"
                        onClick={() => setShowEmailExplainBox((p) => !p)}
                        style={{
                          background: 'transparent',
                          border: `1px solid ${theme.border}`,
                          color: theme.textMuted,
                          borderRadius: '6px',
                          padding: '3px 9px',
                          fontSize: '11.5px',
                          fontWeight: 'bold',
                          cursor: 'pointer'
                        }}
                      >
                        {showEmailExplainBox ? 'Funktionsweise ausblenden ▲' : 'Wie funktioniert die E-Mail-Einbindung? ▼'}
                      </button>
                    </div>

                    {showEmailExplainBox && (
                      <div
                        style={{
                          padding: '12px 14px',
                          borderRadius: '8px',
                          background: isDarkMode ? 'rgba(14, 165, 233, 0.10)' : '#f0f9ff',
                          border: `1px dashed ${theme.accent}`,
                          fontSize: '12.5px',
                          lineHeight: 1.55,
                          color: theme.textMain
                        }}
                      >
                        <strong>So arbeiten Sie und Ihre Mitarbeiter nahtlos mit Ihren gewohnten Geschäfts-E-Mails:</strong>
                        <br />
                        • <strong>Empfang ohne Risiko für Ihr Hauptpostfach:</strong> Ihre bestehenden Postfächer (Outlook, Apple Mail, Gmail, Exchange) bleiben zu 100 % unverändert! Wir richten für Ihr Unternehmen / Ihre Mitarbeiter geschützte Annahme-Adressen ein. Über eine einfache Kopie-Weiterleitungsregel landen relevante E-Mails samt PDF-Anhängen zusätzlich automatisch in Ihrem SONAR-Posteingang zur Stück-für-Stück-Prüfung.
                        <br />
                        • <strong>Versand unter Ihrer eigenen Domain:</strong> Mit 3 kurzen DNS-Einträgen (SPF/DKIM) versenden Sie und Ihre Mitarbeiter direkt unter Ihrer echten Firmen-Adresse (z. B. <code>name@ihrefirma.de</code>). Alternativ ist auch ein sofortiger Start ohne DNS-Eingriff möglich (Anzeige Ihres Mitarbeiternamens + direkte Antwort-Zustellung an <code>name@ihrefirma.de</code>).
                      </div>
                    )}

                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '10px' }}>
                      <div>
                        <label style={modalLabelStyle}>Ihre geschäftliche Haupt-Domain</label>
                        <input
                          type="text"
                          value={primaryDomain}
                          onChange={(e) => setPrimaryDomain(e.target.value)}
                          placeholder="z. B. muster-gmbh.de"
                          style={modalInputStyle}
                        />
                      </div>
                      <div>
                        <label style={modalLabelStyle}>Gewünschter E-Mail-Versandmodus</label>
                        <select
                          value={emailOutboundMode}
                          onChange={(e) => setEmailOutboundMode(e.target.value)}
                          style={modalInputStyle}
                        >
                          <option value="custom_domain_dns">Echter Versand über @ihrefirma.de (inkl. DNS/DKIM-Setup durch uns)</option>
                          <option value="reply_to_masking">Sofort-Modus ohne DNS-Eingriff (Mitarbeitername + Antworten an @ihrefirma.de)</option>
                        </select>
                      </div>
                    </div>

                    <div>
                      <label style={modalLabelStyle}>Welche Mitarbeiter- / Abteilungs-Postfächer sollen angebunden werden?</label>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                        {desiredMailboxes.map((mb, idx) => (
                          <div key={idx} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr auto', gap: '8px', alignItems: 'center' }}>
                            <input
                              type="text"
                              value={mb.person_or_dept}
                              onChange={(e) => {
                                const val = e.target.value;
                                setDesiredMailboxes((prev) => prev.map((item, i) => (i === idx ? { ...item, person_or_dept: val } : item)));
                              }}
                              placeholder="Mitarbeiter / Abteilung (z. B. Buchhaltung)"
                              style={modalInputStyle}
                            />
                            <input
                              type="text"
                              value={mb.email}
                              onChange={(e) => {
                                const val = e.target.value;
                                setDesiredMailboxes((prev) => prev.map((item, i) => (i === idx ? { ...item, email: val } : item)));
                              }}
                              placeholder="name@ihrefirma.de"
                              style={modalInputStyle}
                            />
                            {desiredMailboxes.length > 1 && (
                              <button
                                type="button"
                                onClick={() => setDesiredMailboxes((prev) => prev.filter((_, i) => i !== idx))}
                                style={{
                                  background: 'transparent',
                                  border: '1px solid #ef4444',
                                  color: '#f87171',
                                  borderRadius: '6px',
                                  padding: '8px 10px',
                                  cursor: 'pointer',
                                  fontWeight: 'bold'
                                }}
                                title="Zeile entfernen"
                              >
                                ✕
                              </button>
                            )}
                          </div>
                        ))}
                        <div>
                          <button
                            type="button"
                            onClick={() => setDesiredMailboxes((prev) => [...prev, { person_or_dept: '', email: '' }])}
                            style={{
                              background: 'transparent',
                              border: `1px dashed ${theme.accent}`,
                              color: theme.accent,
                              borderRadius: '6px',
                              padding: '6px 12px',
                              fontSize: '12px',
                              fontWeight: 800,
                              cursor: 'pointer'
                            }}
                          >
                            + Weiteres Mitarbeiter-Postfach hinzufügen
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* SEKTION 4: CLOUD-FAX-EINRICHTUNG */}
                  <div style={{ padding: '16px', borderRadius: '12px', background: theme.inputBg, border: `1px solid ${theme.border}`, display: 'flex', flexDirection: 'column', gap: '10px' }}>
                    <div style={{ fontSize: '13px', fontWeight: 900, color: theme.accent, textTransform: 'uppercase' }}>
                      4. Cloud-Fax-Kennung (Direktversand mit qualifiziertem Sendebericht)
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '10px' }}>
                      <div>
                        <label style={modalLabelStyle}>Gewünschte Fax-Kopfzeile (Absendername)</label>
                        <input
                          type="text"
                          value={desiredFaxSenderName}
                          onChange={(e) => setDesiredFaxSenderName(e.target.value)}
                          placeholder="z. B. Muster GmbH"
                          style={modalInputStyle}
                        />
                      </div>
                      <div>
                        <label style={modalLabelStyle}>Vorhandene Faxnummer (falls vorhanden)</label>
                        <input
                          type="text"
                          value={existingFaxNumber}
                          onChange={(e) => setExistingFaxNumber(e.target.value)}
                          placeholder="z. B. 0351 ..."
                          style={modalInputStyle}
                        />
                      </div>
                    </div>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12.5px', cursor: 'pointer', marginTop: '2px' }}>
                      <input
                        type="checkbox"
                        checked={needsNewFaxNumber}
                        onChange={(e) => setNeedsNewFaxNumber(e.target.checked)}
                        style={{ width: '16px', height: '16px', accentColor: theme.accent }}
                      />
                      <span>Wir haben noch keine eigene Faxnummer – bitte im Rahmen der Einrichtung eine Cloud-Faxnummer bereitstellen.</span>
                    </label>
                  </div>

                  {/* SEKTION 5 (EXKLUSIV BEI PAKET 2: ENTERPRISE / BYOK) */}
                  {selectedPackage === 'enterprise_byok' && (
                    <div
                      style={{
                        padding: '16px',
                        borderRadius: '12px',
                        background: isDarkMode ? 'rgba(0, 229, 255, 0.06)' : '#f0f9ff',
                        border: `1.5px solid ${theme.accent}`,
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '12px'
                      }}
                    >
                      <div style={{ fontSize: '13px', fontWeight: 900, color: theme.accent, textTransform: 'uppercase' }}>
                        5. Enterprise / BYOK – Technische Infrastruktur &amp; API-Anbindung
                      </div>

                      <div>
                        <label style={modalLabelStyle}>Wie möchten Sie Ihre API-Schlüssel übergeben?</label>
                        <select
                          value={byokTransferMode}
                          onChange={(e) => setByokTransferMode(e.target.value)}
                          style={modalInputStyle}
                        >
                          <option value="in_onboarding_call">Sicher im gemeinsamen Technik-Onboarding direkt in unseren Vault eintragen (Empfohlen)</option>
                          <option value="direct_entry">Bereits vorhandene Eckdaten / Tokens direkt hier hinterlegen</option>
                        </select>
                      </div>

                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '10px' }}>
                        <div>
                          <label style={modalLabelStyle}>Gewünschte KI-Engines</label>
                          <select value={byokAiProvider} onChange={(e) => setByokAiProvider(e.target.value)} style={modalInputStyle}>
                            <option value="gemini_and_claude">Google Gemini Pro + Anthropic Claude Sonnet (Dual)</option>
                            <option value="gemini_only">Nur Google Gemini API (Vertex / AI Studio)</option>
                            <option value="claude_only">Nur Anthropic Claude API</option>
                          </select>
                        </div>
                        <div>
                          <label style={modalLabelStyle}>E-Mail-Gateway (BYOK)</label>
                          <input type="text" value={byokMailProvider} onChange={(e) => setByokMailProvider(e.target.value)} placeholder="Resend / Eigener SMTP" style={modalInputStyle} />
                        </div>
                        <div>
                          <label style={modalLabelStyle}>Fax-Gateway (BYOK)</label>
                          <input type="text" value={byokFaxProvider} onChange={(e) => setByokFaxProvider(e.target.value)} placeholder="Simple-Fax / Sipgate" style={modalInputStyle} />
                        </div>
                      </div>

                      {byokTransferMode === 'direct_entry' && (
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '10px' }}>
                          <div>
                            <label style={modalLabelStyle}>Eigene Supabase-Projekt-URL (falls schon angelegt)</label>
                            <input type="text" value={byokSupabaseUrl} onChange={(e) => setByokSupabaseUrl(e.target.value)} placeholder="https://xyz.supabase.co" style={modalInputStyle} />
                          </div>
                          <div>
                            <label style={modalLabelStyle}>Resend API-Key / SMTP-Host (optional)</label>
                            <input type="password" value={byokMailApiOrHost} onChange={(e) => setByokMailApiOrHost(e.target.value)} placeholder="re_... oder smtp.firma.de" style={modalInputStyle} />
                          </div>
                          <div>
                            <label style={modalLabelStyle}>Google Gemini API-Key (optional)</label>
                            <input type="password" value={byokGeminiKey} onChange={(e) => setByokGeminiKey(e.target.value)} placeholder="AIza..." style={modalInputStyle} />
                          </div>
                          <div>
                            <label style={modalLabelStyle}>Anthropic Claude API-Key (optional)</label>
                            <input type="password" value={byokClaudeKey} onChange={(e) => setByokClaudeKey(e.target.value)} placeholder="sk-ant-..." style={modalInputStyle} />
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* SEKTION 6: TESTDATEN-ÜBERNAHME & VERBINDLICHE ABSENDUNG */}
                  <div style={{ padding: '16px', borderRadius: '12px', background: theme.inputBg, border: `1px solid ${theme.border}`, display: 'flex', flexDirection: 'column', gap: '12px' }}>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '10px' }}>
                      <div>
                        <label style={modalLabelStyle}>Was soll mit Ihren bisherigen Test-Akten passieren?</label>
                        <select value={keepDemoDataWish} onChange={(e) => setKeepDemoDataWish(e.target.value)} style={modalInputStyle}>
                          <option value="behalten">Eigene Akten &amp; Stammdaten nahtlos in die Vollversion übernehmen</option>
                          <option value="frisch_starten">Test-Daten vor Produktivstart bereinigen (sauber bei 0001 starten)</option>
                        </select>
                      </div>
                      <div>
                        <label style={modalLabelStyle}>Ergänzende Hinweise zur Einrichtung (optional)</label>
                        <input
                          type="text"
                          value={customerNotes}
                          onChange={(e) => setCustomerNotes(e.target.value)}
                          placeholder="z. B. Wunschtermin für kurze Team-Einweisung..."
                          style={modalInputStyle}
                        />
                      </div>
                    </div>

                    <label style={{ display: 'flex', alignItems: 'center', gap: '10px', fontSize: '12.5px', cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={avvRequested}
                        onChange={(e) => setAvvRequested(e.target.checked)}
                        style={{ width: '16px', height: '16px', accentColor: '#10b981', flexShrink: 0 }}
                      />
                      <span>Auftragsverarbeitungsvertrag (AVV gem. Art. 28 DSGVO) bitte zusammen mit den Vertragsunterlagen zusenden.</span>
                    </label>

                    <label
                      style={{
                        display: 'flex',
                        alignItems: 'flex-start',
                        gap: '10px',
                        padding: '12px',
                        borderRadius: '8px',
                        background: agbAccepted ? 'rgba(16, 185, 129, 0.12)' : 'rgba(245, 158, 11, 0.10)',
                        border: agbAccepted ? '1px solid #10b981' : '1px solid #f59e0b',
                        fontSize: '12.5px',
                        fontWeight: 700,
                        lineHeight: 1.5,
                        cursor: 'pointer'
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={agbAccepted}
                        onChange={(e) => setAgbAccepted(e.target.checked)}
                        style={{ marginTop: '3px', width: '18px', height: '18px', accentColor: '#10b981', flexShrink: 0 }}
                      />
                      <span>
                        Ich übermittle diese Angaben verbindlich zur Erstellung der Vertrags-/Rechnungsunterlagen für das gewählte Paket. Die technische Einrichtung von E-Mail, Fax und Vollzugang erfolgt unmittelbar nach Freigabe bzw. Zahlungseingang.
                      </span>
                    </label>
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', flexWrap: 'wrap' }}>
                    {!isMandatoryGate && (
                      <button
                        type="button"
                        onClick={() => setIsModalOpen(false)}
                        style={{
                          background: 'transparent',
                          border: `1px solid ${theme.border}`,
                          color: theme.textMuted,
                          borderRadius: '10px',
                          padding: '11px 18px',
                          fontSize: '13px',
                          fontWeight: 'bold',
                          cursor: 'pointer'
                        }}
                      >
                        Später fortsetzen
                      </button>
                    )}

                    <button
                      type="submit"
                      disabled={submitting}
                      style={{
                        background: '#10b981',
                        color: '#020617',
                        border: 'none',
                        borderRadius: '10px',
                        padding: '12px 24px',
                        fontSize: '14px',
                        fontWeight: 900,
                        cursor: submitting ? 'wait' : 'pointer',
                        boxShadow: '0 6px 18px rgba(16, 185, 129, 0.35)'
                      }}
                    >
                      {submitting ? 'Übermittle Onboarding-Daten...' : 'Onboarding verbindlich absenden & Einrichtung anstoßen'}
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}

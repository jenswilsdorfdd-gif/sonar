// src/OnboardingConversionModal.jsx
// DEMO-CONVERSION-BANNER (AB 5 AKTEN), 10-AKTEN-WEICHE, 1-KLICK-PRIORITÄTS-RÜCKRUF &
// KOMBI-ONBOARDING-FORMULAR (DATENTECHNISCH + TECHNISCH GEBÜNDELT: TARIF, FIRMEN-LOGO, E-MAIL, CLOUD-FAX, BÜRO-SCANNER & BYOK)
// Speichert zentral in public.customer_onboarding (für das Management-Cockpit),
// synchronisiert das Firmen-Logo & Stammdaten nach public.mandanten (für MEINE FIRMA & Header-Badge),
// erzeugt sofort ein Prioritäts-Ticket im Support-Center und versendet E-Mail-Alarm via sonar-send-email.

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { supabase } from './supabaseClient';
import Icon from './Icon';
import { getActiveLegalOperator } from './config/sonarLegalConfig';
import { isFullAccessSession } from './config/authRoles';

const DEMO_BANNER_THRESHOLD = 5;
const DEMO_HARD_LIMIT = 10;
const MAX_LOGO_SIZE_BYTES = 2 * 1024 * 1024; // 2 MB

const DEFAULT_SAAS_TIERS = {
  bronze: {
    id: 'bronze',
    name: 'Bronze (Standard)',
    badge: '1 ZUGANG • EINZEL-KMU',
    regularPrice: 250,
    promoPrice: 125,
    promoMonths: 6,
    setupFee: 3500,
    includedSeats: 1,
    maxCompanies: 1,
    maxMailboxes: 3,
    warroomLimit: 20,
    scanLimit: 150,
    faxPagesLimit: 100,
    dedicatedFaxIncluded: false,
    subtitle: 'Ideal für Einzelunternehmen, Freiberufler & KMU mit 1 Zugang (+50 €/Mo. je Extra-Zugang).'
  },
  silber: {
    id: 'silber',
    name: 'Silber (Business)',
    badge: 'BIS 3 ZUGÄNGE • TIPP',
    regularPrice: 450,
    promoPrice: 225,
    promoMonths: 6,
    setupFee: 3500,
    includedSeats: 3,
    maxCompanies: 3,
    maxMailboxes: 8,
    warroomLimit: 40,
    scanLimit: 400,
    faxPagesLimit: 300,
    dedicatedFaxIncluded: false,
    subtitle: 'Für Wachstums-KMU, Verwaltungen & Teams mit bis zu 3 Zugängen.'
  },
  gold: {
    id: 'gold',
    name: 'Gold (Gruppe)',
    badge: 'BIS 10 ZUGÄNGE + FAX-NR.',
    regularPrice: 750,
    promoPrice: 375,
    promoMonths: 6,
    setupFee: 3500,
    includedSeats: 10,
    maxCompanies: 10,
    maxMailboxes: 20,
    warroomLimit: 80,
    scanLimit: 800,
    faxPagesLimit: 500,
    dedicatedFaxIncluded: true,
    subtitle: 'Für Unternehmensgruppen, Holdings & größere Teams mit bis zu 10 Zugängen.'
  }
};

const SCANNER_MODE_LABELS = {
  scan_to_email: 'Büro-Scanner / MFP via Scan-to-Email an SONAR-Annahmeadresse',
  cockpit_upload: 'Direkter PDF-/Foto-Upload im Cockpit (inkl. Vorab-Schwärzung)',
  both: 'Kombiniert (Büro-Scanner via Scan-to-Email + direkter Upload)',
  none: 'Kein Papier-Scanner nötig (rein digitaler Workflow)'
};

function mapOnboardingLegalFormToCompliance(rawLegalForm) {
  const lf = String(rawLegalForm || '').trim();
  if (lf === 'UG (haftungsbeschränkt)') return 'UG';
  if (lf === 'Einzelunternehmen / Freiberufler') return 'Einzelunternehmen';
  if (lf === 'GbR / PartG') return 'GbR';
  return lf || 'GmbH';
}

export default function OnboardingConversionModal({
  session,
  theme,
  isDarkMode,
  akten = [],
  mandanten = [],
  ladeDaten,
  showToast
}) {
  const hasFullAccess = isFullAccessSession(session);
  const userId = session?.user?.id || null;
  const userEmail = (session?.user?.email || '').trim().toLowerCase();
  const legalOp = getActiveLegalOperator();

  // --- CONVERSION-, TARIF- & ONBOARDING-SERVERSTATUS ---
  const [loadedOnce, setLoadedOnce] = useState(false);
  const [serverDemoCount, setServerDemoCount] = useState(0);
  const [onboardingRow, setOnboardingRow] = useState(null);
  const [tierCatalog, setTierCatalog] = useState(DEFAULT_SAAS_TIERS);

  // --- UI-STEUERUNG (MODAL & AKTIVER TAB: 'callback' | 'onboarding') ---
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [activeMode, setActiveMode] = useState('callback');
  const [submitting, setSubmitting] = useState(false);
  const [desktopHelpSplit, setDesktopHelpSplit] = useState(false);
  const [pendingFocusSection, setPendingFocusSection] = useState(null);
  const techSetupSectionRef = useRef(null);

  // --- TAB 1: 1-KLICK-BERATUNGSTERMIN / RÜCKRUF (PRIORITÄTS-LEAD) ---
  const [cbName, setCbName] = useState('');
  const [cbCompany, setCbCompany] = useState('');
  const [cbPhone, setCbPhone] = useState('');
  const [cbSlot, setCbSlot] = useState('Schnellstmöglich (Priorität)');
  const [cbNote, setCbNote] = useState('');

  // --- TAB 2: KOMBI-ONBOARDING (MANAGED SAAS BRONZE/SILBER/GOLD vs. ENTERPRISE / BYOK) ---
  const [selectedPackage, setSelectedPackage] = useState('saas_managed'); // 'saas_managed' | 'enterprise_byok'
  const [selectedSaasTier, setSelectedSaasTier] = useState('bronze'); // 'bronze' | 'silber' | 'gold'
  // Angebots-Variante gemäß Block C:
  // 'fruehbucher_50pct' = 3.500 € Setup + -50 % Mon. 1–6 (bis 15.01.2027, 12 Mo. Mindestlaufzeit)
  // 'flex_monthly'      = 3.500 € Setup + Regulärpreis ab Mon. 1 (ab Monat 1 monatlich kündbar)
  // 'beta_tester_10'    = 0 € Setup + -50 % Mon. 1–6 (erste 10 SC Beta-Tester, 12 Mo. Mindestlaufzeit)
  const [offerVariant, setOfferVariant] = useState('fruehbucher_50pct');
  const [partnerRef, setPartnerRef] = useState('');

  const promo50Pct6m = offerVariant === 'fruehbucher_50pct' || offerVariant === 'beta_tester_10';

  // Vertrags- & Rechnungsdaten inkl. organischem Firmen-Logo-Upload
  const [companyName, setCompanyName] = useState('');
  const [legalForm, setLegalForm] = useState('GmbH');
  const [companyLogoUrl, setCompanyLogoUrl] = useState('');
  const [logoUploading, setLogoUploading] = useState(false);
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

  // Fax- & Büro-Scanner-Wünsche (Technisches Onboarding)
  const [desiredFaxSenderName, setDesiredFaxSenderName] = useState('');
  const [existingFaxNumber, setExistingFaxNumber] = useState('');
  const [needsNewFaxNumber, setNeedsNewFaxNumber] = useState(false);
  const [scannerMode, setScannerMode] = useState('scan_to_email'); // 'scan_to_email' | 'cockpit_upload' | 'both' | 'none'
  const [scannerDeviceHint, setScannerDeviceHint] = useState('');

  // Paket 2: Enterprise / BYOK Felder (Security-by-Design: keine Klartext-API-Keys in der DB)
  const [byokTransferMode, setByokTransferMode] = useState('in_onboarding_call'); // 'in_onboarding_call' | 'encrypted_transfer'
  const [byokAiProvider, setByokAiProvider] = useState('gemini_and_claude');
  const [byokSupabaseUrl, setByokSupabaseUrl] = useState('');
  const [byokMailProvider, setByokMailProvider] = useState('Resend / Eigener SMTP');
  const [byokFaxProvider, setByokFaxProvider] = useState('Simple-Fax / Sipgate');
  const [byokReadyGemini, setByokReadyGemini] = useState(false);
  const [byokReadyClaude, setByokReadyClaude] = useState(false);
  const [byokReadyMail, setByokReadyMail] = useState(false);
  const [byokReadyFax, setByokReadyFax] = useState(false);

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

  // Synchronisiert optional live die Werte aus public.saas_tier_catalog (Single Source of Truth)
  useEffect(() => {
    if (!userId || hasFullAccess) return;
    let active = true;
    supabase
      .from('saas_tier_catalog')
      .select('*')
      .in('tier_id', ['bronze', 'silber', 'gold'])
      .then(({ data, error }) => {
        if (!active || error || !Array.isArray(data) || data.length === 0) return;
        setTierCatalog((prev) => {
          const next = { ...prev };
          data.forEach((row) => {
            if (next[row.tier_id]) {
              const dbSetup = Number(row.setup_fee_eur ?? next[row.tier_id].setupFee);
              next[row.tier_id] = {
                ...next[row.tier_id],
                name: row.display_name || next[row.tier_id].name,
                regularPrice: Number(row.regular_price_eur ?? next[row.tier_id].regularPrice),
                promoPrice: Number(row.promo_50pct_price_eur ?? next[row.tier_id].promoPrice),
                promoMonths: Number(row.promo_months ?? next[row.tier_id].promoMonths),
                setupFee: dbSetup > 0 ? dbSetup : 3500,
                maxCompanies: Number(row.max_companies ?? next[row.tier_id].maxCompanies),
                maxMailboxes: Number(row.max_mailboxes ?? next[row.tier_id].maxMailboxes),
                warroomLimit: Number(row.warroom_monthly_limit ?? next[row.tier_id].warroomLimit),
                scanLimit: Number(row.scan_monthly_limit ?? next[row.tier_id].scanLimit),
                faxPagesLimit: Number(row.fax_pages_monthly_limit ?? next[row.tier_id].faxPagesLimit),
                dedicatedFaxIncluded: Boolean(row.dedicated_fax_number_included)
              };
            }
          });
          return next;
        });
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [userId, hasFullAccess]);

  // Eigene echte Akten im Frontend (ohne schreibgeschützte MUSTER-Showcase-Akten)
  const ownLocalAktenCount = Array.isArray(akten)
    ? akten.filter((a) => !a?.is_demo_showcase).length
    : 0;

  const effectiveDemoCount = Math.max(serverDemoCount, ownLocalAktenCount);
  const activeTierSpec = tierCatalog[selectedSaasTier] || tierCatalog.bronze;
  const activeSetupFee = offerVariant === 'beta_tester_10' ? 0 : (activeTierSpec.setupFee || 3500);

  // Vorbefüllung aus gespeichertem Onboarding-Datensatz, B2B-Anfrage, MEINE FIRMA & Auth-Metadaten
  const hydrateFormFields = useCallback(
    (prefillObj = {}, existingRow = null) => {
      const meta = session?.user?.user_metadata || {};
      const nonPrivMandanten = Array.isArray(mandanten)
        ? mandanten.filter((m) => String(m?.compliance_profile?.rechtsform || '').toLowerCase() !== 'privat')
        : [];
      const firstMandant =
        nonPrivMandanten[0] || (Array.isArray(mandanten) && mandanten.length > 0 ? mandanten[0] : null);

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

      const fallbackLogo =
        existingRow?.byok_config?.company_logo_url ||
        firstMandant?.logo_url ||
        firstMandant?.compliance_profile?.logo_url ||
        '';

      setCbName((prev) => prev || fallbackName);
      setCbCompany((prev) => prev || fallbackCompany);
      setCbPhone((prev) => prev || fallbackPhone);
      if (existingRow?.callback_preferred_slot) setCbSlot(existingRow.callback_preferred_slot);
      if (existingRow?.callback_note) setCbNote(existingRow.callback_note);

      setPartnerRef((prev) => prev || fallbackRef);
      if (existingRow?.selected_package) setSelectedPackage(existingRow.selected_package);
      if (existingRow?.saas_tier && ['bronze', 'silber', 'gold'].includes(existingRow.saas_tier)) {
        setSelectedSaasTier(existingRow.saas_tier);
      } else if (nonPrivMandanten.length > 3 && !existingRow?.saas_tier) {
        setSelectedSaasTier('gold');
      } else if (nonPrivMandanten.length > 1 && !existingRow?.saas_tier) {
        setSelectedSaasTier('silber');
      }

      const savedVariant = existingRow?.pricing_summary?.offer_variant;
      if (savedVariant && ['fruehbucher_50pct', 'flex_monthly', 'beta_tester_10'].includes(savedVariant)) {
        setOfferVariant(savedVariant);
      } else if (typeof existingRow?.promo_50pct_6m === 'boolean') {
        setOfferVariant(existingRow.promo_50pct_6m ? 'fruehbucher_50pct' : 'flex_monthly');
      }

      setCompanyName((prev) => prev || fallbackCompany);
      if (existingRow?.legal_form) setLegalForm(existingRow.legal_form);
      if (fallbackLogo) setCompanyLogoUrl((prev) => prev || fallbackLogo);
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
        if (typeof bc.company_logo_url === 'string' && bc.company_logo_url.trim()) {
          setCompanyLogoUrl((prev) => prev || bc.company_logo_url.trim());
        }
        if (bc.scanner_setup && typeof bc.scanner_setup === 'object') {
          if (bc.scanner_setup.mode && SCANNER_MODE_LABELS[bc.scanner_setup.mode]) {
            setScannerMode(bc.scanner_setup.mode);
          }
          if (typeof bc.scanner_setup.device_hint === 'string') {
            setScannerDeviceHint(bc.scanner_setup.device_hint);
          }
        }
        if (bc.transfer_mode) {
          setByokTransferMode(
            bc.transfer_mode === 'direct_entry' ? 'encrypted_transfer' : bc.transfer_mode
          );
        }
        if (bc.ai_provider) setByokAiProvider(bc.ai_provider);
        if (bc.supabase_url) setByokSupabaseUrl(bc.supabase_url);
        if (bc.mail_provider) setByokMailProvider(bc.mail_provider);
        if (bc.fax_provider) setByokFaxProvider(bc.fax_provider);
        if (bc.readiness && typeof bc.readiness === 'object') {
          setByokReadyGemini(Boolean(bc.readiness.gemini_ready));
          setByokReadyClaude(Boolean(bc.readiness.claude_ready));
          setByokReadyMail(Boolean(bc.readiness.mail_ready));
          setByokReadyFax(Boolean(bc.readiness.fax_ready));
        }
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

  // Globaler Event-Listener (ermöglicht Öffnen bei 10/10 Demo-Limit, Tarif-Upgrade oder direktem Technik-Sprung aus SaasSetupAssistantBar)
  useEffect(() => {
    if (typeof window === 'undefined' || hasFullAccess) return;
    const handleOpenEvent = (ev) => {
      const requestedMode = ev?.detail?.mode === 'onboarding' ? 'onboarding' : 'callback';
      if (ev?.detail?.tier && ['bronze', 'silber', 'gold'].includes(ev.detail.tier)) {
        setSelectedPackage('saas_managed');
        setSelectedSaasTier(ev.detail.tier);
      }
      if (ev?.detail?.focusSection === 'tech_setup') {
        setActiveMode('onboarding');
        setPendingFocusSection('tech_setup');
      } else {
        setActiveMode(requestedMode);
        setPendingFocusSection(null);
      }
      setIsModalOpen(true);
    };
    window.addEventListener('sonar:open-upgrade-modal', handleOpenEvent);
    return () => window.removeEventListener('sonar:open-upgrade-modal', handleOpenEvent);
  }, [hasFullAccess]);

  // Sanftes Scrollen zum Technik-Block (Fax / Büro-Scanner / BYOK), wenn gezielt aus dem Assistenten geöffnet
  useEffect(() => {
    if (!isModalOpen || activeMode !== 'onboarding' || pendingFocusSection !== 'tech_setup') return;
    const timer = window.setTimeout(() => {
      if (techSetupSectionRef.current) {
        techSetupSectionRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
      setPendingFocusSection(null);
    }, 120);
    return () => window.clearTimeout(timer);
  }, [isModalOpen, activeMode, pendingFocusSection]);

  // Einmalige sanfte Öffnung der Gesprächs-/Upgrade-Weiche beim erstmaligen Erreichen von 10/10 Akten
  useEffect(() => {
    if (!loadedOnce || hasFullAccess || !userId) return;
    const isAlreadyLive =
      onboardingRow?.lead_status === 'aktiv' || onboardingRow?.lead_status === 'eingerichtet';
    const alreadyActed = Boolean(
      isAlreadyLive || onboardingRow?.onboarding_completed || onboardingRow?.callback_requested
    );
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

  // Synchronisiert das Firmen-Logo (und ggf. die Basis-Firmendaten) direkt in public.mandanten für MEINE FIRMA & den Header-Badge
  const syncLogoAndCompanyToMandanten = useCallback(
    async ({ logoUrlToSave, createIfMissing = false }) => {
      if (!userId) return;
      try {
        const cleanLogo = String(logoUrlToSave || '').trim();
        const { data: rows, error } = await supabase
          .from('mandanten')
          .select('*')
          .eq('user_id', userId)
          .order('created_at', { ascending: true });

        if (error) return;

        const list = Array.isArray(rows) ? rows : [];
        const targetNameLow = companyName.trim().toLowerCase();
        const nonPrivateRows = list.filter(
          (r) => String(r?.compliance_profile?.rechtsform || '').trim().toLowerCase() !== 'privat'
        );
        const targetRow =
          (targetNameLow
            ? list.find((r) => String(r?.firmenname || '').trim().toLowerCase() === targetNameLow)
            : null) ||
          nonPrivateRows[0] ||
          list[0] ||
          null;

        if (targetRow) {
          const existingCp =
            targetRow.compliance_profile && typeof targetRow.compliance_profile === 'object'
              ? targetRow.compliance_profile
              : {};
          const updatedCp = {
            ...existingCp,
            logo_url: cleanLogo || null
          };
          await supabase
            .from('mandanten')
            .update({ compliance_profile: updatedCp })
            .eq('id', targetRow.id)
            .eq('user_id', userId);
        } else if (createIfMissing && companyName.trim()) {
          const composedAddr = [
            billingStreet.trim(),
            [billingZip.trim(), billingCity.trim()].filter(Boolean).join(' ')
          ]
            .filter(Boolean)
            .join(', ');

          const initialCp = {
            rechtsform: mapOnboardingLegalFormToCompliance(legalForm),
            compliance_disabled: false,
            wz_code: '70.22.0',
            wz_label: '70.22.0 – Unternehmensberatung, Management, Agentur & Verwaltung',
            logo_url: cleanLogo || null,
            last_pulse_check_at: new Date().toISOString()
          };

          await supabase.from('mandanten').insert([
            {
              user_id: userId,
              firmenname: companyName.trim(),
              ansprechpartner: contactPerson.trim() || null,
              adresse: composedAddr || null,
              telefon: phone.trim() || null,
              fax: existingFaxNumber.trim() || null,
              email: billingEmail.trim().toLowerCase() || userEmail || null,
              ust_id: ustId.trim() || null,
              steuernummer: steuernummer.trim() || null,
              handelsregister: handelsregister.trim() || null,
              compliance_profile: initialCp
            }
          ]);
        }

        if (typeof ladeDaten === 'function') {
          await ladeDaten();
        } else if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('sonar:mandanten-updated'));
        }
      } catch (syncErr) {
        console.warn('Hinweis bei Mandanten-Logo-Synchronisation:', syncErr);
      }
    },
    [
      userId,
      companyName,
      billingStreet,
      billingZip,
      billingCity,
      legalForm,
      contactPerson,
      phone,
      existingFaxNumber,
      billingEmail,
      userEmail,
      ustId,
      steuernummer,
      handelsregister,
      ladeDaten
    ]
  );

  // Organischer Firmen-Logo-Upload (PNG, JPG, WebP, SVG bis 2 MB) in den bestehenden Bucket 'dokumente'
  const handleCompanyLogoUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file || !userId) return;

    const isAllowedImage =
      /^image\/(png|jpeg|jpg|webp|svg\+xml)$/i.test(file.type) ||
      /\.(png|jpe?g|webp|svg)$/i.test(file.name);

    if (!isAllowedImage) {
      if (typeof showToast === 'function') {
        showToast('Bitte wähle eine Bilddatei im Format PNG, JPG, WebP oder SVG für das Firmen-Logo.', 'warning');
      }
      e.target.value = '';
      return;
    }

    if (file.size > MAX_LOGO_SIZE_BYTES) {
      if (typeof showToast === 'function') {
        showToast('Das Firmen-Logo darf maximal 2 MB groß sein.', 'warning');
      }
      e.target.value = '';
      return;
    }

    setLogoUploading(true);
    try {
      const safeName = file.name.replace(/[^a-zA-Z0-9.-]/g, '_');
      const storagePath = `logos/logo_${userId.slice(0, 8)}_${Date.now()}_${safeName}`;
      const { error: uploadErr } = await supabase.storage
        .from('dokumente')
        .upload(storagePath, file, { upsert: true, contentType: file.type || undefined });

      if (uploadErr) throw new Error(uploadErr.message);

      const { data: pubData } = supabase.storage.from('dokumente').getPublicUrl(storagePath);
      const publicLogoUrl = String(pubData?.publicUrl || '').trim();
      if (!publicLogoUrl) throw new Error('Öffentliche Logo-URL konnte nicht erzeugt werden.');

      setCompanyLogoUrl(publicLogoUrl);

      // Falls bereits eine Firma unter MEINE FIRMA existiert, sofort live spiegeln (speist direkt den Header-Badge)
      if (Array.isArray(mandanten) && mandanten.length > 0) {
        await syncLogoAndCompanyToMandanten({ logoUrlToSave: publicLogoUrl, createIfMissing: false });
      }

      if (typeof showToast === 'function') {
        showToast('Firmen-Logo hochgeladen und für Ihr Cockpit hinterlegt.', 'success');
      }
    } catch (err) {
      console.error('Fehler beim Logo-Upload im Onboarding:', err);
      if (typeof showToast === 'function') {
        showToast('Logo-Upload fehlgeschlagen: ' + (err.message || err), 'error');
      }
    } finally {
      setLogoUploading(false);
      e.target.value = '';
    }
  };

  const handleRemoveCompanyLogo = async () => {
    setCompanyLogoUrl('');
    if (Array.isArray(mandanten) && mandanten.length > 0) {
      await syncLogoAndCompanyToMandanten({ logoUrlToSave: '', createIfMissing: false });
    }
    if (typeof showToast === 'function') {
      showToast('Firmen-Logo entfernt (Cockpit-Kopfzeile nutzt wieder Initialen).', 'success');
    }
  };

  // 1-Klick-Übernahme vorhandener Stammdaten aus dem Reiter "MEINE FIRMA"
  const applyFirstMandantToOnboarding = () => {
    if (!Array.isArray(mandanten) || mandanten.length === 0) return;
    const nonPriv = mandanten.filter(
      (x) => String(x?.compliance_profile?.rechtsform || '').toLowerCase() !== 'privat'
    );
    const m = nonPriv[0] || mandanten[0];
    if (m.firmenname) setCompanyName(m.firmenname);
    if (m.ansprechpartner) setContactPerson(m.ansprechpartner);
    if (m.telefon) setPhone(m.telefon);
    if (m.email) setBillingEmail(m.email);
    if (m.ust_id) setUstId(m.ust_id);
    if (m.steuernummer) setSteuernummer(m.steuernummer);
    if (m.handelsregister) setHandelsregister(m.handelsregister);
    if (m.fax) setExistingFaxNumber(m.fax);
    if (m.firmenname && !desiredFaxSenderName) setDesiredFaxSenderName(m.firmenname);
    const existingLogo = m.logo_url || m?.compliance_profile?.logo_url || '';
    if (existingLogo) setCompanyLogoUrl(existingLogo);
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
      showToast(`Stammdaten von „${m.firmenname}“ aus MEINE FIRMA übernommen.`, 'success');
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

    // 1. Direkt in public.support_tickets eintragen (lässt Support-Badge bei Nico & Jens sofort aufleuchten)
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
        'PRIORITÄTS-LEAD: BERATUNGSTERMIN / RÜCKRUF ANGEFORDERT',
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

  // --- SUBMIT TAB 2: KOMBI-ONBOARDING (MANAGED SAAS BRONZE/SILBER/GOLD ODER ENTERPRISE / BYOK) ---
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

      const isEnterprise = selectedPackage === 'enterprise_byok';
      const effectiveSaasTier = isEnterprise ? 'enterprise_byok' : selectedSaasTier;
      const tierObj = tierCatalog[selectedSaasTier] || tierCatalog.bronze;
      const isBeta10 = !isEnterprise && offerVariant === 'beta_tester_10';
      const effectiveSetupFee = isEnterprise ? 24000 : isBeta10 ? 0 : (tierObj.setupFee || 3500);
      const bindingMonths = isEnterprise ? 12 : promo50Pct6m ? 12 : 1;

      // Scanner-/Papierpost-Setup & Firmen-Logo werden zentral in byok_config gesichert (keine DB-Migration nötig)
      const scannerSetupObj = {
        mode: scannerMode,
        device_hint: scannerDeviceHint.trim() || null,
        updated_at: nowIso
      };

      const cleanLogoUrl = companyLogoUrl.trim() || null;

      // Security-by-Design: keinerlei Klartext-API-Keys oder Passwörter in der Datenbank
      const byokPayload = isEnterprise
        ? {
            transfer_mode: byokTransferMode,
            ai_provider: byokAiProvider,
            supabase_url: byokSupabaseUrl.trim() || null,
            mail_provider: byokMailProvider.trim() || null,
            fax_provider: byokFaxProvider.trim() || null,
            readiness: {
              gemini_ready: Boolean(byokReadyGemini),
              claude_ready: Boolean(byokReadyClaude),
              mail_ready: Boolean(byokReadyMail),
              fax_ready: Boolean(byokReadyFax)
            },
            vault_handoff_required: true,
            scanner_setup: scannerSetupObj,
            company_logo_url: cleanLogoUrl
          }
        : {
            scanner_setup: scannerSetupObj,
            company_logo_url: cleanLogoUrl
          };

      const combinedCustomerNotes = [
        `Testdaten-Wunsch: ${keepDemoDataWish === 'behalten' ? 'Bisherige Akten & Stammdaten übernehmen' : 'Sauber bei 0 starten'}`,
        customerNotes.trim() ? customerNotes.trim() : null
      ]
        .filter(Boolean)
        .join(' | ');

      const pricingSummaryObj = !isEnterprise
        ? {
            package_label: `Managed SaaS – ${tierObj.name}`,
            tier: tierObj.id,
            offer_variant: offerVariant,
            setup_fee_eur: effectiveSetupFee,
            extra_company_setup_eur: 500,
            extra_tool_setup_eur: 1500,
            extra_seat_monthly_eur: 50,
            regular_monthly_eur: tierObj.regularPrice,
            promo_monthly_eur: promo50Pct6m ? tierObj.promoPrice : tierObj.regularPrice,
            promo_50pct_applied: Boolean(promo50Pct6m),
            promo_months: promo50Pct6m ? tierObj.promoMonths : 0,
            binding_months: bindingMonths,
            billing_mode: 'postpaid_1st_next_month_zugferd_en16931',
            addon_prices_eur_net: {
              warroom_10: 40,
              fax_pages_100: 20,
              scans_100: 15
            },
            included_quotas: {
              included_seats: tierObj.includedSeats,
              max_companies: tierObj.maxCompanies,
              max_mailboxes: tierObj.maxMailboxes,
              warroom_monthly: tierObj.warroomLimit,
              scans_monthly: tierObj.scanLimit,
              fax_pages_monthly: tierObj.faxPagesLimit,
              dedicated_fax_included: tierObj.dedicatedFaxIncluded
            }
          }
        : {
            package_label: 'Paket 2: Enterprise / Eigenbetrieb (BYOK)',
            tier: 'enterprise_byok',
            offer_variant: 'enterprise_custom',
            setup_fee_from_eur: 24000,
            pricing_mode: 'individual_enterprise'
          };

      const effectiveNeedsNewFax =
        !isEnterprise && tierObj.dedicatedFaxIncluded && !existingFaxNumber.trim()
          ? true
          : Boolean(needsNewFaxNumber);

      // Bereits live geschaltete Kunden behalten ihren Produktiv-Status bei nachträglichen Technik-Anpassungen
      const preservedLeadStatus =
        onboardingRow?.lead_status === 'aktiv' || onboardingRow?.lead_status === 'eingerichtet'
          ? onboardingRow.lead_status
          : 'onboarding_eingereicht';

      const upsertPayload = {
        user_id: userId,
        account_email: userEmail,
        onboarding_completed: true,
        request_type: onboardingRow?.callback_requested ? 'both' : 'onboarding',
        lead_status: preservedLeadStatus,
        demo_akten_count_at_request: effectiveDemoCount,
        selected_package: selectedPackage,
        saas_tier: effectiveSaasTier,
        promo_50pct_6m: !isEnterprise ? Boolean(promo50Pct6m) : false,
        billing_binding_months: bindingMonths,
        pricing_summary: pricingSummaryObj,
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
        needs_new_fax_number: effectiveNeedsNewFax,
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

      // Organische Synchronisation nach public.mandanten (legt bei Bedarf gleich die Firma unter MEINE FIRMA samt Logo an)
      await syncLogoAndCompanyToMandanten({
        logoUrlToSave: cleanLogoUrl || '',
        createIfMissing: true
      });

      const pkgLabel = !isEnterprise
        ? isBeta10
          ? `MANAGED SAAS – ${tierObj.name.toUpperCase()} [TOP-10 BETA-TESTER] (${tierObj.promoPrice} €/Mo. in Monat 1–6, danach ${tierObj.regularPrice} €/Mo. • 0 € Setup vorbehaltlich Top-10-Kontingent • 12 Mo. Mindestlaufzeit)`
          : promo50Pct6m
            ? `MANAGED SAAS – ${tierObj.name.toUpperCase()} [FRÜHBUCHER BIS 15.01.2027] (${tierObj.promoPrice} €/Mo. in Monat 1–6, danach ${tierObj.regularPrice} €/Mo. • ${effectiveSetupFee} € Setup Vorkasse • 12 Mo. Mindestlaufzeit)`
            : `MANAGED SAAS – ${tierObj.name.toUpperCase()} [FLEXIBEL OHNE RABATT] (${tierObj.regularPrice} €/Mo. ab Monat 1 • ${effectiveSetupFee} € Setup Vorkasse • ab Monat 1 monatlich kündbar)`
        : 'PAKET 2: ENTERPRISE / EIGENBETRIEB (BYOK – Projektsetup ab 24.000 € netto)';

      const byokReadyList = [
        byokReadyGemini ? 'Gemini' : null,
        byokReadyClaude ? 'Claude' : null,
        byokReadyMail ? 'Mail-Gateway' : null,
        byokReadyFax ? 'Fax-Gateway' : null
      ].filter(Boolean);

      const onboardingSummary = [
        'VOLLVERSION-ONBOARDING EINGEREICHT (DATEN + TECHNIK GEBÜNDELT)',
        '==================================================================================',
        `Gewählter Tarif:   ${pkgLabel}`,
        !isEnterprise
          ? `Kontingente:       bis ${tierObj.includedSeats} Zugang/Zugänge • bis ${tierObj.maxCompanies} Firma/Firmen • ${tierObj.maxMailboxes} Postfächer • ${tierObj.warroomLimit} KI-Tiefenläufe • ${tierObj.scanLimit} KI-Scans • ${tierObj.faxPagesLimit} Fax-Seiten`
          : null,
        `Unternehmen:       ${companyName.trim()} (${legalForm})`,
        `Firmen-Logo:       ${cleanLogoUrl || 'Nicht hochgeladen (Initialen-Badge aktiv)'}`,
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
        '--- CLOUD-FAX & BÜRO-SCANNER (TECHNISCHES ONBOARDING) ---',
        `Fax-Kopfzeile:     ${desiredFaxSenderName.trim() || companyName.trim()}`,
        `Bestehendes Fax:   ${existingFaxNumber.trim() || '-'}`,
        `Neue Faxnummer:    ${effectiveNeedsNewFax ? 'JA, gewünscht / im Tarif enthalten' : 'Nein'}`,
        `Scanner-Weg:       ${SCANNER_MODE_LABELS[scannerMode] || scannerMode}`,
        scannerDeviceHint.trim() ? `Scanner / IT-Notiz:${scannerDeviceHint.trim()}` : null,
        isEnterprise
          ? `\n--- ENTERPRISE / BYOK (OHNE KLARTEXT-KEYS) ---\nÜbergabe-Modus:    ${byokTransferMode === 'encrypted_transfer' ? 'Verschlüsselter Einmal-Transfer' : 'Live im Technik-Onboarding (Vault)'}\nKI-Engines:        ${byokAiProvider}\nMail / Fax:        ${byokMailProvider} | ${byokFaxProvider}\nSupabase-URL:      ${byokSupabaseUrl.trim() || '-'}\nBereitliegend:     ${byokReadyList.length > 0 ? byokReadyList.join(', ') : 'Wird im Termin eingerichtet'}`
          : null,
        `\nAVV gewünscht:     ${avvRequested ? 'Ja' : 'Nein'}`,
        `Hinweise:          ${combinedCustomerNotes}`
      ]
        .filter(Boolean)
        .join('\n');

      await dispatchPriorityLeadAlert({
        subject: `[VOLLVERSION-ONBOARDING] ${companyName.trim()} (${!isEnterprise ? tierObj.name : 'Enterprise/BYOK'})`,
        messageText: onboardingSummary,
        senderName: contactPerson.trim(),
        senderCompany: companyName.trim()
      });

      setIsModalOpen(false);
      showToast(
        `Onboarding (${!isEnterprise ? tierObj.name : 'Enterprise / BYOK'}) inkl. Firmen- & Technik-Angaben gespeichert! Wir richten Ihre Umgebung kurzfristig ein.`,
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

  // --- STUFE 6.4b: STRIKTES 3-FARBEN-SYSTEM (PAPIER-WEISS / SCHIEFER-DARK, DUNKELBLAU, HELLBLAU, WEBSEITEN-ORANGE, 0 EMOJIS) ---
  const primaryBlue = isDarkMode ? '#1E4F8A' : '#0F3D6E';
  const accentBlue = theme?.accent || (isDarkMode ? '#38BDF8' : '#0F3D6E');
  const softBlueBg = theme?.accentSoft || (isDarkMode ? 'rgba(56, 189, 248, 0.12)' : '#EBF4FC');
  const orangeAccent = theme?.complianceAccent || (isDarkMode ? '#F97316' : '#C2410C');
  const orangeSoftBg = theme?.hintBg || (isDarkMode ? 'rgba(249, 115, 22, 0.12)' : '#FFF7ED');
  const orangeBorder = theme?.hintBorder || (isDarkMode ? 'rgba(249, 115, 22, 0.55)' : '#FDBA74');
  const dangerRed = theme?.gegnerAccent || (isDarkMode ? '#EF4444' : '#DC2626');
  const dangerBorder = isDarkMode ? 'rgba(239, 68, 68, 0.55)' : '#FCA5A5';

  const isAlreadyLiveAccount =
    onboardingRow?.lead_status === 'aktiv' || onboardingRow?.lead_status === 'eingerichtet';

  const isMandatoryGate = Boolean(
    !isAlreadyLiveAccount && onboardingRow?.onboarding_gate_required && !onboardingRow?.onboarding_completed
  );
  const isOnboardingDone = Boolean(onboardingRow?.onboarding_completed);
  const isCallbackDone = Boolean(onboardingRow?.callback_requested);
  const isLimitReached = effectiveDemoCount >= DEMO_HARD_LIMIT;

  // Bei bereits produktiv freigeschalteten Kunden wird kein Demo-Banner mehr gezeigt (Modal bleibt aber für Tarif-Upgrades & Technik-Updates per Event erreichbar)
  const showConversionBanner =
    !isAlreadyLiveAccount &&
    (isMandatoryGate ||
      isOnboardingDone ||
      isCallbackDone ||
      effectiveDemoCount >= DEMO_BANNER_THRESHOLD);

  const modalInputStyle = {
    width: '100%',
    padding: '10px 12px',
    borderRadius: '8px',
    border: `1px solid ${theme.inputBorder || '#CBD5E1'}`,
    background: theme.inputBg || (isDarkMode ? '#141A26' : '#F9F8F4'),
    color: theme.textMain || (isDarkMode ? '#E8ECF2' : '#0B1329'),
    fontSize: '13.5px',
    outline: 'none',
    boxSizing: 'border-box'
  };

  const modalLabelStyle = {
    display: 'block',
    fontSize: '11.5px',
    fontWeight: 800,
    color: theme.textMuted || '#475569',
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
              ? softBlueBg
              : isLimitReached
                ? orangeSoftBg
                : theme.cardBg,
            border: isOnboardingDone
              ? `1.5px solid ${accentBlue}`
              : isLimitReached
                ? `2px solid ${orangeAccent}`
                : `1.5px solid ${accentBlue}`,
            color: theme.textMain,
            display: 'flex',
            flexDirection: 'column',
            gap: '12px',
            textAlign: 'left',
            boxShadow: isDarkMode ? '0 8px 24px rgba(0,0,0,0.35)' : '0 4px 14px rgba(11,19,41,0.06)'
          }}
        >
          {isOnboardingDone ? (
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flex: '1 1 280px' }}>
                <Icon name="check" size={20} style={{ color: accentBlue, flexShrink: 0 }} />
                <div style={{ fontSize: '13.5px', lineHeight: 1.45 }}>
                  <strong style={{ color: accentBlue }}>
                    Vollversions-Onboarding übermittelt
                    {onboardingRow?.saas_tier && onboardingRow.saas_tier !== 'enterprise_byok'
                      ? ` (Tarif: ${String(onboardingRow.saas_tier).toUpperCase()})`
                      : ''}
                    :
                  </strong>{' '}
                  Ihre Vertrags-, Logo- und Technikdaten (E-Mail, Cloud-Fax, Büro-Scanner &amp; KI-Modus) liegen unserem Team vor. Wir schalten Ihre Produktivumgebung kurzfristig frei.
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setActiveMode('onboarding');
                  setIsModalOpen(true);
                }}
                style={{
                  background: theme.cardBg,
                  border: `1px solid ${accentBlue}`,
                  color: accentBlue,
                  borderRadius: '8px',
                  padding: '8px 14px',
                  fontSize: '12.5px',
                  fontWeight: 800,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap'
                }}
              >
                Tarif / Firmendaten anpassen
              </button>
            </div>
          ) : (
            <>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                  <span
                    style={{
                      background: isLimitReached ? orangeAccent : primaryBlue,
                      color: '#FFFFFF',
                      padding: '3px 10px',
                      borderRadius: '999px',
                      fontSize: '11.5px',
                      fontWeight: 800,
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
                        background: softBlueBg,
                        border: `1px solid ${accentBlue}`,
                        color: accentBlue,
                        padding: '3px 10px',
                        borderRadius: '999px',
                        fontSize: '11.5px',
                        fontWeight: 800,
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '5px'
                      }}
                    >
                      <Icon name="check" size={12} />
                      <span>Rückruf-Wunsch eingegangen</span>
                    </span>
                  )}
                </div>

                {/* Kompakte Fortschrittsleiste */}
                <div style={{ width: '160px', height: '7px', background: isDarkMode ? '#141A26' : '#CBD5E1', borderRadius: '999px', overflow: 'hidden' }}>
                  <div
                    style={{
                      width: `${Math.min(100, Math.round((effectiveDemoCount / DEMO_HARD_LIMIT) * 100))}%`,
                      height: '100%',
                      background: isLimitReached ? orangeAccent : primaryBlue,
                      transition: 'width 0.3s ease'
                    }}
                  />
                </div>
              </div>

              <div style={{ fontSize: '13.5px', lineHeight: 1.55, color: theme.textMain }}>
                {isLimitReached ? (
                  <>
                    <strong>Ihr Testkontingent von 10 Vorgängen ist ausgeschöpft – Ihre bisherigen Akten bleiben selbstverständlich einsehbar.</strong>{' '}
                    Wechseln Sie jetzt schlüsselfertig innerhalb von 10 Tagen in den Echtbetrieb: volle Claude-Sonnet-Dual-KI für KI-Tiefenläufe, eigenes Firmen-Logo, Mitarbeiter-E-Mail-Adressen, Büro-Scanner &amp; Cloud-Fax – <strong>mit 50 % Frühbucher-Vorteil bis 15.01.2027 (ab 125 €/Monat in Monat 1–6; 0 € Setup für die ersten 10 Beta-Tester)</strong>.
                  </>
                ) : (
                  <>
                    <strong>Überzeugt vom Workflow im SONAR Cockpit?</strong>{' '}
                    Fordern Sie mit 1 Klick Ihren kurzen Beratungstermin an oder wählen Sie direkt Ihren Wunschtarif (Bronze / Silber / Gold) inkl. schlüsselfertigem 10-Tage-Setup – <strong>50 % Frühbucher-Rabatt bis 15.01.2027 (Monat 1–6) oder ab Monat 1 monatlich kündbar</strong>.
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
                    background: orangeAccent,
                    color: '#FFFFFF',
                    border: `1px solid ${orangeAccent}`,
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
                    background: primaryBlue,
                    color: '#FFFFFF',
                    border: `1px solid ${primaryBlue}`,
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
                  <span>Tarif wählen (Bronze / Silber / Gold) &amp; starten</span>
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {/* --- 2. MODAL: 1-KLICK-RÜCKRUF & KOMBI-ONBOARDING (DATENTECHNISCH + TECHNISCH GEBÜNDELT) --- */}
      {(isModalOpen || isMandatoryGate) && (
        <div
          data-sonar-modal-root="true"
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            bottom: 0,
            right: desktopHelpSplit ? '33.333%' : 0,
            backgroundColor: 'rgba(11, 19, 41, 0.78)',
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
              maxWidth: activeMode === 'callback' && !isMandatoryGate ? '580px' : '940px',
              maxHeight: '92dvh',
              background: theme.cardBg || (isDarkMode ? '#1B2230' : '#FDFCF9'),
              border: `1.5px solid ${accentBlue}`,
              borderRadius: '16px',
              boxShadow: '0 24px 60px rgba(11, 19, 41, 0.45)',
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
                background: theme.inputBg,
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: '12px',
                flexWrap: 'wrap'
              }}
            >
              <div style={{ textAlign: 'left' }}>
                <div style={{ fontSize: '16px', fontWeight: 900, color: theme.textMain, display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <Icon name="signal" size={18} style={{ color: accentBlue }} />
                  <span>
                    {isMandatoryGate
                      ? 'Jetzt geht’s los: Tarifwahl & Einrichtungs-Onboarding'
                      : isAlreadyLiveAccount
                        ? 'SONAR COCKPIT – Tarif, Firmen-Logo, Fax, Scanner & Technik-Setup'
                        : 'SONAR COCKPIT – Beratung, Tarifwahl & Vollversion'}
                  </span>
                </div>
                <div style={{ fontSize: '12px', color: theme.textMuted, marginTop: '2px' }}>
                  {isMandatoryGate
                    ? 'Bitte wählen Sie Ihren Tarif und vervollständigen Sie Ihre Angaben für Firmen-Branding, E-Mail-, Cloud-Fax- & Scanner-Einrichtung.'
                    : 'Schlüsselfertiges 10-Tage-Setup • Monatslizenz nachträglich per ZUGFeRD EN16931 • -50 % Frühbucher-Vorteil bis 15.01.2027'}
                </div>
              </div>

              {!isMandatoryGate && (
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  style={{
                    background: theme.cardBg,
                    border: `1px solid ${theme.border}`,
                    color: theme.textMain,
                    borderRadius: '8px',
                    padding: '7px 12px',
                    fontSize: '12.5px',
                    fontWeight: 700,
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px'
                  }}
                >
                  <Icon name="x" size={14} />
                  <span>Schließen</span>
                </button>
              )}
            </div>

            {/* UMSCHALTER ZWISCHEN TAB 1 (1-KLICK-RÜCKRUF) & TAB 2 (TARIFWAHL & ONBOARDING) */}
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
                    border: activeMode === 'callback' ? `2px solid ${orangeAccent}` : `1px solid ${theme.border}`,
                    background: activeMode === 'callback' ? orangeSoftBg : theme.cardBg,
                    color: activeMode === 'callback' ? orangeAccent : theme.textMuted,
                    fontWeight: 800,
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
                    border: activeMode === 'onboarding' ? `2px solid ${accentBlue}` : `1px solid ${theme.border}`,
                    background: activeMode === 'onboarding' ? softBlueBg : theme.cardBg,
                    color: activeMode === 'onboarding' ? (isDarkMode ? '#E8ECF2' : accentBlue) : theme.textMuted,
                    fontWeight: 800,
                    fontSize: '13px',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '7px'
                  }}
                >
                  <Icon name="check" size={15} />
                  <span>2. Tarif, Firmen-Logo &amp; Technik-Onboarding</span>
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
                      background: softBlueBg,
                      border: `1px solid ${accentBlue}`,
                      fontSize: '13px',
                      lineHeight: 1.5,
                      color: theme.textMain
                    }}
                  >
                    <strong style={{ color: accentBlue }}>Persönliche Kurzberatung ohne Warteschleife:</strong>{' '}
                    Prüfen Sie kurz Ihre vorausgefüllten Kontaktdaten und klicken Sie auf Absenden. Ihre Anfrage geht sofort als Prioritäts-Lead an uns (inkl. Empfehlung zum passenden Bronze-/Silber-/Gold-Tarif, Kombi-Setup, Mitarbeiter-E-Mail-, Scanner- &amp; Fax-Einbindung sowie 50-%-Frühbucher-Vorteil).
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
                            border: cbSlot === slot ? `1.5px solid ${accentBlue}` : `1px solid ${theme.border}`,
                            background: cbSlot === slot ? softBlueBg : theme.cardBg,
                            color: cbSlot === slot ? accentBlue : theme.textMain,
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
                    <label style={modalLabelStyle}>Optionale Frage / Schwerpunkt (z. B. Anzahl Firmen, Scanner oder Mitarbeiter)</label>
                    <textarea
                      rows={3}
                      value={cbNote}
                      onChange={(e) => setCbNote(e.target.value)}
                      placeholder="Optional: z. B. Einbindung von 3 Mitarbeiter-Zugängen, Büro-Scanner (Scan-to-Email), Kombi mit Managercockpit..."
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
                        color: accentBlue,
                        fontSize: '12.5px',
                        fontWeight: 800,
                        textDecoration: 'underline',
                        cursor: 'pointer',
                        padding: 0
                      }}
                    >
                      Oder direkt Tarif wählen &amp; Onboarding ausfüllen
                    </button>

                    <button
                      type="submit"
                      disabled={submitting}
                      style={{
                        background: orangeAccent,
                        color: '#FFFFFF',
                        border: `1px solid ${orangeAccent}`,
                        borderRadius: '10px',
                        padding: '12px 22px',
                        fontSize: '14px',
                        fontWeight: 800,
                        cursor: submitting ? 'wait' : 'pointer'
                      }}
                    >
                      {submitting ? 'Sende Prioritäts-Anfrage...' : 'Jetzt Rückruf mit Priorität anfordern'}
                    </button>
                  </div>
                </form>
              ) : (
                /* =========================================================
                   TAB 2: KOMBI-ONBOARDING (BRONZE / SILBER / GOLD vs. BYOK)
                   ========================================================= */
                <form onSubmit={handleOnboardingSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
                  {/* SEKTION 1: BETRIEBSMODELL & BRONZE / SILBER / GOLD TARIFWAHL */}
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                      <span style={{ fontSize: '13px', fontWeight: 900, color: accentBlue, textTransform: 'uppercase' }}>
                        1. Betriebsmodell &amp; Tarifpaket wählen (100 % glatte B2B-Nettopreise)
                      </span>
                      {mandanten.length > 0 && (
                        <button
                          type="button"
                          onClick={applyFirstMandantToOnboarding}
                          style={{
                            background: theme.cardBg,
                            border: `1px dashed ${accentBlue}`,
                            color: accentBlue,
                            borderRadius: '6px',
                            padding: '5px 11px',
                            fontSize: '11.5px',
                            fontWeight: 800,
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '6px'
                          }}
                        >
                          <Icon name="building" size={13} />
                          <span>Firmendaten aus „MEINE FIRMA“ übernehmen</span>
                        </button>
                      )}
                    </div>

                    {/* OBERE WEICHE: PAKET 1 (MANAGED SAAS) vs. PAKET 2 (ENTERPRISE / BYOK) */}
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '10px' }}>
                      <div
                        onClick={() => setSelectedPackage('saas_managed')}
                        style={{
                          padding: '12px 15px',
                          borderRadius: '10px',
                          border: selectedPackage === 'saas_managed' ? `2px solid ${accentBlue}` : `1px solid ${theme.border}`,
                          background: selectedPackage === 'saas_managed' ? softBlueBg : theme.inputBg,
                          cursor: 'pointer',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '4px'
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                          <strong style={{ fontSize: '13.5px', color: theme.textMain }}>
                            Paket 1: Managed SaaS (Bronze / Silber / Gold)
                          </strong>
                          <span style={{ background: primaryBlue, color: '#FFFFFF', padding: '2px 8px', borderRadius: '999px', fontSize: '10px', fontWeight: 800 }}>
                            SCHLÜSSELFERTIG (10 TAGE)
                          </span>
                        </div>
                        <div style={{ fontSize: '12px', color: theme.textMuted, lineHeight: 1.4 }}>
                          Komplett betreut auf unserer Infrastruktur inkl. KI-Tiefenläufen, E-Mail, Büro-Scanner &amp; Cloud-Fax – Setup 3.500 € (1. Tool inkl. 1. Firma; 0 € für Top-10-Beta-Tester).
                        </div>
                      </div>

                      <div
                        onClick={() => setSelectedPackage('enterprise_byok')}
                        style={{
                          padding: '12px 15px',
                          borderRadius: '10px',
                          border: selectedPackage === 'enterprise_byok' ? `2px solid ${accentBlue}` : `1px solid ${theme.border}`,
                          background: selectedPackage === 'enterprise_byok' ? softBlueBg : theme.inputBg,
                          cursor: 'pointer',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '4px'
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                          <strong style={{ fontSize: '13.5px', color: theme.textMain }}>
                            Paket 2: Enterprise / Eigenbetrieb (BYOK)
                          </strong>
                          <span style={{ border: `1px solid ${accentBlue}`, color: accentBlue, padding: '2px 8px', borderRadius: '999px', fontSize: '10px', fontWeight: 800 }}>
                            AB 24.000 € SETUP
                          </span>
                        </div>
                        <div style={{ fontSize: '12px', color: theme.textMuted, lineHeight: 1.4 }}>
                          Dediziertes Einzel-Deployment mit Ihren eigenen Cloud- &amp; API-Zugängen (Bring Your Own Key) nach individueller Projektvereinbarung (ab 24.000 € netto).
                        </div>
                      </div>
                    </div>

                    {/* BRONZE / SILBER / GOLD TARIF-KARTEN & KONDITIONS-SCHALTER (BEI MANAGED SAAS) */}
                    {selectedPackage === 'saas_managed' && (
                      <div
                        style={{
                          padding: '14px',
                          borderRadius: '12px',
                          background: theme.inputBg,
                          border: `1px solid ${theme.border}`,
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '12px'
                        }}
                      >
                        {/* LAUFZEIT- & RABATT-UMSCHALTER GEMÄSS BLOCK C */}
                        <div
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            flexWrap: 'wrap',
                            gap: '10px',
                            paddingBottom: '10px',
                            borderBottom: `1px dashed ${theme.border}`
                          }}
                        >
                          <div style={{ fontSize: '12.5px', fontWeight: 800, color: theme.textMain }}>
                            Laufzeit- &amp; Einführungskondition wählen:
                          </div>
                          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                            <button
                              type="button"
                              onClick={() => setOfferVariant('fruehbucher_50pct')}
                              style={{
                                padding: '6px 12px',
                                borderRadius: '999px',
                                border: offerVariant === 'fruehbucher_50pct' ? `1.5px solid ${orangeAccent}` : `1px solid ${theme.border}`,
                                background: offerVariant === 'fruehbucher_50pct' ? orangeSoftBg : theme.cardBg,
                                color: offerVariant === 'fruehbucher_50pct' ? orangeAccent : theme.textMuted,
                                fontSize: '12px',
                                fontWeight: 800,
                                cursor: 'pointer'
                              }}
                            >
                              Frühbucher bis 15.01.2027: -50 % Mon. 1–6 (3.500 € Setup • 12 Mo.)
                            </button>
                            <button
                              type="button"
                              onClick={() => setOfferVariant('flex_monthly')}
                              style={{
                                padding: '6px 12px',
                                borderRadius: '999px',
                                border: offerVariant === 'flex_monthly' ? `1.5px solid ${accentBlue}` : `1px solid ${theme.border}`,
                                background: offerVariant === 'flex_monthly' ? softBlueBg : theme.cardBg,
                                color: offerVariant === 'flex_monthly' ? accentBlue : theme.textMuted,
                                fontSize: '12px',
                                fontWeight: 800,
                                cursor: 'pointer'
                              }}
                            >
                              Ab Monat 1 monatlich kündbar (3.500 € Setup • ohne Rabatt)
                            </button>
                            <button
                              type="button"
                              onClick={() => setOfferVariant('beta_tester_10')}
                              style={{
                                padding: '6px 12px',
                                borderRadius: '999px',
                                border: offerVariant === 'beta_tester_10' ? `1.5px solid ${orangeAccent}` : `1px solid ${theme.border}`,
                                background: offerVariant === 'beta_tester_10' ? orangeSoftBg : theme.cardBg,
                                color: offerVariant === 'beta_tester_10' ? orangeAccent : theme.textMuted,
                                fontSize: '12px',
                                fontWeight: 800,
                                cursor: 'pointer'
                              }}
                            >
                              Top-10 SC Beta-Tester: 0 € Setup &amp; -50 % Mon. 1–6 (12 Mo.)
                            </button>
                          </div>
                        </div>

                        {/* 3 SPALTEN: BRONZE, SILBER, GOLD */}
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '12px' }}>
                          {['bronze', 'silber', 'gold'].map((tierKey) => {
                            const t = tierCatalog[tierKey];
                            const isSelected = selectedSaasTier === tierKey;
                            const activePrice = promo50Pct6m ? t.promoPrice : t.regularPrice;
                            const cardSetup = offerVariant === 'beta_tester_10' ? 0 : (t.setupFee || 3500);
                            const isGold = tierKey === 'gold';
                            const cardAccent = isGold ? orangeAccent : accentBlue;
                            const cardButtonBg = isGold ? orangeAccent : primaryBlue;

                            return (
                              <div
                                key={tierKey}
                                onClick={() => setSelectedSaasTier(tierKey)}
                                style={{
                                  padding: '14px',
                                  borderRadius: '12px',
                                  border: isSelected ? `2px solid ${cardAccent}` : `1px solid ${theme.border}`,
                                  background: isSelected ? theme.cardBg : 'transparent',
                                  cursor: 'pointer',
                                  display: 'flex',
                                  flexDirection: 'column',
                                  justifyContent: 'space-between',
                                  gap: '10px',
                                  boxShadow: isSelected
                                    ? isDarkMode
                                      ? '0 8px 22px rgba(0,0,0,0.32)'
                                      : '0 6px 18px rgba(11,19,41,0.08)'
                                    : 'none'
                                }}
                              >
                                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                                    <strong style={{ fontSize: '14.5px', color: theme.textMain }}>{t.name}</strong>
                                    <span
                                      style={{
                                        background: isSelected ? cardButtonBg : softBlueBg,
                                        color: isSelected ? '#FFFFFF' : accentBlue,
                                        padding: '2px 7px',
                                        borderRadius: '999px',
                                        fontSize: '10px',
                                        fontWeight: 800
                                      }}
                                    >
                                      {t.badge}
                                    </span>
                                  </div>

                                  <div style={{ display: 'flex', alignItems: 'baseline', gap: '6px', flexWrap: 'wrap', marginTop: '2px' }}>
                                    <span style={{ fontSize: '22px', fontWeight: 900, color: promo50Pct6m ? orangeAccent : theme.textMain }}>
                                      {activePrice} €
                                    </span>
                                    <span style={{ fontSize: '12px', color: theme.textMuted, fontWeight: 700 }}>
                                      netto / Monat
                                    </span>
                                    {promo50Pct6m && (
                                      <span style={{ fontSize: '12px', color: theme.textMuted, textDecoration: 'line-through' }}>
                                        {t.regularPrice} €
                                      </span>
                                    )}
                                  </div>

                                  <div style={{ fontSize: '11.5px', color: promo50Pct6m ? orangeAccent : theme.textMuted, fontWeight: 700, lineHeight: 1.4 }}>
                                    {offerVariant === 'beta_tester_10'
                                      ? `Monat 1–${t.promoMonths} (-50 %), ab Monat ${t.promoMonths + 1} regulär ${t.regularPrice} € • 0 € Setup (Top-10-Kontingent) • 12 Mo. Mindestlaufzeit`
                                      : promo50Pct6m
                                        ? `Monat 1–${t.promoMonths} (-50 %), ab Monat ${t.promoMonths + 1} regulär ${t.regularPrice} € • Setup ${cardSetup.toLocaleString('de-DE')} € (Vorkasse) • 12 Mo. Mindestlaufzeit`
                                        : `Ab Monat 1 monatlich kündbar (1 Mon. zum Monatsende) • Setup ${cardSetup.toLocaleString('de-DE')} € (Vorkasse, 10 Tage)`}
                                  </div>

                                  <div style={{ fontSize: '11.5px', color: theme.textMuted, lineHeight: 1.4 }}>
                                    {t.subtitle}
                                  </div>

                                  <div
                                    style={{
                                      marginTop: '4px',
                                      paddingTop: '8px',
                                      borderTop: `1px dashed ${theme.border}`,
                                      fontSize: '12px',
                                      lineHeight: 1.6,
                                      color: theme.textMain
                                    }}
                                  >
                                    • <strong>{t.includedSeats === 1 ? '1 Zugang' : `bis ${t.includedSeats} Zugänge`}</strong> (+50 €/Mo. je Extra-Zugang)<br />
                                    • <strong>{t.maxCompanies === 1 ? '1 Firma inkl.' : `bis ${t.maxCompanies} Firmen`}</strong> (+500 € Setup je Zusatzfirma)<br />
                                    • <strong>bis {t.maxMailboxes} Mitarbeiter-Postfächer</strong><br />
                                    • <strong>{t.warroomLimit} KI-Tiefenläufe / Mo.</strong> (Claude-Sonnet-Dual-KI)<br />
                                    • <strong>{t.scanLimit} KI-Scans / Mo.</strong><br />
                                    • <strong>{t.faxPagesLimit} Fax-Seiten / Mo.</strong>
                                    {t.dedicatedFaxIncluded ? ' + eigene Faxnummer inkl.' : ' (inkl. Sendebericht)'}
                                  </div>
                                </div>

                                <div
                                  style={{
                                    textAlign: 'center',
                                    padding: '7px 10px',
                                    borderRadius: '8px',
                                    background: isSelected ? cardButtonBg : theme.cardBg,
                                    border: `1px solid ${isSelected ? cardButtonBg : theme.border}`,
                                    color: isSelected ? '#FFFFFF' : theme.textMain,
                                    fontSize: '12px',
                                    fontWeight: 800
                                  }}
                                >
                                  {isSelected ? `Ausgewählt: ${t.name}` : `${t.name} wählen`}
                                </div>
                              </div>
                            );
                          })}
                        </div>

                        <div style={{ fontSize: '11.5px', color: theme.textMuted, lineHeight: 1.45 }}>
                          <strong>Hetzner-Prinzip &amp; glatte B2B-Zusatzpakete:</strong> Setup einmalig vorab (10 Tage Einrichtung; +1.500 € je weiteres SONAR-Tool, bei MC-Kombi -50 % in Monat 1–12). Monatslizenzen werden nachträglich zum 1. des Folgemonats per ZUGFeRD-E-Rechnung (EN16931) abgerechnet. Bei Spitzenbedarf jederzeit nachbuchbar: <strong>+10 KI-Tiefenläufe: 40 € • +100 Fax-Seiten: 20 € • +100 KI-Scans: 15 €</strong>.
                        </div>
                      </div>
                    )}
                  </div>

                  {/* SEKTION 2: VERTRAGS- & RECHNUNGSSTAMMDATEN INKL. ORGANISCHEM FIRMEN-LOGO-UPLOAD */}
                  <div style={{ padding: '16px', borderRadius: '12px', background: theme.inputBg, border: `1px solid ${theme.border}`, display: 'flex', flexDirection: 'column', gap: '12px' }}>
                    <div style={{ fontSize: '13px', fontWeight: 900, color: accentBlue, textTransform: 'uppercase' }}>
                      2. Vertrags-, Firmen- &amp; Rechnungsstammdaten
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

                    {/* ORGANISCHER FIRMEN-LOGO-UPLOAD DIREKT BEI DEN FIRMENDATEN */}
                    <div
                      style={{
                        padding: '12px 14px',
                        borderRadius: '10px',
                        background: theme.cardBg,
                        border: `1px dashed ${companyLogoUrl ? accentBlue : theme.border}`,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        flexWrap: 'wrap',
                        gap: '12px'
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flex: '1 1 260px', minWidth: 0 }}>
                        {companyLogoUrl ? (
                          <div
                            style={{
                              width: '56px',
                              height: '40px',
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
                              src={companyLogoUrl}
                              alt="Firmen-Logo Vorschau"
                              style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }}
                            />
                          </div>
                        ) : (
                          <div
                            style={{
                              width: '40px',
                              height: '40px',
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
                            <Icon name="building" size={18} />
                          </div>
                        )}
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontSize: '12.5px', fontWeight: 800, color: theme.textMain }}>
                            Eigenes Firmen-Logo für Ihre Cockpit-Kopfzeile (optional)
                          </div>
                          <div style={{ fontSize: '11.5px', color: theme.textMuted, lineHeight: 1.4 }}>
                            Erscheint oben neben „SONAR COCKPIT“ sowie unter „MEINE FIRMA“. Format: PNG, JPG, WebP oder SVG (max. 2 MB; ohne Logo werden Firmen-Initialen gezeigt).
                          </div>
                        </div>
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                        <label
                          style={{
                            background: companyLogoUrl ? theme.cardBg : primaryBlue,
                            color: companyLogoUrl ? accentBlue : '#FFFFFF',
                            border: `1px solid ${companyLogoUrl ? accentBlue : primaryBlue}`,
                            borderRadius: '8px',
                            padding: '8px 13px',
                            fontSize: '12px',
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
                              : companyLogoUrl
                                ? 'Logo ändern'
                                : 'Firmen-Logo hochladen'}
                          </span>
                          <input
                            type="file"
                            accept="image/png,image/jpeg,image/webp,image/svg+xml,.png,.jpg,.jpeg,.webp,.svg"
                            disabled={logoUploading}
                            onChange={handleCompanyLogoUpload}
                            style={{ display: 'none' }}
                          />
                        </label>

                        {companyLogoUrl && (
                          <button
                            type="button"
                            onClick={handleRemoveCompanyLogo}
                            style={{
                              background: theme.cardBg,
                              border: `1px solid ${dangerBorder}`,
                              color: dangerRed,
                              borderRadius: '8px',
                              padding: '8px 11px',
                              fontSize: '12px',
                              fontWeight: 700,
                              cursor: 'pointer',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '5px'
                            }}
                          >
                            <Icon name="trash" size={13} />
                            <span>Entfernen</span>
                          </button>
                        )}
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
                      <span style={{ fontSize: '13px', fontWeight: 900, color: accentBlue, textTransform: 'uppercase' }}>
                        3. Eigene Firmen- &amp; Mitarbeiter-E-Mails im Cockpit
                        {selectedPackage === 'saas_managed' ? ` (bis ${activeTierSpec.maxMailboxes} Postfächer inklusive)` : ''}
                      </span>
                      <button
                        type="button"
                        onClick={() => setShowEmailExplainBox((p) => !p)}
                        style={{
                          background: theme.cardBg,
                          border: `1px solid ${theme.border}`,
                          color: theme.textMuted,
                          borderRadius: '6px',
                          padding: '4px 10px',
                          fontSize: '11.5px',
                          fontWeight: 700,
                          cursor: 'pointer'
                        }}
                      >
                        {showEmailExplainBox ? 'Funktionsweise ausblenden' : 'Wie funktioniert die E-Mail-Einbindung?'}
                      </button>
                    </div>

                    {showEmailExplainBox && (
                      <div
                        style={{
                          padding: '12px 14px',
                          borderRadius: '8px',
                          background: softBlueBg,
                          border: `1px dashed ${accentBlue}`,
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
                      <label style={modalLabelStyle}>
                        Welche Mitarbeiter- / Abteilungs-Postfächer sollen angebunden werden?
                        {selectedPackage === 'saas_managed'
                          ? ` (${desiredMailboxes.length} / ${activeTierSpec.maxMailboxes} im Tarif ${activeTierSpec.name})`
                          : ''}
                      </label>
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
                                  background: theme.cardBg,
                                  border: `1px solid ${dangerBorder}`,
                                  color: dangerRed,
                                  borderRadius: '6px',
                                  padding: '8px 10px',
                                  cursor: 'pointer',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  justifyContent: 'center'
                                }}
                                title="Zeile entfernen"
                              >
                                <Icon name="x" size={14} />
                              </button>
                            )}
                          </div>
                        ))}
                        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                          {selectedPackage === 'enterprise_byok' || desiredMailboxes.length < activeTierSpec.maxMailboxes ? (
                            <button
                              type="button"
                              onClick={() => setDesiredMailboxes((prev) => [...prev, { person_or_dept: '', email: '' }])}
                              style={{
                                background: theme.cardBg,
                                border: `1px dashed ${accentBlue}`,
                                color: accentBlue,
                                borderRadius: '6px',
                                padding: '6px 12px',
                                fontSize: '12px',
                                fontWeight: 800,
                                cursor: 'pointer'
                              }}
                            >
                              + Weiteres Mitarbeiter-Postfach hinzufügen
                            </button>
                          ) : (
                            <span style={{ fontSize: '12px', color: orangeAccent, fontWeight: 700 }}>
                              Max. Postfach-Anzahl ({activeTierSpec.maxMailboxes}) für {activeTierSpec.name} erreicht – für mehr Postfächer einfach oben Silber oder Gold wählen.
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* SEKTION 4: CLOUD-FAX & BÜRO-SCANNER / PAPIERPOST (TECHNISCHES ONBOARDING) */}
                  <div
                    ref={techSetupSectionRef}
                    style={{
                      padding: '16px',
                      borderRadius: '12px',
                      background: theme.inputBg,
                      border: `1px solid ${theme.border}`,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '12px'
                    }}
                  >
                    <div style={{ fontSize: '13px', fontWeight: 900, color: accentBlue, textTransform: 'uppercase' }}>
                      4. Cloud-Fax &amp; Büro-Scanner / Papierpost ({selectedPackage === 'saas_managed' ? `${activeTierSpec.faxPagesLimit} Fax-Seiten/Monat inkl.` : 'Direktversand & Scan-Workflow'})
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

                    {selectedPackage === 'saas_managed' && activeTierSpec.dedicatedFaxIncluded ? (
                      <div style={{ fontSize: '12.5px', color: accentBlue, fontWeight: 700 }}>
                        Im gewählten Tarif Gold ist auf Wunsch bereits eine eigene dedizierte Cloud-Faxnummer inklusive.
                      </div>
                    ) : (
                      <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12.5px', cursor: 'pointer', marginTop: '2px' }}>
                        <input
                          type="checkbox"
                          checked={needsNewFaxNumber}
                          onChange={(e) => setNeedsNewFaxNumber(e.target.checked)}
                          style={{ width: '16px', height: '16px', accentColor: primaryBlue }}
                        />
                        <span>Wir haben noch keine eigene Faxnummer – bitte optional eine eigene Cloud-Faxnummer anbieten (im Tarif Gold bereits inklusive).</span>
                      </label>
                    )}

                    {/* BÜRO-SCANNER / PAPIERPOST-ANBINDUNG */}
                    <div
                      style={{
                        marginTop: '4px',
                        paddingTop: '12px',
                        borderTop: `1px dashed ${theme.border}`,
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '10px'
                      }}
                    >
                      <div
                        style={{
                          padding: '10px 12px',
                          borderRadius: '8px',
                          background: softBlueBg,
                          border: `1px dashed ${accentBlue}`,
                          fontSize: '12px',
                          lineHeight: 1.5,
                          color: theme.textMain
                        }}
                      >
                        <strong>Papierpost direkt vom Büro-Scanner ins Cockpit (ohne Treiber oder Zusatz-Software):</strong>{' '}
                        Hinterlegen Sie auf Ihrem Multifunktionsdrucker (Brother, Kyocera, Canon, HP etc.) einfach Ihre persönliche SONAR-Empfangsadresse als <strong>Scan-to-Email-Ziel</strong> – jeder Scan landet als durchsuchbares PDF direkt in Ihrer Eingangs-Prüfung.
                      </div>

                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '10px' }}>
                        <div>
                          <label style={modalLabelStyle}>Wie möchten Sie Papierpost ins Cockpit bringen?</label>
                          <select
                            value={scannerMode}
                            onChange={(e) => setScannerMode(e.target.value)}
                            style={modalInputStyle}
                          >
                            <option value="scan_to_email">Büro-Scanner / MFP via Scan-to-Email an SONAR-Postfach (Empfohlen)</option>
                            <option value="both">Beides kombiniert (Büro-Scanner via Scan-to-Email + direkter Upload)</option>
                            <option value="cockpit_upload">Direkter PDF-/Foto-Upload im Cockpit (ohne Büro-Scanner-Kopplung)</option>
                            <option value="none">Kein Papier-Scanner nötig (rein digitaler Workflow)</option>
                          </select>
                        </div>

                        <div>
                          <label style={modalLabelStyle}>Scanner-Modell / IT-Hinweis (optional)</label>
                          <input
                            type="text"
                            value={scannerDeviceHint}
                            onChange={(e) => setScannerDeviceHint(e.target.value)}
                            placeholder="z. B. Kyocera TASKalfa / Einrichtung macht unser IT-Admin"
                            style={modalInputStyle}
                          />
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* SEKTION 5 (EXKLUSIV BEI PAKET 2: ENTERPRISE / BYOK – GEHÄRTET OHNE KLARTEXT-KEYS) */}
                  {selectedPackage === 'enterprise_byok' && (
                    <div
                      style={{
                        padding: '16px',
                        borderRadius: '12px',
                        background: softBlueBg,
                        border: `1.5px solid ${accentBlue}`,
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '12px'
                      }}
                    >
                      <div style={{ fontSize: '13px', fontWeight: 900, color: accentBlue, textTransform: 'uppercase' }}>
                        5. Enterprise / BYOK – Technische Infrastruktur &amp; Token-Bereitschaft
                      </div>

                      <div
                        style={{
                          padding: '10px 12px',
                          borderRadius: '8px',
                          background: theme.cardBg,
                          border: `1px solid ${accentBlue}`,
                          fontSize: '12px',
                          lineHeight: 1.5,
                          color: theme.textMain
                        }}
                      >
                        <strong style={{ color: accentBlue }}>Security-by-Design (keine Klartext-Keys im Formular):</strong>{' '}
                        API-Schlüssel und Zugangsdaten werden niemals in normalen Datenbank-Feldern abgelegt. Sie wählen hier lediglich Ihre Ziel-Provider und den gewünschten Übergabeweg – die eigentliche Hinterlegung erfolgt verschlüsselt direkt im Supabase-Vault bzw. im gemeinsamen Technik-Termin.
                      </div>

                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '10px' }}>
                        <div>
                          <label style={modalLabelStyle}>Übergabeweg für API-Keys &amp; Tokens</label>
                          <select
                            value={byokTransferMode}
                            onChange={(e) => setByokTransferMode(e.target.value)}
                            style={modalInputStyle}
                          >
                            <option value="in_onboarding_call">Live im gemeinsamen Technik-Termin direkt in den Vault (Empfohlen)</option>
                            <option value="encrypted_transfer">Verschlüsselter Einmal-Transfer / Kunden-Passworttresor vorab</option>
                          </select>
                        </div>

                        <div>
                          <label style={modalLabelStyle}>Eigene Supabase-Projekt-URL (optional, unkritisch)</label>
                          <input
                            type="text"
                            value={byokSupabaseUrl}
                            onChange={(e) => setByokSupabaseUrl(e.target.value)}
                            placeholder="https://xyz.supabase.co"
                            style={modalInputStyle}
                          />
                        </div>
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

                      <div>
                        <label style={modalLabelStyle}>Welche eigenen Zugänge / API-Konten liegen bereits vor?</label>
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '8px' }}>
                          {[
                            { checked: byokReadyGemini, setter: setByokReadyGemini, label: 'Google Gemini API-Konto bereit' },
                            { checked: byokReadyClaude, setter: setByokReadyClaude, label: 'Anthropic Claude API-Konto bereit' },
                            { checked: byokReadyMail, setter: setByokReadyMail, label: 'E-Mail-Gateway (Resend / SMTP) bereit' },
                            { checked: byokReadyFax, setter: setByokReadyFax, label: 'Fax-Gateway (Simple-Fax / Sipgate) bereit' }
                          ].map((item) => (
                            <label
                              key={item.label}
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: '8px',
                                padding: '8px 10px',
                                borderRadius: '8px',
                                border: `1px solid ${item.checked ? accentBlue : theme.border}`,
                                background: theme.cardBg,
                                fontSize: '12px',
                                cursor: 'pointer'
                              }}
                            >
                              <input
                                type="checkbox"
                                checked={item.checked}
                                onChange={(e) => item.setter(e.target.checked)}
                                style={{ width: '15px', height: '15px', accentColor: primaryBlue }}
                              />
                              <span>{item.label}</span>
                            </label>
                          ))}
                        </div>
                      </div>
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
                          placeholder="z. B. Wunschtermin für kurze Team-Einweisung oder Kombi-Wunsch..."
                          style={modalInputStyle}
                        />
                      </div>
                    </div>

                    <label style={{ display: 'flex', alignItems: 'center', gap: '10px', fontSize: '12.5px', cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={avvRequested}
                        onChange={(e) => setAvvRequested(e.target.checked)}
                        style={{ width: '16px', height: '16px', accentColor: primaryBlue, flexShrink: 0 }}
                      />
                      <span>Auftragsverarbeitungsvertrag (AVV gem. Art. 28 DSGVO) bitte zusammen mit den Vertragsunterlagen bereitstellen.</span>
                    </label>

                    <label
                      style={{
                        display: 'flex',
                        alignItems: 'flex-start',
                        gap: '10px',
                        padding: '12px',
                        borderRadius: '8px',
                        background: agbAccepted ? softBlueBg : orangeSoftBg,
                        border: agbAccepted ? `1px solid ${accentBlue}` : `1px solid ${orangeBorder}`,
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
                        style={{ marginTop: '3px', width: '18px', height: '18px', accentColor: primaryBlue, flexShrink: 0 }}
                      />
                      <span>
                        {selectedPackage === 'saas_managed'
                          ? offerVariant === 'beta_tester_10'
                            ? `Ich beauftrage verbindlich den Tarif ${activeTierSpec.name} im Top-10-Beta-Tester-Kontingent für ${activeTierSpec.promoPrice} € netto/Monat in Monat 1–${activeTierSpec.promoMonths} (danach ${activeTierSpec.regularPrice} € netto/Monat, Abrechnung nachträglich zum 1. des Folgemonats; 0 € Setup für 1. Firma vorbehaltlich freiem Top-10-Platz; 12 Monate Mindestlaufzeit, ab Monat 13 monatlich kündbar zum Monatsende).`
                            : promo50Pct6m
                              ? `Ich beauftrage verbindlich den Tarif ${activeTierSpec.name} im Frühbucher-Vorteil für ${activeTierSpec.promoPrice} € netto/Monat in Monat 1–${activeTierSpec.promoMonths} (danach ${activeTierSpec.regularPrice} € netto/Monat, Abrechnung nachträglich zum 1. des Folgemonats; Setup einmalig ${activeSetupFee.toLocaleString('de-DE')} € netto inkl. 1. Firma per Vorkasse; 12 Monate Mindestlaufzeit, ab Monat 13 monatlich kündbar zum Monatsende).`
                              : `Ich beauftrage verbindlich den Tarif ${activeTierSpec.name} für ${activeTierSpec.regularPrice} € netto/Monat (Abrechnung nachträglich zum 1. des Folgemonats; Setup einmalig ${activeSetupFee.toLocaleString('de-DE')} € netto inkl. 1. Firma per Vorkasse; ab Monat 1 monatlich kündbar mit 1 Monat Frist zum Monatsende).`
                          : 'Ich übermittle diese Angaben verbindlich zur Erstellung der Enterprise-/BYOK-Projektvereinbarung (Setup ab 24.000 € netto) und technischen Einrichtung.'}
                      </span>
                    </label>
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', flexWrap: 'wrap' }}>
                    {!isMandatoryGate && (
                      <button
                        type="button"
                        onClick={() => setIsModalOpen(false)}
                        style={{
                          background: theme.cardBg,
                          border: `1px solid ${theme.border}`,
                          color: theme.textMain,
                          borderRadius: '10px',
                          padding: '11px 18px',
                          fontSize: '13px',
                          fontWeight: 700,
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
                        background: primaryBlue,
                        color: '#FFFFFF',
                        border: `1px solid ${primaryBlue}`,
                        borderRadius: '10px',
                        padding: '12px 24px',
                        fontSize: '14px',
                        fontWeight: 800,
                        cursor: submitting ? 'wait' : 'pointer'
                      }}
                    >
                      {submitting
                        ? 'Übermittle Tarif & Technik-Onboarding...'
                        : isAlreadyLiveAccount
                          ? 'Tarif- & Technik-Angaben speichern'
                          : selectedPackage === 'saas_managed'
                            ? `${activeTierSpec.name} verbindlich buchen & Einrichtung starten`
                            : 'Enterprise-Onboarding verbindlich absenden'}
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

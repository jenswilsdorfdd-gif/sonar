import React, { useState, useEffect, useMemo } from 'react';
import { supabase } from './supabaseClient';
import Icon from './Icon';

// Parst ein ISO-Datum (YYYY-MM-DD) zeitzonensicher auf Mitternacht lokaler Zeit
function parseLocalIsoDate(dateStr) {
  if (!dateStr || typeof dateStr !== 'string') return null;
  const match = dateStr.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return null;
  const d = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  d.setHours(0, 0, 0, 0);
  return Number.isNaN(d.getTime()) ? null : d;
}

const SCANNER_MODE_SHORT = {
  scan_to_email: 'Scan-to-Email (Büro-Scanner)',
  both: 'Scan-to-Email + Upload',
  cockpit_upload: 'Direkter PDF-/Foto-Upload',
  none: 'Rein digital'
};

export default function SaasSetupAssistantBar({
  session,
  isPaidTenant,
  hasFullAccess,
  theme,
  isDarkMode,
  mandanten = [],
  akten = [],
  setActiveTab,
  onOpenSupport,
  showToast
}) {
  const userId = session?.user?.id || null;
  const storageKey = userId ? `sonar_saas_setup_collapsed_${userId}` : null;

  const [mailboxes, setMailboxes] = useState([]);
  const [mailboxesLoaded, setMailboxesLoaded] = useState(false);
  const [onboardingConfig, setOnboardingConfig] = useState(null);
  const [isCollapsed, setIsCollapsed] = useState(false);

  // Eingeklappten Zustand pro Mandanten-Account wiederherstellen
  useEffect(() => {
    if (!storageKey || typeof window === 'undefined') return;
    try {
      const saved = window.localStorage.getItem(storageKey);
      if (saved === '1') setIsCollapsed(true);
    } catch (_e) {
      // Ignorieren bei gesperrtem Storage
    }
  }, [storageKey]);

  // Aktive Weiterleitungs-Postfächer (@in.sonar-hub.de) des SaaS-Mandanten prüfen
  useEffect(() => {
    if (!userId || !isPaidTenant || hasFullAccess) return;
    let active = true;

    const fetchMailboxes = async () => {
      try {
        const { data, error } = await supabase
          .from('inbound_mailboxes')
          .select('id, inbound_address, unsere_firma, is_active')
          .eq('user_id', userId)
          .eq('mailbox_purpose', 'akten_posteingang')
          .eq('is_active', true)
          .order('created_at', { ascending: true });

        if (!error && active && Array.isArray(data)) {
          setMailboxes(data);
        }
      } catch (_err) {
        // Stilles Ignorieren
      } finally {
        if (active) setMailboxesLoaded(true);
      }
    };

    fetchMailboxes();
    return () => {
      active = false;
    };
  }, [userId, isPaidTenant, hasFullAccess]);

  // Technisches Onboarding (Tarif, Fax, Büro-Scanner, BYOK-Status) aus public.customer_onboarding laden & live synchronisieren
  useEffect(() => {
    if (!userId || !isPaidTenant || hasFullAccess) return;
    let active = true;

    const fetchOnboardingConfig = async () => {
      try {
        const { data, error } = await supabase
          .from('customer_onboarding')
          .select(
            'selected_package, saas_tier, desired_fax_sender_name, existing_fax_number, needs_new_fax_number, byok_config, lead_status'
          )
          .eq('user_id', userId)
          .maybeSingle();

        if (!error && active && data) {
          setOnboardingConfig(data);
        }
      } catch (_err) {
        // Stilles Ignorieren
      }
    };

    fetchOnboardingConfig();

    const channel = supabase
      .channel(`sonar_setup_bar_onboarding_${userId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'customer_onboarding',
          filter: `user_id=eq.${userId}`
        },
        (payload) => {
          if (active && payload?.new) {
            setOnboardingConfig(payload.new);
          }
        }
      )
      .subscribe();

    return () => {
      active = false;
      supabase.removeChannel(channel);
    };
  }, [userId, isPaidTenant, hasFullAccess]);

  // Proaktive 3-Tage-Fristen- & Überfälligkeits-Überwachung über alle offenen Produktivakten
  const urgentDeadlines = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const hits = [];

    (Array.isArray(akten) ? akten : []).forEach((akte) => {
      if (!akte || akte.is_demo_showcase || akte.status === 'Erledigt') return;
      const hist = Array.isArray(akte.akten_historie) ? akte.akten_historie : [];
      hist.forEach((h) => {
        const d = parseLocalIsoDate(h?.frist_extern);
        if (!d) return;
        const diffDays = Math.round((d.getTime() - today.getTime()) / 86400000);
        if (diffDays <= 3) {
          hits.push({
            akteId: akte.id,
            zeichen: akte.unser_zeichen || akte.aktenzeichen || 'Akte',
            gegner: akte.gegner_name || 'Gegenseite',
            diffDays,
            dateFormatted: d.toLocaleDateString('de-DE')
          });
        }
      });
    });

    return hits.sort((a, b) => a.diffDays - b.diffDays);
  }, [akten]);

  // Exklusiv für aktive SaaS-/Enterprise-Mandanten (keine Einblendung bei Owner/Partner oder reinen Demo-Testern)
  if (!userId || !isPaidTenant || hasFullAccess) {
    return null;
  }

  // Öffnet das zentrale Kombi-Onboarding-Modal direkt beim Technik-Block (Fax, Scanner, BYOK)
  const openTechOnboardingModal = () => {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('sonar:open-upgrade-modal', {
          detail: { mode: 'onboarding', focusSection: 'tech_setup' }
        })
      );
    }
  };

  // Auswertung der 6 gebündelten Einrichtungsschritte (Datentechnisch + Technisch)
  const validMandanten = (Array.isArray(mandanten) ? mandanten : []).filter(
    (m) => m && String(m.firmenname || '').trim().length >= 2
  );
  const step1CompanyDone = validMandanten.length > 0;

  const step2ProfileComplete = validMandanten.some((m) => {
    const hasAddress = String(m.adresse || '').trim().length >= 5;
    const hasContact =
      String(m.ansprechpartner || '').trim().length >= 2 ||
      String(m.email || '').includes('@');
    const hasTaxOrBank =
      String(m.steuernummer || '').trim().length >= 4 ||
      String(m.ust_id || '').trim().length >= 4 ||
      String(m.iban || '').trim().length >= 8;
    return hasAddress && hasContact && hasTaxOrBank;
  });

  const step3MailboxDone = mailboxes.length > 0;
  const primaryInboundAddress = mailboxes[0]?.inbound_address || '';

  // Schritt 4: Cloud-Fax & Büro-Scanner (Scan-to-Email)
  const byokCfg =
    onboardingConfig?.byok_config && typeof onboardingConfig.byok_config === 'object'
      ? onboardingConfig.byok_config
      : {};
  const scannerSetup =
    byokCfg.scanner_setup && typeof byokCfg.scanner_setup === 'object'
      ? byokCfg.scanner_setup
      : null;
  const hasFaxData = Boolean(
    onboardingConfig?.desired_fax_sender_name ||
      onboardingConfig?.existing_fax_number ||
      onboardingConfig?.needs_new_fax_number ||
      validMandanten.some((m) => String(m.fax || '').trim().length >= 5)
  );
  const hasScannerMode = Boolean(scannerSetup?.mode);
  const step4FaxScannerDone = hasFaxData || hasScannerMode;

  const scannerLabel = hasScannerMode
    ? SCANNER_MODE_SHORT[scannerSetup.mode] || scannerSetup.mode
    : step3MailboxDone
    ? 'Scan-to-Email bereit'
    : 'Noch offen';
  const faxLabel = onboardingConfig?.existing_fax_number
    ? `Fax ${onboardingConfig.existing_fax_number}`
    : onboardingConfig?.needs_new_fax_number
    ? 'Neue Cloud-Faxnummer angefragt'
    : onboardingConfig?.desired_fax_sender_name
    ? `Fax-Kopf: ${onboardingConfig.desired_fax_sender_name}`
    : 'Cloud-Fax aktivierbar';

  // Schritt 5: KI-Betrieb & BYOK / Tokens
  const isEnterpriseByok =
    onboardingConfig?.selected_package === 'enterprise_byok' ||
    onboardingConfig?.saas_tier === 'enterprise_byok';
  const readiness =
    byokCfg.readiness && typeof byokCfg.readiness === 'object' ? byokCfg.readiness : {};
  const byokReadyCount = [
    readiness.gemini_ready,
    readiness.claude_ready,
    readiness.mail_ready,
    readiness.fax_ready
  ].filter(Boolean).length;
  const isByokLive =
    onboardingConfig?.lead_status === 'aktiv' || onboardingConfig?.lead_status === 'eingerichtet';
  const step5AiByokDone = !isEnterpriseByok || isByokLive || byokReadyCount > 0;

  const tierBadge =
    onboardingConfig?.saas_tier && onboardingConfig.saas_tier !== 'enterprise_byok'
      ? ` (${String(onboardingConfig.saas_tier).toUpperCase()})`
      : '';

  // Schritt 6: Erste Produktiv-Akte
  const ownRealAkten = (Array.isArray(akten) ? akten : []).filter((a) => !a?.is_demo_showcase);
  const step6FirstCaseDone = ownRealAkten.length > 0;

  const steps = [
    {
      id: 'step_wir',
      done: step1CompanyDone,
      title: '1. Eigene Firma anlegen',
      desc: step1CompanyDone
        ? `${validMandanten[0].firmenname} aktiv`
        : 'Pflicht für lokalen Datenschutz-Filter & KI-Scan',
      actionLabel: step1CompanyDone ? 'Öffnen' : 'Jetzt unter WIR anlegen',
      onAction: () => setActiveTab('tresor')
    },
    {
      id: 'step_briefkopf',
      done: step2ProfileComplete,
      title: '2. Briefkopf & Steuerdaten',
      desc: step2ProfileComplete
        ? 'Adresse, Kontakt & Kennung vollständig'
        : 'Anschrift, Kontakt & St.-Nr./IBAN ergänzen',
      actionLabel: step2ProfileComplete ? 'Prüfen' : 'Daten ergänzen',
      onAction: () => setActiveTab('tresor')
    },
    {
      id: 'step_inbound',
      done: step3MailboxDone,
      title: '3. E-Mail-Weiterleitung',
      desc: step3MailboxDone
        ? primaryInboundAddress
        : mailboxesLoaded
        ? 'Empfangsadresse im Support anfordern'
        : 'Prüfe Postfach...',
      actionLabel: step3MailboxDone ? 'Adresse kopieren' : 'Freischalten lassen',
      onAction: async () => {
        if (step3MailboxDone && primaryInboundAddress) {
          try {
            await navigator.clipboard.writeText(primaryInboundAddress);
            if (typeof showToast === 'function') {
              showToast(`Weiterleitungs-Adresse kopiert: ${primaryInboundAddress}`, 'success');
            }
          } catch (_e) {
            if (typeof showToast === 'function') showToast(primaryInboundAddress, 'info');
          }
        } else if (typeof onOpenSupport === 'function') {
          onOpenSupport();
        }
      }
    },
    {
      id: 'step_fax_scanner',
      done: step4FaxScannerDone,
      title: '4. Cloud-Fax & Büro-Scanner',
      desc: step4FaxScannerDone
        ? `${faxLabel} • ${scannerLabel}`
        : 'Fax-Kopfzeile & Scan-to-Email (Bürodrucker) festlegen',
      actionLabel: step3MailboxDone ? 'Scan-Ziel kopieren' : 'Fax & Scanner einrichten',
      onAction: async () => {
        if (step3MailboxDone && primaryInboundAddress) {
          try {
            await navigator.clipboard.writeText(primaryInboundAddress);
            if (typeof showToast === 'function') {
              showToast(
                `Scan-to-Email-Ziel für Büro-Scanner kopiert: ${primaryInboundAddress}`,
                'success'
              );
            }
          } catch (_e) {
            if (typeof showToast === 'function') showToast(primaryInboundAddress, 'info');
          }
        } else {
          openTechOnboardingModal();
        }
      },
      secondaryLabel: step3MailboxDone ? 'Anpassen' : null,
      onSecondaryAction: step3MailboxDone ? openTechOnboardingModal : null
    },
    {
      id: 'step_ai_byok',
      done: step5AiByokDone,
      title: '5. KI-Betrieb & BYOK / Tokens',
      desc: !isEnterpriseByok
        ? `Managed SaaS${tierBadge} – schlüsselfertig inkl. Kontingent (keine eigenen API-Keys nötig)`
        : isByokLive
        ? `Enterprise BYOK aktiv (${byokReadyCount}/4 Zugänge markiert • Vault-Anbindung)`
        : `Enterprise BYOK (${byokReadyCount}/4 Zugänge bereit • sichere Vault-Übergabe)`,
      actionLabel: !isEnterpriseByok ? 'Technik-Setup' : 'BYOK-Status öffnen',
      onAction: openTechOnboardingModal
    },
    {
      id: 'step_first_case',
      done: step6FirstCaseDone,
      title: '6. Erste Produktiv-Akte',
      desc: step6FirstCaseDone
        ? `${ownRealAkten.length} Akte(n) im Bestand`
        : 'Erstes Dokument scannen oder anlegen',
      actionLabel: step6FirstCaseDone ? 'Zu den Akten' : 'Jetzt starten',
      onAction: () => setActiveTab('akten')
    }
  ];

  const completedCount = steps.filter((s) => s.done).length;
  const totalSteps = steps.length;
  const allStepsDone = completedCount === totalSteps;

  const toggleCollapse = (nextVal) => {
    setIsCollapsed(nextVal);
    if (storageKey && typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(storageKey, nextVal ? '1' : '0');
      } catch (_e) {}
    }
  };

  return (
    <section
      role="region"
      aria-label="Mandanten-Einrichtungs- und Fristen-Assistent"
      style={{
        marginBottom: '16px',
        display: 'flex',
        flexDirection: 'column',
        gap: '10px'
      }}
    >
      {/* PROAKTIVER SELBSTHILFE-FRISTENWÄCHTER (IMMER SICHTBAR BEI AKUTEN FRISTEN <= 3 TAGE) */}
      {urgentDeadlines.length > 0 && (
        <div
          style={{
            padding: '11px 16px',
            borderRadius: '10px',
            background: isDarkMode ? 'rgba(244, 63, 94, 0.14)' : '#fff1f2',
            border: `1.5px solid ${theme.gegnerAccent}`,
            color: theme.textMain,
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '10px',
            textAlign: 'left'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flex: '1 1 280px', fontSize: '13px' }}>
            <Icon name="alert" size={18} style={{ color: theme.gegnerAccent, flexShrink: 0 }} />
            <span>
              <strong>Automatische Fristen-Kontrolle:</strong>{' '}
              {urgentDeadlines.length === 1
                ? `Akte ${urgentDeadlines[0].zeichen} (${urgentDeadlines[0].gegner}) hat eine Behördenfrist zum ${urgentDeadlines[0].dateFormatted} (${
                    urgentDeadlines[0].diffDays < 0
                      ? `${Math.abs(urgentDeadlines[0].diffDays)} Tag(e) überfällig`
                      : urgentDeadlines[0].diffDays === 0
                      ? 'HEUTE fällig'
                      : `in ${urgentDeadlines[0].diffDays} Tag(en)`
                  }).`
                : `${urgentDeadlines.length} offene Vorgänge haben eine kritische Frist (überfällig oder in ≤ 3 Tagen fällig).`}
            </span>
          </div>

          <button
            type="button"
            onClick={() => setActiveTab('akten')}
            style={{
              background: theme.gegnerAccent,
              color: '#ffffff',
              border: 'none',
              borderRadius: '7px',
              padding: '6px 12px',
              fontSize: '12px',
              fontWeight: 800,
              cursor: 'pointer',
              whiteSpace: 'nowrap'
            }}
          >
            Jetzt in AKTEN prüfen
          </button>
        </div>
      )}

      {/* KOMPAKTE ZEILE WENN EINGEKLAPPT */}
      {isCollapsed ? (
        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <button
            type="button"
            onClick={() => toggleCollapse(false)}
            style={{
              background: theme.cardBg,
              color: theme.textMuted,
              border: `1px solid ${theme.border}`,
              borderRadius: '999px',
              padding: '5px 12px',
              fontSize: '11.5px',
              fontWeight: 700,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px'
            }}
          >
            <Icon name="check" size={14} style={{ color: '#10b981' }} />
            <span>
              Einrichtungs-Checkliste ({completedCount}/{totalSteps} erledigt) anzeigen
            </span>
          </button>
        </div>
      ) : (
        <div
          style={{
            background: theme.cardBg,
            border: `1px solid ${allStepsDone ? '#10b981' : theme.accent}`,
            borderRadius: '12px',
            padding: '14px 18px',
            display: 'flex',
            flexDirection: 'column',
            gap: '12px',
            textAlign: 'left'
          }}
        >
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: '8px'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '9px' }}>
              <Icon
                name={allStepsDone ? 'check' : 'bulb'}
                size={18}
                style={{ color: allStepsDone ? '#10b981' : theme.accent }}
              />
              <strong style={{ fontSize: '13.5px', color: theme.textMain }}>
                {allStepsDone
                  ? `System- & Technik-Einrichtung vollständig abgeschlossen (${totalSteps}/${totalSteps} bereit)`
                  : `Schnellstart- & Technik-Assistent (${completedCount}/${totalSteps} eingerichtet)`}
              </strong>
            </div>

            <button
              type="button"
              onClick={() => toggleCollapse(true)}
              style={{
                background: 'transparent',
                color: theme.textMuted,
                border: `1px solid ${theme.border}`,
                borderRadius: '6px',
                padding: '4px 10px',
                fontSize: '11.5px',
                fontWeight: 'bold',
                cursor: 'pointer'
              }}
            >
              Ausblenden
            </button>
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
              gap: '10px'
            }}
          >
            {steps.map((st) => (
              <div
                key={st.id}
                style={{
                  background: theme.inputBg,
                  border: `1px solid ${st.done ? 'rgba(16, 185, 129, 0.45)' : theme.border}`,
                  borderRadius: '9px',
                  padding: '10px 12px',
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                  gap: '8px'
                }}
              >
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px' }}>
                    <strong style={{ fontSize: '12.5px', color: theme.textMain }}>{st.title}</strong>
                    <span
                      style={{
                        fontSize: '10.5px',
                        fontWeight: 900,
                        color: st.done ? '#10b981' : '#f59e0b'
                      }}
                    >
                      {st.done ? '✓ OK' : 'OFFEN'}
                    </span>
                  </div>
                  <div
                    style={{
                      fontSize: '11.5px',
                      color: theme.textMuted,
                      marginTop: '4px',
                      wordBreak: 'break-word'
                    }}
                  >
                    {st.desc}
                  </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    onClick={st.onAction}
                    style={{
                      alignSelf: 'flex-start',
                      background: st.done ? 'transparent' : theme.accent,
                      color: st.done ? theme.accent : isDarkMode ? '#020617' : '#ffffff',
                      border: `1px solid ${theme.accent}`,
                      borderRadius: '6px',
                      padding: '5px 10px',
                      fontSize: '11.5px',
                      fontWeight: 800,
                      cursor: 'pointer'
                    }}
                  >
                    {st.actionLabel}
                  </button>

                  {st.secondaryLabel && typeof st.onSecondaryAction === 'function' && (
                    <button
                      type="button"
                      onClick={st.onSecondaryAction}
                      style={{
                        alignSelf: 'flex-start',
                        background: 'transparent',
                        color: theme.textMuted,
                        border: `1px solid ${theme.border}`,
                        borderRadius: '6px',
                        padding: '5px 9px',
                        fontSize: '11px',
                        fontWeight: 700,
                        cursor: 'pointer'
                      }}
                    >
                      {st.secondaryLabel}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

import React, { useState, useMemo } from 'react';
import Icon from '../Icon';

export const PROTECTED_SYSTEM_DOMAINS = new Set([
  'sonar-hub.de',
  'in.sonar-hub.de',
  'simple-fax.de',
  'wilsdorf.org',
  'agenturbooster.de'
]);

export const FREEMAIL_PROVIDER_DOMAINS = new Set([
  'gmail.com',
  'googlemail.com',
  'gmx.de',
  'gmx.net',
  'gmx.at',
  'gmx.ch',
  'web.de',
  't-online.de',
  'outlook.com',
  'outlook.de',
  'hotmail.com',
  'hotmail.de',
  'live.com',
  'live.de',
  'msn.com',
  'icloud.com',
  'me.com',
  'mac.com',
  'yahoo.com',
  'yahoo.de',
  'freenet.de',
  'posteo.de',
  'mailbox.org',
  'proton.me',
  'protonmail.com',
  'protonmail.ch',
  'vodafone.de',
  'arcor.de',
  '1und1.de',
  'ionos.de',
  'strato.de',
  'aol.com',
  'aol.de',
  'mail.de',
  'email.de',
  'online.de'
]);

// Prüft eine Absender-Adresse oder Eingabe-Regel gegen System-, Eigenadress- und Freemail-Schutzsperren
export function inspectSenderBlockOptions(rawEmailOrRule, mailboxes = []) {
  const clean = String(rawEmailOrRule || '').trim().toLowerCase();
  const safeMailboxes = Array.isArray(mailboxes) ? mailboxes : [];

  if (!clean) {
    return {
      emailClean: '',
      domain: '',
      domainRule: '',
      isDomainInput: false,
      isProtectedSystem: false,
      isOwnAddress: false,
      isFreemailDomain: false,
      canBlockSender: false,
      canBlockDomain: false,
      isAlreadyBlocked: false,
      matchingRules: []
    };
  }

  const isDomainInput = clean.startsWith('@') || !clean.includes('@');
  const domain = isDomainInput
    ? clean.replace(/^@+/, '')
    : (clean.split('@')[1] || '').trim();
  const emailClean = isDomainInput ? '' : clean;
  const domainRule = domain ? `@${domain}` : '';

  const isValidDomain = /^[a-z0-9.-]+\.[a-z]{2,}$/.test(domain);
  const isValidEmail = !isDomainInput && /^[^@\s]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(emailClean);

  const isProtectedSystem =
    Boolean(domain) &&
    (PROTECTED_SYSTEM_DOMAINS.has(domain) ||
      domain.endsWith('.sonar-hub.de') ||
      domain.endsWith('.simple-fax.de'));

  const isOwnAddress =
    Boolean(emailClean) &&
    safeMailboxes.some((mb) => {
      const ownIn = String(mb?.inbound_address || '').trim().toLowerCase();
      const ownBiz = String(mb?.original_business_email || '').trim().toLowerCase();
      return emailClean === ownIn || (ownBiz && emailClean === ownBiz);
    });

  const isFreemailDomain = Boolean(domain) && FREEMAIL_PROVIDER_DOMAINS.has(domain);

  const matchingSet = new Set();
  for (const mb of safeMailboxes) {
    const list = Array.isArray(mb?.blocked_senders) ? mb.blocked_senders : [];
    for (const r of list) {
      const norm = String(r || '').trim().toLowerCase();
      if (!norm) continue;
      if (emailClean && norm === emailClean) {
        matchingSet.add(norm);
      } else if (domain && (norm === domainRule || norm === domain)) {
        matchingSet.add(domainRule);
      } else if (
        domain &&
        norm.startsWith('@') &&
        domain.endsWith(`.${norm.slice(1)}`)
      ) {
        matchingSet.add(norm);
      }
    }
  }

  const matchingRules = Array.from(matchingSet);

  return {
    emailClean,
    domain,
    domainRule,
    isDomainInput,
    isProtectedSystem,
    isOwnAddress,
    isFreemailDomain,
    canBlockSender: isValidEmail && !isProtectedSystem && !isOwnAddress,
    canBlockDomain: isValidDomain && !isProtectedSystem && !isFreemailDomain,
    isAlreadyBlocked: matchingRules.length > 0,
    matchingRules
  };
}

// Fasst alle stummgeschalteten Absender & Domains über sämtliche aktiven Postfächer übersichtlich zusammen
export function collectBlockedSendersSummary(mailboxes = []) {
  const safeMailboxes = Array.isArray(mailboxes) ? mailboxes : [];
  const totalMailboxes = safeMailboxes.length;
  const map = new Map();

  for (const mb of safeMailboxes) {
    const rules = Array.isArray(mb?.blocked_senders) ? mb.blocked_senders : [];
    for (const raw of rules) {
      const rule = String(raw || '').trim().toLowerCase();
      if (!rule) continue;
      if (!map.has(rule)) {
        map.set(rule, {
          rule,
          isDomain: rule.startsWith('@'),
          mailboxIds: [],
          mailboxLabels: []
        });
      }
      const entry = map.get(rule);
      if (!entry.mailboxIds.includes(mb.id)) {
        entry.mailboxIds.push(mb.id);
        entry.mailboxLabels.push(mb.unsere_firma || mb.inbound_address || 'Postfach');
      }
    }
  }

  const items = Array.from(map.values())
    .map((entry) => ({
      ...entry,
      appliesToAll: totalMailboxes <= 1 || entry.mailboxIds.length >= totalMailboxes
    }))
    .sort((a, b) => {
      if (a.isDomain !== b.isDomain) return a.isDomain ? -1 : 1;
      return a.rule.localeCompare(b.rule, 'de');
    });

  return {
    items,
    totalUniqueRules: items.length
  };
}

// 1-Klick-Junk-Steuerung in einer E-Mail-Zeile (mit Schnellauswahl für Absender- oder Domain-Stummschaltung)
export function InboundJunkActionButtons({
  mail,
  mailboxes,
  theme,
  isMenuOpen,
  onToggleMenu,
  onMarkJunk,
  disabled = false
}) {
  const [busyScope, setBusyScope] = useState(null);

  const info = useMemo(
    () => inspectSenderBlockOptions(mail?.from_email, mailboxes),
    [mail?.from_email, mailboxes]
  );

  const triggerScope = async (scope) => {
    if (disabled || busyScope) return;
    setBusyScope(scope);
    try {
      await onMarkJunk(mail, scope);
    } finally {
      setBusyScope(null);
    }
  };

  return (
    <div style={{ display: 'inline-flex', flexDirection: 'column', alignItems: 'flex-end', gap: '6px' }}>
      <button
        type="button"
        disabled={disabled || Boolean(busyScope)}
        onClick={() => onToggleMenu(isMenuOpen ? null : mail.id)}
        style={{
          background: isMenuOpen ? theme.hintBg : 'transparent',
          color: theme.complianceAccent,
          border: `1px solid ${theme.hintBorder || theme.complianceAccent}`,
          borderRadius: '6px',
          padding: '7px 10px',
          fontSize: '12px',
          fontWeight: 'bold',
          cursor: disabled || busyScope ? 'wait' : 'pointer',
          display: 'inline-flex',
          alignItems: 'center',
          gap: '5px'
        }}
        title="Als Junk / Spam verschieben oder Absender dauerhaft stummschalten (0 KI-Scans)"
      >
        <Icon name="trash" size={12} />
        <span>{isMenuOpen ? 'Junk ▲' : 'Junk'}</span>
      </button>

      {isMenuOpen && (
        <div
          style={{
            padding: '9px 11px',
            borderRadius: '8px',
            background: theme.cardBg,
            border: `1px solid ${theme.hintBorder || theme.complianceAccent}`,
            display: 'flex',
            flexDirection: 'column',
            gap: '6px',
            minWidth: '250px',
            maxWidth: '340px',
            textAlign: 'left',
            boxShadow: '0 8px 20px rgba(0, 0, 0, 0.28)'
          }}
        >
          <div style={{ fontSize: '11.5px', fontWeight: 800, color: theme.textMain }}>
            Junk-Aktion wählen (0 KI-Scans):
          </div>

          {/* Option 1: Nur diese einzelne E-Mail in Junk verschieben */}
          <button
            type="button"
            disabled={Boolean(busyScope)}
            onClick={() => triggerScope('none')}
            style={{
              background: theme.inputBg,
              color: theme.textMain,
              border: `1px solid ${theme.border}`,
              borderRadius: '6px',
              padding: '6px 9px',
              fontSize: '11.5px',
              fontWeight: 700,
              cursor: busyScope ? 'wait' : 'pointer',
              textAlign: 'left'
            }}
          >
            {busyScope === 'none'
              ? 'Verschiebe...'
              : 'Nur diese E-Mail in Junk verschieben'}
          </button>

          {/* Option 2: Exakte Absender-Adresse dauerhaft stummschalten */}
          {info.canBlockSender ? (
            <button
              type="button"
              disabled={Boolean(busyScope)}
              onClick={() => triggerScope('sender')}
              style={{
                background: theme.hintBg,
                color: theme.complianceAccent,
                border: `1px solid ${theme.hintBorder || theme.complianceAccent}`,
                borderRadius: '6px',
                padding: '6px 9px',
                fontSize: '11.5px',
                fontWeight: 800,
                cursor: busyScope ? 'wait' : 'pointer',
                textAlign: 'left',
                wordBreak: 'break-all'
              }}
            >
              {busyScope === 'sender'
                ? 'Schalte Absender stumm...'
                : `Absender dauerhaft stummschalten (${info.emailClean})`}
            </button>
          ) : (
            <div style={{ fontSize: '11px', color: theme.textMuted }}>
              {info.isOwnAddress
                ? 'Eigene Postfach-/Geschäftsadresse ist vor Selbstsperre geschützt.'
                : info.isProtectedSystem
                  ? 'System-/Fax-Gateway-Adresse ist vor Sperre geschützt.'
                  : 'Keine sperrbare Absender-Adresse erkannt.'}
            </div>
          )}

          {/* Option 3: Ganze Absender-Domain stummschalten (mit hartem Freemail-Schutz!) */}
          {info.canBlockDomain ? (
            <button
              type="button"
              disabled={Boolean(busyScope)}
              onClick={() => triggerScope('domain')}
              style={{
                background: theme.warningBg,
                color: theme.gegnerAccent,
                border: `1px solid ${theme.warningBorder || theme.gegnerAccent}`,
                borderRadius: '6px',
                padding: '6px 9px',
                fontSize: '11.5px',
                fontWeight: 800,
                cursor: busyScope ? 'wait' : 'pointer',
                textAlign: 'left'
              }}
            >
              {busyScope === 'domain'
                ? 'Schalte Domain stumm...'
                : `Ganze Domain stummschalten (${info.domainRule})`}
            </button>
          ) : (
            info.isFreemailDomain && (
              <div
                style={{
                  fontSize: '11px',
                  color: theme.textMuted,
                  padding: '4px 6px',
                  borderRadius: '5px',
                  background: theme.inputBg
                }}
              >
                Freemail-Schutz: <strong>{info.domainRule}</strong> wird nicht pauschal gesperrt, damit echte Mandanten-/Geschäftsmails frei bleiben.
              </div>
            )
          )}
        </div>
      )}
    </div>
  );
}

// Aktions-Buttons innerhalb des getrennten 3. Reiters „🚫 Junk / Spam“ (Wiederherstellen & Entsperren)
export function InboundJunkRestoreActions({
  mail,
  mailboxes,
  theme,
  onRestoreFromJunk,
  onDiscardPermanently,
  disabled = false
}) {
  const [isRestoring, setIsRestoring] = useState(false);

  const info = useMemo(
    () => inspectSenderBlockOptions(mail?.from_email, mailboxes),
    [mail?.from_email, mailboxes]
  );

  const handleRestore = async (unblockSender) => {
    if (disabled || isRestoring) return;
    setIsRestoring(true);
    try {
      await onRestoreFromJunk(mail, unblockSender);
    } finally {
      setIsRestoring(false);
    }
  };

  return (
    <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' }}>
      <button
        type="button"
        disabled={disabled || isRestoring}
        onClick={() => handleRestore(true)}
        style={{
          background: theme.accent,
          color: theme.bg === '#121722' || theme.bg === '#020617' ? '#0B1329' : '#FFFFFF',
          border: 'none',
          borderRadius: '6px',
          padding: '7px 11px',
          fontSize: '12px',
          fontWeight: 800,
          cursor: disabled || isRestoring ? 'wait' : 'pointer'
        }}
        title={
          info.isAlreadyBlocked
            ? `Holt die E-Mail zurück in den Posteingang und hebt die Sperre (${info.matchingRules.join(', ')}) wieder auf`
            : 'Holt die E-Mail zurück in den offenen Posteingang'
        }
      >
        {isRestoring
          ? 'Stelle wieder her...'
          : info.isAlreadyBlocked
            ? '↩ Kein Junk & Absender freigeben'
            : '↩ Kein Junk (In Posteingang)'}
      </button>

      {info.isAlreadyBlocked && (
        <button
          type="button"
          disabled={disabled || isRestoring}
          onClick={() => handleRestore(false)}
          style={{
            background: 'transparent',
            color: theme.accent,
            border: `1px solid ${theme.accent}`,
            borderRadius: '6px',
            padding: '7px 10px',
            fontSize: '11.5px',
            fontWeight: 'bold',
            cursor: disabled || isRestoring ? 'wait' : 'pointer'
          }}
          title="Legt nur diese einzelne E-Mail in den Posteingang, lässt die Absender-/Domain-Sperre aber aktiv"
        >
          Nur diese Mail (Sperre behalten)
        </button>
      )}

      {typeof onDiscardPermanently === 'function' && (
        <button
          type="button"
          disabled={disabled || isRestoring}
          onClick={() => onDiscardPermanently(mail)}
          style={{
            background: 'transparent',
            color: theme.gegnerAccent,
            border: `1px solid ${theme.warningBorder || theme.gegnerAccent}`,
            borderRadius: '6px',
            padding: '7px 10px',
            fontSize: '11.5px',
            fontWeight: 'bold',
            cursor: disabled || isRestoring ? 'wait' : 'pointer'
          }}
          title="Aus Junk in Verworfene / Archiv verschieben"
        >
          Verwerfen
        </button>
      )}
    </div>
  );
}

// Einklappbare Verwaltung der Absender- & Domain-Blockliste (blocked_senders je Postfach)
export function InboundBlocklistManagerPanel({
  theme,
  btnTextColor,
  mailboxes,
  onAddRule,
  onRemoveRule,
  showToast
}) {
  const safeMailboxes = Array.isArray(mailboxes) ? mailboxes : [];
  const [ruleInput, setRuleInput] = useState('');
  const [targetMailboxId, setTargetMailboxId] = useState('__ALL__');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [removingRuleKey, setRemovingRuleKey] = useState(null);

  const summary = useMemo(() => collectBlockedSendersSummary(safeMailboxes), [safeMailboxes]);
  const draftCheck = useMemo(
    () => inspectSenderBlockOptions(ruleInput, safeMailboxes),
    [ruleInput, safeMailboxes]
  );

  if (safeMailboxes.length === 0) return null;

  const handleAddSubmit = async (e) => {
    e.preventDefault();
    const raw = ruleInput.trim().toLowerCase();
    if (!raw || isSubmitting) return;

    if (draftCheck.isProtectedSystem || draftCheck.isOwnAddress) {
      showToast(
        'System-, Fax-Gateway- und eigene Empfangsadressen dürfen nicht blockiert werden.',
        'warning'
      );
      return;
    }

    if (draftCheck.isDomainInput && draftCheck.isFreemailDomain) {
      showToast(
        `Freemail-Domains (${draftCheck.domainRule}) können nicht pauschal gesperrt werden – bitte konkrete Absender-Adresse eingeben.`,
        'warning'
      );
      return;
    }

    if (draftCheck.isDomainInput && !draftCheck.canBlockDomain) {
      showToast('Bitte eine gültige Domain (z. B. @nervig-marketing.de) eingeben.', 'warning');
      return;
    }

    if (!draftCheck.isDomainInput && !draftCheck.canBlockSender) {
      showToast('Bitte eine gültige E-Mail-Adresse (z. B. spam@firma.de) eingeben.', 'warning');
      return;
    }

    const normalizedRule = draftCheck.isDomainInput
      ? draftCheck.domainRule
      : draftCheck.emailClean;

    setIsSubmitting(true);
    try {
      const ok = await onAddRule({
        rule: normalizedRule,
        mailboxId: targetMailboxId === '__ALL__' ? null : targetMailboxId
      });
      if (ok !== false) {
        setRuleInput('');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleRemoveClick = async (rule) => {
    if (removingRuleKey) return;
    setRemovingRuleKey(rule);
    try {
      await onRemoveRule({ rule, mailboxId: null });
    } finally {
      setRemovingRuleKey(null);
    }
  };

  return (
    <div
      style={{
        padding: '12px 14px',
        borderRadius: '8px',
        background: theme.inputBg,
        border: `1px solid ${theme.hintBorder || theme.complianceAccent}`,
        textAlign: 'left',
        display: 'flex',
        flexDirection: 'column',
        gap: '10px',
        fontSize: '12px'
      }}
    >
      <div>
        <strong style={{ color: theme.textMain, fontSize: '12.5px', display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
          <Icon name="shield" size={14} style={{ color: theme.complianceAccent, flexShrink: 0 }} />
          <span>Absender- &amp; Domain-Blockliste ({summary.totalUniqueRules} aktiv • 0 KI-Scans)</span>
        </strong>
        <div style={{ color: theme.textMuted, marginTop: '2px' }}>
          Neue E-Mails stummgeschalteter Absender landen verlustfrei und ohne Benachrichtigung direkt im Reiter „Junk / Spam“ und können jederzeit wiederhergestellt werden.
        </div>
      </div>

      <form
        onSubmit={handleAddSubmit}
        style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' }}
      >
        <input
          type="text"
          spellCheck={false}
          value={ruleInput}
          onChange={(e) => setRuleInput(e.target.value)}
          placeholder="spam@beispiel.de oder @newsletter-domain.de..."
          style={{
            background: theme.cardBg,
            color: theme.textMain,
            border: `1px solid ${theme.border}`,
            borderRadius: '6px',
            padding: '6px 10px',
            fontSize: '12px',
            minWidth: '240px',
            flex: '1 1 240px',
            fontFamily: 'monospace'
          }}
        />

        {safeMailboxes.length > 1 && (
          <select
            value={targetMailboxId}
            onChange={(e) => setTargetMailboxId(e.target.value)}
            style={{
              background: theme.cardBg,
              color: theme.textMain,
              border: `1px solid ${theme.border}`,
              borderRadius: '6px',
              padding: '6px 10px',
              fontSize: '12px'
            }}
          >
            <option value="__ALL__">Für alle {safeMailboxes.length} Postfächer</option>
            {safeMailboxes.map((mb) => (
              <option key={mb.id} value={mb.id}>
                Nur: {mb.inbound_address} ({mb.unsere_firma || 'Mandant'})
              </option>
            ))}
          </select>
        )}

        <button
          type="submit"
          disabled={!ruleInput.trim() || isSubmitting}
          style={{
            background: theme.complianceAccent,
            color: '#FFFFFF',
            border: 'none',
            borderRadius: '6px',
            padding: '6px 13px',
            fontSize: '12px',
            fontWeight: 800,
            cursor: !ruleInput.trim() || isSubmitting ? 'not-allowed' : 'pointer',
            opacity: !ruleInput.trim() || isSubmitting ? 0.6 : 1
          }}
        >
          {isSubmitting ? 'Speichere...' : '+ Stummschalten'}
        </button>
      </form>

      {summary.items.length === 0 ? (
        <div style={{ color: theme.textMuted, fontSize: '11.5px' }}>
          Aktuell sind keine Absender oder Domains auf der Blockliste hinterlegt.
        </div>
      ) : (
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: '6px',
            paddingTop: '6px',
            borderTop: `1px dashed ${theme.border}`
          }}
        >
          {summary.items.map((item) => {
            const isRemoving = removingRuleKey === item.rule;
            return (
              <span
                key={item.rule}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  background: theme.cardBg,
                  border: `1px solid ${
                    item.isDomain ? (theme.warningBorder || theme.gegnerAccent) : (theme.hintBorder || theme.complianceAccent)
                  }`,
                  borderRadius: '999px',
                  padding: '3px 10px',
                  fontSize: '11.5px'
                }}
              >
                <Icon
                  name={item.isDomain ? 'alert' : 'shield'}
                  size={12}
                  style={{ color: item.isDomain ? theme.gegnerAccent : theme.complianceAccent, flexShrink: 0 }}
                />
                <strong style={{ fontFamily: 'monospace', color: theme.textMain }}>
                  {item.rule}
                </strong>
                {!item.appliesToAll && (
                  <span style={{ color: theme.textMuted }}>
                    ({item.mailboxLabels.join(', ')})
                  </span>
                )}
                <button
                  type="button"
                  disabled={isRemoving}
                  onClick={() => handleRemoveClick(item.rule)}
                  style={{
                    background: 'transparent',
                    border: 'none',
                    color: theme.accent,
                    fontWeight: 800,
                    fontSize: '11.5px',
                    cursor: isRemoving ? 'wait' : 'pointer',
                    padding: '0 2px'
                  }}
                  title={`Sperre für ${item.rule} aufheben`}
                >
                  {isRemoving ? '...' : '× Freigeben'}
                </button>
              </span>
            );
          })}
        </div>
      )}
    </div>
  );
}
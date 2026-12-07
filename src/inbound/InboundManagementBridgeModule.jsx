import React, { useState, useMemo } from 'react';

export const HQ_WORKSPACE_ID = '00000000-0000-0000-0000-000000000001';
export const EPICSTAY_WORKSPACE_ID = '00000000-0000-0000-0000-000000000002';
export const JENS_PRIVATE_WORKSPACE_ID = '00000000-0000-0000-0000-000000000003';
export const NICO_PRIVATE_WORKSPACE_ID = '00000000-0000-0000-0000-000000000004';

export const MANAGEMENT_COCKPIT_URL = 'https://management.sonar-hub.de';

// Kurze, platzsparende Workspace-Bezeichnung für Pills & Badges in der E-Mail-Zeile
export function formatShortWorkspaceLabel(workspaceObjOrId, workspaces = []) {
  const wsObj =
    typeof workspaceObjOrId === 'object' && workspaceObjOrId !== null
      ? workspaceObjOrId
      : (Array.isArray(workspaces) ? workspaces : []).find(
          (w) => String(w.id) === String(workspaceObjOrId || '')
        ) || null;

  const id = String(wsObj?.id || workspaceObjOrId || '');
  if (id === HQ_WORKSPACE_ID) return 'SONAR HQ';
  if (id === JENS_PRIVATE_WORKSPACE_ID) return 'Jens Firmen/Privat';
  if (id === NICO_PRIVATE_WORKSPACE_ID) return 'Nico Beratung';
  if (id === EPICSTAY_WORKSPACE_ID) return 'EpicStay';

  const rawName = String(wsObj?.name || '').trim();
  if (!rawName) return 'Workspace';
  return rawName.length > 22 ? `${rawName.slice(0, 20)}…` : rawName;
}

export function formatAssigneeShortLabel(assigneeKey) {
  const clean = String(assigneeKey || '').trim().toLowerCase();
  if (clean === 'nico') return 'Nico';
  if (clean === 'jens') return 'Jens';
  return 'Team';
}

// Ermittelt anhand von Mandanten-Firma & Empfangsadresse automatisch den passenden Ziel-Workspace
export function resolveDefaultWorkspaceIdForMail(mail, bridgeContext) {
  const workspaces = Array.isArray(bridgeContext?.workspaces) ? bridgeContext.workspaces : [];
  if (!bridgeContext?.enabled || workspaces.length === 0) return null;

  const hasAccess = (targetId) =>
    Boolean(targetId) && workspaces.some((w) => String(w.id) === String(targetId));

  // Bereits erfolgte Übergabe auf dieser Mail respektieren, falls Zugriff besteht
  if (mail?.handoff_task_workspace_id && hasAccess(mail.handoff_task_workspace_id)) {
    return String(mail.handoff_task_workspace_id);
  }
  if (mail?.handoff_tx_workspace_id && hasAccess(mail.handoff_tx_workspace_id)) {
    return String(mail.handoff_tx_workspace_id);
  }

  const ctx = `${mail?.unsere_firma || ''} ${mail?.to_address || ''}`.toLowerCase();

  // 1. Jens' eigene Gesellschaften & Privat (WuS, SBS, BAM, Privat) -> strikt privater Jens-Workspace
  const isJensPrivateEntity =
    ctx.includes('wilsdorf') ||
    ctx.includes('sommer') ||
    /\b(wus|w&s|wosfi|sbs|bam)\b/i.test(ctx) ||
    ctx.includes('smartbizz') ||
    ctx.includes('brand & market') ||
    ctx.includes('brand and market') ||
    ctx.includes('bam@in.sonar-hub.de') ||
    ctx.includes('privat');

  if (isJensPrivateEntity && hasAccess(JENS_PRIVATE_WORKSPACE_ID)) {
    return JENS_PRIVATE_WORKSPACE_ID;
  }

  // 2. Nicos eigene Unternehmensberatung -> strikt privater Nico-Workspace
  const isNicoPrivateEntity =
    (ctx.includes('afritsch') ||
      ctx.includes('unternehmensberatung') ||
      ctx.includes('agenturbooster')) &&
    !ctx.includes('sonar');

  if (isNicoPrivateEntity && hasAccess(NICO_PRIVATE_WORKSPACE_ID)) {
    return NICO_PRIVATE_WORKSPACE_ID;
  }

  // 3. Standard: Gemeinsames SONAR HQ (falls Mitglied), sonst erster freigegebener Workspace
  if (hasAccess(HQ_WORKSPACE_ID)) {
    return HQ_WORKSPACE_ID;
  }

  return String(workspaces[0].id);
}

// Löst Ziel-Workspace + Zuständigkeit für Aufgaben (Technik=Jens) & Finanzen (Rechnung=Nico) auf
export function resolveEffectiveHandoffTargets(
  mail,
  bridgeContext,
  routingDefaults = { hqTaskAssignee: 'jens', hqFinanceAssignee: 'nico' },
  mailOverride = null
) {
  const workspaces = Array.isArray(bridgeContext?.workspaces) ? bridgeContext.workspaces : [];
  const defaultWsId = resolveDefaultWorkspaceIdForMail(mail, bridgeContext);

  const chosenWsId =
    mailOverride?.workspaceId &&
    workspaces.some((w) => String(w.id) === String(mailOverride.workspaceId))
      ? String(mailOverride.workspaceId)
      : defaultWsId;

  const isJensPrivate = chosenWsId === JENS_PRIVATE_WORKSPACE_ID;
  const isNicoPrivate = chosenWsId === NICO_PRIVATE_WORKSPACE_ID;

  let taskAssignee = routingDefaults?.hqTaskAssignee || 'jens';
  let financeAssignee = routingDefaults?.hqFinanceAssignee || 'nico';

  if (isJensPrivate) {
    taskAssignee = 'jens';
    financeAssignee = 'jens';
  } else if (isNicoPrivate) {
    taskAssignee = 'nico';
    financeAssignee = 'nico';
  } else {
    if (mailOverride?.taskAssignee) {
      taskAssignee = mailOverride.taskAssignee;
    } else if (mail?.handoff_task_assignee) {
      taskAssignee = mail.handoff_task_assignee;
    }

    if (mailOverride?.financeAssignee) {
      financeAssignee = mailOverride.financeAssignee;
    } else if (mail?.handoff_tx_assignee) {
      financeAssignee = mail.handoff_tx_assignee;
    }
  }

  return {
    workspaceId: chosenWsId,
    workspaceShortLabel: formatShortWorkspaceLabel(chosenWsId, workspaces),
    isPrivateLocked: isJensPrivate || isNicoPrivate,
    taskAssignee,
    financeAssignee
  };
}

// Kompakte Steuerleiste oben im Posteingang: Grundausrichtung (Jens Technik / Nico Finanzen) + 1-Klick-Urlaubsschalter
export function InboundBridgeHeaderBar({
  theme,
  bridgeContext,
  routingDefaults,
  onChangeRoutingDefaults
}) {
  if (!bridgeContext?.enabled) return null;

  const workspaces = Array.isArray(bridgeContext.workspaces) ? bridgeContext.workspaces : [];
  const hasHqAccess = workspaces.some((w) => String(w.id) === HQ_WORKSPACE_ID);
  const taskAssignee = routingDefaults?.hqTaskAssignee || 'jens';
  const financeAssignee = routingDefaults?.hqFinanceAssignee || 'nico';

  const isStandard = taskAssignee === 'jens' && financeAssignee === 'nico';
  const isAllJens = taskAssignee === 'jens' && financeAssignee === 'jens';
  const isAllNico = taskAssignee === 'nico' && financeAssignee === 'nico';

  return (
    <div
      style={{
        padding: '8px 12px',
        borderRadius: '8px',
        background: theme.inputBg,
        border: `1px solid ${theme.border}`,
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: '8px',
        fontSize: '11.5px'
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
        <strong style={{ color: theme.textMain }}>
          🧠 Brücke Managercockpit:
        </strong>

        {hasHqAccess ? (
          <>
            <span style={{ color: theme.textMuted }}>SONAR HQ Zuständigkeit:</span>

            <button
              type="button"
              onClick={() =>
                onChangeRoutingDefaults({
                  ...routingDefaults,
                  hqTaskAssignee: taskAssignee === 'jens' ? 'nico' : 'jens'
                })
              }
              style={{
                background: theme.cardBg,
                color: theme.textMain,
                border: `1px solid ${theme.accent}`,
                borderRadius: '999px',
                padding: '2px 9px',
                fontSize: '11px',
                fontWeight: 800,
                cursor: 'pointer'
              }}
              title="Klicken, um Standard-Zuständigkeit für Aufgaben/Technik im SONAR HQ umzuschalten"
            >
              🛠 Aufgaben/Tech: {formatAssigneeShortLabel(taskAssignee)} ⇄
            </button>

            <button
              type="button"
              onClick={() =>
                onChangeRoutingDefaults({
                  ...routingDefaults,
                  hqFinanceAssignee: financeAssignee === 'nico' ? 'jens' : 'nico'
                })
              }
              style={{
                background: theme.cardBg,
                color: theme.textMain,
                border: '1px solid #f59e0b',
                borderRadius: '999px',
                padding: '2px 9px',
                fontSize: '11px',
                fontWeight: 800,
                cursor: 'pointer'
              }}
              title="Klicken, um Standard-Zuständigkeit für Rechnungen/Finanzen im SONAR HQ umzuschalten (greift auch bei Klick auf Label Rechnung!)"
            >
              💶 Rechnungen: {formatAssigneeShortLabel(financeAssignee)} ⇄
            </button>

            {/* 1-Klick-Schnellschalter für Standard vs. Urlaubsvertretung */}
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
              {!isStandard && (
                <button
                  type="button"
                  onClick={() =>
                    onChangeRoutingDefaults({
                      hqTaskAssignee: 'jens',
                      hqFinanceAssignee: 'nico'
                    })
                  }
                  style={{
                    background: 'transparent',
                    color: theme.accent,
                    border: `1px dashed ${theme.accent}`,
                    borderRadius: '999px',
                    padding: '2px 8px',
                    fontSize: '10.5px',
                    fontWeight: 'bold',
                    cursor: 'pointer'
                  }}
                >
                  ↺ Standard
                </button>
              )}
              <button
                type="button"
                onClick={() =>
                  onChangeRoutingDefaults(
                    isAllJens
                      ? { hqTaskAssignee: 'jens', hqFinanceAssignee: 'nico' }
                      : { hqTaskAssignee: 'jens', hqFinanceAssignee: 'jens' }
                  )
                }
                style={{
                  background: isAllJens ? 'rgba(16, 185, 129, 0.18)' : 'transparent',
                  color: isAllJens ? '#10b981' : theme.textMuted,
                  border: `1px solid ${isAllJens ? '#10b981' : theme.border}`,
                  borderRadius: '999px',
                  padding: '2px 8px',
                  fontSize: '10.5px',
                  fontWeight: 'bold',
                  cursor: 'pointer'
                }}
                title="Urlaubsmodus: Alle neuen HQ-Aufgaben & HQ-Rechnungen vorübergehend Jens zuweisen"
              >
                {isAllJens ? '✓ Alles → Jens aktiv' : 'Urlaub Nico (→ Jens)'}
              </button>
              <button
                type="button"
                onClick={() =>
                  onChangeRoutingDefaults(
                    isAllNico
                      ? { hqTaskAssignee: 'jens', hqFinanceAssignee: 'nico' }
                      : { hqTaskAssignee: 'nico', hqFinanceAssignee: 'nico' }
                  )
                }
                style={{
                  background: isAllNico ? 'rgba(16, 185, 129, 0.18)' : 'transparent',
                  color: isAllNico ? '#10b981' : theme.textMuted,
                  border: `1px solid ${isAllNico ? '#10b981' : theme.border}`,
                  borderRadius: '999px',
                  padding: '2px 8px',
                  fontSize: '10.5px',
                  fontWeight: 'bold',
                  cursor: 'pointer'
                }}
                title="Urlaubsmodus: Alle neuen HQ-Aufgaben & HQ-Rechnungen vorübergehend Nico zuweisen"
              >
                {isAllNico ? '✓ Alles → Nico aktiv' : 'Urlaub Jens (→ Nico)'}
              </button>
            </div>
          </>
        ) : (
          <span style={{ color: theme.textMuted }}>
            Aktive Workspaces: {workspaces.map((w) => formatShortWorkspaceLabel(w)).join(', ')}
          </span>
        )}
      </div>

      <a
        href={MANAGEMENT_COCKPIT_URL}
        target="_blank"
        rel="noopener noreferrer"
        style={{
          color: theme.accent,
          fontWeight: 800,
          textDecoration: 'none',
          border: `1px solid ${theme.accent}`,
          borderRadius: '6px',
          padding: '3px 9px',
          fontSize: '11px',
          whiteSpace: 'nowrap'
        }}
        title="SONAR Managercockpit in neuem Tab öffnen"
      >
        ↗ Managercockpit öffnen
      </a>
    </div>
  );
}

// Grüne/gelbe Status-Badges an der E-Mail-Zeile nach erfolgter Übergabe
export function InboundEmailHandoffBadges({ mail, bridgeContext }) {
  const workspaces = Array.isArray(bridgeContext?.workspaces) ? bridgeContext.workspaces : [];
  const hasTask = Boolean(mail?.handoff_task_id);
  const hasTx = Boolean(mail?.handoff_transaction_id);

  if (!hasTask && !hasTx) return null;

  return (
    <>
      {hasTask && (
        <a
          href={MANAGEMENT_COCKPIT_URL}
          target="_blank"
          rel="noopener noreferrer"
          style={{
            background: 'rgba(14, 165, 233, 0.16)',
            color: '#38bdf8',
            border: '1px solid #0ea5e9',
            borderRadius: '4px',
            padding: '1px 7px',
            fontSize: '11px',
            fontWeight: 800,
            textDecoration: 'none'
          }}
          title="Als Aufgabe im SONAR Managercockpit hinterlegt (Klicken zum Öffnen)"
        >
          ✓ Aufgabe ({formatShortWorkspaceLabel(mail.handoff_task_workspace_id, workspaces)}
          {mail.handoff_task_assignee ? ` • ${formatAssigneeShortLabel(mail.handoff_task_assignee)}` : ''})
        </a>
      )}

      {hasTx && (
        <a
          href={MANAGEMENT_COCKPIT_URL}
          target="_blank"
          rel="noopener noreferrer"
          style={{
            background: 'rgba(245, 158, 11, 0.16)',
            color: '#fbbf24',
            border: '1px solid #f59e0b',
            borderRadius: '4px',
            padding: '1px 7px',
            fontSize: '11px',
            fontWeight: 800,
            textDecoration: 'none'
          }}
          title="Als offener Rechnungs-Prüfbeleg in Finanzen übergeben (Klicken zum Öffnen)"
        >
          ✓ Prüfbeleg Finanzen ({formatShortWorkspaceLabel(mail.handoff_tx_workspace_id, workspaces)}
          {mail.handoff_tx_assignee ? ` • ${formatAssigneeShortLabel(mail.handoff_tx_assignee)}` : ''})
        </a>
      )}
    </>
  );
}

// 1-Klick-Übergabe-Buttons je E-Mail (inkl. 1-Klick-Workspace- & Personen-Wechsel für Einzelfälle)
export function InboundEmailBridgeActions({
  mail,
  theme,
  bridgeContext,
  routingDefaults,
  mailOverride,
  onChangeMailOverride,
  onHandoffToTask,
  onHandoffToTransaction,
  busyState = null,
  disabled = false
}) {
  const [showTaskOptions, setShowTaskOptions] = useState(false);
  const [prioDraft, setPrioDraft] = useState('normal');
  const [dueDaysDraft, setDueDaysDraft] = useState(2);
  const [noteDraft, setNoteDraft] = useState('');

  const workspaces = useMemo(
    () => (Array.isArray(bridgeContext?.workspaces) ? bridgeContext.workspaces : []),
    [bridgeContext?.workspaces]
  );

  const targets = useMemo(
    () => resolveEffectiveHandoffTargets(mail, bridgeContext, routingDefaults, mailOverride),
    [mail, bridgeContext, routingDefaults, mailOverride]
  );

  if (!bridgeContext?.enabled || workspaces.length === 0 || mail?.status === 'junk') {
    return null;
  }

  const isTaskBusy = busyState === 'task';
  const isTxBusy = busyState === 'tx';
  const anyBusy = Boolean(busyState) || disabled;

  // Schaltet per 1-Klick zwischen den freigegebenen Workspaces des Nutzers um (z. B. Jens Privat <-> SONAR HQ)
  const cycleWorkspace = () => {
    if (workspaces.length <= 1 || anyBusy) return;
    const idx = workspaces.findIndex((w) => String(w.id) === String(targets.workspaceId));
    const nextWs = workspaces[(idx + 1) % workspaces.length];
    onChangeMailOverride(mail.id, {
      ...(mailOverride || {}),
      workspaceId: String(nextWs.id)
    });
  };

  // Schaltet im gemeinsamen SONAR HQ per 1-Klick den Empfänger für genau diese Mail um (Jens <-> Nico)
  const toggleSingleTaskAssignee = () => {
    if (targets.isPrivateLocked || anyBusy) return;
    onChangeMailOverride(mail.id, {
      ...(mailOverride || {}),
      workspaceId: targets.workspaceId,
      taskAssignee: targets.taskAssignee === 'jens' ? 'nico' : 'jens'
    });
  };

  const toggleSingleFinanceAssignee = () => {
    if (targets.isPrivateLocked || anyBusy) return;
    onChangeMailOverride(mail.id, {
      ...(mailOverride || {}),
      workspaceId: targets.workspaceId,
      financeAssignee: targets.financeAssignee === 'nico' ? 'jens' : 'nico'
    });
  };

  const triggerTask = async (customOpts = null) => {
    if (anyBusy) return;
    await onHandoffToTask(mail, {
      workspaceId: targets.workspaceId,
      assigneeKey: targets.taskAssignee,
      priority: customOpts?.priority || 'normal',
      dueDays: customOpts?.dueDays ?? 2,
      customNote: customOpts?.customNote || ''
    });
    if (showTaskOptions) {
      setShowTaskOptions(false);
      setNoteDraft('');
    }
  };

  const triggerTransaction = async () => {
    if (anyBusy) return;
    await onHandoffToTransaction(mail, {
      workspaceId: targets.workspaceId,
      assigneeKey: targets.financeAssignee
    });
  };

  return (
    <div
      style={{
        display: 'inline-flex',
        flexDirection: 'column',
        alignItems: 'flex-end',
        gap: '5px'
      }}
    >
      <div style={{ display: 'inline-flex', flexWrap: 'wrap', alignItems: 'center', gap: '5px' }}>
        {/* 1-Klick-Ziel-Workspace-Umschalter (z. B. Jens Firmen/Privat <-> SONAR HQ) */}
        <button
          type="button"
          disabled={anyBusy || workspaces.length <= 1}
          onClick={cycleWorkspace}
          style={{
            background: targets.isPrivateLocked
              ? 'rgba(139, 92, 246, 0.15)'
              : 'rgba(14, 165, 233, 0.12)',
            color: targets.isPrivateLocked ? '#c4b5fd' : theme.textMain,
            border: `1px dashed ${targets.isPrivateLocked ? '#8b5cf6' : theme.border}`,
            borderRadius: '6px',
            padding: '6px 8px',
            fontSize: '11px',
            fontWeight: 700,
            cursor: workspaces.length > 1 && !anyBusy ? 'pointer' : 'default'
          }}
          title={
            workspaces.length > 1
              ? `Ziel-Workspace im Managercockpit: ${targets.workspaceShortLabel} (Klicken zum Umschalten)`
              : `Ziel-Workspace: ${targets.workspaceShortLabel}`
          }
        >
          {targets.isPrivateLocked ? '🔒 ' : '🏢 '}
          {targets.workspaceShortLabel}
          {workspaces.length > 1 ? ' ⇄' : ''}
        </button>

        {/* BUTTON 1: -> ALS AUFGABE INS MANAGERCOCKPIT */}
        <div style={{ display: 'inline-flex', alignItems: 'center' }}>
          <button
            type="button"
            disabled={anyBusy}
            onClick={() => triggerTask(null)}
            style={{
              background: mail.handoff_task_id
                ? 'rgba(14, 165, 233, 0.18)'
                : 'rgba(14, 165, 233, 0.1)',
              color: '#38bdf8',
              border: '1px solid #0ea5e9',
              borderTopLeftRadius: '6px',
              borderBottomLeftRadius: '6px',
              borderTopRightRadius: '0px',
              borderBottomRightRadius: '0px',
              padding: '6px 9px',
              fontSize: '11.5px',
              fontWeight: 800,
              cursor: anyBusy ? 'wait' : 'pointer'
            }}
            title={`1-Klick: Als Aufgabe für ${formatAssigneeShortLabel(targets.taskAssignee)} in „${targets.workspaceShortLabel}“ anlegen`}
          >
            {isTaskBusy
              ? 'Übergebe...'
              : `→ Aufgabe (${formatAssigneeShortLabel(targets.taskAssignee)})`}
          </button>

          {!targets.isPrivateLocked && (
            <button
              type="button"
              disabled={anyBusy}
              onClick={toggleSingleTaskAssignee}
              style={{
                background: 'rgba(14, 165, 233, 0.1)',
                color: '#38bdf8',
                borderTop: '1px solid #0ea5e9',
                borderBottom: '1px solid #0ea5e9',
                borderLeft: 'none',
                borderRight: '1px solid #0ea5e9',
                padding: '6px 6px',
                fontSize: '11px',
                fontWeight: 800,
                cursor: anyBusy ? 'wait' : 'pointer'
              }}
              title="Zuständigkeit für diese Aufgabe zwischen Jens und Nico wechseln"
            >
              ⇄
            </button>
          )}

          <button
            type="button"
            disabled={anyBusy}
            onClick={() => setShowTaskOptions((prev) => !prev)}
            style={{
              background: showTaskOptions ? '#0ea5e9' : 'rgba(14, 165, 233, 0.1)',
              color: showTaskOptions ? '#000000' : '#38bdf8',
              borderTop: '1px solid #0ea5e9',
              borderBottom: '1px solid #0ea5e9',
              borderRight: '1px solid #0ea5e9',
              borderLeft: targets.isPrivateLocked ? 'none' : 'none',
              borderTopRightRadius: '6px',
              borderBottomRightRadius: '6px',
              padding: '6px 6px',
              fontSize: '11px',
              fontWeight: 800,
              cursor: anyBusy ? 'wait' : 'pointer'
            }}
            title="Optional: Priorität, Fälligkeit oder kurze Arbeitsnotiz vor Übergabe wählen"
          >
            ▾
          </button>
        </div>

        {/* BUTTON 2: -> ALS RECHNUNG / PRÜFBELEG IN FINANZEN (VOLLAUTOMATISCH OHNE POPUP) */}
        <div style={{ display: 'inline-flex', alignItems: 'center' }}>
          <button
            type="button"
            disabled={anyBusy}
            onClick={triggerTransaction}
            style={{
              background: mail.handoff_transaction_id
                ? 'rgba(245, 158, 11, 0.22)'
                : 'rgba(245, 158, 11, 0.12)',
              color: '#fbbf24',
              border: '1px solid #f59e0b',
              borderTopLeftRadius: '6px',
              borderBottomLeftRadius: '6px',
              borderTopRightRadius: targets.isPrivateLocked ? '6px' : '0px',
              borderBottomRightRadius: targets.isPrivateLocked ? '6px' : '0px',
              padding: '6px 9px',
              fontSize: '11.5px',
              fontWeight: 800,
              cursor: anyBusy ? 'wait' : 'pointer'
            }}
            title={`1-Klick (ohne Rückfrage): Als offenen Prüfbeleg in Finanzen (${targets.workspaceShortLabel} • ${formatAssigneeShortLabel(targets.financeAssignee)}) übergeben & Label Rechnung setzen`}
          >
            {isTxBusy
              ? 'Buche...'
              : `→ Rechnung (${formatAssigneeShortLabel(targets.financeAssignee)})`}
          </button>

          {!targets.isPrivateLocked && (
            <button
              type="button"
              disabled={anyBusy}
              onClick={toggleSingleFinanceAssignee}
              style={{
                background: 'rgba(245, 158, 11, 0.12)',
                color: '#fbbf24',
                borderTop: '1px solid #f59e0b',
                borderBottom: '1px solid #f59e0b',
                borderRight: '1px solid #f59e0b',
                borderLeft: 'none',
                borderTopRightRadius: '6px',
                borderBottomRightRadius: '6px',
                padding: '6px 6px',
                fontSize: '11px',
                fontWeight: 800,
                cursor: anyBusy ? 'wait' : 'pointer'
              }}
              title="Rechnungs-Prüfer für diese E-Mail zwischen Nico und Jens wechseln"
            >
              ⇄
            </button>
          )}
        </div>
      </div>

      {/* OPTIONALES MINI-MENÜ FÜR PRIORITÄT / FÄLLIGKEIT / KURZNOTIZ BEI AUFGABEN */}
      {showTaskOptions && (
        <div
          style={{
            padding: '8px 10px',
            borderRadius: '8px',
            background: theme.cardBg,
            border: '1px solid #0ea5e9',
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: '6px',
            maxWidth: '420px',
            fontSize: '11.5px'
          }}
        >
          <select
            value={prioDraft}
            onChange={(e) => setPrioDraft(e.target.value)}
            style={{
              background: theme.inputBg,
              color: theme.textMain,
              border: `1px solid ${theme.border}`,
              borderRadius: '5px',
              padding: '4px 7px',
              fontSize: '11.5px'
            }}
          >
            <option value="normal">Prio: Normal</option>
            <option value="hoch">Prio: Hoch</option>
            <option value="kritisch">Prio: Kritisch</option>
          </select>

          <select
            value={dueDaysDraft}
            onChange={(e) => setDueDaysDraft(Number(e.target.value))}
            style={{
              background: theme.inputBg,
              color: theme.textMain,
              border: `1px solid ${theme.border}`,
              borderRadius: '5px',
              padding: '4px 7px',
              fontSize: '11.5px'
            }}
          >
            <option value={0}>Fällig: Heute</option>
            <option value={1}>Fällig: +1 Tag</option>
            <option value={2}>Fällig: +2 Tage</option>
            <option value={7}>Fällig: +7 Tage</option>
          </select>

          <input
            type="text"
            value={noteDraft}
            onChange={(e) => setNoteDraft(e.target.value)}
            placeholder="Kurze Anweisung (optional)..."
            style={{
              background: theme.inputBg,
              color: theme.textMain,
              border: `1px solid ${theme.border}`,
              borderRadius: '5px',
              padding: '4px 8px',
              fontSize: '11.5px',
              flex: '1 1 160px'
            }}
          />

          <button
            type="button"
            disabled={anyBusy}
            onClick={() =>
              triggerTask({
                priority: prioDraft,
                dueDays: dueDaysDraft,
                customNote: noteDraft
              })
            }
            style={{
              background: '#0ea5e9',
              color: '#000000',
              border: 'none',
              borderRadius: '5px',
              padding: '5px 10px',
              fontSize: '11.5px',
              fontWeight: 800,
              cursor: 'pointer'
            }}
          >
            ✓ Aufgabe senden
          </button>
        </div>
      )}
    </div>
  );
}
// src/config/sonarLegalConfig.js
// ZENTRALE ANBIETER-, IMPRESSUMS-, SUPPORT- & LIZENZ-KONFIGURATION (1-SCHALTER-PRINZIP)
// Stand: 14.12.2026 | Abgeglichen mit SONAR Rechtspaket v1.0
// 'nico' = Übergangs- & Vertriebsbetrieb über Unternehmensberatung Nicolas Luca Afritsch (ohne Namensnennung Dritter)
// 'wus'  = Späterer Direktbetrieb über die Wilsdorf & Sommer GmbH

export const ACTIVE_OPERATOR = 'nico'; // Später einfach auf 'wus' ändern!

export const LEGAL_PACKAGE_META = {
  version: '1.0',
  stand: '14.12.2026',
  publicUrls: {
    hub: 'https://sonar-hub.de',
    impressum: 'https://sonar-hub.de/impressum',
    datenschutz: 'https://sonar-hub.de/datenschutz',
    agb: 'https://sonar-hub.de/agb',
    avv: 'https://sonar-hub.de/avv',
    subprocessors: 'https://sonar-hub.de/unterauftragsverarbeiter',
    barrierefreiheit: 'https://sonar-hub.de/barrierefreiheit'
  }
};

export const LEGAL_OPERATORS = {
  nico: {
    id: 'nico',
    companyName: 'Unternehmensberatung Nicolas Luca Afritsch',
    brandAddition: 'SONAR Systems & Vertrieb',
    legalFormNote: 'Einzelunternehmen',
    representativeLabel: 'Inhaber & Verantwortlicher',
    representativeName: 'Nicolas Luca Afritsch',
    addressLine: 'Am Teich 1, 22941 Delingsdorf, Deutschland',
    registerInfo: null, // Kein HRB-Eintrag erforderlich
    vatId: null,        // Keine USt-IdNr. ausgewiesen
    contactEmail: 'mail@agenturbooster.de',
    contactPhone: '+49 176 81559491',
    contactFax: null,
    websiteUrl: 'https://sonar-hub.de',
    bafaConsultantId: '225965',
    mstvResponsible: 'Nicolas Luca Afritsch, Am Teich 1, 22941 Delingsdorf',
    jurisdictionCity: 'Ahrensburg',
    supervisoryAuthority: {
      name: 'Unabhängiges Landeszentrum für Datenschutz Schleswig-Holstein (ULD)',
      address: 'Holstenstraße 98, 24103 Kiel, Deutschland',
      phone: '+49 431 988-1200',
      email: 'mail@datenschutzzentrum.de',
      website: 'https://www.datenschutzzentrum.de'
    },
    footerCopyrightLine:
      '© 2026 SONAR COCKPIT – Vertrieb & Bereitstellung: Unternehmensberatung Nicolas Luca Afritsch. Alle Urheber- und Schutzrechte vorbehalten (§§ 69a ff. UrhG, GeschGehG).',
    modalFooterCopyrightLine:
      '© 2026 SONAR COCKPIT – Bereitstellung: Unternehmensberatung Nicolas Luca Afritsch. Alle Rechte an Software & Prüf-Algorithmen vorbehalten (§§ 69a ff. UrhG, GeschGehG).',
    ipHolderClause:
      'der berechtigten Urheber und Lizenzgeber (vertrieben durch die Unternehmensberatung Nicolas Luca Afritsch)',
    supportSenderName: 'SONAR Support-Team',
    supportMailSignOffName: 'Nicolas Luca Afritsch',
    supportMailSignOffCompany: 'Unternehmensberatung Nicolas Luca Afritsch',
    adminNotifyEmail: 'mail@agenturbooster.de'
  },

  wus: {
    id: 'wus',
    companyName: 'Wilsdorf & Sommer GmbH',
    brandAddition: 'SMART SONAR COCKPIT',
    legalFormNote: 'Gesellschaft mit beschränkter Haftung (GmbH)',
    representativeLabel: 'Vertreten durch den einzelvertretungsberechtigten Geschäftsführer',
    representativeName: 'Jens Wilsdorf',
    addressLine: 'Voglerstraße 28, 01277 Dresden, Deutschland',
    registerInfo: 'Registergericht: Amtsgericht Dresden | Handelsregisternummer: HRB 43220',
    vatId: 'DE354922817',
    contactEmail: 'post@wilsdorf.org / wilsdorf.und.sommer@gmail.com',
    contactPhone: null,
    contactFax: '0351 85074535',
    websiteUrl: 'https://sonar-hub.de',
    bafaConsultantId: null,
    mstvResponsible: 'Jens Wilsdorf, Voglerstraße 28, 01277 Dresden',
    jurisdictionCity: 'Dresden',
    supervisoryAuthority: {
      name: 'Sächsische Datenschutz- und Transparenzbeauftragte (SDTB)',
      address: 'Devrientstraße 5, 01067 Dresden, Deutschland',
      phone: '+49 351 85471-101',
      email: 'post@sdtb.sachsen.de',
      website: 'https://www.datenschutz.sachsen.de'
    },
    footerCopyrightLine:
      '© 2026 Wilsdorf & Sommer GmbH – SMART SONAR COCKPIT. Alle Rechte vorbehalten (§§ 69a ff. UrhG, GeschGehG).',
    modalFooterCopyrightLine:
      '© 2026 Wilsdorf & Sommer GmbH – SMART SONAR COCKPIT. Alle Rechte vorbehalten (§§ 69a ff. UrhG, GeschGehG).',
    ipHolderClause: 'der Wilsdorf & Sommer GmbH',
    supportSenderName: 'SONAR Support (Jens Wilsdorf)',
    supportMailSignOffName: 'Jens Wilsdorf',
    supportMailSignOffCompany: 'Wilsdorf & Sommer GmbH',
    adminNotifyEmail: 'post@wilsdorf.org'
  }
};

export function getActiveLegalOperator() {
  return LEGAL_OPERATORS[ACTIVE_OPERATOR] || LEGAL_OPERATORS.nico;
}

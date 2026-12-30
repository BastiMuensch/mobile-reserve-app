import { parseSemVer } from './updateCheck';
import { isWebRole, type WebRole } from './webRoles';

export type ReleaseAudience = WebRole;

export interface ReleaseNotes {
  version: string;
  changes: Record<'SCHULAMT' | 'SCHOOL', readonly string[]> & { TEACHER?: readonly string[] };
}

export interface ReleaseNotice {
  version: string;
  changes: readonly string[];
}

const TEACHER_CHANGES_0_1_38 = [
  'Neue Einsätze zeigen Ihre tatsächlich eingeplanten Unterrichtsstunden und den richtigen Beginn auch bei Teilbesetzungen. Spätere Stundenplanänderungen verändern diese Angaben nicht. Bei älteren Einsätzen ohne verlässliche Stundenangabe stimmen Sie den Beginn bitte mit der Schule ab.',
  'Die Anmeldung lädt weniger Daten und startet dadurch schneller.',
  'Ihr Einsatzplan aktualisiert sich auch bei langsamen Verbindungen zuverlässig. Nach einem Tageswechsel wird der nächste Einsatz korrekt angezeigt, auch wenn die App über Nacht geöffnet bleibt.',
  'Kalendereinträge erscheinen als ganztägige Termine und nennen die Unterrichtsstunden im Text. Die konkreten Uhrzeiten stimmen Sie mit der Schule ab.',
] as const;

const CHANGES_0_1_44 = {
  SCHULAMT: [
    'Passende Bedarfe am selben Schulstandort lassen sich gemeinsam mit einer Reserve besetzen, etwa die 1.–3. und die 4.–6. Stunde. Sie wählen zusätzliche Bedarfe direkt beim Zuweisen aus; auch die Idealbesetzung berücksichtigt solche Kombinationen.',
    'Die Tagessperre bleibt für andere Schulen und Standorte bestehen, auch bei einem einzelnen Einsatz mit nur drei Stunden. Zusätzliche Bedarfe sind nur mit eindeutig bekannten, überschneidungsfreien Unterrichtsstunden möglich.',
    'Beide Ausfallmeldungen bleiben getrennt. Rückkehr oder Stornierung einer Lehrkraft beendet nur deren Vertretungsblock; Stundenmeldungen und Verlauf bleiben eindeutig zugeordnet.',
  ],
  SCHOOL: [
    'Eine Mobile Reserve kann mehrere zeitlich passende Ausfälle am selben Schulstandort übernehmen. Melden Sie weiterhin jeden Ausfall einzeln mit den benötigten Unterrichtsstunden; das Schulamt kann die Besetzung gemeinsam vornehmen.',
    'Rückkehrmeldungen und Stundenmeldungen bleiben für jeden Bedarf getrennt. Endet eine Vertretung früher, bleibt der andere Einsatz bestehen.',
  ],
  TEACHER: [
    'Mehrere Vertretungen am selben Schulstandort erscheinen als gemeinsamer Tagesplan mit Gesamtstunden, Unterrichtsblöcken und den jeweils vertretenen Lehrkräften.',
    'Sie können die angezeigten offenen Vertretungsblöcke eines Tages gemeinsam bestätigen. Die Bestätigung mehrerer Tage derselben Anforderung bleibt möglich; später ergänzte Einsätze benötigen eine neue Bestätigung.',
  ],
} satisfies ReleaseNotes['changes'];

// 0.1.49's image build failed on the moving runner; 0.1.50 ships the same app changes.
const CHANGES_0_1_49 = {
  SCHULAMT: [
    'Schulen können Stundenänderungen für einzelne Tage zur Prüfung einreichen. Sie geben diese frei oder lehnen sie ab. Bestehende Zuweisungen bleiben verbindlich; widersprechende Zuweisungen und Absagen müssen vor der Freigabe gesondert bearbeitet werden.',
    'Bayerische Ferien bis Sommer 2030, Feiertage und Buß- und Bettag werden bei neuen Unterrichtszuweisungen ausgelassen. Bestehende Einsätze an unterrichtsfreien Tagen erscheinen zur Prüfung. Offene Bedarfe planen über die nächsten Unterrichtstage.',
    'Geänderte Schulnachrichten informieren das Schulamt erneut. Bei geänderten organisatorischen Vermerken erhalten auch künftig eingesetzte Reserven einen E-Mail-Hinweis auf das Portal.',
    'Schulen sehen die Stammschule der zugewiesenen Reserve. Mobile Einsatzdetails sind mittig ausgerichtet. Die Einsatzbestätigung bleibt nach hängenden Verbindungen wieder bedienbar und lädt den aktuellen Stand nach.',
  ],
  SCHOOL: [
    'In den Einsatzdetails steht die Stammschule direkt unter dem Namen der Mobilen Reserve. Auf dem Handy öffnet sich das Detailfenster mittig auf dem Bildschirm.',
    'Über „Stunden / Vermerk bearbeiten“ können Sie Stundenänderungen für einzelne Tage einreichen. Sie gelten erst nach Freigabe durch das Schulamt. Bestehende Zuweisungen bleiben bis zu einer ausdrücklichen Änderung durch das Schulamt verbindlich.',
    'Organisatorische Vermerke lassen sich nachträglich bearbeiten. Das Schulamt und künftig eingesetzte Reserven werden per E-Mail informiert. Private Nachrichten ans Schulamt informieren ausschließlich das Schulamt.',
    'Bayerische Ferien, Feiertage und Buß- und Bettag werden bei neuen Unterrichtszuweisungen automatisch ausgelassen.',
  ],
  TEACHER: [
    'Bleibt eine Einsatzbestätigung wegen einer hängenden Verbindung ausgegraut, wird sie nach spätestens 30 Sekunden wieder bedienbar. Ein Hinweis erklärt den Stand; die Einsätze werden neu geladen. Eine möglicherweise bereits gespeicherte Bestätigung wird dabei berücksichtigt.',
    'Ändert eine Einsatzschule den organisatorischen Vermerk für einen künftigen Einsatz, erhalten Sie einen E-Mail-Hinweis. Den aktuellen Vermerk lesen Sie nach Anmeldung im Portal.',
    'Neue Unterrichtszuweisungen berücksichtigen bayerische Ferien, Feiertage und Buß- und Bettag. Bestehende Einsätze prüft das Schulamt gesondert. Daraus folgt keine Änderung Ihrer dienstlichen Anwesenheitspflicht.',
  ],
} satisfies ReleaseNotes['changes'];

// Add an entry with every version bump. Keep irrelevant audiences empty; TEACHER
// may be omitted for historical releases. These notes need no GitHub access.
export const RELEASE_NOTES: readonly ReleaseNotes[] = [
  {
    version: '0.2.0',
    changes: {
      SCHULAMT: [
        'Zwei Teilzeitreserven können sich einen Tag teilen, etwa die 1.–3. und die 4.–6. Stunde. Einzelsuche und Besetzungsvorschläge nennen dafür die noch freien Stunden.',
        'In der Monatsübersicht rücken Unterschrift und Name bei langen Tabellen auf eine neue Seite. Excel-Exporte zeigen den Status auf Deutsch, der Export einer Reserve zusätzlich die freigegebenen Ist-Stunden.',
        'Abwesenheiten und Stornierungen werden auch bei gleichzeitiger Bearbeitung zuverlässig gespeichert. Beim Zurücksetzen aller Bedarfe erhalten eingeplante Reserven eine Absage.',
        'Nach 7 Tagen ohne Nutzung wird das Schulamt automatisch abgemeldet. Unter „Passwort & Geräte“ ändern Sie Ihr Passwort und melden alle anderen Geräte ab, zum Beispiel nach dem Verlust eines Handys.',
      ],
      SCHOOL: [
        'Die Einsatzdetails zeigen bei längeren Ausfällen zuerst, wer als Nächstes kommt. Lassen sich Ihre Bedarfe gerade nicht laden, erscheint ein deutlicher Hinweis statt einer leeren Liste.',
        'Löschen Sie im Schulprofil Ihre Bedarfe, betrifft das nur noch offene und künftige. Geleistete Einsätze und gemeldete Stunden bleiben als Nachweis erhalten, eingeplante Reserven erhalten eine Absage.',
        'Nach einer gemeldeten Rückkehr können Sie Vermerk und Stunden der verbleibenden Einsatztage weiterhin ändern. Bedarfe lassen sich bis zum Ende des nächsten Schuljahres melden.',
        'Unter „Passwort & Geräte“ ändern Sie Ihr Passwort und melden bei Bedarf alle anderen Geräte ab.',
      ],
      TEACHER: [
        'Auf dem Handy stehen „Ungeplanten Ausfall melden“ und „Längere Abwesenheit melden“ jetzt direkt beim nächsten Einsatz. Vor dem Absenden sehen Sie die betroffenen Einsätze, danach bleibt der gemeldete Ausfall in Ihrer Übersicht sichtbar.',
        'Neu und freiwillig: Der Fahrtennachweis unter „Dokumente & Abrechnung“ stellt Ihre dienstlichen Strecken als PDF oder Excel-Datei zusammen. Sie schalten ihn in Ihrem Profil ein; nur Sie sehen die Angaben, und Sie können ihn jederzeit widerrufen.',
        'Push-Mitteilungen bleiben auf regelmäßig genutzten Geräten dauerhaft aktiv.',
        'Unter „Passwort & Geräte“ ändern Sie Ihr Passwort und melden bei Bedarf alle anderen Geräte ab, zum Beispiel nach dem Verlust eines Handys.',
      ],
    },
  },
  {
    version: '0.1.53',
    changes: {
      SCHULAMT: [
        'Im Modus „Allgemein“ plant der Sammelvorschlag zuerst fachlich passende Reserven für alle Schulen ein. Für danach noch unbesetzte Einsatztage schlägt er die nächstgelegene verfügbare Reserve vor, auch wenn ihre Qualifikation vom Bedarf abweicht.',
        '„Ausweichbesetzung nach Entfernung“ zeigt die Luftlinie vom Wohnort zur Einsatzschule oder Außenstelle. Sie bestätigen die Auswahl bei der Freigabe. Stundenplan, Abwesenheiten und die Befähigung für ausdrücklich angefragten Sport gelten weiterhin.',
      ],
      SCHOOL: [],
      TEACHER: [],
    },
  },
  {
    version: '0.1.52',
    changes: {
      SCHULAMT: [
        'Tage werden nur rot dargestellt, wenn ein Bedarf ohne Reserve abgesagt wurde. Unterrichtsfreie Tage ohne Bedarf erscheinen nicht mehr als offen.',
        'Neue Bedarfsmeldungen benötigen mindestens einen Unterrichtstag. Bereits gemeldete irrtümliche Bedarfe können Sie stornieren und die Schule auf Wunsch per E-Mail informieren.',
        'Für jeden Einsatztag zeigt die SVS-Tagesliste die gespeicherten Zuweisungen. „Excel herunterladen“ liefert eine sortierbare Liste. Bei einem am Einsatztag noch offenen Ende steht ein Strich hinter dem Anfangsdatum.',
        'Für Besetzungsvorschläge können Sie statt des Standards „Fachgenau“ den Modus „Allgemein“ wählen und jederzeit zurückschalten. Bereits gespeicherte Einsätze bleiben unverändert.',
      ],
      SCHOOL: [
        'Meldungen, die ausschließlich Wochenenden, Ferien oder Feiertage betreffen, finden Sie im Archiv.',
        'Neue Bedarfsmeldungen müssen mindestens einen Unterrichtstag enthalten. Irrtümliche Meldungen kann das Schulamt stornieren.',
      ],
      TEACHER: [],
    },
  },
  {
    version: '0.1.51',
    changes: {
      SCHULAMT: [
        'Eintägige Bedarfe können einzelne Unterrichtsstunden mit Lücken enthalten. Die ausgewählten Stunden werden bei der Besetzung berücksichtigt.',
        '„Zuweisungen prüfen“ öffnet die Einsätze an unterrichtsfreien Tagen. Mit „Als geprüft markieren“ blenden Sie den Hinweis für die angezeigten Zuweisungen dauerhaft aus.',
      ],
      SCHOOL: [
        'Unter „1 Tag Bedarf“ kreuzen Sie die benötigten Unterrichtsstunden einzeln an. Sie können zum Beispiel die 2. und 5. Stunde auswählen.',
      ],
      TEACHER: [
        'Auch bei eintägigen Einsätzen können die zugewiesenen Unterrichtsstunden Lücken enthalten. Im Einsatzplan sehen Sie die einzelnen Stunden.',
      ],
    },
  },
  { version: '0.1.50', changes: CHANGES_0_1_49 },
  { version: '0.1.49', changes: CHANGES_0_1_49 },
  {
    version: '0.1.48',
    changes: {
      SCHULAMT: [
        'E-Mails und Kalenderanhänge an Mobile Reserven nennen die zu vertretende Lehrkraft nicht mehr. Schule, Klasse, Einsatztage und Vorgangsnummer bleiben zur Zuordnung enthalten. In App und Portal bleibt der Name nach Anmeldung sichtbar.',
        'Frei eingegebene Schulhinweise werden Mobilen Reserven nur nach Anmeldung im Portal angezeigt, da sie Namen enthalten können. E-Mails an Schulen behalten die Angaben zur eindeutigen Zuordnung.',
      ],
      SCHOOL: [
        'Ihre E-Mails behalten den Namen der zu vertretenden Lehrkraft zur Zuordnung. Mobile Reserven erhalten den Namen und frei eingegebene Schulhinweise nur in App und Portal nach Anmeldung, nicht in E-Mails oder Kalenderanhängen.',
      ],
      TEACHER: [
        'E-Mails und Kalenderanhänge enthalten den Namen der zu vertretenden Lehrkraft nicht mehr. Sie finden ihn weiterhin nach Anmeldung in App und Portal; Schule, Klasse, Termine und Vorgangsnummer bleiben in den Nachrichten erhalten.',
        'Frei eingegebene Hinweise der Schule lesen Sie nach Anmeldung im Portal. Die Einsatzmail weist auf vorhandene Hinweise hin.',
      ],
    },
  },
  {
    version: '0.1.47',
    changes: {
      SCHULAMT: [
        'E-Mails sind übersichtlicher gegliedert und auch auf kleinen Bildschirmen gut lesbar. Einsatzdaten, Hinweise und nächste Schritte stehen in getrennten Abschnitten.',
        'Absagen nennen Lehrkraft, Klasse und Datum bereits im Betreff. Der Text zeigt Schule, Standort, Anforderungszeitraum, Vorgangsnummer sowie die konkret abgesagten Tage und Reststunden.',
        'Auch zurückgenommene Absagen, Zuweisungen und Stornierungen sind klarer dem betroffenen Vorgang zugeordnet. Kalenderanhänge und die reine Textansicht bleiben erhalten.',
      ],
      SCHOOL: [
        'Absagen lassen sich bei mehreren gemeldeten Lehrkräften leichter zuordnen: Name, Klasse und Datum stehen im Betreff; im Text finden Sie die Vorgangsnummer und die konkret betroffenen Tage und Stunden.',
        'E-Mails zu Absagen, wieder geöffneten Anforderungen und Zuweisungen sind übersichtlich gegliedert. Der gesamte Anforderungszeitraum und die jeweils betroffenen Einsatztage werden getrennt dargestellt.',
      ],
      TEACHER: [
        'Einsatzmails zeigen Termine und Unterrichtsstunden, Einsatzort, vertretene Lehrkraft, Klasse und Hinweise der Schule in klar getrennten Abschnitten – auch auf dem Handy.',
        'Neue Einsätze und Stornierungen nennen Schule und Zeitraum bereits im Betreff. Kalenderanhänge bei neuen Zuweisungen bleiben erhalten.',
      ],
    },
  },
  {
    version: '0.1.46',
    changes: {
      SCHULAMT: [
        'Die Reservenübersicht berücksichtigt freigegebene Ist-Stunden, stornierte Einsätze und heutige Ausfälle korrekt. Längere Abwesenheiten bleiben auch am letzten Tag, bei der Übernahme ins nächste Schuljahr und in der Monatsmeldung berücksichtigt.',
        'Nicht gespeicherte Eingaben werden beim Seitenwechsel zuverlässiger geschützt. Logo und Unterschrift lassen sich mit der Tastatur auswählen; die Unterschrift ist vor und nach dem Speichern sichtbar.',
        'Beim Löschen von Schulen und Wiederherstellen einer Sicherung werden nicht mehr verwendete Bilder bereinigt. Weiter verwendete Login-Logos bleiben erhalten; auch GIF- und WebP-Schulbilder werden korrekt aufgeräumt.',
        'Übersicht und Abmeldung bleiben auch ohne erlaubte Push-Mitteilungen bedienbar. Die Anmeldung ist im Dunkelmodus besser lesbar. Ein Passwortreset sperrt gleichzeitig laufende Anmeldungen mit dem alten Passwort. Koordinaten mit dem Wert 0 bleiben in den Einstellungen erhalten.',
      ],
      SCHOOL: [
        'Beim Verlassen eines bearbeiteten Schulprofils werden nicht gespeicherte Änderungen zuverlässiger erkannt, auch über „Zurück zum Dashboard“ und die Zurück-Schaltfläche des Browsers.',
        'Bedarfsmeldungen prüfen auch nach einem Tageswechsel das aktuelle Datum. Vergangene Tage können nicht mehr als neuer Bedarf abgesendet werden.',
        'Nicht mehr verwendete Schulbilder werden zuverlässig bereinigt, auch im GIF- und WebP-Format. Bilder, die noch zu einer Schule oder Außenstelle gehören, bleiben erhalten.',
        'Übersicht und Abmeldung bleiben auch ohne erlaubte Push-Mitteilungen bedienbar. Die Anmeldung ist im Dunkelmodus besser lesbar. Ein Passwortreset sperrt gleichzeitig laufende Anmeldungen mit dem alten Passwort.',
      ],
      TEACHER: [
        'Ihr Einsatzplan zeigt die angeforderte Einsatzart und, sofern angegeben, Jahrgangsstufe und Fach. Diese Angaben stehen auch bei den einzelnen Vertretungsblöcken eines gemeinsamen Tagesplans.',
        'Leere oder unvollständige Koordinaten werden beim Bestätigen als Fehler angezeigt, statt versehentlich einen falschen Wohnort zu übernehmen.',
        'Beim Seitenwechsel werden nicht gespeicherte Profiländerungen zuverlässiger geschützt, auch beim Zurückgehen im Browser.',
        'Übersicht und Abmeldung bleiben auch ohne erlaubte Push-Mitteilungen bedienbar. Die Anmeldung ist im Dunkelmodus besser lesbar. Ein Passwortreset sperrt gleichzeitig laufende Anmeldungen mit dem alten Passwort.',
      ],
    },
  },
  {
    version: '0.1.45',
    changes: {
      ...CHANGES_0_1_44,
      SCHULAMT: [
        'Mobile Reserven zeigen ihre Stammschule dezent bei den Vorschlägen, in der manuellen Auswahl und in der Reservenübersicht. Ist das Bezirkssystem eingeschaltet, erscheint zusätzlich der bei der Reserve eingetragene Bezirk.',
        ...CHANGES_0_1_44.SCHULAMT,
      ],
    },
  },
  {
    version: '0.1.44',
    changes: CHANGES_0_1_44,
  },
  {
    version: '0.1.43',
    changes: {
      SCHULAMT: [
        'Unter „Bedarf & Zuweisung“ können Sie Fachlehrkraft-Bedarfe mit eigenen Fachrichtungen freischalten. Passende Fachlehrkräfte werden bevorzugt; Ausweichbesetzungen bestätigen Sie ausdrücklich.',
        'Definieren Sie eine gemeinsame Bezirksliste für Schulen und Reserven. Abweichende Schreibweisen lassen sich in den Einstellungen zusammenführen.',
        'Vorschläge und Stundenübersichten bleiben bei Hintergrundaktualisierungen sichtbar. Neue Eingabefelder passen auch auf kleine Bildschirme.',
      ],
      SCHOOL: [
        'Wenn Ihr Schulamt die Funktion freischaltet, können Sie gezielt eine Fachlehrkraft anfordern und die Fachrichtung auswählen. Die Fachrichtung zugewiesener Reserven wird ebenfalls angezeigt.',
        'Ihre Bedarfsliste bleibt bei Hintergrundaktualisierungen ruhig; Fehlermeldungen verschwinden nach erfolgreichem Laden.',
      ],
      TEACHER: [
        'Wenn Ihr Schulamt Fachlehrkraft-Bedarfe nutzt, ergänzen Sie als Fachlehrkraft Ihre Fachrichtungen im Profil oder bei der Registrierung. Mehrfachauswahl ist möglich.',
        'Hat Ihr Schulamt Bezirke festgelegt, wählen Sie den Schulamtsbezirk bei der Registrierung aus der gemeinsamen Liste.',
      ],
    },
  },
  {
    version: '0.1.42',
    changes: {
      SCHULAMT: [
        'Schulen melden für Einsätze bis heute die tatsächlich geleisteten Stunden und zusätzliche Aufgaben. Sie prüfen die Meldungen unter „Stundenmeldungen zur Prüfung“; erst nach Ihrer Freigabe zählen sie als Ist-Stunden.',
        'Schulen können Bedarfe vorzeitig beenden oder stornieren. Bereits geleistete oder gemeldete Stunden bleiben erhalten, betroffene Reserven werden benachrichtigt.',
        'Bedarfe enthalten Schulart, Jahrgangsstufe und Fach. Vorschläge prüfen die fachliche Eignung; abweichende Besetzungen bestätigen Sie ausdrücklich. Reserven ohne Qualifikationsstatus gelten vorläufig als passend.',
        'Beim Bedarf steht oben, wer zuletzt in derselben Klasse vertreten hat; diese Reserven sind in der Vorschlagsliste markiert. „3a“, „3 a“ und „Klasse 3a“ gelten als dieselbe Klasse. Besetzungsvorschläge planen bis zu einem gewählten Tag.',
      ],
      SCHOOL: [
        'Neu: „Stunden melden / korrigieren“ für Einsätze bis einschließlich heute. Melden Sie tatsächlich geleistete Unterrichtsstunden und zusätzliche Aufgaben; das Schulamt prüft und gibt frei.',
        '„Bedarf ändern / beenden“ meldet eine frühere Rückkehr oder storniert den restlichen Bedarf. Ist heute schon eine Reserve eingeplant, können Sie den heutigen Einsatz dabei behalten.',
        'Beim Melden geben Sie die benötigte Schulart an, optional Jahrgangsstufe und Fach. Ist die Funktion freigeschaltet, können Sie Ihre Nachricht ans Schulamt später einsehen und ändern.',
      ],
      TEACHER: [
        'Fehlt Ihr Qualifikationsstatus, weist die Startseite direkt darauf hin. Bis zur Ergänzung werden Sie vorläufig für alle Einsätze vorgeschlagen – bitte ergänzen Sie die Angaben im Profil.',
        'Endet ein Bedarf früher, werden entfallende Einsätze aufgehoben und Sie werden benachrichtigt. Bereits geleistete Einsätze bleiben dokumentiert.',
      ],
    },
  },
  {
    version: '0.1.41',
    changes: {
      SCHULAMT: [
        'Schulen und Mobile Reserven können einen frei eingetragenen Schulamtsbezirk erhalten. Unter Einstellungen → Zuweisung lässt sich der standardmäßig ausgeschaltete Bezirksfilter aktivieren.',
        'Der Bezirksfilter verwendet ausschließlich eingetragene Bezirke und filtert Schulen, Bedarfe, Karte sowie vorgeschlagene und manuell auswählbare Mobile Reserven. Die Kennzahlen im Kopfbereich zeigen weiterhin das gesamte Schulamt.',
        'Bei der Registrierung erscheint ein Hinweis zu Art und Zweck der Datenspeicherung mit verpflichtender Bestätigung. Zeitpunkt und angezeigter Text werden gespeichert; eine geänderte Erklärung muss erneut bestätigt werden.',
        'Die Schulauswahl zeigt Schulnamen statt interner IDs. Lange Namen werden umgebrochen, Auswahllisten sind auch auf kleinen Bildschirmen scrollbar. Technische Abhängigkeiten wurden aktualisiert.',
      ],
      SCHOOL: [],
      TEACHER: [
        'Bei der Registrierung wird vor dem Absenden der Hinweis zur Datenspeicherung angezeigt und ausdrücklich bestätigt. Ein Schulamtsbezirk kann optional eingetragen werden.',
        'Die Schulauswahl zeigt lange Namen vollständig mit Zeilenumbruch und bleibt auf kleinen Bildschirmen bedienbar.',
      ],
    },
  },
  {
    version: '0.1.40',
    changes: {
      SCHULAMT: [
        'Schulen und Mobile Reserven können einen frei eingetragenen Schulamtsbezirk erhalten. Unter Einstellungen → Zuweisung lässt sich der standardmäßig ausgeschaltete Bezirksfilter aktivieren.',
        'Der Bezirksfilter verwendet ausschließlich eingetragene Bezirke und filtert Schulen, Bedarfe, Karte sowie vorgeschlagene und manuell auswählbare Mobile Reserven. Die Kennzahlen im Kopfbereich zeigen weiterhin das gesamte Schulamt.',
        'Bei der Registrierung erscheint ein Hinweis zu Art und Zweck der Datenspeicherung mit verpflichtender Bestätigung. Zeitpunkt und angezeigter Text werden gespeichert; eine geänderte Erklärung muss erneut bestätigt werden.',
        'Die Schulauswahl zeigt Schulnamen statt interner IDs. Lange Namen werden umgebrochen, Auswahllisten sind auch auf kleinen Bildschirmen scrollbar.',
      ],
      SCHOOL: [],
      TEACHER: [
        'Bei der Registrierung wird vor dem Absenden der Hinweis zur Datenspeicherung angezeigt und ausdrücklich bestätigt. Ein Schulamtsbezirk kann optional eingetragen werden.',
        'Die Schulauswahl zeigt lange Namen vollständig mit Zeilenumbruch und bleibt auf kleinen Bildschirmen bedienbar.',
      ],
    },
  },
  {
    version: '0.1.39',
    changes: {
      SCHULAMT: [
        'Bedarfe und Idealbesetzung zeigen die angefragten Stunden je Wochentag. Ausgewählte Vorschläge bleiben bei einer Neuberechnung erhalten; Absagen lassen sich gezielt für einzelne Tage bearbeiten. Die Berechnung großer Pläne ist deutlich schneller.',
        'Neue Zuweisungen speichern die belegten Unterrichtsstunden. Mobile Reserven sehen auch bei Teilbesetzungen den richtigen Beginn; bei älteren Einsätzen ohne verlässliche Stundenangabe wird um Abstimmung gebeten. Schulen sehen konkrete Einsatzstunden sowie direkte Telefon- und E-Mail-Links.',
        'Rückkehrmeldungen berücksichtigen den angegebenen letzten Einsatztag. Stundenpläne werden beim Speichern genauer geprüft; Kalenderdateien enthalten die Unterrichtsstunden im Text und den Einsatz als ganztägigen Termin.',
        'Die Anmeldung lädt weniger Daten. Übersichten aktualisieren sich auch bei langsamen Verbindungen zuverlässig; Tageswechsel und Wechsel des Schuljahres werden korrekt berücksichtigt.',
      ],
      SCHOOL: [
        'Bei neuen Zuweisungen werden die tatsächlich belegten Unterrichtsstunden gespeichert und den Mobilen Reserven als Einsatzbeginn angezeigt. Spätere Änderungen am Stundenplan verändern diese Angaben nicht.',
        'Rückkehrmeldungen richten sich nach dem angegebenen letzten Einsatztag. Bedarfe und Nachrichten zeigen die Unterrichtsstunden passend zum jeweiligen Wochentag.',
        'Die Anmeldung startet mit weniger Daten; Ihre Übersicht aktualisiert sich auch bei langsamen Verbindungen zuverlässig. Kalendereinträge enthalten die Unterrichtsstunden im Text und erscheinen als ganztägige Termine.',
        'Ihre Bedarfsübersicht zeigt bei Zuweisungen jetzt die konkreten Unterrichtsstunden. Über direkte Telefon- und E-Mail-Links erreichen Sie die zugewiesene Mobile Reserve.',
      ],
      TEACHER: TEACHER_CHANGES_0_1_38,
    },
  },
  {
    version: '0.1.38',
    changes: {
      SCHULAMT: [
        'Bedarfe und Idealbesetzung zeigen die angefragten Stunden je Wochentag. Ausgewählte Vorschläge bleiben bei einer Neuberechnung erhalten; Absagen lassen sich gezielt für einzelne Tage bearbeiten. Die Berechnung großer Pläne ist deutlich schneller.',
        'Neue Zuweisungen speichern die tatsächlich belegten Unterrichtsstunden. Mobile Reserven sehen dadurch auch bei Teilbesetzungen den richtigen Beginn. Bei älteren Einsätzen ohne verlässliche Stundenangabe wird um Abstimmung mit der Schule gebeten.',
        'Rückkehrmeldungen berücksichtigen den angegebenen letzten Einsatztag. Stundenpläne werden beim Speichern genauer geprüft; Kalenderdateien enthalten die Unterrichtsstunden im Text und den Einsatz als ganztägigen Termin.',
        'Die Anmeldung lädt weniger Daten. Übersichten aktualisieren sich auch bei langsamen Verbindungen zuverlässig; Tageswechsel und Wechsel des Schuljahres werden korrekt berücksichtigt.',
      ],
      SCHOOL: [
        'Bei neuen Zuweisungen werden die tatsächlich belegten Unterrichtsstunden gespeichert und den Mobilen Reserven als Einsatzbeginn angezeigt. Spätere Änderungen am Stundenplan verändern diese Angaben nicht.',
        'Rückkehrmeldungen richten sich nach dem angegebenen letzten Einsatztag. Bedarfe und Nachrichten zeigen die Unterrichtsstunden passend zum jeweiligen Wochentag.',
        'Die Anmeldung startet mit weniger Daten; Ihre Übersicht aktualisiert sich auch bei langsamen Verbindungen zuverlässig. Kalendereinträge enthalten die Unterrichtsstunden im Text und erscheinen als ganztägige Termine.',
      ],
      TEACHER: TEACHER_CHANGES_0_1_38,
    },
  },
  {
    version: '0.1.37',
    changes: {
      SCHULAMT: [
        'Die Übersicht zeigt wieder farbige Kennzahlenkarten. Die Karte mit Reserven und Schulen ist standardmäßig geöffnet und lässt sich weiterhin vergrößern.',
        'Besetzte Bedarfe und Tage ohne Reserve zeigen heute und die sechs vorherigen Tage; laufende und kommende Einsätze bleiben sichtbar. Ältere Einträge finden Sie im separaten Archiv. Durch die neue Ansichtsgrenze werden keine Daten gelöscht.',
        'Passende Reserven erscheinen direkt beim ausgewählten Bedarf. Navigation, Schulverwaltung, Zuweisungsdialoge und Bedienelemente sind übersichtlicher und auf kleinen Bildschirmen leichter zu bedienen.',
        'Die Einstellungen sind nach Zuweisung, Dokumenten und Benachrichtigungen gegliedert. Jeder Bereich wird separat gespeichert; Entwürfe in anderen Bereichen bleiben erhalten.',
      ],
      SCHOOL: [
        'Die Übersicht „Unsere Bedarfe“ bietet mehr Platz für Ihre Meldungen. Neue Anfragen öffnen Sie über „Bedarf melden“ in einem eigenen Dialog; vor dem Verwerfen ungespeicherter Angaben wird nachgefragt.',
        'Eingabefelder, Stundenplanauswahl und Schaltflächen lassen sich auf kleinen Bildschirmen leichter bedienen.',
      ],
    },
  },
  {
    version: '0.1.36',
    changes: {
      SCHULAMT: [
        'Aus 0.1.35: „Mangel an Reserven“ in den Einstellungen schließt bei neuen Einzelzuweisungen und der Idealbesetzung Tagesbedarfe auch mit kürzeren Einsätzen ab. Reststunden werden abgesagt und der Schule mitgeteilt. Der Modus bleibt bis zum bewussten Ausschalten und Speichern aktiv.',
        'Aus 0.1.35: Krankmeldungen und andere Abwesenheiten gelten auch bei der manuellen Auswahl. Außerhalb regulärer Einsatztage ist eine ausdrücklich bestätigte manuelle Zuweisung möglich; diese Ausnahmen erscheinen nicht in den Empfehlungen.',
        'Aus 0.1.35: Mehrtagesanfragen rutschen zum nächsten offenen Tag, etwa von Montag auf Mittwoch, wenn Montag und Dienstag besetzt sind. Der ursprüngliche Zeitraum bleibt sichtbar.',
        'Neu: Schulen ohne allgemeine Profilhinweise sehen auf ihrer Übersicht „Ergänzen Sie Ihr Schulprofil“ mit direktem Link. So können sie Informationen zur Anmeldung vor Ort und zu Unterrichtszeiten für Mobile Reserven hinterlegen.',
      ],
      SCHOOL: [
        'Neu: Fehlen allgemeine Hinweise im Schulprofil, erinnert Ihre Übersicht mit „Ergänzen Sie Ihr Schulprofil“ daran. Der direkte Link führt zur Eingabe von Informationen zur Anmeldung vor Ort und zu Unterrichtszeiten für Mobile Reserven.',
        'Aus 0.1.35: Bei Reservemangel kann Ihr Schulamt einen Tagesbedarf mit einem kürzeren Einsatz abschließen. Abgesagte Reststunden stehen in der Zuweisungs-E-Mail und der Einsatzübersicht. Weitere offene Tage bleiben bestehen.',
      ],
    },
  },
  {
    version: '0.1.35',
    changes: {
      SCHULAMT: [
        'Unter „Einstellungen“ können Sie „Mangel an Reserven“ aktivieren. Bei neuen Einzelzuweisungen und der Idealbesetzung schließen auch kürzere Einsätze den Tagesbedarf ab; übrige Stunden werden abgesagt und der Schule mitgeteilt.',
        'Krankmeldungen und andere Abwesenheiten werden auch bei der manuellen Auswahl zuverlässig berücksichtigt.',
        'Außerhalb regulärer Einsatztage sind Reserven mit ausdrücklicher Bestätigung manuell zuweisbar. In den Empfehlungen erscheinen diese Ausnahmen nicht.',
        'Mehrtagesanfragen werden nach ihrem nächsten offenen Tag einsortiert: Sind etwa Montag und Dienstag besetzt, erscheint die Anfrage bei Mittwoch. Der ursprüngliche Zeitraum bleibt sichtbar.',
      ],
      SCHOOL: [
        'Bei Reservemangel kann Ihr Schulamt einen Tagesbedarf mit einem kürzeren Einsatz abschließen. Über abgesagte Reststunden informiert die Zuweisungs-E-Mail; sie sind auch in der Einsatzübersicht erkennbar. Weitere offene Tage bleiben bestehen.',
      ],
    },
  },
  {
    version: '0.1.34',
    changes: {
      SCHULAMT: [
        'Die Schulübersicht merkt sich die gewählte Sortierung „Prio“ oder „Datum“ im jeweiligen Browser, auch nach dem Neuladen.',
      ],
      SCHOOL: [
        'Ihre gewählte Sortierung „Prio“ oder „Datum“ bleibt in diesem Browser jetzt auch nach dem Neuladen erhalten.',
      ],
    },
  },
  {
    version: '0.1.33',
    changes: {
      SCHULAMT: [
        'Schulen können ihre aktiven und ausstehenden Anfragen jetzt über „Prio“ und „Datum“ entweder nach Priorität gruppieren oder nach Einsatzbeginn aufsteigend sortieren.',
      ],
      SCHOOL: [
        'In Ihrer Bedarfsübersicht wechseln Sie mit „Prio“ und „Datum“ zwischen der Gruppierung nach Priorität und der Sortierung nach Einsatzbeginn. Die Statusfilter funktionieren in beiden Ansichten.',
      ],
    },
  },
  {
    version: '0.1.32',
    changes: {
      SCHULAMT: [
        'Klassenangaben und Absagebegründungen werden nun ebenfalls 30 Tage nach Abschluss eines Bedarfs entfernt. Einsatzdaten, Absagetage und Stundenstatistiken bleiben bis zur regulären Löschung erhalten.',
        'Die automatische Bereinigung erfasst ungenutzte Uploads zuverlässiger. Fehlgeschlagene Dateilöschungen werden erneut versucht; ein Lauf gilt erst nach vollständiger Bereinigung als erfolgreich.',
      ],
      SCHOOL: [
        'Klassenangaben und Absagebegründungen abgeschlossener Bedarfe werden nach 30 Tagen automatisch entfernt. Einsatzdaten und Absagetage bleiben bis zur regulären Löschung erhalten.',
      ],
    },
  },
  {
    version: '0.1.31',
    changes: {
      SCHULAMT: [
        'Die Dringlichkeitsnachricht ist standardmäßig deaktiviert. Unter „Einstellungen“ können Sie die Eingabe für Ihre Schulen freischalten. Der Updatehinweis für Schulen erwähnt diese optionale Funktion nicht.',
        'Vorschläge und Idealbesetzung berücksichtigen auch Reserven mit weniger verfügbaren Stunden. Umfangreichere Tagesbedarfe erhalten bei der Dringlichkeit mehr Gewicht.',
        'Vollständig versorgte mehrtägige Bedarfe gelten als erledigt. Unter „Besetzte Bedarfe“ sehen Sie auch Teilbesetzungen, ausstehende Bestätigungen und die zu vertretende Lehrkraft.',
        'Der Beginn laut Stundenplan, etwa ab der 3. Stunde, erscheint jetzt für jeden Einsatztag korrekt bei den Mobilen Reserven sowie in Einsatznachrichten und Kalendereinträgen.',
      ],
      SCHOOL: [
        'Der angegebene Unterrichtsbeginn wird den Mobilen Reserven nun auch bei mehrtägigen Bedarfen für jeden Einsatztag korrekt angezeigt.',
      ],
    },
  },
  {
    version: '0.1.30',
    changes: {
      SCHULAMT: [
        'Die Dringlichkeitsnachricht ist standardmäßig deaktiviert. Unter „Einstellungen“ können Sie die Eingabe für Ihre Schulen freischalten.',
        'Vorschläge und Idealbesetzung berücksichtigen auch Reserven mit weniger verfügbaren Stunden. Umfangreichere Tagesbedarfe erhalten bei der Dringlichkeit mehr Gewicht.',
        'Vollständig versorgte mehrtägige Bedarfe gelten als erledigt. Unter „Besetzte Bedarfe“ sehen Sie auch Teilbesetzungen, ausstehende Bestätigungen und die zu vertretende Lehrkraft.',
        'Der Beginn laut Stundenplan, etwa ab der 3. Stunde, erscheint jetzt für jeden Einsatztag korrekt bei den Mobilen Reserven sowie in Einsatznachrichten und Kalendereinträgen.',
      ],
      SCHOOL: [
        'Die zusätzliche Dringlichkeitsnachricht bei Bedarfsmeldungen ist nur sichtbar, wenn Ihr Schulamt sie freigeschaltet hat.',
        'Der angegebene Unterrichtsbeginn wird den Mobilen Reserven nun auch bei mehrtägigen Bedarfen für jeden Einsatztag korrekt angezeigt.',
      ],
    },
  },
  {
    version: '0.1.29',
    changes: {
      SCHULAMT: [
        'Bei längerfristigen Bedarfen zeigen und berücksichtigen die Besetzungsvorschläge, wer in der Vorwoche bereits in derselben Klasse eingeplant war.',
        'Unter „Stunden & Statistik“ sehen Sie geplante Unterrichtsstunden je Reserve nach Woche, Monat und Schuljahr. Die Auswertung lässt sich als CSV herunterladen; sie erfasst keine tatsächlich geleistete Arbeitszeit.',
        'Zuweisungen, Wochenstunden, Stornierungen und Kontowechsel wurden korrigiert. Navigation und mobile Ansichten sind übersichtlicher.',
      ],
      SCHOOL: [
        'Bei Bedarfen können Sie jetzt eine Klasse oder Lerngruppe angeben. Mit einer einheitlichen Bezeichnung kann das Schulamt frühere Einsätze bei längerfristigen Besetzungen berücksichtigen.',
        'Die Klassenangabe ist in der Bedarfsübersicht und im Einsatzplan der zugewiesenen Lehrkraft sichtbar. Der Wechsel zwischen Konten wurde verbessert.',
      ],
    },
  },
  {
    version: '0.1.28',
    changes: {
      SCHULAMT: [
        'Schulen können bei besonders dringenden Bedarfen eine Begründung für das Schulamt ergänzen. Sie ist in der Bedarfsübersicht und der Idealbesetzung sichtbar.',
        'Nach Updates informiert ein kurzer Hinweis über die neue Version und ihre Änderungen. Schulen erhalten nur für sie relevante Informationen.',
      ],
      SCHOOL: [
        'Bei besonders dringenden Bedarfen können Sie jetzt eine Begründung für das Schulamt ergänzen. Diese wird nicht an die Lehrkräfte weitergegeben.',
        'Nach Updates sehen Sie einmalig die neue Version und die Änderungen, die Ihre Schule betreffen.',
      ],
    },
  },
];

export function getReleaseNotice(
  installedVersion: string,
  role: string,
  releases: readonly ReleaseNotes[] = RELEASE_NOTES,
): ReleaseNotice | null {
  if (!isWebRole(role)) return null;
  const parsed = parseSemVer(installedVersion);
  if (!parsed) return null;
  // Development/prerelease images carry the same changes as their base version,
  // but display and acknowledge their actual installed version separately.
  const baseVersion = `${parsed.major}.${parsed.minor}.${parsed.patch}`;
  const release = releases.find(entry => entry.version === baseVersion);
  const changes = release?.changes[role];
  if (!changes?.length) return null;
  return { version: installedVersion.trim().replace(/^v/, ''), changes };
}

/** Records when an installation first served the notes of a version. */
export function releaseFirstShownKey(version: string): string {
  return `installed-release-first-shown:${version}`;
}

export function releaseSeenKey(userId: string, version: string): string {
  return `installed-release-seen:${userId}:${version}`;
}

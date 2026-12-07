import { NextResponse } from "next/server";
import ExcelJS from "exceljs";
import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import { sanitizeFilenamePart } from "@/lib/pdfGenerator";
import { loadTravelContextWithRouting, requireTravelLogUser, travelError, travelNoStore } from "@/lib/travelLogData";
import { buildTravelRows, travelPeriodRange, type TravelRow } from "@/lib/travelLogReport";

// Fahrtenaufstellung als PDF/Excel. Hilfsdokument; es wird nichts verrechnet.

const NOTE = "Hilfsaufstellung aus MobileReserve.digital. Sie ersetzt nicht die Formulare des Landesamts für Finanzen (z. B. Trennungsgeldabrechnung bei täglicher Rückkehr, Anlage Monatsaufstellung). "
  + "Angegeben ist die einfache Strecke von der Wohnung zum Einsatzort in vollen Kilometern; die Quelle ist je Ort eingetragen oder berechnet. Maßgeblich ist die kürzeste verkehrsübliche Straßenverbindung. "
  + "Die Strecke zur Stammschule ist nur zur Information angegeben, es wird nichts verrechnet.";

const germanDate = (key: string) => `${key.slice(8, 10)}.${key.slice(5, 7)}.${key.slice(0, 4)}`;
const kmText = (value: number | null) => (value === null ? "–" : String(value));
const cell = (value: string) => (/^[=+\-@\t\r]/.test(value) ? `'${value}` : value);

export async function GET(request: Request) {
  const auth = await requireTravelLogUser();
  if (auth.response) return auth.response;

  const params = new URL(request.url).searchParams;
  const period = params.get("period") ?? "";
  const format = params.get("format") ?? "pdf";
  const range = travelPeriodRange(period, params.get("date") ?? "");
  if (!range) return travelError("Ungültiger Zeitraum. Erwartet werden period=day|week|month und date=JJJJ-MM-TT.", 400);
  if (format !== "pdf" && format !== "xlsx") return travelError("Ungültiges Format. Erlaubt sind pdf und xlsx.", 400);

  try {
    const { context } = await loadTravelContextWithRouting(auth.userId);
    const { rows, totals } = buildTravelRows({
      assignments: context.assignments.map((item) => ({ ...item, isStammschuleSite: item.siteKey === item.stammschuleSiteKey })),
      kmBySite: context.kmBySite,
      todayKey: context.todayKey,
      from: range.from,
      to: range.to,
    });
    if (rows.length === 0) return travelError("Im gewählten Zeitraum gibt es bis heute keine Einsatztage.", 404);

    const newest = context.teachers[0];
    const stammschule = context.sites.find((site) => site.siteKey === newest.stammschuleSiteKey);
    const startLine = newest.address.trim() ? `Wohnung, ${newest.address.trim()}` : "Wohnung";
    const stammschuleKm = stammschule?.km ?? null;
    const created = germanDate(context.todayKey);
    const baseName = `Fahrtennachweis_${sanitizeFilenamePart(newest.name)}_${range.from}_${range.to}`;

    if (format === "xlsx") {
      const buffer = await buildWorkbook({ rows, totals, name: newest.name, label: range.label, created, startLine, stammschuleName: stammschule?.name ?? "", stammschuleAddress: stammschule?.address ?? "", stammschuleKm });
      return new NextResponse(buffer, {
        status: 200,
        headers: {
          "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": `attachment; filename="${baseName}.xlsx"`,
          ...travelNoStore,
        },
      });
    }

    const pdf = buildPdf({ rows, totals, name: newest.name, label: range.label, created, startLine, stammschuleName: stammschule?.name ?? "", stammschuleAddress: stammschule?.address ?? "", stammschuleKm });
    return new NextResponse(Buffer.from(pdf), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${baseName}.pdf"`,
        ...travelNoStore,
      },
    });
  } catch {
    // Bewusst ohne Details: Fehlertexte könnten Adressen enthalten.
    return travelError("Der Fahrtennachweis konnte nicht erstellt werden.", 500);
  }
}

type Report = {
  rows: TravelRow[];
  totals: { tripDays: number; rows: number; kmRoundTripSum: number; rowsWithoutKm: number };
  name: string; label: string; created: string; startLine: string;
  stammschuleName: string; stammschuleAddress: string; stammschuleKm: number | null;
};

function buildPdf(report: Report): ArrayBuffer {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const left = 15;
  const width = 180;
  doc.setFont("Helvetica", "bold");
  doc.setFontSize(15);
  doc.setTextColor(0, 0, 0);
  doc.text("Aufstellung dienstlich gefahrener Strecken", left, 20);

  doc.setFontSize(10);
  const info: Array<[string, string]> = [
    ["Name", report.name],
    ["Zeitraum", report.label],
    ["Erstellt am", report.created],
    ["Startpunkt", report.startLine],
    ["Stammschule", `${report.stammschuleName}, ${report.stammschuleAddress}`],
    ["Strecke zur Stammschule", report.stammschuleKm === null ? "nicht eingetragen" : `${report.stammschuleKm} km einfach (nur zur Information)`],
  ];
  let y = 28;
  for (const [label, value] of info) {
    doc.setFont("Helvetica", "bold");
    doc.text(`${label}:`, left, y);
    doc.setFont("Helvetica", "normal");
    const indent = 46;
    const lines = doc.splitTextToSize(value, width - indent);
    doc.text(lines, left + indent, y);
    y += Math.max(1, lines.length) * 4.8;
  }

  autoTable(doc, {
    startY: y + 3,
    head: [["Datum", "Tag", "Einsatzort", "km einfach", "km hin und zurück", "Hinweis"]],
    body: report.rows.map((row) => [
      germanDate(row.dateKey), row.weekday, `${row.siteName}\n${row.siteAddress}`,
      kmText(row.kmOneWay), kmText(row.kmRoundTrip), row.hints.join(", "),
    ]),
    margin: { left, right: left, bottom: 18 },
    theme: "grid",
    headStyles: { fillColor: [240, 240, 240], textColor: [0, 0, 0], fontStyle: "bold" },
    styles: { fontSize: 8.5, cellPadding: 1.8, textColor: [0, 0, 0], valign: "top" },
    columnStyles: {
      0: { cellWidth: 22 }, 1: { cellWidth: 10 }, 2: { cellWidth: "auto" },
      3: { cellWidth: 17, halign: "right" }, 4: { cellWidth: 22, halign: "right" }, 5: { cellWidth: 34 },
    },
    didParseCell: (data) => {
      if (data.section === "body" && report.rows[data.row.index]?.kmOneWay === null && (data.column.index === 3 || data.column.index === 5)) {
        data.cell.styles.textColor = [160, 30, 30];
      }
    },
  });

  let endY = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y) + 8;
  const noteLines = doc.splitTextToSize(NOTE, width);
  const pageHeight = doc.internal.pageSize.getHeight();
  if (endY + 22 + noteLines.length * 3.8 > pageHeight - 16) {
    doc.addPage();
    endY = 20;
  }
  doc.setFontSize(10);
  doc.setFont("Helvetica", "bold");
  doc.setTextColor(0, 0, 0);
  doc.text(`Einsatztage: ${report.totals.tripDays}`, left, endY);
  doc.text(`Summe km hin und zurück (nur bekannte Werte): ${report.totals.kmRoundTripSum}`, left, endY + 5.5);
  if (report.totals.rowsWithoutKm > 0) doc.setTextColor(160, 30, 30);
  doc.text(`Zeilen ohne km-Angabe: ${report.totals.rowsWithoutKm}`, left, endY + 11);
  doc.setTextColor(60, 60, 60);
  doc.setFont("Helvetica", "italic");
  doc.setFontSize(8);
  doc.text(noteLines, left, endY + 18);

  const pages = doc.getNumberOfPages();
  doc.setFont("Helvetica", "normal");
  doc.setFontSize(8);
  doc.setTextColor(100, 100, 100);
  for (let page = 1; page <= pages; page++) {
    doc.setPage(page);
    doc.text(`Seite ${page} von ${pages}`, 105, pageHeight - 8, { align: "center" });
  }
  return doc.output("arraybuffer");
}

async function buildWorkbook(report: Report): Promise<ExcelJS.Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Fahrten", { pageSetup: { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
  sheet.columns = [
    { width: 14 }, { width: 8 }, { width: 38 }, { width: 44 }, { width: 13 }, { width: 18 }, { width: 24 }, { width: 34 },
  ];

  const header: Array<[string, string]> = [
    ["Aufstellung dienstlich gefahrener Strecken", ""],
    ["Name", cell(report.name)],
    ["Zeitraum", report.label],
    ["Erstellt am", report.created],
    ["Startpunkt", cell(report.startLine)],
    ["Stammschule", cell(`${report.stammschuleName}, ${report.stammschuleAddress}`)],
    ["Strecke zur Stammschule", report.stammschuleKm === null ? "nicht eingetragen" : `${report.stammschuleKm} km einfach (nur zur Information)`],
  ];
  header.forEach(([label, value], index) => {
    const row = sheet.getRow(index + 1);
    row.getCell(1).value = label;
    if (value) row.getCell(3).value = value;
    row.getCell(1).font = { bold: true, size: index === 0 ? 13 : 11 };
  });

  const headerRowNumber = header.length + 2;
  const heads = ["Datum", "Tag", "Einsatzort", "Anschrift", "km einfach", "km hin und zurück", "Strecke zur Stammschule (Info)", "Hinweis"];
  const headRow = sheet.getRow(headerRowNumber);
  heads.forEach((text, index) => { headRow.getCell(index + 1).value = text; });
  headRow.font = { bold: true };
  headRow.alignment = { vertical: "middle", wrapText: true };
  headRow.eachCell((c) => { c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF0F0F0" } }; c.border = { bottom: { style: "thin" } }; });

  report.rows.forEach((row, index) => {
    const r = sheet.getRow(headerRowNumber + 1 + index);
    r.getCell(1).value = new Date(`${row.dateKey}T00:00:00.000Z`);
    r.getCell(1).numFmt = 'dd"."mm"."yyyy';
    r.getCell(2).value = row.weekday;
    r.getCell(3).value = cell(row.siteName);
    r.getCell(4).value = cell(row.siteAddress);
    if (row.kmOneWay !== null) r.getCell(5).value = row.kmOneWay;
    if (row.kmRoundTrip !== null) r.getCell(6).value = row.kmRoundTrip;
    if (row.stammschuleKmOneWay !== null) r.getCell(7).value = row.stammschuleKmOneWay;
    r.getCell(8).value = row.hints.join(", ");
    r.getCell(3).alignment = { wrapText: true, vertical: "top" };
    r.getCell(4).alignment = { wrapText: true, vertical: "top" };
  });

  const first = headerRowNumber + 1;
  const last = headerRowNumber + report.rows.length;
  const sum = sheet.getRow(last + 1);
  sum.getCell(3).value = "Summe km hin und zurück (nur bekannte Werte)";
  sum.getCell(6).value = { formula: `SUM(F${first}:F${last})`, result: report.totals.kmRoundTripSum };
  sum.getCell(8).value = `Einsatztage: ${report.totals.tripDays}; Zeilen ohne km-Angabe: ${report.totals.rowsWithoutKm}`;
  sum.font = { bold: true };
  sum.eachCell((c) => { c.border = { top: { style: "thin" } }; });

  const noteRow = sheet.getRow(last + 3);
  sheet.mergeCells(last + 3, 1, last + 3, 8);
  noteRow.getCell(1).value = NOTE;
  noteRow.getCell(1).alignment = { wrapText: true, vertical: "top" };
  noteRow.height = 62;

  sheet.autoFilter = { from: { row: headerRowNumber, column: 1 }, to: { row: last, column: 8 } };
  sheet.views = [{ state: "frozen", ySplit: headerRowNumber }];
  return workbook.xlsx.writeBuffer();
}

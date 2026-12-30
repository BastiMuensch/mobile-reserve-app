import test from 'node:test';
import assert from 'node:assert/strict';
import { jsPDF } from 'jspdf';
import { layoutSidebarText } from '../src/lib/pdfSidebar';

function pdf() {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  doc.setFont('Helvetica', 'normal');
  return doc;
}

test('Sidebar hält eine knapp zu lange E-Mail-Adresse in einer Zeile', () => {
  const lines = layoutSidebarText(pdf(), 'Schulamt Wunsiedel i. F.\n09232 80380\nschulamt@landkreis-wunsiedel.de', 42, 8);
  assert.deepEqual(lines.map(line => line.text), ['Schulamt Wunsiedel i. F.', '09232 80380', 'schulamt@landkreis-wunsiedel.de']);
  assert.equal(lines[0].size, 8);
  assert.ok(lines[2].size < 8 && lines[2].size >= 6.5);
});

test('Sidebar bricht Wörter nur an Leerzeichen um', () => {
  const lines = layoutSidebarText(pdf(), 'Staatliches Schulamt im Landkreis Wunsiedel im Fichtelgebirge', 42, 8);
  assert.ok(lines.length > 1);
  assert.equal(lines.map(line => line.text).join(' '), 'Staatliches Schulamt im Landkreis Wunsiedel im Fichtelgebirge');
  assert.ok(lines.every(line => line.size === 8));
});

test('Sehr lange Adressen werden an Trennzeichen statt mitten im Wort getrennt', () => {
  const address = 'vertretungsplanung.mobile-reserve@schulamt-landkreis-wunsiedel-fichtelgebirge.de';
  const lines = layoutSidebarText(pdf(), address, 42, 8);
  assert.equal(lines.map(line => line.text).join(''), address);
  assert.ok(lines.length > 1);
  for (const line of lines.slice(0, -1)) assert.match(line.text, /[@.\-_/]$/);
  assert.ok(lines.every(line => line.size === 6.5));
});

test('Leerzeilen bleiben als Abstand erhalten', () => {
  const lines = layoutSidebarText(pdf(), 'Zeile 1\n\nZeile 3', 42, 8);
  assert.deepEqual(lines.map(line => line.text), ['Zeile 1', '', 'Zeile 3']);
});

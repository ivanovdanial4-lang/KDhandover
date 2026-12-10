import { reportNames, reportSections } from './nightrunner-reports.js?v=4';

const palette = {
    beige: 'FFF1EAD0',
    gray: 'FFDEE2E1',
    yellow: 'FFFFFF00',
    black: 'FF191919'
};
const border = { style: 'thin', color: { argb: palette.black } };
const grid = { top: border, bottom: border, left: border, right: border };
let excelLibrary;

function loadExcel() {
    if (!excelLibrary) {
        excelLibrary = new Promise((resolve, reject) => {
            const script = document.createElement('script');
            script.src = 'https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js';
            script.integrity = 'sha384-Pqp51FUN2/qzfxZxBCtF0stpc9ONI6MYZpVqmo8m20SoaQCzf+arZvACkLkirlPz';
            script.crossOrigin = 'anonymous';
            script.onload = () => resolve(window.ExcelJS);
            script.onerror = () => {
                script.remove();
                excelLibrary = null;
                reject(new Error('Could not load Excel export.'));
            };
            document.head.append(script);
        });
    }
    return excelLibrary;
}

const numericColumns = new Set(['rooms', 'arrivals', 'departures', 'breakfast', 'lunch', 'dinner', 'pax']);
const percentColumns = new Set(['occupancy', 'previousOccupancy']);

function setValue(cell, key, value) {
    if (!value) return;
    if (percentColumns.has(key) && /^\d+(?:[.,]\d+)?%?$/.test(value)) {
        cell.value = Number(value.replace(',', '.').replace('%', '')) / 100;
        cell.numFmt = key === 'previousOccupancy' ? '0.00%' : '0%';
    } else if ((numericColumns.has(key) || ['noShows', 'compRooms', 'oos', 'ooo'].includes(key)) && /^\d+$/.test(value)) {
        cell.value = Number(value);
    } else {
        cell.value = value;
    }
}

function paint(sheet, range, value, options = {}) {
    if (range.includes(':')) sheet.mergeCells(range);
    const cell = sheet.getCell(range.split(':')[0]);
    setValue(cell, options.key, value);
    cell.font = {
        name: options.font ?? 'Arial',
        size: options.size ?? 10,
        bold: options.bold ?? false,
        color: { argb: palette.black }
    };
    cell.alignment = { vertical: 'middle', horizontal: options.left ? 'left' : 'center', wrapText: true };
    cell.border = grid;
    if (options.fill) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: options.fill } };
}

function addTable(sheet, start, section, ranges, entries, fill, showTitle = true) {
    let row = start;
    if (showTitle) {
        paint(sheet, 'A' + row + ':H' + row, section.title, { fill: palette.beige, bold: true });
        sheet.getRow(row++).height = 17;
    }
    for (const [index, [key, label]] of section.columns.entries()) {
        const header = key === 'name' && section.key === 'holidays' ? '' : label;
        paint(sheet, rangeAt(ranges[index], row), header, { fill, bold: true });
    }
    const headerHeight = { forecast: 30, treatments: 34 };
    sheet.getRow(row++).height = headerHeight[section.key] ?? 25;
    for (let index = 0; index < Math.max(entries.length, section.minimum); index++) {
        const entry = entries[index] ?? {};
        for (const [column, [key]] of section.columns.entries()) {
            paint(sheet, rangeAt(ranges[column], row), entry[key], { key, left: key === 'day' });
        }
        sheet.getRow(row++).height = section.key === 'treatments' ? 18 : 15;
    }
    return row;
}

function rangeAt(columns, row) {
    return columns.split(':').map(column => column + row).join(':');
}

function drawTreatment(sheet, report) {
    sheet.columns = [15, 30, 17, 29, 42].map(width => ({ width }));
    addTable(sheet, 1, reportSections.treatment[0], ['A', 'B', 'C', 'D', 'E'], report.rows.treatments, palette.yellow, false);
    sheet.pageSetup.printTitlesRow = '1:1';
}

function drawDailyShare(sheet, report) {
    sheet.columns = [24, 11, 12, 13, 13, 13, 10, 15].map(width => ({ width }));
    const f = report.fields;
    const label = { bold: true };
    const band = { bold: true, fill: palette.beige };
    paint(sheet, 'A1:B2', '♛\nKING DAVID\nJERUSALEM', { bold: true, font: 'Georgia', size: 12 });
    paint(sheet, 'C1:F2', 'DAILY SHARE', { bold: true, size: 22 });
    paint(sheet, 'G1:H2', ['EUR/CZK', f.rate].filter(Boolean).join(' '), label);
    sheet.getRow(1).height = 21;
    sheet.getRow(2).height = 23;
    paint(sheet, 'A3:H3', f.date, { ...band, size: 19 });
    sheet.getRow(3).height = 32;
    paint(sheet, 'A4:E4', 'Previous day', band);
    paint(sheet, 'F4:H4', "Today's Business", band);

    for (const [row, key, name] of [[5, 'previousOccupancy', 'Occupancy (%)'], [6, 'noShows', 'No Shows'], [7, 'compRooms', 'Comp rooms']]) {
        paint(sheet, rangeAt('A:C', row), name, label);
        paint(sheet, rangeAt('D:E', row), f[key], { key });
        sheet.getRow(row).height = 15;
    }
    for (const [row, key, name] of [[5, 'arrivals', 'Arrivals'], [6, 'departures', 'Departures'], [7, 'occupancy', 'Occupancy (%)'], [8, 'oos', 'OOS rooms'], [9, 'ooo', 'OOO rooms']]) {
        paint(sheet, rangeAt('F:G', row), name, label);
        paint(sheet, 'H' + row, f[key], { key });
        sheet.getRow(row).height = 15;
    }
    paint(sheet, 'A8:B9', 'MOD', label);
    paint(sheet, 'C8', 'Saturday', label);
    paint(sheet, 'C9', 'Sunday', label);
    paint(sheet, 'D8:E8', f.saturday);
    paint(sheet, 'D9:E9', f.sunday);

    const ranges = {
        vipArrival: ['A:B', 'C', 'D', 'E', 'F', 'G', 'H'],
        vipInhouse: ['A:B', 'C', 'D', 'E', 'F', 'G', 'H'],
        vipDeparture: ['A:B', 'C', 'D', 'E', 'F', 'G', 'H'],
        groupArrival: ['A:B', 'C', 'D', 'E', 'F:G', 'H'],
        holidays: ['A:B', 'C', 'D', 'E', 'F:H'],
        forecast: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H']
    };
    let row = 10;
    for (const section of reportSections['daily-share']) {
        row = addTable(sheet, row, section, ranges[section.key], report.rows[section.key], palette.gray);
    }
}

export function createWorkbook(ExcelJS, type, report) {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet(reportNames[type], {
        views: [{ showGridLines: false }],
        pageSetup: { paperSize: 9, orientation: type === 'treatment' ? 'landscape' : 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0 }
    });
    if (type === 'treatment') drawTreatment(sheet, report);
    else drawDailyShare(sheet, report);
    if (report.unmatched?.length) {
        const remaining = workbook.addWorksheet('Text to review');
        remaining.columns = [{ width: 110 }];
        paint(remaining, 'A1', 'Text that could not be matched to report fields', { fill: palette.beige, bold: true, left: true });
        for (const line of report.unmatched) {
            for (let offset = 0; offset < line.length; offset += 32_000) {
                const row = remaining.addRow([line.slice(offset, offset + 32_000)]);
                row.getCell(1).alignment = { wrapText: true, vertical: 'top' };
            }
        }
    }
    return workbook;
}

export async function makeExcel(type, report) {
    const ExcelJS = await loadExcel();
    return createWorkbook(ExcelJS, type, report).xlsx.writeBuffer();
}

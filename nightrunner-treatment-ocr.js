import { operaArrivalDate, parseReport, readOperaTreatmentRow } from './nightrunner-reports.js?v=5';

function median(values) {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
}

function collectWords(blocks) {
    const words = [];
    for (const block of blocks ?? []) {
        for (const paragraph of block.paragraphs) {
            for (const line of paragraph.lines) {
                for (const { text, bbox } of line.words) {
                    const { x0, x1, y0, y1 } = bbox;
                    if (text.trim() && y1 > y0) {
                        words.push({ text, x: (x0 + x1) / 2, y: (y0 + y1) / 2, height: y1 - y0 });
                    }
                }
            }
        }
    }
    return words;
}

function dateColumns(words, tolerance) {
    const columns = [];
    for (const word of words.filter(word => operaArrivalDate(word.text)).sort((a, b) => a.x - b.x)) {
        const last = columns.at(-1);
        if (!last || word.x - last.x > tolerance) columns.push({ x: word.x, dates: [word] });
        else last.dates.push(word);
    }
    return columns;
}

function estimateSlope(arrivals, departures, height) {
    if (!departures) return 0;
    const slopes = [];
    for (const left of arrivals.dates) {
        const right = departures.dates.reduce((closest, word) =>
            Math.abs(word.y - left.y) < Math.abs(closest.y - left.y) ? word : closest);
        if (Math.abs(right.y - left.y) <= height * .8) slopes.push((right.y - left.y) / (right.x - left.x));
    }
    return slopes.length ? median(slopes) : 0;
}

function rowsForColumn(words, columns, arrivals, height) {
    const departures = columns.find(column => column.x > arrivals.x + height * 2);
    const slope = estimateSlope(arrivals, departures, height);
    const rowY = word => word.y - (word.x - arrivals.x) * slope;
    const rows = [...arrivals.dates].sort((a, b) => a.y - b.y).map(anchor => ({ anchor, words: [] }));

    for (const word of words) {
        if (word.height > height * 3 || word.x > arrivals.x + height * 2) continue;
        const y = rowY(word);
        const row = rows.reduce((closest, candidate) =>
            Math.abs(candidate.anchor.y - y) < Math.abs(closest.anchor.y - y) ? candidate : closest);
        if (Math.abs(row.anchor.y - y) <= height * .8) row.words.push(word);
    }
    return rows.map(({ words }) => words.sort((a, b) => a.x - b.x).map(word => word.text).join(' '))
        .filter(line => readOperaTreatmentRow(line));
}

export function treatmentScreenshotText(data) {
    const raw = data.text.trim();
    const regular = parseReport('treatment', [raw]);
    const words = collectWords(data.blocks);
    const height = median(words.map(word => word.height));
    const columns = dateColumns(words, height);
    if (columns.length) {
        const largestColumn = Math.max(...columns.map(column => column.dates.length));
        const candidates = columns.filter(column => column.dates.length >= Math.max(1, Math.ceil(largestColumn * .55)));
        for (const column of candidates) {
            const rows = rowsForColumn(words, columns, column, height);
            if (rows.length && rows.length >= regular.treatmentRowsRead) {
                return { text: rows.join('\n'), rows: rows.length, confidence: data.confidence };
            }
        }
    }
    return { text: raw, rows: regular.treatmentRowsRead, confidence: data.confidence };
}

export const reportNames = { 'daily-share': 'Daily Share', treatment: 'Treatment' };

const treatmentColumns = [
    ['date', 'DATE'], ['name', 'NAME'], ['room', 'ROOM NUMBER'],
    ['reason', 'REASON (EX, BS, JS)'], ['treatment', 'Treatment']
];
const vipColumns = [
    ['name', 'Guest name'], ['arrival', 'Arrival'], ['departure', 'Departure'], ['room', 'Room #'],
    ['company', 'Company/Group'], ['vip', 'VIP'], ['comment', 'Comment']
];
const forecastColumns = [
    ['day', 'Day'], ['rooms', 'Rooms Sold'], ['occupancy', 'Occ%'], ['arrivals', 'Arrivals'],
    ['departures', 'Departures'], ['breakfast', 'Breakfast'], ['lunch', 'Lunch'], ['dinner', 'Dinner']
];

export const reportSections = {
    treatment: [
        { key: 'treatments', title: 'Treatment', columns: treatmentColumns, minimum: 4 }
    ],
    'daily-share': [
        { key: 'vipArrival', title: 'VIP on Arrival', columns: vipColumns, minimum: 3 },
        { key: 'vipInhouse', title: 'VIP on Inhouse', columns: vipColumns.map(([key, label]) => [key, key === 'arrival' ? 'ETA' : label]), minimum: 3 },
        { key: 'vipDeparture', title: 'Departure VIPs', columns: vipColumns.map(([key, label]) => [key, { arrival: 'Arrival Date', departure: 'Departure Time', comment: 'Comments' }[key] ?? label]), minimum: 5 },
        { key: 'groupArrival', title: 'Group Arrival', columns: [['name', 'Group Name'], ['arrival', 'ETA'], ['departure', 'Departure'], ['rooms', 'Rooms'], ['pax', 'PAX'], ['food', 'F&B']], minimum: 3 },
        { key: 'holidays', title: 'HOLIDAY/SHABBAT TIMES', columns: [['name', 'Holiday'], ['date', 'Date'], ['start', 'Start'], ['finish', 'Finish'], ['comment', 'Comments']], minimum: 2 },
        { key: 'forecast', title: 'Weekly Forecast', columns: forecastColumns, minimum: 7 }
    ]
};

export const dailyFields = [
    ['Daily Share', [['date', 'Report date'], ['rate', 'EUR/CZK']]],
    ['Previous day', [['previousOccupancy', 'Occupancy (%)'], ['noShows', 'No Shows'], ['compRooms', 'Comp rooms']]],
    ["Today's Business", [['arrivals', 'Arrivals'], ['departures', 'Departures'], ['occupancy', 'Occupancy (%)'], ['oos', 'OOS rooms'], ['ooo', 'OOO rooms']]],
    ['MOD', [['saturday', 'Saturday'], ['sunday', 'Sunday']]]
];

export function newReport(type) {
    return {
        fields: {},
        rows: Object.fromEntries(reportSections[type].map(({ key }) => [key, []])),
        unmatched: []
    };
}

const day = 'Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday';
const month = 'January|February|March|April|May|June|July|August|September|October|November|December';
const numericDate = '(?:\\d{4}-\\d{2}-\\d{2}|\\d{1,2}[./-]\\d{1,2}[./-]\\d{2,4})';
const treatmentRow = new RegExp('^(' + numericDate + ')\\s+(.+?)\\s+(\\d{2,5}[A-Z]?)\\s+(.+)$', 'i');
const validDate = new RegExp('^' + numericDate + '$');
const roomNumber = /^\d{2,5}[A-Z]?$/i;
const treatmentRates = new Set(['EX', 'BS', 'JS']);
const excludedRates = new Set(['DT', 'ST']);
const operaDate = /(?<!\d)(?:\d{1,2}[.,/]\d{1,2}[.,/]\d{4}|\d{2}[.,/]\d{6}|\d{4}[.,/]20\d{2}|\d{8})(?!\d)/g;
const fullDate = new RegExp('\\b(?:' + day + '),?\\s+\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?(?:' + month + ')\\s+\\d{4}\\b', 'i');
const forecastDay = new RegExp('^((?:' + day + ')(?:\\s*\\([^)]*\\))?)\\s+(.*)$', 'i');
const startsWithDay = new RegExp('^(?:' + day + ')\\b', 'i');
const sectionHeadings = [
    [/^VIPs?\s+on\s+Arrival/i, 'vipArrival'], [/^VIPs?\s+(?:on\s+)?In.?house/i, 'vipInhouse'],
    [/^(?:Departure\s+VIPs?|VIPs?\s+on\s+Departure)/i, 'vipDeparture'], [/^Groups?\s+Arrivals?/i, 'groupArrival'],
    [/^(?:HOLIDAYS?\s*[/&]\s*SHABBAT(?:\s+TIMES)?|(?:HOLIDAY|SHABBAT)\s+TIMES)\b/i, 'holidays'],
    [/^Weekly\s+Forecast/i, 'forecast']
];
const metrics = /\b(occupancy(?:\s*\(%\))?|no\s*shows?|comp\s*rooms?|arrivals?|departures?|oos\s*rooms?|ooo\s*rooms?)\s*[:=]?\s*(\d+(?:[.,]\d+)?\s*%?)?/gi;
const metricKeys = {
    noshows: 'noShows', noshow: 'noShows', comprooms: 'compRooms', comproom: 'compRooms',
    arrival: 'arrivals', arrivals: 'arrivals', departure: 'departures', departures: 'departures',
    oosrooms: 'oos', oosroom: 'oos', ooorooms: 'ooo', oooroom: 'ooo'
};

function splitCells(line) {
    if (line.includes('\t')) return line.split('\t').map(cell => cell.trim());
    if (line.includes('|')) return line.trim().replace(/^\|\s*|\s*\|$/g, '').split('|').map(cell => cell.trim());
    return line.trim().split(/ {2,}/).map(cell => cell.trim());
}

function appendRow(report, section, cells) {
    report.rows[section.key].push(Object.fromEntries(section.columns.map(([key], index) => [key, cells[index] ?? ''])));
}

function rateTokens(value) {
    return value.toUpperCase().match(/\b[A-Z]{2}\b/g) ?? [];
}

export function operaArrivalDate(value) {
    const text = value.replace(/^[^\d]+|[^\d]+$/g, '');
    const digits = text.replace(/[.,/]/g, '');
    const parts = /^\d{8}$/.test(digits)
        ? [digits.slice(0, 2), digits.slice(2, 4), digits.slice(4)]
        : text.split(/[.,/]/);
    if (parts.length !== 3 || !/^20\d{2}$/.test(parts[2])) return '';
    const [day, month, year] = parts.map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));
    if (date.getUTCDate() !== day || date.getUTCMonth() !== month - 1) return '';
    return [String(day).padStart(2, '0'), String(month).padStart(2, '0'), year].join('.');
}

export function readOperaTreatmentRow(line) {
    const arrival = Array.from(line.matchAll(operaDate)).find(match => operaArrivalDate(match[0]));
    if (!arrival || arrival.index === 0) return null;
    const beforeArrival = line.slice(0, arrival.index).replace(/[|\[\]{}]/g, ' ');
    const room = beforeArrival.match(/(?<![\p{L}\d])\d{2,5}[A-Z]?(?![\p{L}\d])/iu);
    if (!room) return null;
    const name = beforeArrival.slice(0, room.index).replace(/^[^\p{L}]+/u, '').trim();
    if (!/\p{L}{2,}/u.test(name)) return null;
    const rateArea = beforeArrival.slice(room.index + room[0].length);
    const rates = rateTokens(rateArea).slice(-2);
    if (!rates.length) return null;
    return { date: operaArrivalDate(arrival[0]), name, room: room[0], rates, requiresPair: true };
}

function readTreatmentTableRow(raw) {
    const cells = splitCells(raw);
    if (cells.length >= 4 && validDate.test(cells[0]) && cells[1] && roomNumber.test(cells[2])) {
        const [date, name, room, reason, ...tail] = cells;
        const secondRate = tail[0] && /^[A-Z]{2}$/i.test(tail[0]);
        const rates = rateTokens(secondRate ? reason + ' ' + tail.shift() : reason);
        return { date, name, room, rates, treatment: tail.join(' ') };
    }
    const match = raw.trim().match(treatmentRow);
    if (!match) return null;
    const [, date, name, room, rest] = match;
    return readTreatmentDetails(date, name, room, rest);
}

function readTreatmentDetails(date, name, room, rest) {
    const separator = /^[\s,;+&/]+/;
    const rate = /^[A-Z]{2}(?![\p{L}\d])/iu;
    const rates = [];
    let treatment = rest;
    for (let match = treatment.match(rate); match; match = treatment.match(rate)) {
        rates.push(match[0].toUpperCase());
        treatment = treatment.slice(match[0].length).replace(separator, '');
    }
    return { date, name, room, rates, treatment };
}

function readTreatment(report, sources) {
    const [section] = reportSections.treatment;
    const rooms = new Map();
    report.treatmentRowsRead = 0;
    for (const source of sources) {
        for (const raw of source.split(/\r?\n/)) {
            const line = raw.trim();
            if (!line || /^\W+$/.test(line) || /^date\b.*\bname\b/i.test(line)) continue;
            const row = readTreatmentTableRow(raw) ?? readOperaTreatmentRow(line);
            if (!row?.rates.length) {
                report.unmatched.push(line);
                continue;
            }
            report.treatmentRowsRead++;
            const key = row.date.replace(/[/-]/g, '.') + '/' + row.room.toUpperCase().replace(/^0+(?=\d)/, '');
            const room = rooms.get(key) ?? { rejected: false, rates: new Set() };
            rooms.set(key, room);
            if (row.rates.some(rate => excludedRates.has(rate))) {
                room.rejected = true;
                continue;
            }
            if (row.requiresPair && row.rates.length !== 2) {
                if (row.rates.some(rate => treatmentRates.has(rate))) report.unmatched.push(line);
                continue;
            }
            if (!row.rates.every(rate => treatmentRates.has(rate))) continue;
            room.row ??= row;
            for (const rate of row.rates) room.rates.add(rate);
        }
    }
    for (const { rejected, row, rates } of rooms.values()) {
        if (rejected || !row) continue;
        appendRow(report, section, [row.date, row.name, row.room, [...rates].join(' / '), row.treatment || 'Fruit Plate']);
    }
}

function readSummary(report, line, side) {
    const date = line.match(fullDate)?.[0] ?? line.match(new RegExp('^(?:Report\\s+)?Date\\s*:\\s*(' + numericDate + ')', 'i'))?.[1];
    if (date) report.fields.date ||= date;
    const rate = line.match(/\bEUR\s*\/\s*CZK\s*[:=]?\s*(\d+(?:[.,]\d+)?)/i)?.[1];
    if (rate) report.fields.rate ||= rate;
    const matches = Array.from(line.matchAll(metrics));
    const occupancy = matches.filter(match => /^occupancy/i.test(match[1]));
    for (const [, label, value] of matches) {
        if (!value) continue;
        const key = label.toLowerCase().replace(/\s/g, '');
        if (key.startsWith('occupancy')) continue;
        if (metricKeys[key]) report.fields[metricKeys[key]] ||= value.trim();
    }
    for (const match of occupancy) {
        if (!match[2]) continue;
        const before = line.slice(0, match.index);
        const explicitToday = /\b(?:today|comp\s*rooms?)\b/i.test(before);
        const laterOccupancy = occupancy.indexOf(match) > 0;
        const destination = explicitToday || laterOccupancy || side === 'today'
            ? 'occupancy' : 'previousOccupancy';
        report.fields[destination] ||= match[2].trim();
    }
    const mod = line.match(/^(?:MOD\s*[:=]?\s*)?(Saturday|Sunday)\s*[:=]?\s+([\p{L}][\p{L}.'’ -]*?)(?=\s+\b(?:OOS|OOO)\b|$)/iu);
    if (mod) report.fields[mod[1].toLowerCase()] ||= mod[2].trim();
    return Boolean(date || rate || mod || matches.some(match => match[2]));
}

function readDailyShare(report, sources) {
    for (const source of sources) {
        let section;
        let side = 'previous';
        for (const raw of source.split(/\r?\n/)) {
            const line = raw.trim();
            if (!line || /^\W+$/.test(line)) continue;
            const heading = sectionHeadings.find(([pattern]) => pattern.test(line));
            if (heading) {
                section = reportSections['daily-share'].find(({ key }) => key === heading[1]);
                continue;
            }
            if (/^(?:Previous day|Today['’]?s Business)/i.test(line)) {
                side = /^Today/i.test(line) ? 'today' : 'previous';
                readSummary(report, line, side);
                continue;
            }
            if (!section && readSummary(report, line, side)) continue;
            if (/^(?:KING DAVID|DAILY SHARE|Guest name|Group name|Company\/Group|Day\s+Rooms|Holiday\s+Date|Date\s+Start|page\s+\d+|MOD\b\s*$)/i.test(line)) continue;
            if (section) {
                const cells = splitCells(raw);
                if (section.key === 'forecast') {
                    const row = line.match(forecastDay);
                    const values = cells.length === 8 ? cells.slice(1) : row?.[2].trim().split(/\s+/);
                    const label = cells.length === 8 ? cells[0] : row?.[1];
                    if (label && startsWithDay.test(label) &&
                        values?.length === 7 && values.every(value => !value || /^\d+(?:[.,]\d+)?%?$/.test(value))) {
                        appendRow(report, section, [label, ...values]);
                        continue;
                    }
                } else if (cells.length === section.columns.length && cells[0]) {
                    appendRow(report, section, cells);
                    continue;
                }
            }
            report.unmatched.push(line);
        }
    }
}

export function parseReport(type, sources) {
    const report = newReport(type);
    if (type === 'treatment') readTreatment(report, sources);
    else readDailyShare(report, sources);
    report.unmatched = Array.from(new Set(report.unmatched));
    return report;
}

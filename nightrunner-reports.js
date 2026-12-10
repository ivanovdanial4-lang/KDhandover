export const reportNames = { 'daily-share': 'Daily Share', treatment: 'Treatment' };

const treatmentColumns = [
    ['date', 'DATE'], ['name', 'NAME'], ['room', 'ROOM NUMBER'],
    ['reason', 'REASON (BS, JS, owners, booking, birthday…)'], ['treatment', 'Treatment']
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
const treatmentRow = new RegExp('^(' + numericDate + ')\\s+(.+?)\\s+(\\d{2,5}[A-Z]?)\\s+(\\S+)(?:\\s+(.+))?$', 'i');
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

function readTreatment(report, sources) {
    const [section] = reportSections.treatment;
    const validDate = new RegExp('^' + numericDate + '$');
    for (const source of sources) {
        for (const raw of source.split(/\r?\n/)) {
            const line = raw.trim();
            if (!line || /^\W+$/.test(line) || /^date\b.*\bname\b/i.test(line)) continue;
            const cells = splitCells(raw);
            if (cells.length === 5 && validDate.test(cells[0]) && cells[1] && /^\d{2,5}[A-Z]?$/i.test(cells[2])) {
                appendRow(report, section, cells);
                continue;
            }
            const match = line.match(treatmentRow);
            if (match) appendRow(report, section, match.slice(1));
            else report.unmatched.push(line);
        }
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

const forecastColumns = [0, .184, .301, .419, .548, .671, .783, .87, 1];
const forecastRows = [.868, .886, .905, .923, .941, .962, .983, 1];
const guestColumns = [0, .301, .419, .548, .671, .785, .87, 1];
const sectionLayout = [
    ['VIP on Arrival', [.307, .328, .344, .363], guestColumns],
    ['VIP on Inhouse', [.419, .438, .456, .474], guestColumns],
    ['Departure VIPs', [.538, .557, .577, .596, .615, .633], guestColumns],
    ['Group Arrival', [.671, .692, .712, .731], [0, .301, .419, .548, .671, .87, 1]],
    ['HOLIDAY/SHABBAT TIMES', [.772, .79, .808], [0, .301, .419, .548, .671, 1]]
];

// Bounds are relative to the photographed worksheet, after removing perspective.
const summaryLayout = [
    ['rate', [.908, .008, .996, .071]],
    ['date', [.01, .074, .99, .124]],
    ['previousOccupancy', [.424, .146, .671, .166]],
    ['noShows', [.424, .166, .671, .186]],
    ['compRooms', [.424, .186, .671, .206]],
    ['arrivals', [.87, .146, .996, .166]],
    ['departures', [.87, .166, .996, .186]],
    ['occupancy', [.87, .186, .996, .206]],
    ['oos', [.87, .206, .996, .227]],
    ['ooo', [.87, .227, .996, .247]],
    ['saturday', [.424, .206, .672, .227]],
    ['sunday', [.424, .227, .672, .247]]
];

function median(values) {
    const sorted = values.sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
}

function strongestRun(points, coordinate, gap) {
    let best = [];
    let run = [];
    for (const point of points) {
        if (run.length && point[coordinate] - run.at(-1)[coordinate] > gap) run = [];
        run.push(point);
        if (run.length > best.length) best = run;
    }
    return best;
}

function readOutline({ data, width, height }) {
    function isBorder(x, y) {
        const pos = (y * width + x) * 4;
        const blue = data[pos + 2];
        return blue <= 180 && blue - data[pos] >= 17 && blue - data[pos + 1] >= 10;
    }

    const vertical = [];
    for (let y = 0; y < height; y += 2) {
        for (let x = width - 2; x > width * .54; x--) {
            if (!isBorder(x, y) || !isBorder(x - 1, y)) continue;
            vertical.push({ x, y });
            break;
        }
    }
    if (vertical.length < height * .16) return null;
    const tail = Math.max(12, Math.round(vertical.length * .17));
    const top = vertical.slice(0, tail);
    const bottom = vertical.slice(-tail);
    const topX = median(top.map(point => point.x));
    const topY = median(top.map(point => point.y));
    const slope = (median(bottom.map(point => point.x)) - topX) / (median(bottom.map(point => point.y)) - topY);
    const rightX = y => topX + (y - topY) * slope;
    const right = strongestRun(vertical.filter(({ x, y }) => Math.abs(x - rightX(y)) < width * .015), 'y', height * .035);
    if (right.length < height * .15) return null;

    const first = right[0];
    const last = right.at(-1);
    const tableHeight = last.y - first.y;
    const lower = [];
    for (let x = 0; x < last.x - width * .016; x += 2) {
        for (let y = Math.min(height - 1, last.y + 4); y >= last.y - tableHeight * .043; y--) {
            if (!isBorder(x, y)) continue;
            lower.push({ x, y });
            break;
        }
    }
    const base = strongestRun(lower, 'x', width * .03);
    if (!base.length || base.at(-1).x - base[0].x < width * .46) return null;

    const leftBottom = { x: base[0].x, y: median(base.slice(0, 10).map(p => p.y)) };
    const rightTop = { x: rightX(first.y) - 2, y: first.y };
    const rightBottom = { x: rightX(last.y) - 2, y: last.y };
    const leftTopY = first.y + Math.round(tableHeight * .003);
    let leftTopX = leftBottom.x;
    let bestContrast = -Infinity;
    const tableWidth = rightBottom.x - leftBottom.x;
    const radius = Math.max(5, Math.round(tableWidth * .034));
    const intensity = (x, y) => data[(y * width + x) * 4 + 1];

    for (let x = Math.max(4, leftBottom.x - radius); x <= leftBottom.x + radius; x++) {
        let contrast = 0;
        for (let y = leftTopY + 10; y < leftBottom.y - 10; y += 8) {
            const progress = (y - leftTopY) / (leftBottom.y - leftTopY);
            const center = Math.round(x + (leftBottom.x - x) * progress);
            contrast += (intensity(center - 4, y) + intensity(center + 4, y)) / 2 - intensity(center, y);
        }
        if (contrast > bestContrast) {
            bestContrast = contrast;
            leftTopX = x;
        }
    }
    return [{ x: leftTopX, y: leftTopY }, rightTop, rightBottom, leftBottom];
}

function flatten(image, corners) {
    const [tl, tr, br, bl] = corners;
    const width = Math.min(1200, Math.round((tr.x - tl.x + br.x - bl.x) / 2));
    const height = Math.round(width * (br.y - tr.y + bl.y - tl.y) / (tr.x - tl.x + br.x - bl.x));
    if (width < 200 || height < 300 || height > 2400) return null;

    const gray = new Uint8ClampedArray(width * height);
    const interpolate = (a, b, ratio) => a + (b - a) * ratio;
    const green = (x, y) => image.data[(y * image.width + x) * 4 + 1];
    for (let y = 0; y < height; y++) {
        const v = y / height;
        const leftX = interpolate(tl.x, bl.x, v);
        const rightX = interpolate(tr.x, br.x, v);
        const leftY = interpolate(tl.y, bl.y, v);
        const rightY = interpolate(tr.y, br.y, v);
        for (let x = 0; x < width; x++) {
            const u = x / width;
            const sourceX = interpolate(leftX, rightX, u);
            const sourceY = interpolate(leftY, rightY, u);
            const ix = Math.floor(sourceX);
            const iy = Math.floor(sourceY);
            const upper = interpolate(green(ix, iy), green(ix + 1, iy), sourceX - ix);
            const lower = interpolate(green(ix, iy + 1), green(ix + 1, iy + 1), sourceX - ix);
            gray[y * width + x] = interpolate(upper, lower, sourceY - iy);
        }
    }
    return { width, height, gray };
}

function snapLine(fraction, size, radius, profile) {
    if (fraction === 0 || fraction === 1) return fraction * size;
    const center = Math.round(fraction * size);
    let best = center;
    let darkest = Infinity;
    for (let index = center - radius; index <= center + radius; index++) {
        const value = profile(index);
        if (value < darkest) {
            darkest = value;
            best = index;
        }
    }
    return best;
}

function gridLines(sheet, rowFractions, columnFractions) {
    const { width, height, gray } = sheet;
    const xStep = Math.max(2, Math.floor(width / 90));
    const rows = rowFractions.map(fraction => snapLine(fraction, height, Math.max(2, Math.round(height * .005)), y => {
        const values = [];
        for (let x = Math.round(width * .05); x < width * .95; x += xStep) values.push(gray[y * width + x]);
        return median(values);
    }));
    const columns = columnFractions.map(fraction => snapLine(fraction, width, Math.max(2, Math.round(width * .021)), x => {
        const values = [];
        for (let y = rows[0] + 3; y < rows.at(-1) - 2; y += 2) values.push(gray[y * width + x]);
        values.sort((a, b) => a - b);
        return values[Math.floor(values.length * .35)];
    }));
    return { rows, columns };
}

async function worksheetImage(image) {
    const canvas = document.createElement('canvas');
    const bitmap = await createImageBitmap(image);
    const scale = Math.min(1, 1800 / Math.max(bitmap.width, bitmap.height));
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
    const corners = readOutline(pixels);
    const sheet = corners && flatten(pixels, corners);
    return sheet && { ...sheet, original: canvas, corners };
}

function worksheetCells(sheet) {
    const cells = [];
    const add = (key, box, kind = 'text') => cells.push({ key, box, kind });
    const textFields = new Set(['date', 'saturday', 'sunday']);
    const percentFields = new Set(['previousOccupancy', 'occupancy']);
    for (const [key, box] of summaryLayout) {
        const [left, top, right, bottom] = box;
        const kind = textFields.has(key) ? 'text' : percentFields.has(key) ? 'percent' : key === 'rate' ? 'rate' : 'count';
        add(key, [left * sheet.width, top * sheet.height, right * sheet.width, bottom * sheet.height], kind);
    }

    function addRows(section, rowFractions, columnFractions, forecast = false) {
        const { rows, columns } = gridLines(sheet, rowFractions, columnFractions);
        for (let row = 0; row < rows.length - 1; row++) {
            for (let column = 0; column < columns.length - 1; column++) {
                const kind = !forecast || column === 0 ? 'text' : column === 2 ? 'percent' : 'count';
                add(section + '|' + row + '|' + column, [columns[column], rows[row], columns[column + 1], rows[row + 1]], kind);
            }
        }
    }

    addRows('Weekly Forecast', forecastRows, forecastColumns, true);
    for (const [section, rows, columns] of sectionLayout) addRows(section, rows, columns);
    return cells;
}

function readTile(sheet, { box, kind, key }) {
    const center = kind === 'count' || kind === 'percent' ? .12 : .035;
    const inset = Math.max(2, (box[2] - box[0]) * center);
    const left = Math.round(box[0] + inset);
    const right = Math.round(box[2] - inset);
    const expectedTop = Math.round(box[1]);
    const expectedBottom = Math.round(box[3]);

    function findBorder(expected) {
        if (expected < 4 || expected > sheet.height - 4) return expected;
        const radius = Math.max(2, Math.round(sheet.height * .0035));
        return snapLine(expected / sheet.height, sheet.height, radius, y => {
            const values = [];
            for (let x = left; x < right; x += 2) values.push(sheet.gray[y * sheet.width + x]);
            return median(values) + 2 * Math.abs(y - expected);
        });
    }

    const snap = key.includes('|');
    const top = Math.max(0, (snap ? findBorder(expectedTop) : expectedTop) + 1);
    const bottom = Math.min(sheet.height, snap ? findBorder(expectedBottom) : expectedBottom);
    const width = right - left;
    const height = bottom - top;
    if (width < 4 || height < 5) return null;
    const pixels = [];
    for (let y = top; y < bottom; y++) {
        for (let x = left; x < right; x++) pixels.push(sheet.gray[y * sheet.width + x]);
    }
    const sorted = [...pixels].sort((a, b) => a - b);
    const background = sorted[Math.floor(sorted.length * .82)];
    // On photos of monitors the background often varies in vertical bands.
    for (let x = 0; x < width; x++) {
        const band = [];
        for (let y = 0; y < height; y++) band.push(pixels[y * width + x]);
        band.sort((a, b) => a - b);
        const offset = Math.max(-35, Math.min(35, background - band[Math.floor(band.length * .88)]));
        for (let y = 0; y < height; y++) pixels[y * width + x] = Math.max(0, Math.min(255, pixels[y * width + x] + offset));
    }
    const difference = background - (kind === 'text' ? 43 : 38);
    let dark = 0;
    for (let y = 0; y < height; y++) {
        const offset = y * width;
        let ink = 0;
        for (let x = 0; x < width; x++) {
            if (pixels[offset + x] < difference) ink++;
        }
        // Stray horizontal rules cover much more of a cell than the characters.
        if (ink > width * .58 && (y < height * .27 || y > height * .73)) {
            pixels.fill(background, offset, offset + width);
        } else {
            dark += ink;
        }
    }
    if (dark < Math.max(5, width * height * .005)) return null;
    return { pixels, width, height, background };
}

function stamp(board, tile, centerX, centerY, maxWidth, maxHeight, binary) {
    const { width, height, pixels, background } = tile;
    const source = document.createElement('canvas');
    source.width = width;
    source.height = height;
    const context = source.getContext('2d');
    const rgba = context.createImageData(width, height);
    for (let index = 0; index < pixels.length; index++) {
        const normalized = binary ? pixels[index] < background - 45 ? 0 : 255
            : Math.min(255, Math.max(0, 255 - (background - pixels[index] - 14) * 3.8));
        const start = index * 4;
        rgba.data[start] = normalized;
        rgba.data[start + 1] = normalized;
        rgba.data[start + 2] = normalized;
        rgba.data[start + 3] = 255;
    }
    context.putImageData(rgba, 0, 0);
    const scale = Math.min(3.2, maxWidth / width, maxHeight / height);
    const drawnWidth = Math.round(width * scale);
    const drawnHeight = Math.round(height * scale);
    board.drawImage(source, Math.round(centerX - drawnWidth / 2), Math.round(centerY - drawnHeight / 2), drawnWidth, drawnHeight);
}

function collectWords(data) {
    const words = [];
    for (const block of data.blocks ?? []) {
        for (const paragraph of block.paragraphs) {
            for (const line of paragraph.lines) words.push(...line.words);
        }
    }
    return words;
}

function resultFromTokens(tokens, tokenize) {
    tokens.sort((a, b) => a.x - b.x);
    return {
        text: tokens.map(token => token.text).join(tokenize ? '' : ' '),
        confidence: tokens.length ? tokens.reduce((sum, token) => sum + token.confidence, 0) / tokens.length : 0
    };
}

async function scanCells(cells, read, { binary, tokenize, columns, width, height, mode, anchors = false }) {
    const canvas = document.createElement('canvas');
    canvas.width = columns * width;
    canvas.height = Math.ceil(cells.length / columns) * height;
    const context = canvas.getContext('2d');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    for (const [index, cell] of cells.entries()) {
        if (!cell.tile) continue;
        const x = (index % columns + .5) * width;
        const y = (Math.floor(index / columns) + .5) * height;
        stamp(context, cell.tile, x, y, anchors ? 130 : width - 18, height - 14, binary);
        if (anchors) {
            context.fillStyle = '#000';
            context.font = '23px Arial';
            context.textBaseline = 'middle';
            context.fillText('Value', x - width / 2 + 10, y);
            context.fillText('End', x + width / 2 - 42, y);
        }
    }

    const data = await read(canvas, mode);
    const result = cells.map(() => []);
    for (const word of collectWords(data)) {
        const tokens = tokenize && word.symbols?.length ? word.symbols : [word];
        for (const { text, bbox, confidence } of tokens) {
            const x = (bbox.x0 + bbox.x1) / 2;
            const y = (bbox.y0 + bbox.y1) / 2;
            if (anchors && Math.abs(x % width - width / 2) > 75) continue;
            const index = Math.floor(y / height) * columns + Math.floor(x / width);
            if (cells[index]?.tile) result[index].push({ text, x, confidence });
        }
    }
    return new Map(cells.map((cell, index) => [cell.key, resultFromTokens(result[index], tokenize)]));
}

function findSourceValues(sheet, cells, data) {
    const [tl, tr, br, bl] = sheet.corners;
    const mix = (a, b, ratio) => a + (b - a) * ratio;
    function toWorksheet(x, y) {
        let u = .5;
        let v = (y - (tl.y + tr.y) / 2) / ((bl.y + br.y - tl.y - tr.y) / 2);
        for (let pass = 0; pass < 3; pass++) {
            const left = mix(tl.x, bl.x, v);
            u = (x - left) / (mix(tr.x, br.x, v) - left);
            const top = mix(tl.y, tr.y, u);
            v = (y - top) / (mix(bl.y, br.y, u) - top);
        }
        return [u * sheet.width, v * sheet.height];
    }

    const tokensByCell = new Map(cells.map(cell => [cell.key, []]));
    for (const word of collectWords(data)) {
        const { text, bbox, confidence } = word;
        const x = (bbox.x0 + bbox.x1) / 2;
        const y = (bbox.y0 + bbox.y1) / 2;
        const [u, v] = toWorksheet(x, y);
        const cell = cells.find(({ box }) => u > box[0] && u < box[2] && v > box[1] && v < box[3]);
        if (cell) tokensByCell.get(cell.key).push({ text, x, confidence });
    }
    return new Map(cells.map(cell => [cell.key, resultFromTokens(tokensByCell.get(cell.key), cell.kind !== 'text')]));
}

function numericValue(text, kind) {
    const normalized = text.replace(/[oO]/g, '0').replace(/[Il|]/g, '1').replace(/[,]/g, kind === 'rate' || kind === 'percent' ? ',' : '');
    if (kind === 'rate') return normalized.match(/(?:^|\D)(\d{1,3}[.,]\d{3})(?!\d)/)?.[1].replace('.', ',') ?? '';
    if (kind === 'percent') {
        const percent = normalized.match(/^(\d{1,3}(?:[.,]\d{1,2})?)%$/);
        return percent && Number(percent[1].replace(',', '.')) <= 100 ? normalized.replace('.', ',').replace(/^0+(?=\d)/, '') : '';
    }
    return /^\d{1,4}$/.test(normalized) ? String(Number(normalized)) : '';
}

function reportText(values, review) {
    const header = [];
    if (values.rate) header.push('EUR/CZK ' + values.rate);
    if (values.date) header.push('Report Date: ' + values.date);
    const summaries = [
        ['Previous day', [['previousOccupancy', 'Occupancy'], ['noShows', 'No Shows'], ['compRooms', 'Comp rooms']]],
        ["Today's Business", [['arrivals', 'Arrivals'], ['departures', 'Departures'], ['occupancy', 'Occupancy'], ['oos', 'OOS rooms'], ['ooo', 'OOO rooms'], ['saturday', 'Saturday'], ['sunday', 'Sunday']]]
    ];
    for (const [title, fields] of summaries) {
        header.push(title);
        for (const [key, label] of fields) {
            if (values[key]) header.push(label + ': ' + values[key]);
        }
    }
    for (const [section, rows, columns] of [...sectionLayout, ['Weekly Forecast', forecastRows, forecastColumns]]) {
        header.push(section);
        for (let row = 0; row < rows.length - 1; row++) {
            const rowValues = columns.slice(1).map((_, column) => values[section + '|' + row + '|' + column] ?? '');
            if (rowValues[0] && rowValues.slice(1).some(Boolean)) header.push(rowValues.join('\t'));
        }
    }
    return [...header, ...review].join('\n');
}

function normalizeDay(value) {
    const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
    const letters = value.match(/[a-z][a-z]+/i)?.[0].toLowerCase();
    if (!letters) return '';
    const day = days.find(name => name.toLowerCase().slice(0, 3) === letters.slice(0, 3));
    if (!day) return '';
    const number = Number(value.match(/\(\D*(\d{1,2})/)?.[1]);
    if (number < 1 || number > 31 || !number) return day;
    const suffix = number % 100 >= 11 && number % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][number % 10] ?? 'th';
    return day + ' (' + number + suffix + ')';
}

function matchForecastDates(values) {
    const sourceDate = new Date(values.date?.replace(/(\d)(?:st|nd|rd|th)\b|\bof\s+/gi, '$1') + ' UTC');
    if (!Number.isFinite(sourceDate.valueOf())) return;
    const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const ordinal = day => day + (day % 100 >= 11 && day % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][day % 10] ?? 'th');
    const dates = forecastRows.slice(1).map((_, index) => {
        const name = days[sourceDate.getUTCDay()];
        const key = 'Weekly Forecast|' + index + '|0';
        const label = name + ' (' + ordinal(sourceDate.getUTCDate()) + ')';
        sourceDate.setUTCDate(sourceDate.getUTCDate() + 1);
        return { key, name, label };
    });
    const first = dates[0];
    if (values[first.key] !== first.label &&
        !(values[first.key]?.startsWith(first.name) && dates.slice(1).some(({ key, label }) => values[key] === label))) return;
    for (const { key, name, label } of dates) {
        if (!values[key] || values[key].startsWith(name)) values[key] = label;
    }
}

function reconcileRoomsSold(values, roomCandidates, review) {
    const inventory = [];
    for (const [key] of roomCandidates) {
        const occupancy = Number(values[key.replace(/\|1$/, '|2')]?.replace('%', '').replace(',', '.')) / 100;
        if (values[key] && occupancy >= .25) inventory.push(Number(values[key]) / occupancy);
    }
    if (inventory.length < 3) return;
    const typicalInventory = median(inventory);
    for (const [key, candidates] of roomCandidates) {
        if (candidates.length < 2) continue;
        const occupancy = Number(values[key.replace(/\|1$/, '|2')]?.replace('%', '').replace(',', '.')) / 100;
        if (!(occupancy >= .25)) continue;
        const coherent = candidates.filter(candidate => Math.abs(Number(candidate) / occupancy - typicalInventory) <= typicalInventory * .24);
        if (coherent.length === 1) {
            values[key] = coherent[0];
            review.delete(key);
        }
    }
}

export async function recognizeDailyShare(image, read, psm) {
    const sheet = await worksheetImage(image);
    if (!sheet) return '';
    const cells = worksheetCells(sheet).map(cell => ({ ...cell, tile: readTile(sheet, cell) }));
    const numeric = cells.filter(cell => cell.kind !== 'text');
    const text = cells.filter(cell => cell.kind === 'text' && cell.tile);
    const source = findSourceValues(sheet, cells.filter(cell => !cell.key.includes('|')), await read(sheet.original, psm.SPARSE_TEXT));
    const textResults = await scanCells(text, read, {
        binary: true, tokenize: false, columns: 1, width: 1240, height: 85, mode: psm.SPARSE_TEXT
    });
    const numbers1 = await scanCells(numeric, read, {
        binary: true, tokenize: true, columns: 7, width: 165, height: 70, mode: psm.SINGLE_BLOCK
    });
    const numbers2 = await scanCells(numeric, read, {
        binary: false, tokenize: true, columns: 7, width: 165, height: 70, mode: psm.SPARSE_TEXT
    });
    const numbers3 = await scanCells(numeric, read, {
        binary: true, tokenize: true, columns: 7, width: 165, height: 70, mode: psm.SPARSE_TEXT
    });
    const numbers4 = await scanCells(numeric, read, {
        binary: false, tokenize: true, columns: 7, width: 165, height: 70, mode: psm.SINGLE_BLOCK
    });
    const isolatedNumbers = await scanCells(numeric, read, {
        binary: true, tokenize: true, anchors: true, columns: 4, width: 285, height: 68, mode: psm.SINGLE_BLOCK
    });

    const values = {};
    const review = new Map();
    const roomCandidates = new Map();
    for (const cell of text) {
        const detected = textResults.get(cell.key);
        const original = source.get(cell.key);
        const result = ['saturday', 'sunday'].includes(cell.key) && original?.confidence > detected.confidence ? original : detected;
        if (!result.text) continue;
        if (cell.key.startsWith('Weekly Forecast|')) {
            values[cell.key] = normalizeDay(result.text);
        } else if (result.confidence >= 50) {
            values[cell.key] = result.text.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
        }
    }
    matchForecastDates(values);
    for (const cell of numeric) {
        if (!cell.tile) continue;
        const original = source.get(cell.key);
        const originalValue = numericValue(original?.text ?? '', cell.kind);
        const batch = [numbers1.get(cell.key), numbers2.get(cell.key), numbers3.get(cell.key), numbers4.get(cell.key)]
            .map(candidate => ({ ...candidate, value: numericValue(candidate.text, cell.kind) }))
            .filter(candidate => candidate.value && candidate.confidence >= 55);
        const options = new Set(batch.map(candidate => candidate.value));
        const smallCell = cell.tile.height < 13 && cell.kind !== 'rate';
        if (!smallCell && batch.length >= 3 && options.size === 1 && (!originalValue || originalValue === batch[0].value)) {
            values[cell.key] = batch[0].value;
            continue;
        }
        const separate = isolatedNumbers.get(cell.key);
        const separateValue = numericValue(separate.text, cell.kind);
        if (originalValue && originalValue === separateValue && Math.max(original.confidence, separate.confidence) >= 75) {
            values[cell.key] = originalValue;
            continue;
        }
        const scores = new Map();
        function score(value, weight) {
            if (value) scores.set(value, (scores.get(value) ?? 0) + weight);
        }
        for (const candidate of batch) score(candidate.value, .55 + candidate.confidence / 200);
        if (original?.confidence >= 70) score(originalValue, 1.2 + original.confidence / 200);
        if (separate.confidence >= 64) score(separateValue, 1 + separate.confidence / 200);
        const [first, second] = [...scores].sort((a, b) => b[1] - a[1]);
        if (/^Weekly Forecast\|\d+\|1$/.test(cell.key)) roomCandidates.set(cell.key, [...scores.keys()]);
        const rate = cell.kind === 'rate' && [...scores.keys()].sort((a, b) => b.length - a.length)[0];
        const conflicting = second && !first[0].includes(second[0]) &&
            separateValue !== first[0] && originalValue !== first[0] &&
            batch.some(candidate => candidate.value === second[0] && candidate.confidence >= 92);
        if (rate && [...scores.keys()].every(value => rate.endsWith(value))) {
            values[cell.key] = rate;
        } else if (first && (!smallCell || first[1] >= 2.8) &&
            (!second || (!conflicting && first[1] >= 2.15 && first[1] - second[1] >= 1.15))) {
            values[cell.key] = first[0];
        } else if (scores.size || cell.key.startsWith('Weekly Forecast|')) {
            const parts = cell.key.split('|');
            const label = parts.length === 3 ? 'Weekly Forecast, строка ' + (Number(parts[1]) + 1) + ', ' +
                ['Day', 'Rooms Sold', 'Occ%', 'Arrivals', 'Departures', 'Breakfast', 'Lunch', 'Dinner'][Number(parts[2])] : cell.key;
            const suggestions = [...scores.keys()];
            review.set(cell.key, 'Проверь ' + label + (suggestions.length ? ' (' + suggestions.join(' или ') + ')' : ''));
        }
    }
    reconcileRoomsSold(values, roomCandidates, review);
    if (!values.date && Object.keys(values).length < 8) return '';
    return reportText(values, review.values());
}

import { dailyFields, parseReport, reportNames, reportSections } from './nightrunner-reports.js?v=4';
import { makeExcel } from './nightrunner-excel.js?v=4';

const workbookMIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const hotelTime = new Intl.DateTimeFormat('en-GB', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Jerusalem'
});

function control(text, action, className = 'main-act-btn') {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = className;
    button.textContent = text;
    button.onclick = action;
    return button;
}

function downloadWorkbook(type, bytes, createdAt = Date.now()) {
    const url = URL.createObjectURL(new Blob([bytes], { type: workbookMIME }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = reportNames[type].replace(' ', '-') + '-' + new Date(createdAt).toISOString().slice(0, 10) + '.xlsx';
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function encodeWorkbook(bytes) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result.split(',')[1]);
        reader.onerror = reject;
        reader.readAsDataURL(new Blob([bytes], { type: workbookMIME }));
    });
}

function field(value, name, onInput) {
    const input = document.createElement('input');
    input.type = 'text';
    input.value = value ?? '';
    input.maxLength = 500;
    input.setAttribute('aria-label', name);
    input.addEventListener('input', () => onInput(input.value));
    return input;
}

function addHeading(parent, text) {
    const heading = document.createElement('h3');
    heading.textContent = text;
    parent.append(heading);
}

function drawSection(parent, section, rows, hasAccess, markEdited) {
    const group = document.createElement('section');
    addHeading(group, section.title);
    const scroller = document.createElement('div');
    scroller.className = 'nightrunner-table-scroll';
    const table = document.createElement('table');
    table.setAttribute('aria-label', section.title);
    const heading = table.createTHead().insertRow();
    for (const [, title] of [...section.columns, ['', 'Remove']]) {
        const header = document.createElement('th');
        header.scope = 'col';
        header.textContent = title;
        heading.append(header);
    }
    const body = table.createTBody();
    const drawRow = (entry, focus = false) => {
        const row = body.insertRow();
        for (const [key, title] of section.columns) {
            row.insertCell().append(field(entry[key], title, value => { entry[key] = value; }));
        }
        const remove = control('×', () => {
            if (!hasAccess()) return;
            rows.splice(rows.indexOf(entry), 1);
            markEdited();
            row.remove();
        }, 'icon-button');
        remove.setAttribute('aria-label', 'Remove ' + section.title + ' row');
        row.insertCell().append(remove);
        if (focus) row.querySelector('input').focus();
    };
    rows.forEach(entry => drawRow(entry));
    scroller.append(table);
    const addRow = control('Add row', () => {
        if (!hasAccess()) return;
        const entry = {};
        rows.push(entry);
        markEdited();
        drawRow(entry, true);
    });
    addRow.setAttribute('aria-label', 'Add ' + section.title + ' row');
    group.append(scroller, addRow);
    parent.append(group);
}

function addEditorFields(parent, blocks, fields) {
    const fieldsGrid = document.createElement('div');
    fieldsGrid.className = 'nightrunner-fields';
    for (const [title, definitions] of blocks) {
        const block = document.createElement('fieldset');
        const legend = document.createElement('legend');
        legend.textContent = title;
        block.append(legend);
        for (const [key, label] of definitions) {
            const wrapper = document.createElement('label');
            wrapper.textContent = label;
            wrapper.append(field(fields[key], title + ' ' + label, value => { fields[key] = value; }));
            block.append(wrapper);
        }
        fieldsGrid.append(block);
    }
    parent.append(fieldsGrid);
}

function addUnmatched(parent, lines) {
    if (!lines.length) return;
    const details = document.createElement('details');
    details.className = 'nightrunner-unmatched';
    const summary = document.createElement('summary');
    summary.textContent = 'Текст для проверки (' + lines.length + ')';
    const text = document.createElement('pre');
    text.textContent = lines.join('\n');
    details.append(summary, text);
    parent.append(details);
}

function hasValues(report) {
    return Object.values(report.fields).some(value => value.trim()) ||
        Object.values(report.rows).some(rows => rows.some(row => Object.values(row).some(value => value.trim())));
}

function removeEmptyRows(report) {
    return {
        unmatched: report.unmatched,
        fields: Object.fromEntries(Object.entries(report.fields).map(([key, value]) => [key, value.trim()])),
        rows: Object.fromEntries(Object.entries(report.rows).map(([key, rows]) => [
            key, rows.filter(row => Object.values(row).some(value => value.trim()))
                .map(row => Object.fromEntries(Object.entries(row).map(([column, value]) => [column, value.trim()])))
        ]))
    };
}

export function setupReportExport(hasAccess, getSources, archive) {
    const review = document.getElementById('nightrunner-review');
    const history = document.getElementById('nightrunner-history');
    const panel = document.getElementById('nightrunner-export');
    const status = document.getElementById('nightrunner-export-status');
    const drafts = new Map();
    const edited = new Set();
    let refillButton;
    let activeType = 'daily-share';
    let generation = 0;
    let saving = false;

    panel.addEventListener('input', () => edited.add(activeType));

    function select(type) {
        activeType = type;
        panel.hidden = true;
        panel.replaceChildren();
        refillButton = null;
        status.textContent = '';
        review.setAttribute('aria-expanded', 'false');
        history.setAttribute('aria-expanded', 'false');
    }

    async function saveArchive(type, bytes, isCurrentSession) {
        try {
            const workbook = await encodeWorkbook(bytes);
            if (isCurrentSession()) await archive({ action: 'save', type, id: crypto.randomUUID(), workbook });
        } catch {
            // The browser download is independent of the temporary archive.
        }
    }

    async function exportReport(type, report) {
        if (!hasAccess() || saving) return false;
        const documentGeneration = generation;
        const isCurrentSession = () => generation === documentGeneration && hasAccess();
        saving = true;
        try {
            const bytes = await makeExcel(type, removeEmptyRows(report));
            if (!isCurrentSession()) return false;
            downloadWorkbook(type, bytes);
            void saveArchive(type, bytes, isCurrentSession);
            return true;
        } finally {
            if (isCurrentSession()) saving = false;
        }
    }

    function drawEditor() {
        const type = activeType;
        const report = drafts.get(type);
        panel.hidden = false;
        panel.replaceChildren();
        review.setAttribute('aria-expanded', 'true');
        history.setAttribute('aria-expanded', 'false');
        addHeading(panel, reportNames[type] + ' · Excel');
        const actions = document.createElement('div');
        actions.className = 'nightrunner-export-actions';
        const download = control('Скачать Excel с правками', async () => {
            if (!hasAccess()) return;
            if (!hasValues(report) && !report.unmatched.length) {
                status.textContent = 'Заполни хотя бы одно поле отчёта.';
                return;
            }
            download.disabled = true;
            status.textContent = 'Собираю Excel…';
            try {
                const downloaded = await exportReport(type, report);
                if (download.isConnected) status.textContent = downloaded ? 'Excel скачан.' : 'Excel уже готовится.';
            } catch {
                if (download.isConnected) status.textContent = 'Не удалось создать Excel. Попробуй ещё раз.';
            } finally {
                download.disabled = false;
            }
        }, 'primary-btn');
        refillButton = control('Заполнить из скриншотов и текста', () => {
            if (!hasAccess()) return;
            if (edited.has(type) && !window.confirm('Заменить ручные правки данными из скриншотов и текста?')) return;
            edited.delete(type);
            drafts.set(type, parseReport(type, getSources(type)));
            drawEditor();
        });
        refillButton.disabled = !getSources(type).length;
        actions.append(download, refillButton);
        panel.append(actions);
        addUnmatched(panel, report.unmatched);
        if (type === 'daily-share') addEditorFields(panel, dailyFields, report.fields);
        for (const section of reportSections[type]) drawSection(panel, section, report.rows[section.key], hasAccess, () => edited.add(type));
    }

    review.onclick = () => {
        if (!hasAccess()) return;
        if (review.getAttribute('aria-expanded') === 'true') {
            select(activeType);
            return;
        }
        if (!edited.has(activeType)) drafts.set(activeType, parseReport(activeType, getSources(activeType)));
        status.textContent = '';
        drawEditor();
    };
    history.onclick = async () => {
        if (!hasAccess()) return;
        if (history.getAttribute('aria-expanded') === 'true') {
            select(activeType);
            return;
        }
        const documentGeneration = generation;
        panel.hidden = false;
        panel.replaceChildren();
        refillButton = null;
        review.setAttribute('aria-expanded', 'false');
        history.setAttribute('aria-expanded', 'true');
        addHeading(panel, 'Недавние файлы Excel');
        const list = document.createElement('div');
        list.className = 'nightrunner-history-list';
        list.textContent = 'Загрузка…';
        panel.append(list);
        status.textContent = '';
        try {
            const { data } = await archive({ action: 'list' });
            if (generation !== documentGeneration || !list.isConnected || !hasAccess()) return;
            list.replaceChildren();
            if (!data.reports.length) list.textContent = 'Недавних файлов нет.';
            for (const report of data.reports) {
                const row = document.createElement('div');
                row.className = 'nightrunner-history-row';
                const title = document.createElement('span');
                title.textContent = reportNames[report.type] + ' · ' + hotelTime.format(report.createdAt);
                const button = control('Скачать', async () => {
                    if (!hasAccess()) return;
                    button.disabled = true;
                    try {
                        const { data: file } = await archive({ action: 'get', id: report.id });
                        if (generation !== documentGeneration || !hasAccess()) return;
                        downloadWorkbook(file.type, Uint8Array.from(atob(file.workbook), byte => byte.charCodeAt(0)), file.createdAt);
                    } catch (error) {
                        if (generation !== documentGeneration || !list.isConnected || !hasAccess()) return;
                        if (error.code === 'functions/not-found') row.remove();
                        status.textContent = 'Файл недоступен. Возможно, истёк срок хранения.';
                    } finally {
                        button.disabled = false;
                    }
                });
                row.append(title, button);
                list.append(row);
            }
        } catch {
            if (generation === documentGeneration && list.isConnected && hasAccess()) list.textContent = 'Архив сейчас недоступен.';
        }
    };

    return {
        select,
        async generate(type) {
            const report = parseReport(type, getSources(type));
            drafts.set(type, report);
            edited.delete(type);
            const hasReportFields = hasValues(report);
            if (!hasReportFields && report.treatmentRowsRead && !report.unmatched.length) return 'no-matches';
            if (!hasReportFields && !report.unmatched.length) return 'empty';
            const downloaded = await exportReport(type, report);
            if (!downloaded) return 'failed';
            return report.unmatched.length ? 'partial' : 'complete';
        },
        refresh() {
            if (review.getAttribute('aria-expanded') !== 'true') return;
            const sources = getSources(activeType);
            if (edited.has(activeType)) {
                refillButton.disabled = !sources.length;
                return;
            }
            drafts.set(activeType, parseReport(activeType, sources));
            drawEditor();
        },
        reset() {
            generation++;
            saving = false;
            drafts.clear();
            edited.clear();
            select('daily-share');
        }
    };
}

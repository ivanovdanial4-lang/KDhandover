import { reportNames } from './nightrunner-reports.js?v=5';
import { setupReportExport } from './nightrunner-export.js?v=5';
import { treatmentScreenshotText } from './nightrunner-treatment-ocr.js?v=5';
import { recognizeDailyShare } from './nightrunner-daily-ocr.js?v=5';

const supportedImages = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/bmp']);
const maxImages = 6;
const maxImageSize = 12 * 1024 * 1024;
const idleMessage = '';
let ocrLibrary;

function loadOCR() {
    if (!ocrLibrary) {
        ocrLibrary = new Promise((resolve, reject) => {
            const script = document.createElement('script');
            script.src = 'https://cdn.jsdelivr.net/npm/tesseract.js@7.0.0/dist/tesseract.min.js';
            script.integrity = 'sha384-2BQ3U3OdKOb0Uczxqr41I9UvZkzr4V9Hv8uSzMMZAlmhsFClvdZX5wi5fDCzG+tM';
            script.crossOrigin = 'anonymous';
            script.onload = () => resolve(window.Tesseract);
            script.onerror = () => {
                script.remove();
                ocrLibrary = null;
                reject(new Error('Could not load screenshot recognition.'));
            };
            document.head.append(script);
        });
    }
    return ocrLibrary;
}

async function rotateImage(file, angle) {
    if (!angle) return file;
    const image = await createImageBitmap(file);
    try {
        const canvas = document.createElement('canvas');
        const quarterTurn = Math.abs(angle) === 90;
        canvas.width = quarterTurn ? image.height : image.width;
        canvas.height = quarterTurn ? image.width : image.height;
        const context = canvas.getContext('2d');
        context.translate(canvas.width / 2, canvas.height / 2);
        context.rotate(angle * Math.PI / 180);
        context.drawImage(image, -image.width / 2, -image.height / 2);
        return canvas;
    } finally {
        image.close();
    }
}

function removeButton(label, remove) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'icon-button';
    button.textContent = '×';
    button.setAttribute('aria-label', label);
    button.onclick = remove;
    return button;
}

function appendMessage(log, content, removeLabel, onRemove) {
    const article = document.createElement('article');
    article.className = 'nightrunner-exchange';
    const bubble = document.createElement('div');
    bubble.className = 'nightrunner-bubble nightrunner-outgoing';
    const remove = removeButton(removeLabel, () => {
        article.remove();
        onRemove();
    });
    bubble.append(content, remove);
    article.append(bubble);
    log.append(article);
    return { article, remove };
}

function addScreenshot(log, attachment, onRemove) {
    const { url, index } = attachment;
    const name = 'Скриншот ' + index;
    const details = document.createElement('details');
    const summary = document.createElement('summary');
    summary.textContent = name;
    const image = document.createElement('img');
    image.alt = name;
    image.src = url;
    details.append(summary, image);
    const { article, remove } = appendMessage(log, details, 'Удалить скриншот ' + index, onRemove);
    remove.disabled = true;

    const result = document.createElement('div');
    result.className = 'nightrunner-bubble nightrunner-result';
    result.textContent = 'Ожидает распознавания…';
    article.append(result);
    return {
        finish(text, explanation) {
            result.textContent = explanation;
            if (text) {
                const label = document.createElement('label');
                label.textContent = 'Распознанный текст · ' + name;
                label.htmlFor = 'nightrunner-result-' + index;
                const field = document.createElement('textarea');
                field.id = label.htmlFor;
                field.value = text;
                field.spellcheck = false;
                field.dir = 'auto';
                result.append(label, field);
            }
            remove.disabled = false;
        }
    };
}

async function recognizeTreatment(worker, file, rotation, stopped) {
    let angles = [rotation];
    if (rotation === null) {
        const bitmap = await Promise.race([createImageBitmap(file), stopped]);
        angles = bitmap.height > bitmap.width ? [-90, 90, 0, 180] : [0, 180, -90, 90];
        bitmap.close();
    }

    let best;
    for (const angle of angles) {
        const image = await Promise.race([rotateImage(file, angle), stopped]);
        const { data } = await Promise.race([worker.recognize(image, {}, { blocks: true }), stopped]);
        const result = treatmentScreenshotText(data);
        if (result.rows) return result.text;
        if (!best || (result.text && (!best.text || result.confidence > best.confidence))) best = result;
    }
    return best?.text ?? '';
}

async function recognizeScreenshots(images, messages, { controller, language, rotation, type }, onProgress) {
    const stopped = new Promise((resolve, reject) => {
        controller.signal.addEventListener('abort', () => reject(controller.signal.reason), { once: true });
    });
    let worker;
    let processed = 0;
    let recognized = 0;
    const startupTimeout = setTimeout(() => controller.abort(), 60_000);
    try {
        const ocr = await Promise.race([loadOCR(), stopped]);
        const startWorker = new Promise((resolve, reject) => {
            ocr.createWorker(language, ocr.OEM.LSTM_ONLY, { errorHandler: reject }).then(created => {
                if (controller.signal.aborted) {
                    void created.terminate();
                    return;
                }
                resolve(created);
            }, reject);
        });
        worker = await Promise.race([startWorker, stopped]);
        clearTimeout(startupTimeout);
        const parameters = { preserve_interword_spaces: '1' };
        if (type === 'treatment') parameters.tessedit_pageseg_mode = ocr.PSM.SPARSE_TEXT;
        await Promise.race([worker.setParameters(parameters), stopped]);
        for (const [index, { file }] of images.entries()) {
            onProgress(index + 1);
            try {
                let text;
                if (type === 'treatment') {
                    text = await recognizeTreatment(worker, file, rotation, stopped);
                } else {
                    const image = await Promise.race([rotateImage(file, rotation ?? 0), stopped]);
                    text = await recognizeDailyShare(image, async (canvas, mode) => {
                        await Promise.race([worker.setParameters({ tessedit_pageseg_mode: mode }), stopped]);
                        const { data } = await Promise.race([worker.recognize(canvas, {}, { blocks: true }), stopped]);
                        return data;
                    }, ocr.PSM);
                    if (!text) {
                        await Promise.race([worker.setParameters({ tessedit_pageseg_mode: ocr.PSM.SINGLE_BLOCK }), stopped]);
                        const { data } = await Promise.race([worker.recognize(image), stopped]);
                        text = data.text.trim();
                    }
                }
                messages[index].finish(text, text ? '' : 'Текст на скриншоте не найден.');
                if (text) recognized++;
            } catch (error) {
                if (controller.signal.aborted) throw error;
                messages[index].finish('', 'Не удалось прочитать скриншот.');
            }
            processed++;
        }
    } catch {
        for (const message of messages.slice(processed)) message.finish('', 'Распознавание недоступно.');
    } finally {
        clearTimeout(startupTimeout);
        controller.abort();
        if (worker) void worker.terminate();
    }
    return recognized;
}

export function setupNightRunner(hasAccess, archive) {
    const trigger = document.getElementById('nightrunner-btn');
    const dialog = document.getElementById('nightrunner-dialog');
    const log = document.getElementById('nightrunner-log');
    const transcript = document.getElementById('nightrunner-transcript');
    const review = document.getElementById('nightrunner-review');
    const messageContainer = document.getElementById('nightrunner-messages');
    const form = document.getElementById('nightrunner-form');
    const input = document.getElementById('nightrunner-input');
    const upload = document.getElementById('nightrunner-upload');
    const filesInput = document.getElementById('nightrunner-files');
    const draftImages = document.getElementById('nightrunner-draft-images');
    const imageOptions = document.getElementById('nightrunner-image-options');
    const language = document.getElementById('nightrunner-language');
    const rotation = document.getElementById('nightrunner-rotation');
    const submit = form.querySelector('button[type="submit"]');
    const status = document.getElementById('nightrunner-status');
    const modes = Array.from(dialog.querySelectorAll('[data-report]'));
    const chats = Object.fromEntries(modes.map(button => {
        const messages = document.createElement('div');
        messages.className = 'nightrunner-messages';
        messageContainer.append(messages);
        return [button.dataset.report, { messages, status: idleMessage, draft: '', images: [] }];
    }));
    const previews = new Set();
    const reportExport = setupReportExport(hasAccess, type => Array.from(
        chats[type].messages.querySelectorAll('textarea,[data-nightrunner-source]'), field => field.value ?? field.textContent
    ).filter(text => text.trim()), archive);
    let activeReport = 'daily-share';
    let submissionIndex = 0;
    let running = null;

    function render() {
        const busy = Boolean(running);
        for (const button of modes) {
            const mode = button.dataset.report;
            const selected = mode === activeReport;
            button.setAttribute('aria-pressed', String(selected));
            button.disabled = busy;
            chats[mode].messages.hidden = !selected;
        }
        const chat = chats[activeReport];
        log.setAttribute('aria-label', 'Исходные данные · ' + reportNames[activeReport]);
        status.textContent = chat.status;
        input.readOnly = busy;
        upload.disabled = busy;
        transcript.hidden = busy || !chat.messages.childElementCount;
        review.hidden = transcript.hidden;
        submit.setAttribute('aria-busy', String(busy));
        submit.disabled = busy || (!chat.draft.trim() && !chat.images.length);
    }

    function releaseImage(url) {
        previews.delete(url);
        URL.revokeObjectURL(url);
    }

    function renderImages() {
        const chat = chats[activeReport];
        draftImages.replaceChildren();
        draftImages.hidden = imageOptions.hidden = !chat.images.length;
        for (const attachment of chat.images) {
            const name = 'Скриншот ' + attachment.index;
            const chip = document.createElement('div');
            chip.className = 'nightrunner-draft-image';
            const thumbnail = document.createElement('img');
            thumbnail.src = attachment.url;
            thumbnail.alt = name;
            const remove = removeButton('Убрать скриншот ' + attachment.index, () => {
                chat.images.splice(chat.images.indexOf(attachment), 1);
                releaseImage(attachment.url);
                chat.status = idleMessage;
                renderImages();
                render();
                input.focus();
            });
            chip.append(thumbnail, remove);
            draftImages.append(chip);
        }
    }

    function stageImages(files) {
        const chat = chats[activeReport];
        let omitted = false;
        for (const file of files) {
            if (!supportedImages.has(file.type) || !file.size || file.size > maxImageSize || chat.images.length >= maxImages) {
                omitted = true;
                continue;
            }
            const url = URL.createObjectURL(file);
            previews.add(url);
            chat.images.push({ file, url, index: ++submissionIndex });
        }
        chat.status = omitted ? 'Можно добавить до 6 скриншотов PNG, JPEG, WebP или BMP по 12 МБ.' : idleMessage;
        renderImages();
        render();
    }

    upload.onclick = () => filesInput.click();
    filesInput.onchange = () => {
        if (hasAccess() && !running && filesInput.files.length) stageImages(filesInput.files);
        filesInput.value = '';
    };

    trigger.onclick = () => {
        if (!hasAccess() || dialog.open) return;
        dialog.showModal();
        input.focus();
        log.scrollTop = log.scrollHeight;
    };
    for (const button of modes) {
        button.onclick = () => {
            if (running || activeReport === button.dataset.report) return;
            activeReport = button.dataset.report;
            input.value = chats[activeReport].draft;
            transcript.open = false;
            reportExport.select(activeReport);
            renderImages();
            render();
            log.scrollTop = log.scrollHeight;
            input.focus();
        };
    }

    input.addEventListener('input', () => {
        chats[activeReport].draft = input.value;
        render();
    });
    messageContainer.addEventListener('input', () => reportExport.refresh());
    input.addEventListener('keydown', event => {
        if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
        event.preventDefault();
        if (!submit.disabled) form.requestSubmit();
    });
    dialog.addEventListener('paste', event => {
        const clipboard = event.clipboardData;
        if (!hasAccess() || running || !clipboard) return;
        if (event.target !== input && event.target.closest('input,textarea,[contenteditable="true"]')) return;
        const files = Array.from(clipboard.files);
        if (!files.length) {
            for (const item of clipboard.items) {
                if (item.kind !== 'file') continue;
                const file = item.getAsFile();
                if (file) files.push(file);
            }
        }
        if (!files.length) {
            const text = clipboard.getData('text/plain');
            if (!text || event.target === input) return;
            event.preventDefault();
            input.focus();
            input.setRangeText(text, input.selectionStart, input.selectionEnd, 'end');
            input.dispatchEvent(new Event('input'));
            return;
        }

        event.preventDefault();
        stageImages(files);
        input.focus();
    });

    form.onsubmit = async event => {
        event.preventDefault();
        if (!hasAccess() || running) return;
        const type = activeReport;
        const chat = chats[type];
        const { draft, images } = chat;
        if (!draft.trim() && !images.length) return;
        const job = {
            controller: new AbortController(),
            language: language.value,
            rotation: rotation.value === 'auto' ? null : Number(rotation.value),
            type
        };
        running = job;
        transcript.open = false;
        reportExport.select(type);
        for (const image of chat.messages.querySelectorAll('img')) releaseImage(image.src);
        chat.messages.replaceChildren();
        if (draft.trim()) {
            const text = document.createElement('p');
            text.className = 'nightrunner-user-text';
            text.dir = 'auto';
            text.dataset.nightrunnerSource = '';
            text.textContent = draft;
            appendMessage(chat.messages, text, 'Удалить текст', () => {
                render();
                reportExport.refresh();
            });
        }
        const messages = images.map(attachment => addScreenshot(chat.messages, attachment, () => {
            releaseImage(attachment.url);
            render();
            reportExport.refresh();
        }));
        chat.draft = input.value = '';
        chat.images = [];
        renderImages();
        chat.status = images.length ? 'Запускаю распознавание…' : 'Собираю Excel…';
        render();

        try {
            const recognized = images.length ? await recognizeScreenshots(images, messages, job, index => {
                chat.status = 'Читаю скриншот ' + index + ' из ' + images.length + '…';
                render();
            }) : 0;
            if (running !== job || !hasAccess()) return;
            chat.status = 'Собираю Excel…';
            render();
            const outcome = await reportExport.generate(type);
            if (running !== job || !hasAccess()) return;
            if (outcome === 'no-matches') {
                chat.status = 'Среди прочитанных номеров нет подходящих рейтов EX, BS или JS.';
            } else if (outcome === 'empty') {
                chat.status = 'Данные не распознаны. Добавь более чёткий скриншот или заполни поля вручную.';
            } else if (outcome === 'failed') {
                chat.status = 'Не удалось создать Excel. Файл можно скачать из формы правок.';
            } else {
                chat.status = 'Excel скачан.';
                if (outcome === 'partial') chat.status += ' Текст для проверки — на листе Text to review.';
                if (recognized < images.length) chat.status += ' Некоторые скриншоты не удалось прочитать.';
            }
        } catch {
            if (running === job) chat.status = 'Не удалось создать Excel. Попробуй скачать файл из формы правок.';
        } finally {
            if (running === job) {
                running = null;
                render();
            }
        }
    };

    function reset() {
        trigger.hidden = true;
        dialog.close();
        running?.controller.abort();
        running = null;
        transcript.open = false;
        for (const url of previews) URL.revokeObjectURL(url);
        previews.clear();
        for (const chat of Object.values(chats)) {
            chat.messages.replaceChildren();
            chat.status = idleMessage;
            chat.draft = '';
            chat.images = [];
        }
        activeReport = 'daily-share';
        submissionIndex = 0;
        form.reset();
        reportExport.reset();
        renderImages();
        render();
    }

    render();
    return {
        reset,
        syncAccess() {
            if (hasAccess()) trigger.hidden = false;
            else reset();
        }
    };
}

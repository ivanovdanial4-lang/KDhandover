import { reportNames } from './nightrunner-reports.js';
import { setupReportExport } from './nightrunner-export.js?v=2';

const supportedImages = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/bmp']);
const maxImages = 6;
const maxImageSize = 12 * 1024 * 1024;
const idleMessage = 'Screenshots are processed in this browser.';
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
    const name = 'Screenshot ' + index;
    const details = document.createElement('details');
    const summary = document.createElement('summary');
    summary.textContent = name;
    const image = document.createElement('img');
    image.alt = 'Pasted ' + name.toLowerCase();
    image.src = url;
    details.append(summary, image);
    const { article, remove } = appendMessage(log, details, 'Remove ' + name, onRemove);
    remove.disabled = true;

    const result = document.createElement('div');
    result.className = 'nightrunner-bubble nightrunner-result';
    result.textContent = 'Waiting for recognition…';
    article.append(result);
    return {
        finish(text, explanation) {
            result.textContent = explanation;
            if (text) {
                const label = document.createElement('label');
                label.textContent = 'Recognized text · ' + name;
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

export function setupNightRunner(hasAccess, archive) {
    const trigger = document.getElementById('nightrunner-btn');
    const dialog = document.getElementById('nightrunner-dialog');
    const log = document.getElementById('nightrunner-log');
    const prompt = log.querySelector('p');
    const messageContainer = document.getElementById('nightrunner-messages');
    const form = document.getElementById('nightrunner-form');
    const input = document.getElementById('nightrunner-input');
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
        for (const button of modes) {
            const mode = button.dataset.report;
            const selected = mode === activeReport;
            button.setAttribute('aria-pressed', String(selected));
            chats[mode].messages.hidden = !selected;
        }
        const name = reportNames[activeReport];
        log.setAttribute('aria-label', name + ' conversation');
        prompt.textContent = 'Paste a screenshot or text for ' + name + '.';
        status.textContent = running && running.report !== activeReport
            ? reportNames[running.report] + ' screenshots are being processed.'
            : chats[activeReport].status;
        const chat = chats[activeReport];
        submit.disabled = Boolean(running) || (!chat.draft.trim() && !chat.images.length);
    }

    function releaseImage({ url }) {
        previews.delete(url);
        URL.revokeObjectURL(url);
    }

    function renderImages() {
        const chat = chats[activeReport];
        draftImages.replaceChildren();
        draftImages.hidden = imageOptions.hidden = !chat.images.length;
        for (const attachment of chat.images) {
            const name = 'Screenshot ' + attachment.index;
            const chip = document.createElement('div');
            chip.className = 'nightrunner-draft-image';
            const thumbnail = document.createElement('img');
            thumbnail.src = attachment.url;
            thumbnail.alt = name;
            const remove = removeButton('Remove pasted ' + name, () => {
                chat.images.splice(chat.images.indexOf(attachment), 1);
                releaseImage(attachment);
                chat.status = idleMessage;
                renderImages();
                render();
                input.focus();
            });
            chip.append(thumbnail, remove);
            draftImages.append(chip);
        }
    }

    trigger.onclick = () => {
        if (!hasAccess() || dialog.open) return;
        dialog.showModal();
        input.focus();
        log.scrollTop = log.scrollHeight;
    };
    for (const button of modes) {
        button.onclick = () => {
            if (activeReport === button.dataset.report) return;
            activeReport = button.dataset.report;
            input.value = chats[activeReport].draft;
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
        if (!hasAccess() || !clipboard) return;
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
        chat.status = omitted
            ? 'Paste up to 6 PNG, JPEG, WebP or BMP images per message, each up to 12 MB.'
            : 'Screenshot ready to send.';
        renderImages();
        render();
        input.focus();
    });

    form.onsubmit = async event => {
        event.preventDefault();
        if (!hasAccess() || running) return;
        const chat = chats[activeReport];
        const { draft, images } = chat;
        if (!draft.trim() && !images.length) return;
        if (draft.trim()) {
            const text = document.createElement('p');
            text.className = 'nightrunner-user-text';
            text.dir = 'auto';
            text.dataset.nightrunnerSource = '';
            text.textContent = draft;
            appendMessage(chat.messages, text, 'Remove message', () => reportExport.refresh());
        }
        chat.draft = input.value = '';
        chat.images = [];
        renderImages();
        input.focus();
        if (!images.length) {
            chat.status = 'Text received. Open Review Excel to check the report.';
            render();
            log.scrollTop = log.scrollHeight;
            reportExport.refresh();
            return;
        }

        const job = { report: activeReport, controller: new AbortController() };
        const stopped = new Promise((resolve, reject) => {
            job.controller.signal.addEventListener('abort', () => reject(job.controller.signal.reason), { once: true });
        });
        const chosenLanguage = language.value;
        const chosenRotation = Number(rotation.value);
        const messages = images.map(attachment => addScreenshot(chat.messages, attachment, () => {
            releaseImage(attachment);
            reportExport.refresh();
        }));
        running = job;
        chat.status = 'Starting screenshot recognition…';
        render();
        log.scrollTop = log.scrollHeight;

        let worker;
        let processed = 0;
        let recognized = 0;
        const startupTimeout = setTimeout(() => job.controller.abort(), 60_000);
        try {
            const ocr = await Promise.race([loadOCR(), stopped]);
            const startWorker = new Promise((resolve, reject) => {
                ocr.createWorker(chosenLanguage, ocr.OEM.LSTM_ONLY, { errorHandler: reject }).then(created => {
                    if (job.controller.signal.aborted) {
                        void created.terminate();
                        return;
                    }
                    resolve(created);
                }, reject);
            });
            worker = await Promise.race([startWorker, stopped]);
            clearTimeout(startupTimeout);
            await Promise.race([worker.setParameters({ preserve_interword_spaces: '1' }), stopped]);
            for (const [index, { file }] of images.entries()) {
                chat.status = 'Reading screenshot ' + (index + 1) + ' of ' + images.length + '…';
                render();
                try {
                    const image = await Promise.race([rotateImage(file, chosenRotation), stopped]);
                    const { data } = await Promise.race([worker.recognize(image), stopped]);
                    const text = data.text.trim();
                    messages[index].finish(text, text ? '' : 'No text found. Try a clearer screenshot.');
                    if (text) recognized++;
                } catch (error) {
                    if (job.controller.signal.aborted) throw error;
                    messages[index].finish('', 'Could not read this image. Try a clearer screenshot.');
                }
                processed++;
            }
            chat.status = recognized ? 'Review the recognized text, then open Review Excel.' : 'No text was extracted.';
        } catch {
            if (running !== job) return;
            for (const message of messages.slice(processed)) message.finish('', 'Recognition unavailable. Please resend this screenshot.');
            chat.status = 'Could not start recognition. Check your connection and try again.';
        } finally {
            clearTimeout(startupTimeout);
            job.controller.abort();
            if (worker) void worker.terminate();
            if (running === job) {
                running = null;
                render();
                if (activeReport === job.report) {
                    log.scrollTop = log.scrollHeight;
                    reportExport.refresh();
                }
            }
        }
    };

    function reset() {
        trigger.hidden = true;
        dialog.close();
        running?.controller.abort();
        running = null;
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

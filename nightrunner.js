import { reportNames } from './nightrunner-reports.js';
import { setupReportExport } from './nightrunner-export.js';

const supportedImages = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/bmp']);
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

function addScreenshot(log, file, index, previews) {
    const url = URL.createObjectURL(file);
    previews.add(url);
    const message = document.createElement('article');
    message.className = 'nightrunner-exchange';
    const attachment = document.createElement('div');
    attachment.className = 'nightrunner-bubble nightrunner-outgoing';
    const details = document.createElement('details');
    const summary = document.createElement('summary');
    summary.textContent = file.name;
    const image = document.createElement('img');
    image.alt = 'Uploaded screenshot';
    image.src = url;
    details.append(summary, image);
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'icon-button';
    remove.textContent = '×';
    remove.setAttribute('aria-label', 'Remove ' + file.name);
    remove.disabled = true;
    remove.onclick = () => {
        message.remove();
        previews.delete(url);
        URL.revokeObjectURL(url);
    };
    attachment.append(details, remove);

    const result = document.createElement('div');
    result.className = 'nightrunner-bubble nightrunner-result';
    result.textContent = 'Waiting for recognition…';
    message.append(attachment, result);
    log.append(message);
    return {
        finish(text, explanation) {
            result.textContent = explanation;
            if (text) {
                const label = document.createElement('label');
                label.textContent = 'Recognized text · ' + file.name;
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
    const input = document.getElementById('nightrunner-files');
    const language = document.getElementById('nightrunner-language');
    const rotation = document.getElementById('nightrunner-rotation');
    const submit = form.querySelector('button');
    const status = document.getElementById('nightrunner-status');
    const modes = Array.from(dialog.querySelectorAll('[data-report]'));
    const chats = Object.fromEntries(modes.map(button => {
        const messages = document.createElement('div');
        messages.className = 'nightrunner-messages';
        messageContainer.append(messages);
        return [button.dataset.report, { messages, status: idleMessage }];
    }));
    const previews = new Set();
    const reportExport = setupReportExport(hasAccess, type => Array.from(
        chats[type].messages.querySelectorAll('textarea'), field => field.value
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
        prompt.textContent = 'Send your ' + name + ' screenshots to extract the text.';
        status.textContent = running && running.report !== activeReport
            ? reportNames[running.report] + ' screenshots are being processed.'
            : chats[activeReport].status;
        submit.disabled = Boolean(running);
    }

    trigger.onclick = () => {
        if (!hasAccess() || dialog.open) return;
        dialog.showModal();
        log.scrollTop = log.scrollHeight;
    };
    for (const button of modes) {
        button.onclick = () => {
            if (activeReport === button.dataset.report) return;
            activeReport = button.dataset.report;
            input.value = '';
            reportExport.select(activeReport);
            render();
            log.scrollTop = log.scrollHeight;
        };
    }

    form.onsubmit = async event => {
        event.preventDefault();
        if (!hasAccess() || running) return;
        const files = Array.from(input.files);
        if (!files.length) return;
        const chat = chats[activeReport];
        if (files.length > 6 || files.some(file => !supportedImages.has(file.type) || file.size > 12 * 1024 * 1024)) {
            chat.status = 'Choose up to 6 PNG, JPEG, WebP or BMP images, each up to 12 MB.';
            render();
            return;
        }

        const job = { report: activeReport, controller: new AbortController() };
        const stopped = new Promise((resolve, reject) => {
            job.controller.signal.addEventListener('abort', () => reject(job.controller.signal.reason), { once: true });
        });
        const chosenLanguage = language.value;
        const chosenRotation = Number(rotation.value);
        const messages = files.map(file => addScreenshot(chat.messages, file, ++submissionIndex, previews));
        running = job;
        input.value = '';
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
            for (const [index, file] of files.entries()) {
                chat.status = 'Reading screenshot ' + (index + 1) + ' of ' + files.length + '…';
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
        }
        activeReport = 'daily-share';
        submissionIndex = 0;
        form.reset();
        reportExport.reset();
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

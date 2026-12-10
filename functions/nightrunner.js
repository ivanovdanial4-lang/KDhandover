'use strict';

const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { onSchedule } = require('firebase-functions/v2/scheduler');
const { getFirestore, Timestamp } = require('firebase-admin/firestore');

const COLLECTION = 'nightRunnerReports';
const REGION = 'europe-west1';
const MAX_BYTES = 600 * 1024;
const RETENTION_MS = (23 * 60 + 50) * 60 * 1000;
const reportNames = { 'daily-share': 'Daily Share', treatment: 'Treatment' };
const validID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

function metadata(document) {
  const { type, createdAt, expiresAt } = document.data();
  return { id: document.id, type, createdAt: createdAt.toMillis(), expiresAt: expiresAt.toMillis() };
}

function nightRunnerReports(ownerUID) {
  return onCall({ region: REGION, maxInstances: 2 }, async request => {
    if (!request.auth) throw new HttpsError('unauthenticated', 'Sign in first.');
    if (request.auth.uid !== ownerUID) throw new HttpsError('permission-denied', 'Owner access required.');
    const { action, type, id, workbook } = request.data ?? {};
    const reports = getFirestore().collection(COLLECTION);
    const now = Timestamp.now();

    if (action === 'list') {
      const current = await reports.where('expiresAt', '>', now).orderBy('expiresAt', 'desc')
        .limit(25).select('type', 'createdAt', 'expiresAt').get();
      return { reports: current.docs.map(metadata) };
    }
    if (typeof id !== 'string' || !validID.test(id)) {
      throw new HttpsError('invalid-argument', 'Invalid report ID.');
    }
    const report = reports.doc(id);
    if (action === 'get') {
      const snapshot = await report.get();
      const data = snapshot.data();
      if (!data || data.expiresAt.toMillis() <= Date.now()) {
        throw new HttpsError('not-found', 'This report has expired or was removed.');
      }
      return { ...metadata(snapshot), workbook: Buffer.from(data.workbook).toString('base64') };
    }
    if (action !== 'save' || !Object.hasOwn(reportNames, type)) {
      throw new HttpsError('invalid-argument', 'Invalid report type or action.');
    }
    if (typeof workbook !== 'string' || workbook.length > Math.ceil(MAX_BYTES / 3) * 4 ||
        !/^[A-Za-z0-9+/]+={0,2}$/.test(workbook)) {
      throw new HttpsError('invalid-argument', 'Invalid or oversized Excel report.');
    }
    const bytes = Buffer.from(workbook, 'base64');
    if (bytes.length < 4 || bytes.readUInt32LE(0) !== 0x04034b50) {
      throw new HttpsError('invalid-argument', 'Expected an XLSX workbook.');
    }
    const expiresAt = Timestamp.fromMillis(now.toMillis() + RETENTION_MS);
    try {
      await report.create({ type, createdAt: now, expiresAt, workbook: bytes });
    } catch (error) {
      if (error.code !== 6) throw error;
      const snapshot = await report.get();
      const saved = snapshot.data();
      if (!saved || saved.type !== type || saved.expiresAt.toMillis() <= Date.now() ||
          !Buffer.from(saved.workbook).equals(bytes)) {
        throw new HttpsError('already-exists', 'This report ID is unavailable.');
      }
      return metadata(snapshot);
    }
    return { id, type, createdAt: now.toMillis(), expiresAt: expiresAt.toMillis() };
  });
}

const purgeNightRunnerReports = onSchedule({
  region: REGION, schedule: 'every 5 minutes', timeZone: 'Etc/UTC',
  retryCount: 3, minBackoffSeconds: 30, maxBackoffSeconds: 120
}, async () => {
  const db = getFirestore();
  const expired = db.collection(COLLECTION).where('expiresAt', '<=', Timestamp.now()).select();
  for (;;) {
    const snapshot = await expired.limit(200).get();
    if (snapshot.empty) return;
    const batch = db.batch();
    for (const document of snapshot.docs) batch.delete(document.ref);
    await batch.commit();
    if (snapshot.size < 200) return;
  }
});

module.exports = { nightRunnerReports, purgeNightRunnerReports };

// Record the product/yard photography work for arabianpolyplast.com.
//   node scripts/workshop-update-pp-photos.mjs
import { initializeApp } from 'firebase/app';
import { getFirestore, doc, getDoc, setDoc } from 'firebase/firestore';

const db = getFirestore(initializeApp({
  apiKey: 'AIzaSyDGhwmtpHazLrDWDXjK3WoGPh610mrJeaI',
  authDomain: 'whatanagent-a1e59.firebaseapp.com',
  projectId: 'whatanagent-a1e59',
  storageBucket: 'whatanagent-a1e59.firebasestorage.app',
  messagingSenderId: '410197132578',
  appId: '1:410197132578:web:97cfc3ae33f39ed3df917b'
}));

const KEY = 'arabianpolyplast.com';
const NOW = Date.now();

const ws = ((await getDoc(doc(db, 'appData', 'websitesWorkshop'))).data()) || {};
const entry = (ws.sites || {})[KEY] || {};
const proc = (ws.process || {})[KEY] || {};

const NOTE = [
  'Photography 29 Nov 2026 (site commit 0ad0f76, live): seven yard/product shots from the owner are on the site — hero on the home page plus pet-flakes, hdpe-scrap, hdpe100-scrap, pvc-scrap, pvc-pipe-scrap and upvc-profile-scrap (EN and AR).',
  'Each photo ships 450/900 WebP variants and a 1200x630 social crop, so og:image and Twitter cards are landscape; the sitemap now carries 13 image entries.',
  'Phone shots arrive 899x1599 portrait, so photo bands are cropped to 16:9 (hero 4:3) with object-fit:cover — previously they would have rendered several screens tall.',
  'Nine material pages still have no photo: pet-bottle-scrap, pet-preform-scrap, pet-sheet-scrap, hdpe-pipes-scrap, pp-scrap, ldpe-film, pc-bottle-scrap, aluminium-scrap, iron-scrap. Future shots should be landscape and at least 1600px wide, otherwise the 1600 variant is skipped.',
  'Fixed while wiring this up: create_photo variants were matched by an exact 900px width, which an 899px phone shot can never produce, so the image sitemap and og:image were silently empty. Matching is now by file name and srcsets carry the real pixel width.'
].join('\n');

const steps = { ...(proc.steps || {}) };
const set = (id, status, note) => {
  steps[id] = { ...(steps[id] || {}), status, note, at: NOW };
};

set('image-optimisation', 'done', 'Pipeline: photos/<slug>.jpg → node build/photos.mjs → WebP 450/900 (+1200x630 social crop) in src/photos, committed so the deploy needs no image tooling. Live on 29 Nov 2026: home hero plus 6 of 15 material pages, EN and AR, each with a 16:9 crop band, distinct alt text and a landscape og:image. 9 material pages still need a shot.');
set('alt-text', 'doing', 'Every photo now carries descriptive alt text naming the material and the Barka yard, in English and Arabic. Still in progress because 9 of the 15 material pages have no image to describe yet.');

const existingTodos = Array.isArray((ws.todos || {})[KEY]) ? ws.todos[KEY] : [];
const has = new Set(existingTodos.map((t) => t.text));
const todos = existingTodos.map((t) => {
  if (t.text === 'Shoot the material and yard photos') {
    return {
      ...t, status: 'doing', updatedAt: NOW,
      suggestion: 'Seven shots are live (hero + PET flakes, HDPE, HDPE 100, PVC regrind, PVC pipes, UPVC profiles). Still missing: pet-bottle-scrap, pet-preform-scrap, pet-sheet-scrap, hdpe-pipes-scrap, pp-scrap, ldpe-film, pc-bottle-scrap, aluminium-scrap, iron-scrap. Send landscape shots at least 1600px wide — phone portrait shots only render 899px here.'
    };
  }
  if (t.text === 'Upload photos to the Google Business Profile and the site') {
    return {
      ...t, status: 'doing', updatedAt: NOW,
      suggestion: 'Site half is done — the yard and product photos are live. Remaining: upload the same photos to the Google Business Profile and add a weekly GBP post; that is the owner action.'
    };
  }
  return t;
});
if (!has.has('Shoot the 9 remaining material photos in landscape')) {
  todos.unshift({
    id: 'td-' + Math.random().toString(36).slice(2, 12),
    text: 'Shoot the 9 remaining material photos in landscape',
    suggestion: 'pet-bottle-scrap, pet-preform-scrap, pet-sheet-scrap, hdpe-pipes-scrap, pp-scrap, ldpe-film, pc-bottle-scrap, aluminium-scrap, iron-scrap. Landscape, 1600px or wider; drop them in photos/<slug>.jpg and re-run node build/photos.mjs.',
    by: 'workshop-cli', byName: 'Workshop Engineer',
    status: 'todo', createdAt: NOW, updatedAt: NOW
  });
}

await setDoc(doc(db, 'appData', 'websitesWorkshop'), {
  sites: { [KEY]: { ...entry, notes: ((entry.notes || '') + '\n\n' + NOTE).trim(), updatedAt: NOW } },
  process: { [KEY]: { ...proc, steps, facts: { ...(proc.facts || {}), notes: ((proc.facts || {}).notes || '') + '\n\n' + NOTE } } },
  todos: { [KEY]: todos },
  updatedAt: NOW
}, { merge: true });

const after = ((await getDoc(doc(db, 'appData', 'websitesWorkshop'))).data()) || {};
const st = ((after.process || {})[KEY] || {}).steps || {};
console.log('updated ' + KEY);
console.log('  steps done : ' + Object.values(st).filter((x) => x.status === 'done').length + '/' + Object.keys(st).length);
console.log('  todos      : ' + (((after.todos || {})[KEY]) || []).length);
process.exit(0);

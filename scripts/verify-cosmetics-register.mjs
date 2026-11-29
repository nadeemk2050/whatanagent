import { initializeApp } from 'firebase/app';
import { getFirestore, doc, getDoc } from 'firebase/firestore';
const db = getFirestore(initializeApp({
  apiKey: 'AIzaSyDGhwmtpHazLrDWDXjK3WoGPh610mrJeaI',
  authDomain: 'whatanagent-a1e59.firebaseapp.com',
  projectId: 'whatanagent-a1e59',
  storageBucket: 'whatanagent-a1e59.firebasestorage.app',
  messagingSenderId: '410197132578',
  appId: '1:410197132578:web:97cfc3ae33f39ed3df917b'
}));
const KEY = 'cosmetics-preview';
const ws = (await getDoc(doc(db, 'appData', 'websitesWorkshop'))).data() || {};
const seo = (await getDoc(doc(db, 'appData', 'seoAgent'))).data() || {};
const s = (ws.sites || {})[KEY] || {};
const p = (ws.process || {})[KEY] || {};
const counts = {};
Object.values(p.steps || {}).forEach((x) => { counts[x.status] = (counts[x.status] || 0) + 1; });
console.log('register row   : ' + s.name + ' | ' + s.url);
console.log('health         : ' + JSON.stringify(s.health));
console.log('pages          : ' + JSON.stringify(s.pages));
console.log('engineers      : ' + (s.engineers || []).join(', '));
console.log('in seoAgent    : ' + Boolean((seo.sites || {})[KEY]));
console.log('facts fields   : ' + Object.keys(p.facts || {}).join(', '));
console.log('step statuses  : ' + JSON.stringify(counts));
console.log('todos          :');
((ws.todos || {})[KEY] || []).forEach((t) => console.log('  - ' + t.text));
console.log('keywords       : ' + ((ws.keywords || {})[KEY] || []).length);
process.exit(0);

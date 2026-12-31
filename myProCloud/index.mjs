// ============================================================================
// ☁️ myProCloud — module entry point
// ============================================================================
// index.js only needs one line:
//   registerMyProCloud(app);
// ============================================================================
import multer from 'multer';
import { registerMyProCloudRoutes } from './routes.mjs';
import { DB_PATH, THUMB_DIR } from './db.mjs';

let started = false;

export function registerMyProCloud(app, uploader) {
  if (started) return;
  started = true;
  registerMyProCloudRoutes(app, uploader || multer);
  console.log('[MYPROCLOUD] database ' + DB_PATH);
  console.log('[MYPROCLOUD] thumbnails ' + THUMB_DIR);
}

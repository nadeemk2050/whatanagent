import fs from 'node:fs';
import path from 'node:path';

const themeDir = process.argv[2] || 'theme';
const filePath = path.join(themeDir, 'layout', 'theme.liquid');

if (!fs.existsSync(filePath)) {
  console.error(`Missing ${filePath}`);
  process.exit(1);
}

const original = fs.readFileSync(filePath, 'utf8');
const snippet = [
  '  <!-- Barbie Doll AI Support Widget -->',
  '  <script src="https://whatanagent-a1e59.web.app/barbie-doll-widget.js?v=3" data-api="https://whatanagent.duckdns.org" data-avatar="https://whatanagent-a1e59.web.app/barbie-doll-avatar.jpg" data-whatsapp="https://wa.me/923152504604" defer></script>',
  '',
].join('\n');

const cleaned = original.replace(/\s*<!-- Barbie Doll AI Support Widget -->\s*<script[^>]*barbie-doll-widget\.js[^>]*><\/script>\s*/g, '\n');
const idx = cleaned.lastIndexOf('</body>');
if (idx === -1) {
  console.error('Could not find </body> in layout/theme.liquid');
  process.exit(1);
}

const updated = cleaned.slice(0, idx) + snippet + cleaned.slice(idx);

if (updated === original) {
  console.log('No change needed: widget tag already up to date.');
  console.log('CHANGED_FILES=');
} else {
  fs.writeFileSync(filePath, updated, 'utf8');
  console.log('Patched layout/theme.liquid with Barbie Doll AI Support Widget.');
  console.log('CHANGED_FILES=layout/theme.liquid');
}

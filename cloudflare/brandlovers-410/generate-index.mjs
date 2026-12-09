import fs from "node:fs";

const input = process.argv[2];
if (!input) throw new Error("usage: node generate-index.mjs <redirects-json>");
const data = JSON.parse(fs.readFileSync(input, "utf8"));
const paths = [...new Set((data.paths || []))].sort();
if (!paths.length) throw new Error("No deleted product paths found");

const lines = paths.map((path) => `  ${JSON.stringify(path)},`);
const source = `const DELETED_PATHS = new Set([
${lines.join("\n")}
]);

export default {
  async fetch(request) {
    const url = new URL(request.url);
    if (DELETED_PATHS.has(url.pathname)) {
      return new Response("This product page has been permanently removed.", {
        status: 410,
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          "Cache-Control": "public, max-age=86400",
          "X-Robots-Tag": "noindex"
        }
      });
    }
    return fetch(request);
  }
};
`;

fs.mkdirSync("cloudflare/brandlovers-410/src", { recursive: true });
fs.writeFileSync("cloudflare/brandlovers-410/src/index.js", source);
console.log(JSON.stringify({ paths: paths.length }));

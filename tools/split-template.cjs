// Turns the single-file template (9.6 MB, images inlined as base64) into web/index.html + web/img/*.webp,
// so the page loads in KBs and images load lazily and are cached.
// node tools/split-template.cjs "<template.html>"
const fs = require("fs"), path = require("path");
const SRC = process.argv[2], OUT = path.resolve(__dirname, "..", "web");
let s = fs.readFileSync(SRC, "utf8");
fs.mkdirSync(path.join(OUT, "img"), { recursive: true });
let n = 0, bytes = 0;
// 1) the RGKIMG map: "name.jpg": "data:image/webp;base64,..."  ->  "name.jpg": "/img/name.webp"
s = s.replace(/"([a-zA-Z0-9_.-]+)"(\s*:\s*)"data:image\/webp;base64,([A-Za-z0-9+/=]+)"/g, (_, key, sep, b64) => {
  const file = key.replace(/\.(jpg|jpeg|png)$/i, "") + ".webp", buf = Buffer.from(b64, "base64");
  fs.writeFileSync(path.join(OUT, "img", file), buf); n++; bytes += buf.length;
  return `"${key}"${sep}"/img/${file}"`;
});
// 2) any other inline webp (CSS url() or <img src>)
let k = 0;
s = s.replace(/data:image\/webp;base64,([A-Za-z0-9+/=]+)/g, (_, b64) => {
  const buf = Buffer.from(b64, "base64"), file = `inline-${++k}.webp`;
  fs.writeFileSync(path.join(OUT, "img", file), buf); n++; bytes += buf.length;
  return `/img/${file}`;
});
fs.writeFileSync(path.join(OUT, "index.html"), s);
console.log(`${n} images (${(bytes / 1e6).toFixed(1)} MB) -> web/img, index.html ${(Buffer.byteLength(s) / 1e3).toFixed(0)} KB`);

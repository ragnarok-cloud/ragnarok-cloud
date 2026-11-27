// Puts docs / fund / studio in the Ragnarök look (monochrome, Cinzel headings, Archivo body, the tree emblem),
// and removes the upstream vault address from the docs (the real one is read from /api/cloud once deployed).
const fs = require("fs"), path = require("path");
const ROOT = path.resolve(__dirname, "..");
const FONTS = `<link href="https://fonts.googleapis.com/css2?family=Archivo:wght@400;500;700&family=Cinzel:wght@500;700;900&family=JetBrains+Mono:wght@400;500&display=swap" rel="stylesheet">`;
const STYLE = `<style id="rgk-theme">
:root{--bg:#050505;--acc:#e6e1d6;--sig:#e6e1d6;--warm:#cbb994;--sans:"Archivo",system-ui,sans-serif}
html,body{background:#050505}
body{font-family:"Archivo",system-ui,sans-serif}
h1,h2,h3,.brand,.logo{font-family:"Cinzel",Georgia,serif;letter-spacing:.03em}
h1{font-weight:900}h2,h3{font-weight:700}
.brand img,.logo img{border-radius:50%}
a{color:inherit}
::selection{background:#e6e1d6;color:#050505}
</style>`;
for (const rel of ["web/docs/index.html", "site/fund.html", "site/studio.html"]) {
  const f = path.join(ROOT, rel); let s = fs.readFileSync(f, "utf8");
  s = s.replace(/<img src="\/img\/logo-64\.png" srcset="[^"]*"/g, '<img src="/img/inline-1.webp"');
  s = s.replace(/href="\/(favicon\.ico|favicon-32\.png|favicon-16\.png|apple-touch-icon\.png)"/g, 'href="/img/inline-1.webp"');
  s = s.replace(/(<img src="\/img\/inline-1\.webp"[^>]*>)ragnarok/g, "$1RAGNARÖK");
  s = s.replace(/<link href="https:\/\/fonts\.googleapis\.com\/css2\?[^"]*" rel="stylesheet">/g, "");
  if (!s.includes('id="rgk-theme"')) s = s.replace("</head>", FONTS + "\n" + STYLE + "\n</head>");
  s = s.replace(/<title>[^<]*<\/title>/, (t) => t.replace(/Ragnarok/g, "Ragnarök Cloud"));
  if (rel === "web/docs/index.html") {
    s = s.replace("<code>0x5649715C2B4084f3fA9528fC03143E53EACd14C7</code>", '<code id="vaultAddr">posted here once the vault is live</code>');
    if (!s.includes("vaultAddr').textContent=c.vault")) s = s.replace("</body>", `<script>fetch('/api/cloud').then(r=>r.json()).then(c=>{if(c.vault)document.getElementById('vaultAddr').textContent=c.vault}).catch(()=>{})</script>\n</body>`);
    s = s.replace(/Ragnarok docs/g, "Ragnarök Cloud docs");
  }
  fs.writeFileSync(f, s); console.log("themed", rel);
}

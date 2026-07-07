const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const libDir = path.join(root, "lib");
const pdfDistBuild = path.join(root, "node_modules", "pdfjs-dist", "build");

fs.mkdirSync(libDir, { recursive: true });

for (const file of ["pdf.min.mjs", "pdf.worker.min.mjs"]) {
  fs.copyFileSync(path.join(pdfDistBuild, file), path.join(libDir, file));
  console.log(`Copied ${file} -> lib/${file}`);
}

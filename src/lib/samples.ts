/** The files in the demo's mail. They are made here, when somebody opens one, so the demo has something real to show. */

type Draw = { w: number; h: number; ops: string };
const safe = (s: string) => s.replace(/[\\()]/g, "\\$&").replace(/[^\x20-\x7e]/g, "-");

function pdf(pages: Draw[]): Blob {
  const objects = ["<< /Type /Catalog /Pages 2 0 R >>", `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${5 + i * 2} 0 R`).join(" ")}] >>`, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>", "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>"];
  pages.forEach((p, i) => objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${p.w} ${p.h}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${6 + i * 2} 0 R >>`, `<< /Length ${p.ops.length} >>\nstream\n${p.ops}\nendstream`));
  let out = "%PDF-1.4\n";
  const at = objects.map((o, i) => { const n = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return n; });
  const start = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, "0")} 00000 n \n`).join("")}trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF`;
  return new Blob([out], { type: "application/pdf" });
}

/** A page of text: a line that starts with "# " is a heading, "- " a box to tick, and "" a gap. */
function sheet(lines: string[], foot: string): Draw {
  const ops: string[] = [];
  let y = 742;
  const put = (text: string, x: number, size: number, font: "F1" | "F2", gray = 0.1) => ops.push(`BT ${gray} g /${font} ${size} Tf ${x} ${y} Td (${safe(text)}) Tj ET`);
  for (const line of lines) {
    if (!line) { y -= 12; continue; }
    if (line.startsWith("# ")) { y -= 8; put(line.slice(2), 72, 19, "F2"); y -= 30; continue; }
    const box = line.startsWith("- ") || line.startsWith("x ");
    if (box) ops.push(`0.45 G 0.8 w 72 ${y - 1} 9 9 re S`);
    if (line.startsWith("x ")) ops.push(`0.1 G 1.4 w 74 ${y + 3.5} m 76.2 ${y + 1} l 80 ${y + 7} l S`);
    let row = "";
    for (const word of (box ? line.slice(2) : line).split(" ")) {
      if ((row + word).length > 84) { put(row.trim(), box ? 92 : 72, 11, "F1"); y -= 17; row = ""; }
      row += `${word} `;
    }
    put(row.trim(), box ? 92 : 72, 11, "F1");
    y -= 21;
  }
  y = 44;
  put(foot, 72, 9, "F1", 0.5);
  return { w: 595, h: 842, ops: ops.join("\n") };
}

/** The launch poster: a dotted moon over water. Proof A is printed darker than proof B. */
function poster(ground: number, name: string): Draw {
  const ops = [`${ground} g 0 0 595 842 re f 1 g`];
  const order = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
  for (let y = 0; y < 140; y++) for (let x = 0; x < 99; x++) {
    const dx = (x - 49) / 27, dy = (y - 88) / 27, r = Math.hypot(dx, dy);
    let light = 0;
    if (r < 1) light = Math.max(0, 0.25 + 0.8 * (dx * 0.45 + dy * 0.5 + Math.sqrt(1 - r * r) * 0.72) - 0.35 * Math.exp(-((dx + 0.3) ** 2 + (dy - 0.2) ** 2) * 14));
    else if (y < 44) light = Math.exp(-((x - 49) ** 2) / (60 + (44 - y) * 9)) * (0.55 + 0.45 * Math.sin(y * 1.9 + Math.sin(x * 0.35) * 2));
    if (light > (order[(y % 4) * 4 + (x % 4)] + 0.5) / 16) ops.push(`${x * 6 + 1} ${y * 6 + 1} 4.4 4.4 re`);
  }
  ops.push("f", "BT /F2 54 Tf 40 752 Td (Thursday.) Tj ET", "BT /F1 12 Tf 42 40 Td (Northwind Studio) Tj ET", `BT /F1 12 Tf 500 40 Td (${name}) Tj ET`);
  return { w: 595, h: 842, ops: ops.join("\n") };
}

const contract = (draft: string, notice: string, pay: string): Draw[] => {
  const parts: [string, string[]][] = [
    ["Design services agreement", ["Between Park Architects and Northwind Studio.", "", `This is the ${draft} draft. It replaces everything agreed before it.`, "", "1. The work", "2. Time", "3. Payment", "4. Ending it", "5. Who owns what", "6. Keeping things private", "7. When something goes wrong", "8. Signatures"]],
    ["1. The work", ["Northwind Studio designs the website, the printed programme and the signs for the opening.", "Park Architects supplies the drawings, photographs and texts."]],
    ["2. Time", ["Work starts on the Monday after both have signed.", "The website is ready six weeks later, everything else two weeks after that."]],
    ["3. Payment", [pay, "Invoices are paid within 14 days."]],
    ["4. Ending it", [`Either side can end this agreement in writing with ${notice} days of notice.`, "Work that was finished by then is paid for."]],
    ["5. Who owns what", ["Once it is paid for, the finished work belongs to Park Architects.", "Sketches and ideas that were not used stay with Northwind Studio, which may show the finished work in its portfolio."]],
    ["6. Keeping things private", ["Neither side shares what it learns about the other, during the work or after it."]],
    ["7. When something goes wrong", ["Both sides talk first. If that does not help within a month, a mediator they both agree on decides."]],
    ["8. Signatures", ["", "", "", "____________________________            ____________________________", "Sam Park, Park Architects                       Alex Ellis, Northwind Studio"]],
  ];
  return parts.map(([title, lines], i) => sheet([`# ${title}`, "", ...lines.flatMap((l) => [l])], `Page ${i + 1} of ${parts.length}`));
};

const MAKE: Record<string, () => Blob> = {
  "launch-checklist.pdf": () => pdf([sheet(["# Launch checklist", "Thursday, 9:00", "", "x Pricing page is final", "x Export bug is fixed and checked on both time zones", "x Onboarding copy has had its last pass", "x Status page is ready", "- Announcement email, with the word \"beta\" in the first paragraph", "- Posters are up by the door", "", "# Who does what", "Maya runs the morning and has the last word.", "Theo watches the numbers until noon.", "Alex sends the announcement at 9:00 and answers replies."], "Northwind Studio")]),
  "contract-v1.pdf": () => pdf(contract("first", "14", "Half is paid at the start, half at the end.")),
  "contract-v2.pdf": () => pdf(contract("second", "30", "A third is paid at the start, a third when the design is approved, and a third at the end.")),
  "poster-proof-a.pdf": () => pdf([poster(0.02, "Proof A")]),
  "poster-proof-b.pdf": () => pdf([poster(0.16, "Proof B")]),
  "remittance-0142.pdf": () => pdf([sheet(["# Remittance advice", "", "To: Alex Ellis", "Invoice: 0142", "Amount: 4,200.00 EUR", "Paid on: the 5th", "", "Research tool, first milestone.", "Thank you for your work."], "Fieldnote Accounts")]),
  "q3.csv": () => new Blob([["Month,New teams,Active teams,Came back after a month,Revenue", "July,212,1840,61%,\"48,200\"", "August,188,1961,63%,\"51,750\"", "September,264,2170,66%,\"57,900\""].join("\n")], { type: "text/csv" }),
};

export const sample = (name: string): Blob => MAKE[name]?.() ?? new Blob([`This stands in for ${name} in the demo.`], { type: "text/plain" });

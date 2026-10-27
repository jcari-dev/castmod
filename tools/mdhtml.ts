/**
 * Tiny Markdown-to-HTML renderer for the subset the report tools emit: headings, pipe tables,
 * bullet lists, fenced code, paragraphs, `code`, **bold** and *italic*. Everything is escaped,
 * so real chat text in a report can never inject markup. Light and dark themes, no external assets.
 */
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function inline(s: string): string {
  // Split out code spans first so their content is not styled.
  return s
    .split(/(`[^`]*`)/g)
    .map((part) =>
      part.startsWith("`") && part.endsWith("`") && part.length > 1
        ? `<code>${esc(part.slice(1, -1))}</code>`
        : esc(part)
            .replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>")
            .replace(/(^|[\s(])\*([^*\s][^*]*)\*/g, "$1<i>$2</i>")
            .replace(/&lt;br&gt;/g, "<br>"),
    )
    .join("");
}

const cells = (row: string) => row.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());

export function markdownToHtml(md: string, title: string): string {
  const out: string[] = [];
  const lines = md.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith("```")) {
      const code: string[] = [];
      while (++i < lines.length && !lines[i].startsWith("```")) code.push(lines[i]);
      out.push(`<pre>${esc(code.join("\n"))}</pre>`);
    } else if (/^#{1,4} /.test(line)) {
      const level = line.indexOf(" ");
      out.push(`<h${level}>${inline(line.slice(level + 1))}</h${level}>`);
    } else if (line.startsWith("|")) {
      const rows: string[] = [];
      while (i < lines.length && lines[i].startsWith("|")) rows.push(lines[i++]);
      i--;
      const [head, , ...body] = rows;
      const num = (c: string) => /^[-+$]?[\d,.]+(%|x)?( \[[\d., ]+\])?$/.test(c);
      out.push(
        `<div class="tbl"><table><thead><tr>${cells(head).map((c) => `<th>${inline(c)}</th>`).join("")}</tr></thead><tbody>` +
          body.map((r) => `<tr>${cells(r).map((c) => `<td${num(c) ? ' class="n"' : ""}>${inline(c)}</td>`).join("")}</tr>`).join("") +
          `</tbody></table></div>`,
      );
    } else if (line.startsWith("- ")) {
      const items: string[] = [];
      while (i < lines.length && lines[i].startsWith("- ")) items.push(lines[i++].slice(2));
      i--;
      out.push(`<ul>${items.map((t) => `<li>${inline(t)}</li>`).join("")}</ul>`);
    } else if (line.trim()) {
      out.push(`<p>${inline(line)}</p>`);
    }
  }
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<style>
:root{--bg:#fbfaf7;--fg:#1d1d1b;--mut:#62605a;--line:#e3e0d8;--code:#f1efe9}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){--bg:#161615;--fg:#ebe9e4;--mut:#a29f97;--line:#33322f;--code:#2a2a27}}
:root[data-theme="dark"]{--bg:#161615;--fg:#ebe9e4;--mut:#a29f97;--line:#33322f;--code:#2a2a27}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.55 system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:1040px;margin:0 auto;padding:28px 16px 60px}h1{font-size:1.7rem}h2{margin-top:34px;border-bottom:1px solid var(--line);padding-bottom:6px;font-size:1.25rem}
code,pre{font-family:ui-monospace,Consolas,monospace;font-size:.88em;background:var(--code);border-radius:5px}code{padding:1px 5px}pre{padding:12px;overflow-x:auto}
.tbl{overflow-x:auto}table{border-collapse:collapse;width:100%;font-size:.9rem}th,td{text-align:left;vertical-align:top;padding:6px 9px;border-bottom:1px solid var(--line)}
th{color:var(--mut);font-weight:600;font-size:.8rem}td.n{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}li{margin:3px 0;word-break:break-word}
</style></head><body><main>
${out.join("\n")}
</main></body></html>
`;
}

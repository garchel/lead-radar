import type { Bloco } from "./contractService";

/**
 * Renderizador HTML do contrato — A4, tipografia de documento.
 *
 * O texto vive em `contractService` (blocos); aqui só se desenha. Assim o contrato que
 * a Clara manda no WhatsApp e o PDF que o Paulo imprime saem do MESMO conteúdo: não
 * existe a versão "de impressão" que esqueceu uma cláusula.
 */

function esc(v: string): string {
  return String(v)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Marca negrito em **texto** e escapa o resto. */
function inline(v: string): string {
  const partes = String(v).split(/\*\*(.+?)\*\*/g);
  return partes
    .map((p, i) => (i % 2 === 1 ? `<strong>${esc(p)}</strong>` : esc(p)))
    .join("");
}

export function renderizarHtml(
  blocos: Bloco[],
  opts: { marca?: string; titulo?: string; subtitulo?: string; numero?: string; data?: string; rodape?: string } = {},
): string {
  const marca = opts.marca || "Vértice Páginas Web";
  const corpo: string[] = [];

  for (const b of blocos) {
    if (b.tipo === "titulo") {
      corpo.push(`<h2>${inline(b.texto)}</h2>`);
    } else if (b.tipo === "subtitulo") {
      corpo.push(`<h3>${inline(b.texto)}</h3>`);
    } else if (b.tipo === "paragrafo") {
      corpo.push(`<p>${inline(b.texto)}</p>`);
    } else if (b.tipo === "lista") {
      corpo.push(`<ul>${b.itens.map((i) => `<li>${inline(i)}</li>`).join("")}</ul>`);
    } else if (b.tipo === "assinatura") {
      const linhasAssinatura = b.partes
        .map(
          (p) => `<div class="assinatura__campo">
        <div class="assinatura__linha"></div>
        <div class="assinatura__nome">${inline(p.nome)}</div>
        ${p.doc ? `<div class="assinatura__doc">${inline(p.doc)}</div>` : ""}
        <div class="assinatura__papel">${inline(p.papel)}</div>
      </div>`,
        )
        .join("");
      const testemunhas = b.testemunhas?.length
        ? `<div class="assinatura__testemunhas">
        <div class="assinatura__rotulo">Testemunhas</div>
        <div class="assinatura__dupla">
          ${b.testemunhas
            .map(
              (t) => `<div class="assinatura__campo">
            <div class="assinatura__linha"></div>
            <div class="assinatura__papel">${inline(t.papel)} — nome e CPF</div>
          </div>`,
            )
            .join("")}
        </div>
      </div>`
        : "";
      corpo.push(
        `<div class="pagina-assinatura">
      <div class="assinatura">
        <div class="assinatura__titulo">Assinaturas</div>
        <div class="assinatura__local">${inline(b.local)}, ${inline(b.data)}.</div>
        <div class="assinatura__dupla">${linhasAssinatura}</div>
        ${testemunhas}
      </div>
    </div>`,
      );
    } else if (b.tipo === "tabela") {
      const linhas = b.linhas.map((l) => `<tr>${l.map((c) => `<td>${inline(c)}</td>`).join("")}</tr>`).join("");
      // Tabela de qualificação não tem cabeçalho: a primeira coluna já é o rótulo.
      const cabecalho = b.cabecalho.filter((c) => String(c || "").trim()).length
        ? `<thead><tr>${b.cabecalho.map((c) => `<th>${inline(c)}</th>`).join("")}</tr></thead>`
        : "";
      corpo.push(`<table${cabecalho ? "" : ' class="sem-cabecalho"'}${""}>${cabecalho}<tbody>${linhas}</tbody></table>`);
    }
  }

  return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<title>${esc(opts.titulo || "Contrato")}</title>
<style>
  @page { size: A4; margin: 18mm 18mm 16mm 20mm; }
  * { box-sizing: border-box; }
  body { font-family: Georgia, "Times New Roman", serif; font-size: 10.4pt; line-height: 1.62; color: #16181d; margin: 0; padding: 0; }
  header.doc { border-bottom: 2px solid #16181d; padding-bottom: 9px; margin-bottom: 16px; }
  .marca { font-family: "Segoe UI", Arial, sans-serif; font-size: 9pt; letter-spacing: .16em; text-transform: uppercase; color: #5b6270; }
  header.doc h1 { font-size: 15pt; margin: 5px 0 2px; }
  header.doc .sub { font-family: "Segoe UI", Arial, sans-serif; font-size: 9pt; color: #5b6270; }
  /* Folha de assinatura: começa em página nova e as linhas ficam no pé da página.
     Contrato de 4 páginas com assinatura no meio deixa o cliente sem espaço para assinar
     de caneta quando imprime. */
  .pagina-assinatura { page-break-before: always; min-height: 235mm; display: flex;
                       flex-direction: column; justify-content: flex-end; }
  .assinatura { page-break-inside: avoid; padding-bottom: 6mm; }
  .assinatura__titulo { font-family: "Segoe UI", Arial, sans-serif; font-size: 10pt;
                        text-transform: uppercase; letter-spacing: .12em; color: #16181d;
                        border-bottom: 1px solid #d6d9df; padding-bottom: 5px; margin-bottom: 18px; }
  .assinatura__local { font-size: 10pt; margin-bottom: 26px; }
  .assinatura__dupla { display: grid; grid-template-columns: 1fr 1fr; gap: 28px; }
  .assinatura__campo { text-align: center; }
  .assinatura__linha { border-top: 1px solid #2c313a; margin-bottom: 5px; height: 1px; }
  .assinatura__nome { font-family: "Segoe UI", Arial, sans-serif; font-size: 9.4pt; font-weight: 600; }
  .assinatura__doc { font-family: "Segoe UI", Arial, sans-serif; font-size: 8.4pt; color: #5b6270; }
  .assinatura__papel { font-family: "Segoe UI", Arial, sans-serif; font-size: 8pt; letter-spacing: .12em;
                       text-transform: uppercase; color: #5b6270; margin-top: 2px; }
  .assinatura__testemunhas { margin-top: 30px; }
  .assinatura__rotulo { font-family: "Segoe UI", Arial, sans-serif; font-size: 8pt; letter-spacing: .12em;
                        text-transform: uppercase; color: #5b6270; margin-bottom: 16px; }
  .meta { font-family: "Segoe UI", Arial, sans-serif; font-size: 8pt; color: #7a8290; letter-spacing: .04em;
          margin-top: 4px; }
  h2 + table, h2 + p + table { page-break-inside: avoid; }
  h2 { font-family: "Segoe UI", Arial, sans-serif; font-size: 10pt; text-transform: uppercase; letter-spacing: .08em;
       margin: 22px 0 9px; padding-bottom: 4px; border-bottom: 1px solid #d6d9df; page-break-after: avoid; }
  h3 { font-family: "Segoe UI", Arial, sans-serif; font-size: 9.6pt; margin: 16px 0 6px; page-break-after: avoid; }
  p { margin: 0 0 11px; text-align: justify; }
  ul { margin: 0 0 14px; padding-left: 20px; }
  li { margin-bottom: 7px; text-align: justify; }
  table { width: 100%; border-collapse: collapse; font-family: "Segoe UI", Arial, sans-serif; font-size: 9.2pt; margin: 10px 0 14px; page-break-inside: avoid; }
  th, td { border: 1px solid #cfd3da; padding: 8px 10px; text-align: left; vertical-align: top; }
  th { background: #eef0f3; font-weight: 600; }
  tbody tr td:first-child { width: 30%; color: #40454f; font-weight: 600; }
  table.sem-cabecalho thead { display: none; }
</style>
</head>
<body>
<header class="doc">
  <div class="marca">${esc(marca)}</div>
  <h1>${esc(opts.titulo || "Contrato de criação e publicação de site")}</h1>
  ${opts.numero || opts.data
      ? `<div class="meta">${[opts.numero ? `Contrato nº ${esc(opts.numero)}` : "", opts.data ? `emitido em ${esc(opts.data)}` : ""].filter(Boolean).join(" · ")}</div>`
      : ""}
  ${opts.subtitulo === "" ? "" : `<div class="sub">${esc(opts.subtitulo || "Documento gerado automaticamente · revise antes de enviar")}</div>`}
</header>
${corpo.join("\n")}
</body>
</html>`;
}

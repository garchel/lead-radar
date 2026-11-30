import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { renderizarHtml } from "./contractHtml";
import { numeroDoContrato } from "./contractService";
import { documentoDoContrato, type DadosDoContrato } from "./contractService";

/**
 * Contrato em PDF, gerado no próprio servidor.
 *
 * O Assinafy aceita PDF, DOC, DOCX e ODT — não HTML. Então o caminho é: blocos do
 * contrato → HTML → Chrome headless → PDF. É o mesmo mecanismo que gerou
 * docs/contrato-vertice.pdf, agora dentro do app para não depender de passo manual.
 */

const CAMINHOS_CHROME = [
  process.env.CHROME_PATH || "",
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
  "/c/Program Files/Google/Chrome/Application/chrome.exe",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
];

/**
 * Numera as páginas e fecha o rodapé.
 *
 * Contrato de várias folhas sem "página 2 de 4" é contrato que ninguém sabe se está
 * completo — e cliente desconfiado de documento é cliente que não assina. O Chrome CLI não
 * imprime contador de páginas, então o carimbo é feito aqui depois do PDF pronto.
 */
async function numerarPaginas(
  pdf: Buffer,
  info: { marca: string; numero: string },
): Promise<Buffer> {
  try {
    const doc = await PDFDocument.load(pdf, { ignoreEncryption: true });
    const fonte = await doc.embedFont(StandardFonts.Helvetica);
    const paginas = doc.getPages();
    const total = paginas.length;

    paginas.forEach((pagina, indice) => {
      const { width, height } = pagina.getSize();

      // Cabeçalho corrido a partir da página 2: sem ele, a folha solta não diz de que
      // contrato é nem de quem. Primeira página já tem o cabeçalho completo no corpo.
      if (indice > 0) {
        const topo = `${info.marca} · Contrato ${info.numero}`;
        pagina.drawText(topo, {
          x: 42,
          y: height - 26,
          size: 7.5,
          font: fonte,
          color: rgb(0.42, 0.45, 0.5),
        });
        pagina.drawLine({
          start: { x: 42, y: height - 32 },
          end: { x: width - 42, y: height - 32 },
          thickness: 0.6,
          color: rgb(0.86, 0.88, 0.9),
        });
      }
      const texto = `${info.marca} · Contrato ${info.numero} · Página ${indice + 1} de ${total}`;
      const largura = fonte.widthOfTextAtSize(texto, 7.5);
      pagina.drawText(texto, {
        x: Math.max(24, (width - largura) / 2),
        y: 18,
        size: 7.5,
        font: fonte,
        color: rgb(0.36, 0.39, 0.44),
      });
    });

    return Buffer.from(await doc.save());
  } catch {
    // Carimbo é acabamento: se falhar, o contrato ainda sai (melhor sem número que sem contrato).
    return pdf;
  }
}

export function acharChrome(): string | null {
  for (const caminho of CAMINHOS_CHROME) {
    if (caminho && existsSync(caminho)) return caminho;
  }
  return null;
}

export interface OpcoesPdf {
  marca?: string;
  titulo?: string;
  /**
   * Linha abaixo do título. `""` remove a frase de rascunho ("revise antes de enviar"):
   * ela é aviso para o painel do Paulo, não texto para o cliente ler no contrato.
   */
  subtitulo?: string;
  /** Número do contrato; sem ele, é calculado a partir do lead, pacote e data. */
  numero?: string;
  /** Rodapé de cada página. Padrão: marca + número do contrato. */
  rodape?: string;
  /** Injetado nos testes para não abrir navegador. */
  executar?: typeof execFileSync;
  chromePath?: string;
}

export async function gerarPdfDoContrato(dados: DadosDoContrato, opts: OpcoesPdf = {}): Promise<Buffer> {
  const numero = opts.numero || numeroDoContrato({ leadId: dados.leadId, pacote: dados.pacote, data: dados.data });
  const dataBR = dados.data.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
  // O cabeçalho já traz marca, título e número: repetir o título no corpo é o que faz o
  // documento parecer colagem. Sai o primeiro par título/subtítulo quando é o mesmo título.
  const blocos = documentoDoContrato(dados);
  while (blocos.length && (blocos[0].tipo === "titulo" || blocos[0].tipo === "subtitulo")) {
    if (blocos[0].tipo === "titulo" && !/contrato/i.test(blocos[0].texto)) break;
    blocos.shift();
  }

  const html = renderizarHtml(blocos, {
    marca: opts.marca,
    titulo: opts.titulo,
    subtitulo: opts.subtitulo,
    numero,
    data: dataBR,
    rodape: opts.rodape,
  });
  const chrome = opts.chromePath || acharChrome();
  if (!chrome) {
    throw new Error("Chrome não encontrado para gerar o PDF do contrato (defina CHROME_PATH).");
  }

  const pasta = mkdtempSync(join(tmpdir(), "contrato-"));
  const origem = join(pasta, "contrato.html");
  const destino = join(pasta, "contrato.pdf");
  try {
    writeFileSync(origem, html, "utf-8");
    const executar = opts.executar || execFileSync;
    executar(
      chrome,
      [
        "--headless",
        "--disable-gpu",
        "--no-sandbox",
        "--no-pdf-header-footer",
        `--print-to-pdf=${destino}`,
        `file:///${origem.replace(/\\/g, "/")}`,
      ],
      { stdio: "ignore", timeout: 90_000 },
    );
    if (!existsSync(destino)) throw new Error("Chrome não gerou o PDF do contrato.");
    return await numerarPaginas(readFileSync(destino), {
      marca: opts.marca || "Vértice Páginas Web",
      numero,
    });
  } finally {
    try {
      rmSync(pasta, { recursive: true, force: true });
    } catch {
      /* pasta temporária: se não sair agora, sai na limpeza do sistema */
    }
  }
}

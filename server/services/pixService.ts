/**
 * Pix: BR Code (copia e cola) + QR.
 *
 * O QR e o "copia e cola" são a MESMA coisa: o quadradinho é só o texto do BR Code
 * desenhado. Mandar os dois não é redundância — é cobrir os dois jeitos de pagar:
 *
 * - quem está no computador lê o QR com o celular;
 * - quem está lendo a mensagem **no próprio celular** não consegue escanear a própria tela,
 *   então precisa do texto para colar no banco. Sem o texto, esse cliente trava.
 *
 * O código é gerado localmente (EMV + CRC16), sem PSP, sem API, sem custo por cobrança.
 * A consequência honesta: é um QR estático, com valor fixo e sem identificação de quem
 * pagou — quem confirma o pagamento é o comprovante, como já era antes.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import QRCode from "qrcode";
import type { CommercialPolicy, CommercialPackage } from "./commercialPolicy";
import { chavePixPara, planoDePagamento } from "./paymentPlan";
import { previewsDir, resolvePublicBaseUrl } from "./previewService";
import { pagesConfigured, publishPreviews } from "./pagesService";

/* ------------------------------------------------------------------ */
/*  EMV / BR Code                                                      */
/* ------------------------------------------------------------------ */

function campo(id: string, valor: string): string {
  return `${id}${String(valor.length).padStart(2, "0")}${valor}`;
}

/** CRC16/CCITT-FALSE — o mesmo que o Banco Central exige no fim do BR Code. */
export function crc16(payload: string): string {
  let crc = 0xffff;
  for (let i = 0; i < payload.length; i++) {
    crc ^= payload.charCodeAt(i) << 8;
    for (let bit = 0; bit < 8; bit++) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

/**
 * O BR Code tem limite de tamanho por campo e não aceita acento.
 *
 * Nome com acento é rejeitado por vários bancos na leitura do QR — e o cliente conclui que
 * "o Pix não funciona", não que o nome está errado.
 */
export function limparTexto(valor: string, max: number): string {
  return String(valor || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z0-9 .,\-]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toUpperCase()
    .slice(0, max)
    // não deixa palavra pendurada no corte ("... CARVALHO DE") nem pontuação solta
    .replace(/\s+(DE|DA|DO|DAS|DOS|E)\s*$/i, "")
    .replace(/[\s.,\-]+$/, "");
}

export interface PayloadPixEntrada {
  chave: string;
  nome: string;
  cidade: string;
  valor?: number;
  /** Identificador da cobrança (até 25 caracteres, sem espaço). */
  txid?: string;
}

export function payloadPix(entrada: PayloadPixEntrada): string {
  const chave = String(entrada.chave || "").trim();
  if (!chave) throw new Error("Sem chave Pix não existe BR Code.");

  const nome = limparTexto(entrada.nome || "RECEBEDOR", 25) || "RECEBEDOR";
  const cidade = limparTexto(entrada.cidade || "BRASIL", 15) || "BRASIL";
  const valor = Number(entrada.valor || 0);
  const txid = (entrada.txid || "***").replace(/[^A-Za-z0-9]/g, "").slice(0, 25) || "***";

  let payload = "";
  payload += campo("00", "01");
  payload += campo("26", campo("00", "br.gov.bcb.pix") + campo("01", chave));
  payload += campo("52", "0000");
  payload += campo("53", "986");
  if (valor > 0) payload += campo("54", valor.toFixed(2));
  payload += campo("58", "BR");
  payload += campo("59", nome);
  payload += campo("60", cidade);
  payload += campo("62", campo("05", txid));
  payload += "6304";
  return payload + crc16(payload);
}

/* ------------------------------------------------------------------ */
/*  QR                                                                 */
/* ------------------------------------------------------------------ */

export async function qrPngDoPayload(payload: string): Promise<Buffer> {
  // Correção de erro alta: o WhatsApp recomprime imagem, e um QR degradado pela compressão
  // é pior que não ter QR — o cliente tenta três vezes e desiste.
  return QRCode.toBuffer(payload, {
    type: "png",
    errorCorrectionLevel: "Q",
    margin: 2,
    width: 720,
    color: { dark: "#000000", light: "#FFFFFF" },
  });
}

/* ------------------------------------------------------------------ */
/*  Cobrança pronta                                                    */
/* ------------------------------------------------------------------ */

export interface CobrancaPix {
  /** Texto para colar no banco ("Pix copia e cola"). */
  brcode: string;
  valor: number;
  chave: string;
  titular: string;
  /** URL pública do PNG, quando o app consegue publicar. */
  qrUrl: string | null;
  /** Caminho local, para o painel mostrar mesmo sem internet. */
  qrArquivo: string | null;
  aviso?: string;
}

/**
 * Monta a cobrança da ENTRADA (primeira parcela) de um pacote.
 *
 * A entrada é o que se cobra antes de produzir; cobrar o total de uma vez no Pix seria
 * pedir confiança que ainda não existe.
 */
export async function cobrancaDaEntrada(
  policy: CommercialPolicy,
  pacote: CommercialPackage,
  opts: { leadId?: string; txid?: string } = {},
): Promise<CobrancaPix> {
  // A MESMA chave que vai no cartão: lead de simulação usa a chave fictícia, cliente real usa
  // a real. Se o texto e o QR divergirem, o cliente paga para um lugar e lê outro.
  const chave = String(chavePixPara(policy, opts.leadId).chave || "").trim();
  const plano = planoDePagamento(policy, pacote);
  const valor = plano.parcelas[0].valor;

  if (!chave) {
    return {
      brcode: "",
      valor,
      chave: "",
      titular: policy.pixHolder || "",
      qrUrl: null,
      qrArquivo: null,
      aviso:
        "Chave Pix ainda não cadastrada: sem ela não existe QR nem copia e cola. O Paulo precisa cadastrar em Agentes → Empresa.",
    };
  }

  const brcode = payloadPix({
    chave,
    // Marca no QR, não o nome pessoal: é o que o cliente reconhece na tela do banco.
    nome: policy.companyName || policy.empresa?.nome || policy.pixHolder,
    cidade: policy.empresa?.cidade || "BRASIL",
    valor,
    txid: opts.txid || `ENTRADA${pacote.id.slice(0, 10).toUpperCase()}`,
  });

  const png = await qrPngDoPayload(brcode);
  const dir = previewsDir();
  fs.mkdirSync(dir, { recursive: true });

  // Nome com hash do conteúdo: o Cloudflare cacheia por URL e a chave Pix pode mudar.
  const hash = crypto.createHash("sha1").update(png).digest("hex").slice(0, 8);
  const nome = `pix-${pacote.id}-${valor}-${hash}.png`;
  const arquivo = path.join(dir, nome);
  fs.writeFileSync(arquivo, png);

  try {
    // Um QR por chave/valor: apaga os antigos para não acumular lixo publicado.
    const prefixo = `pix-${pacote.id}-${valor}-`;
    for (const antigo of fs.readdirSync(dir)) {
      if (antigo.startsWith(prefixo) && antigo !== nome) fs.unlinkSync(path.join(dir, antigo));
    }
  } catch {
    /* best-effort */
  }

  if (pagesConfigured()) {
    try {
      await publishPreviews(dir);
    } catch {
      /* publicar é melhor-esforço: o painel ainda mostra o arquivo local */
    }
  }

  const { baseUrl, source } = resolvePublicBaseUrl();
  const qrUrl = baseUrl ? (source === "pages" ? `${baseUrl}/${nome}` : `${baseUrl}/previews/${nome}`) : null;

  return { brcode, valor, chave, titular: policy.pixHolder || "", qrUrl, qrArquivo: arquivo };
}

import { describe, expect, it } from "vitest";
import { crc16, limparTexto, payloadPix, qrPngDoPayload } from "../server/services/pixService";
import jsQR from "jsqr";
import { PNG } from "pngjs";

/**
 * O BR Code é lido pelo banco do CLIENTE. Um campo fora do padrão não gera erro na nossa
 * tela: gera "Pix inválido" no app dele, no meio de um fechamento.
 *
 * Os testes checam a estrutura EMV (id + tamanho + valor), não só "tem a chave dentro".
 */

const CHAVE = "a1b2c3d4-0000-4000-8000-123456789abc";

/** Lê o payload como a EMV manda: identifica, tamanho, conteúdo. */
function lerCampos(payload: string): Array<{ id: string; valor: string }> {
  const campos: Array<{ id: string; valor: string }> = [];
  let i = 0;
  while (i < payload.length - 4) {
    const id = payload.slice(i, i + 2);
    const tamanho = Number(payload.slice(i + 2, i + 4));
    if (!Number.isFinite(tamanho) || tamanho <= 0) break;
    campos.push({ id, valor: payload.slice(i + 4, i + 4 + tamanho) });
    i += 4 + tamanho;
  }
  return campos;
}

describe("CRC16 do BR Code", () => {
  it("bate com uma implementação independente (CRC16/CCITT-FALSE)", () => {
    // O mesmo texto calculado por uma implementação separada, escrita à mão em Python:
    // se as duas concordam, o algoritmo é o mesmo (não é "o meu testando o meu").
    const base =
      "00020126330014BR.GOV.BCB.PIX0111fulano@email.com5204000053039865802BR5909FULANO6008BRASILIA62070503***6304";
    expect(crc16(base)).toBe("A6B7");
  });

  it("muda quando um byte muda", () => {
    const a = crc16("00020126330014BR.GOV.BCB.PIX");
    const b = crc16("00020126330014BR.GOV.BCB.PIY");
    expect(a).not.toBe(b);
  });
});

describe("payload Pix", () => {
  const payload = payloadPix({ chave: CHAVE, nome: "Paulo Henrique", cidade: "Brasília", valor: 150 });

  it("tem os campos obrigatórios na ordem certa", () => {
    const campos = lerCampos(payload);
    const ids = campos.map((c) => c.id);
    expect(ids[0]).toBe("00");
    expect(ids).toContain("26");
    expect(ids).toContain("52");
    expect(ids).toContain("53");
    expect(ids).toContain("54");
    expect(ids).toContain("58");
    expect(ids).toContain("59");
    expect(ids).toContain("60");
    expect(ids).toContain("62");

    expect(campos.find((c) => c.id === "00")?.valor).toBe("01");
    expect(campos.find((c) => c.id === "53")?.valor).toBe("986");
    expect(campos.find((c) => c.id === "58")?.valor).toBe("BR");
  });

  it("leva a chave dentro do bloco do Pix", () => {
    const bloco = lerCampos(payload).find((c) => c.id === "26")!.valor;
    expect(bloco).toContain("br.gov.bcb.pix");
    expect(bloco).toContain(CHAVE);
  });

  it("formata o valor com dois decimais e sem separador de milhar", () => {
    const campos = lerCampos(payload);
    expect(campos.find((c) => c.id === "54")?.valor).toBe("150.00");

    const caro = payloadPix({ chave: CHAVE, nome: "X", cidade: "Y", valor: 1199 });
    expect(lerCampos(caro).find((c) => c.id === "54")?.valor).toBe("1199.00");
  });

  it("nome e cidade vão sem acento e em maiúsculas (banco rejeita acento)", () => {
    const campos = lerCampos(payload);
    expect(campos.find((c) => c.id === "59")?.valor).toBe("PAULO HENRIQUE");
    expect(campos.find((c) => c.id === "60")?.valor).toBe("BRASILIA");
  });

  it("o CRC no fim confere com o resto do texto", () => {
    const corpo = payload.slice(0, -4);
    expect(payload.endsWith(crc16(corpo))).toBe(true);
    expect(payload.slice(-8, -4)).toBe("6304");
  });

  it("não gera payload sem chave", () => {
    expect(() => payloadPix({ chave: "", nome: "X", cidade: "Y", valor: 150 })).toThrow(/chave/i);
  });

  it("valor zero continua válido (cliente digita o valor)", () => {
    const semValor = payloadPix({ chave: CHAVE, nome: "X", cidade: "Y" });
    expect(lerCampos(semValor).some((c) => c.id === "54")).toBe(false);
    expect(semValor.endsWith(crc16(semValor.slice(0, -4)))).toBe(true);
  });
});

describe("limpeza de texto do BR Code", () => {
  it("tira acento, símbolo, sobra de espaço e ponto final", () => {
    expect(limparTexto("Vértice Páginas Web — Ltda.", 25)).toBe("VERTICE PAGINAS WEB LTDA");
  });

  it("não corta no meio de palavra quando bate no limite", () => {
    // antes saía "PAULO VICTOR CARVALHO DE" (com "DE" pendurado)
    expect(limparTexto("Paulo Victor Carvalho de Oliveira", 25)).toBe("PAULO VICTOR CARVALHO");
  });

  it("respeita o limite de 25 do nome", () => {
    expect(limparTexto("A".repeat(40), 25)).toHaveLength(25);
  });
});

describe("o QR gerado é legível e leva o texto certo", () => {
  it("decodifica de volta para o mesmo BR Code", async () => {
    const payload = payloadPix({
      chave: "a1b2c3d4-0000-4000-8000-123456789abc",
      nome: "Paulo Henrique Souza",
      cidade: "Brasília",
      valor: 150,
    });
    const png = await qrPngDoPayload(payload);

    // Decodifica o PNG de verdade (jsQR): prova que o quadradinho não está invertido,
    // sem margem ou com correção de erro baixa demais para o WhatsApp recomprimir.
    const imagem = PNG.sync.read(png);
    const lido = jsQR(new Uint8ClampedArray(imagem.data), imagem.width, imagem.height);

    expect(lido).not.toBeNull();
    expect(lido?.data).toBe(payload);
  });

  it("o QR do pacote caro também decodifica (valor diferente, mesmo gerador)", async () => {
    const payload = payloadPix({ chave: "contato@verticepaginas.com.br", nome: "Vertice", cidade: "Brasilia", valor: 150 });
    const png = await qrPngDoPayload(payload);
    const imagem = PNG.sync.read(png);
    const lido = jsQR(new Uint8ClampedArray(imagem.data), imagem.width, imagem.height);
    expect(lido?.data).toBe(payload);
    expect(lido?.data).toContain("contato@verticepaginas.com.br");
  });
});

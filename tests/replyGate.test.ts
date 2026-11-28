import { describe, expect, it } from "vitest";
import {
  checkAgentText,
  ehAfirmacaoCurta,
  perguntaPreco,
} from "../server/services/salesAgentService";
import { cartaoDePacotes } from "../server/services/offerCard";
import { DEFAULT_POLICY } from "../server/services/commercialPolicy";

/**
 * Dois erros reais que chegaram no WhatsApp do dono em 27 e 28/11:
 *
 * 1. "E quanto vocês cobram?" → a resposta citou só "a partir de R$ 899". O cliente ficou
 *    sem o Profissional e sem comparação.
 * 2. O cliente respondeu "Sim" → a resposta foi "Não entendi o 'sim', prefiro perguntar
 *    do que adivinhar." Concordância curta tem referência: a última pergunta.
 */

const CARTÃO = cartaoDePacotes(DEFAULT_POLICY as any, {});
const PRECOS = [899, 1199];

describe("pergunta de preço", () => {
  it("reconhece as formas reais", () => {
    for (const t of [
      "E quanto voces cobram?",
      "quanto custa?",
      "qual o valor?",
      "quanto fica a página?",
      "me passa o orçamento",
      "quais os pacotes?",
      "e o preço?",
      "quanto sai?",
    ]) {
      expect(perguntaPreco(t), t).toBe(true);
    }
  });

  it("não confunde elogio com pergunta de preço", () => {
    for (const t of ["Legal Clara", "Achei ótimo, obrigado", "pode mandar a página", "Sim", "Legal, e a entrega?"]) {
      expect(perguntaPreco(t), t).toBe(false);
    }
  });
});

describe("concordância curta", () => {
  it("reconhece sim, pode, beleza e afins", () => {
    for (const t of ["Sim", "sim!", "Pode", "pode ser", "beleza", "ok", "blz", "Claro", "isso", "👍", "claro 👍", "manda", "bora", "combinado"]) {
      expect(ehAfirmacaoCurta(t), t).toBe(true);
    }
  });

  it("não trata frase com conteúdo como concordância", () => {
    for (const t of ["Achei uma merda", "E quanto voces cobram?", "Pode me mandar o link", "Sim, mas quero o mais barato", ""]) {
      expect(ehAfirmacaoCurta(t), t).toBe(false);
    }
  });
});

describe("portão da resposta", () => {
  it("recusa 'não entendi' quando o cliente disse sim", () => {
    const r = checkAgentText(
      'Não entendi o "sim", prefiro perguntar do que adivinhar. O que pesou mais pra você: o visual, os textos ou a estrutura?',
      { kind: "reply", allowedPriceList: PRECOS, inbound: "Sim" },
    );
    expect(r.ok).toBe(false);
    expect(r.issues.join(" ")).toMatch(/concordância/i);
  });

  it("aceita a resposta que segue a concordância", () => {
    const r = checkAgentText(
      "Perfeito, então já vou montar a prévia. Te mando o link em uns 20 minutos, pode ser?",
      { kind: "reply", allowedPriceList: PRECOS, inbound: "Sim" },
    );
    expect(r.ok).toBe(true);
  });

  it("recusa resposta de preço que cita um pacote só", () => {
    const r = checkAgentText(
      "A página que você viu fica a partir de R$ 899, com até 5 seções, contato no WhatsApp e publicação incluída.",
      { kind: "reply", allowedPriceList: PRECOS, inbound: "E quanto voces cobram?" },
    );
    expect(r.ok).toBe(false);
    expect(r.issues.join(" ")).toMatch(/1\.199/);
  });

  it("aceita o cartão completo (os dois pacotes, no formato combinado)", () => {
    const r = checkAgentText(CARTÃO, {
      kind: "reply",
      allowedPriceList: PRECOS,
      inbound: "E quanto voces cobram?",
    });
    expect(r.issues).toEqual([]);
    expect(r.ok).toBe(true);
  });

  it("o cartão não é barrado pelo limite de mensagem curta", () => {
    expect(CARTÃO.length).toBeGreaterThan(360);
    const curta = checkAgentText("ok", { kind: "reply", allowedPriceList: PRECOS, inbound: "quanto custa?" });
    expect(curta.ok).toBe(false); // "ok" não responde preço
  });

  it("elogio não abre preço — e preço citado nunca vem sozinho", () => {
    // O que aconteceu de verdade: "Legal Clara" recebeu "a página fica a partir de R$ 899".
    const r = checkAgentText(
      "Boa, que bom que gostou 😊 A página fica a partir de R$ 899, com até 5 seções e publicação incluída.",
      { kind: "reply", allowedPriceList: PRECOS, inbound: "Legal Clara" },
    );
    expect(r.ok).toBe(false);
    expect(r.issues.join(" ")).toMatch(/só um pacote/);
  });

  it("citar os dois valores num texto qualquer também passa", () => {
    const r = checkAgentText(
      "O Essencial sai R$ 899 e o Profissional R$ 1.199, com publicação incluída. Quer ver o que muda entre eles?",
      { kind: "reply", allowedPriceList: PRECOS, inbound: "Legal Clara" },
    );
    expect(r.issues).toEqual([]);
  });

  it("resposta normal continua com o limite curto", () => {
    const longa = "a".repeat(500);
    const r = checkAgentText(longa, { kind: "reply", allowedPriceList: PRECOS, inbound: "Legal Clara" });
    expect(r.ok).toBe(false);
    expect(r.issues.join(" ")).toMatch(/longo/);
  });
});

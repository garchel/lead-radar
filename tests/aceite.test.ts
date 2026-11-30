import { beforeEach, describe, expect, it } from "vitest";
import { ESSENCIAL, PROFISSIONAL, DEFAULT_POLICY } from "../server/services/commercialPolicy";
import {
  aceitesDoLead,
  comprovanteDeAceite,
  deveOferecerAssinaturaExterna,
  garantirTabelaDeAceites,
  tentativasDoAceite,
  conferirFrase,
  fraseDeAceite,
  normalizarFala,
  registrarAceite,
} from "../server/services/aceiteService";
import { getDb } from "../server/store/schema";
import { upsertLead } from "../server/store/db";
import { contratoEntregue, garantirTabelaDeEntregas, registrarEnvioDoContrato } from "../server/services/contractDeliveryService";

/**
 * Aceite por WhatsApp = assinatura eletrônica simples (Lei 14.063/2020). O que dá valor
 * é o conjunto: telefone, data/hora, texto exato e contrato enviado. Um "ok" solto não
 * prova com o que a pessoa concordou — por isso a frase é fixa e conferida.
 */

const POLICY = DEFAULT_POLICY;
const LEAD = "pv-landing-1";
const LEAD2 = "pv-landing-556186210471";

/**
 * O aceite exige contrato entregue. Nos testes o contrato é "entregue" pelo caminho real
 * (registrarEnvioDoContrato), não por um atalho — senão o teste passaria por um caminho que
 * o cliente nunca percorre.
 */
function prepararLeadComContrato(leadId: string, pacote = PROFISSIONAL) {
  garantirTabelaDeEntregas();
  upsertLead(
    {
      id: leadId,
      name: `Lead ${leadId}`,
      phone: "+55 61 90000-0000",
      category: "barbearia",
      city: "Brasilia",
      state: "DF",
      pipelineStatus: "negotiating",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    } as any,
    { skipDedup: true } as any,
  );
  registrarEnvioDoContrato({ leadId, pacote: pacote.name, hash: "h".repeat(64) });
}

describe("frase de aceite", () => {
  it("nomeia empresa, pacote e valor", () => {
    const f = fraseDeAceite(POLICY, PROFISSIONAL);
    expect(f.frase).toContain("ACEITO O CONTRATO");
    expect(f.frase).toContain("PROFISSIONAL");
    expect(f.frase).toContain("1.199,00");
    expect(f.valor).toBe(1199);
  });

  it("muda com o pacote", () => {
    expect(fraseDeAceite(POLICY, ESSENCIAL).frase).toContain("ESSENCIAL");
  });
});

describe("conferência da frase", () => {
  const frase = fraseDeAceite(POLICY, PROFISSIONAL).frase;

  it("aceita a frase exata", () => {
    expect(conferirFrase(frase, POLICY, PROFISSIONAL).confere).toBe(true);
  });

  it("aceita com acento trocado, caixa e pontuação diferente", () => {
    const variante = "aceito o contrato da vertice paginas web pacote profissional 1.199,00";
    expect(conferirFrase(variante, POLICY, PROFISSIONAL).confere).toBe(true);
  });

  it("aceita áudio transcrito com valor por extenso", () => {
    const dito = "aceito o contrato da Vértice pacote profissional, mil cento e noventa e nove reais";
    expect(conferirFrase(dito, POLICY, PROFISSIONAL).confere).toBe(true);
  });

  it("recusa 'ok', 'beleza' e emoji", () => {
    for (const v of ["ok", "beleza", "👍", "pode ser", "fechado"]) {
      const r = conferirFrase(v, POLICY, PROFISSIONAL);
      expect(r.confere).toBe(false);
      expect(r.faltando.length).toBeGreaterThan(0);
    }
  });

  it("recusa aceite sem o pacote ou sem o valor", () => {
    const semValor = "aceito o contrato da Vértice pacote profissional";
    expect(conferirFrase(semValor, POLICY, PROFISSIONAL).faltando.join(" ")).toMatch(/valor/);

    const semPacote = "aceito o contrato da Vértice 1.199";
    expect(conferirFrase(semPacote, POLICY, PROFISSIONAL).faltando.join(" ")).toMatch(/pacote/);
  });

  it("recusa o pacote errado (aceitou o barato, contratou o caro)", () => {
    const fraseErrada = fraseDeAceite(POLICY, ESSENCIAL).frase;
    expect(conferirFrase(fraseErrada, POLICY, PROFISSIONAL).confere).toBe(false);
  });
});

describe("registro do aceite", () => {
  beforeEach(() => {
    garantirTabelaDeAceites();
    garantirTabelaDeEntregas();
    getDb().prepare("DELETE FROM contract_acceptances WHERE lead_id = ?").run(LEAD);
    getDb().prepare("DELETE FROM contract_deliveries WHERE lead_id = ?").run(LEAD);
    prepararLeadComContrato(LEAD, PROFISSIONAL);
  });

  it("grava telefone, data, canal e o texto respondido", () => {
    const r = registrarAceite({
      leadId: LEAD,
      policy: POLICY,
      pacote: PROFISSIONAL,
      mensagem: fraseDeAceite(POLICY, PROFISSIONAL).frase,
      telefone: "+55 61 99999-0000",
      canal: "texto",
      hashContrato: "abc123",
    });
    expect(r.registrado).toBe(true);
    const [salvo] = aceitesDoLead(LEAD);
    expect(salvo.telefone).toBe("+55 61 99999-0000");
    expect(salvo.canal).toBe("texto");
    expect(salvo.hashContrato).toBe("abc123");
    expect(salvo.aceitoEm).toMatch(/\d{4}-\d{2}-\d{2}T/);
  });

  it("não grava quando a frase não confere", () => {
    const r = registrarAceite({ leadId: LEAD, policy: POLICY, pacote: ESSENCIAL, mensagem: "ok" });
    expect(r.registrado).toBe(false);
    expect(aceitesDoLead(LEAD)).toHaveLength(0);
  });

  it("marca o áudio como áudio", () => {
    const r = registrarAceite({
      leadId: LEAD,
      policy: POLICY,
      pacote: ESSENCIAL,
      mensagem: "aceito o contrato da Vértice pacote essencial oitocentos e noventa e nove",
      canal: "audio",
    });
    expect(r.registrado).toBe(true);
    expect(aceitesDoLead(LEAD)[0].canal).toBe("audio");
  });

  it("o comprovante traz telefone, hora, frase e resposta", () => {
    const r = registrarAceite({
      leadId: LEAD,
      policy: POLICY,
      pacote: ESSENCIAL,
      mensagem: fraseDeAceite(POLICY, ESSENCIAL).frase,
      telefone: "+55 61 98888-7777",
    });
    const c = r.comprovante || comprovanteDeAceite(r.registro!, POLICY);
    expect(c).toContain("COMPROVANTE DE ACEITE");
    expect(c).toContain("+55 61 98888-7777");
    expect(c).toContain("14.063/2020");
    expect(c).toContain("2.200-2/2001");
  });
});

describe("contrato entregue é pré-requisito do aceite", () => {
  const LEAD3 = "lead-sem-contrato";

  beforeEach(() => {
    garantirTabelaDeAceites();
    garantirTabelaDeEntregas();
    upsertLead(
      {
        id: LEAD3,
        name: "Lead sem contrato",
        phone: "+55 61 90000-0003",
        category: "clinica",
        city: "Brasilia",
        state: "DF",
        pipelineStatus: "negotiating",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      } as any,
      { skipDedup: true } as any,
    );
    getDb().prepare("DELETE FROM contract_acceptances WHERE lead_id = ?").run(LEAD3);
    getDb().prepare("DELETE FROM contract_deliveries WHERE lead_id = ?").run(LEAD3);
  });

  it("recusa o aceite quando o contrato nunca foi enviado", () => {
    const r = registrarAceite({
      leadId: LEAD3,
      policy: POLICY,
      pacote: PROFISSIONAL,
      mensagem: fraseDeAceite(POLICY, PROFISSIONAL).frase,
    });
    expect(r.registrado).toBe(false);
    expect(r.motivo).toBe("contrato_nao_enviado");
    expect(r.erro).toMatch(/contrato/i);
    expect(r.comoResolver).toMatch(/contrato\/enviado/);
    expect(aceitesDoLead(LEAD3)).toHaveLength(0);
  });

  it("depois de registrar o envio, o aceite passa e guarda o hash do contrato entregue", () => {
    registrarEnvioDoContrato({ leadId: LEAD3, pacote: PROFISSIONAL.name, hash: "h".repeat(64) });
    const r = registrarAceite({
      leadId: LEAD3,
      policy: POLICY,
      pacote: PROFISSIONAL,
      mensagem: fraseDeAceite(POLICY, PROFISSIONAL).frase,
    });
    expect(r.registrado).toBe(true);
    expect(r.registro?.hashContrato).toBe("h".repeat(64));
    expect(contratoEntregue(LEAD3)?.hash).toBe("h".repeat(64));
  });

  it("não confunde contrato de outro pacote", () => {
    registrarEnvioDoContrato({ leadId: LEAD3, pacote: ESSENCIAL.name, hash: "e".repeat(64) });
    const r = registrarAceite({
      leadId: LEAD3,
      policy: POLICY,
      pacote: PROFISSIONAL,
      mensagem: fraseDeAceite(POLICY, PROFISSIONAL).frase,
    });
    // há entrega para o lead (Essencial), então o aceite do Profissional usa o último enviado
    expect(r.registrado).toBe(true);
    expect(contratoEntregue(LEAD3, PROFISSIONAL.name)).toBeNull();
  });
});

describe("é difícil? oferece assinatura externa", () => {
  const LEAD2 = "lead-tentativas";
  const frase = fraseDeAceite(POLICY, ESSENCIAL).frase;
  const errar = () => registrarAceite({ leadId: LEAD2, policy: POLICY, pacote: ESSENCIAL, mensagem: "ok" });

  beforeEach(() => {
    garantirTabelaDeEntregas();
    getDb().prepare("DELETE FROM contract_acceptances WHERE lead_id = ?").run(LEAD2);
    getDb().prepare("DELETE FROM contract_deliveries WHERE lead_id = ?").run(LEAD2);
    prepararLeadComContrato(LEAD2, ESSENCIAL);
    // aceite válido só para zerar o contador do lead de teste
    registrarAceite({ leadId: LEAD2, policy: POLICY, pacote: ESSENCIAL, mensagem: frase });
  });

  it("primeiro erro: só repete a frase, sem oferecer nada", () => {
    const r = errar();
    expect(r.registrado).toBe(false);
    expect(r.erros).toBe(1);
    expect(r.oferecerAssinaturaExterna).toBe(false);
  });

  it("segundo erro: passa a oferecer assinatura fora do WhatsApp", () => {
    errar();
    const r = errar();
    expect(r.erros).toBe(2);
    expect(r.oferecerAssinaturaExterna).toBe(true);
    expect(deveOferecerAssinaturaExterna(LEAD2)).toBe(true);
  });

  it("acertar zera a contagem", () => {
    errar();
    errar();
    const ok = registrarAceite({ leadId: LEAD2, policy: POLICY, pacote: ESSENCIAL, mensagem: frase });
    expect(ok.registrado).toBe(true);
    expect(tentativasDoAceite(LEAD2).erros).toBe(0);
  });
});

describe("normalização", () => {
  it("remove acento, caixa, pontuação e espaço duplo", () => {
    expect(normalizarFala("  ACEITO  —  o Contrato,  da Vértice!  ")).toBe("aceito o contrato da vertice");
  });
});

describe("prompt: contrato antes do aceite e uma opção por vez", () => {
  const prompt = require("node:fs").readFileSync("server/prompts/clara.md", "utf8") as string;

  it("manda o contrato e registra o envio antes de pedir o aceite", () => {
    expect(prompt).toMatch(/mande o contrato ANTES de pedir o aceite/i);
    expect(prompt).toContain("/api/agent/contrato/enviar");
    expect(prompt).toMatch(/contrato_nao_enviado/);
    // contrato é documento, não parede de texto no chat
    expect(prompt).toMatch(/Nunca cole o contrato em texto/i);
    expect(prompt).toMatch(/em PDF/i);
  });

  it("proíbe as três opções na mesma mensagem", () => {
    expect(prompt).toMatch(/Nunca apresente três opções de uma vez/i);
    expect(prompt).toMatch(/Nunca mencione as três numa mesma mensagem/i);
  });

  it("mantém o offer de assinatura externa no segundo erro", () => {
    expect(prompt).toContain("assinador.iti.br");
    expect(prompt).toMatch(/2º erro/);
  });
});

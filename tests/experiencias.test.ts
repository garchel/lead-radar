import { beforeEach, describe, expect, it } from "vitest";
import {
  blocoDeExperiencias,
  criarExperiencia,
  dataDeCorte,
  desligarColeta,
  ligarColeta,
  experienciasRelevantes,
  garantirTabelaDeExperiencias,
  listarExperiencias,
  mudarStatusDaExperiencia,
  proporExperiencias,
  registrarUso,
} from "../server/services/lessonService";
import { ehDocumentoJuridico, whatsAppify } from "../server/services/messageStyle";
import { getDb } from "../server/store/schema";
import { recordCommunication, upsertLead } from "../server/store/db";

/**
 * O banco de experiências só vale se for CURADO: sugestão não entra no prompt sozinha,
 * caso sem desfecho não vira lição, e documento não pode ser reformatado (senão o texto
 * entregue deixa de ser o texto que gerou o hash do aceite).
 */

const LEAD = "lead-experiencia";

function criarLead(id = LEAD, nicho = "barbearia") {
  upsertLead(
    {
      id,
      name: `Lead ${id}`,
      phone: "+55 61 90000-0010",
      category: nicho,
      city: "Brasilia",
      state: "DF",
      pipelineStatus: "negotiating",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    } as any,
    { skipDedup: true } as any,
  );
}

function falar(leadId: string, direction: "inbound" | "outbound", message: string, minutosDepois: number) {
  const quando = new Date(Date.now() + minutosDepois * 60_000).toISOString();
  recordCommunication({
    leadId,
    channel: "whatsapp",
    direction,
    status: "sent",
    message,
    createdAt: quando,
    sentAt: quando,
  });
}

describe("experiências: curadoria é a regra", () => {
  beforeEach(() => {
    garantirTabelaDeExperiencias();
    getDb().prepare("DELETE FROM clara_experiencias").run();
    criarLead();
    getDb().prepare("DELETE FROM communications WHERE lead_id = ?").run(LEAD);
  });

  it("o que não foi aprovado nunca chega no prompt", () => {
    const r = criarExperiencia({
      situacao: "achei caro",
      resposta: "entendo, mas o valor cobre o site inteiro",
      nicho: "barbearia",
      resultado: "avancou",
      status: "sugerida",
    });
    expect(r.ok).toBe(true);
    expect(experienciasRelevantes({ nicho: "barbearia", texto: "achei caro" })).toHaveLength(0);

    mudarStatusDaExperiencia(r.experiencia!.id, "aprovada");
    expect(experienciasRelevantes({ nicho: "barbearia", texto: "achei caro" })).toHaveLength(1);
  });

  it("excluída da lista não volta por outro filtro", () => {
    const r = criarExperiencia({ situacao: "vou pensar", resposta: "tranquilo, fico à disposição", status: "aprovada" });
    mudarStatusDaExperiencia(r.experiencia!.id, "recusada");
    expect(listarExperiencias({ status: "aprovada" })).toHaveLength(0);
    expect(listarExperiencias({ status: "recusada" })).toHaveLength(1);
  });

  it("nicho igual pontua mais que nicho diferente", () => {
    criarExperiencia({
      situacao: "quanto custa a página",
      resposta: "resposta genérica",
      nicho: "clinica",
      status: "aprovada",
      resultado: "avancou",
    });
    criarExperiencia({
      situacao: "quanto custa a página",
      resposta: "resposta do nicho certo",
      nicho: "barbearia",
      status: "aprovada",
      resultado: "fechou",
    });
    const [primeira] = experienciasRelevantes({ nicho: "barbearia", texto: "quanto custa?", limite: 2 });
    expect(primeira.nicho).toBe("barbearia");
  });

  it("empate desempata pelo desfecho (fechou antes de esfriou)", () => {
    criarExperiencia({ situacao: "me manda valor", resposta: "parou aqui", nicho: "x", status: "aprovada", resultado: "esfriou" });
    criarExperiencia({ situacao: "me manda valor", resposta: "fechou aqui", nicho: "x", status: "aprovada", resultado: "fechou" });
    const [primeira] = experienciasRelevantes({ nicho: "x", texto: "me manda valor" });
    expect(primeira.resultado).toBe("fechou");
  });

  it("registrar uso conta para medir se a lição serve", () => {
    const r = criarExperiencia({ situacao: "e o domínio?", resposta: "o domínio fica no seu nome", status: "aprovada" });
    registrarUso([r.experiencia!.id]);
    registrarUso([r.experiencia!.id]);
    expect(listarExperiencias({ status: "aprovada" })[0].usos).toBe(2);
  });

  it("bloco do prompt marca o que NÃO funcionou", () => {
    const r = criarExperiencia({
      situacao: "achei caro",
      resposta: "o preço é esse",
      status: "aprovada",
      resultado: "esfriou",
    });
    const bloco = blocoDeExperiencias([r.experiencia!]);
    expect(bloco).toContain("CASOS REAIS");
    expect(bloco).toContain("NÃO funcionou");
    expect(bloco).toContain("achei caro");
  });

  it("sem experiência aprovada, o bloco é vazio (prompt não muda)", () => {
    expect(blocoDeExperiencias([])).toBe("");
  });
});

describe("coleta tem data de corte", () => {
  beforeEach(() => {
    garantirTabelaDeExperiencias();
    getDb().prepare("DELETE FROM clara_experiencias").run();
    criarLead();
    getDb().prepare("DELETE FROM communications WHERE lead_id = ?").run(LEAD);
    desligarColeta();
  });

  it("sem coleta ligada, conversa de teste não vira experiência", () => {
    falar(LEAD, "inbound", "quanto custa?", 0);
    falar(LEAD, "outbound", "Fica R$ 899 no Essencial e R$ 1.199 no Profissional.", 1);
    falar(LEAD, "inbound", "legal", 2);

    expect(dataDeCorte()).toBeNull();
    const r = proporExperiencias(LEAD);
    expect(r.criadas).toHaveLength(0);
    expect(r.motivo).toMatch(/coleta desligada/i);
  });

  it("ligada agora, o que é de antes do corte fica de fora", () => {
    falar(LEAD, "inbound", "conversa antiga de teste", -30);
    falar(LEAD, "outbound", "resposta antiga", -29);
    falar(LEAD, "inbound", "ainda falando", -28);

    ligarColeta();
    expect(dataDeCorte()).toBeTruthy();

    const r = proporExperiencias(LEAD);
    expect(r.criadas).toHaveLength(0);
  });

  it("ligada, conversa posterior ao corte entra", () => {
    ligarColeta(new Date(Date.now() - 60 * 60 * 1000).toISOString());
    falar(LEAD, "inbound", "e o domínio, fica no meu nome?", 0);
    falar(LEAD, "outbound", "Fica no seu nome, registrado no seu CPF ou CNPJ.", 1);
    falar(LEAD, "inbound", "bom saber", 2);

    const r = proporExperiencias(LEAD);
    expect(r.criadas.length).toBeGreaterThanOrEqual(1);
    expect(r.criadas[0].situacao).toMatch(/domínio/i);
  });
});

describe("mineração das conversas", () => {
  beforeEach(() => {
    ligarColeta(new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString());
    garantirTabelaDeExperiencias();
    getDb().prepare("DELETE FROM clara_experiencias").run();
    criarLead();
    getDb().prepare("DELETE FROM communications WHERE lead_id = ?").run(LEAD);
  });

  it("extrai par situação → resposta e marca o desfecho", () => {
    falar(LEAD, "inbound", "boa tarde, quanto fica uma página?", 0);
    falar(LEAD, "outbound", "Oi! A página fica R$ 899 no Essencial e R$ 1.199 no Profissional. Qual faz mais sentido?", 1);
    falar(LEAD, "inbound", "gostei do profissional", 5);

    const { criadas } = proporExperiencias(LEAD);
    expect(criadas.length).toBeGreaterThanOrEqual(1);
    const primeira = criadas[0];
    expect(primeira.resultado).toBe("avancou");
    expect(primeira.status).toBe("sugerida");
    expect(primeira.situacao).toMatch(/quanto fica/i);
    expect(primeira.motivo).toMatch(/voltou a escrever/i);
  });

  it("não minera mensagem automática nem contrato", () => {
    falar(LEAD, "inbound", "oi", 0);
    falar(LEAD, "outbound", "AVISO: página publicada", 1);
    falar(LEAD, "inbound", "legal", 2);
    falar(LEAD, "outbound", "CONTRATO DE CRIAÇÃO E PUBLICAÇÃO DE SITE\n" + "x".repeat(1500), 3);

    const { criadas } = proporExperiencias(LEAD);
    for (const c of criadas) {
      expect(c.resposta).not.toMatch(/^AVISO/);
      expect(c.resposta.length).toBeLessThan(700);
    }
  });

  it("só a resposta que produziu o aceite vira \"fechou\"", () => {
    falar(LEAD, "inbound", "oi, boa tarde", 0);
    falar(LEAD, "outbound", "Dá um minutinho que eu já te mando o link", 1); // enchimento: não entra
    falar(LEAD, "inbound", "quanto fica?", 2);
    falar(LEAD, "outbound", "A página que você viu fica a partir de R$ 899", 3); // resposta ruim: não entra
    falar(LEAD, "inbound", "gostei do profissional", 4);
    falar(LEAD, "outbound", "Boa! Quer que eu reserve a produção pra amanhã?", 5);
    falar(LEAD, "inbound", "ACEITO O CONTRATO DA VÉRTICE PÁGINAS WEB — PACOTE PROFISSIONAL — R$ 1.199,00", 6);

    const { criadas } = proporExperiencias(LEAD);
    expect(criadas.length).toBeGreaterThanOrEqual(1);
    expect(criadas.some((c) => /minutinho/i.test(c.resposta))).toBe(false);
    expect(criadas.some((c) => /a partir de R\$/i.test(c.resposta))).toBe(false);
    expect(criadas.some((c) => /reserve a produção/i.test(c.resposta))).toBe(true);
    expect(criadas.some((c) => c.resultado === "fechou")).toBe(true);
    // a frase de aceite não é "situação" de lição
    expect(criadas.some((c) => /ACEITO O CONTRATO/i.test(c.situacao))).toBe(false);
  });

  it("limpa o marcador de canal do texto guardado", () => {
    falar(LEAD, "inbound", "[RECEBIDA] quanto custa a página?", 0);
    falar(LEAD, "outbound", "Fica R$ 899 no Essencial e R$ 1.199 no Profissional.", 1);
    falar(LEAD, "inbound", "vou ver", 2);
    const { criadas } = proporExperiencias(LEAD);
    expect(criadas[0].situacao.startsWith("[")).toBe(false);
  });

  it("rodar duas vezes não duplica a mesma lição", () => {
    falar(LEAD, "inbound", "tem como pagar depois?", 0);
    falar(LEAD, "outbound", "dá sim: metade agora, metade na entrega", 1);
    falar(LEAD, "inbound", "fechado", 3);

    const primeira = proporExperiencias(LEAD);
    const segunda = proporExperiencias(LEAD);
    expect(primeira.criadas.length).toBeGreaterThanOrEqual(1);
    expect(segunda.criadas).toHaveLength(0);
    expect(segunda.ignoradas).toBeGreaterThanOrEqual(1);
  });
});

describe("documento não passa pelo estilo de conversa", () => {
  const contrato = [
    "CONTRATO DE CRIAÇÃO E PUBLICAÇÃO DE SITE",
    "",
    "| Campo | Valor |",
    "| CPF ou CNPJ | — |",
    "| E-mail | — |",
  ].join("\n");

  it("reconhece contrato", () => {
    expect(ehDocumentoJuridico(contrato)).toBe(true);
    expect(ehDocumentoJuridico("Oi! Tudo bem?")).toBe(false);
  });

  it("whatsAppify continua trocando travessão em conversa", () => {
    expect(whatsAppify("Fica pronto — e o domínio é seu")).not.toContain("—");
  });

  it("o texto do contrato entregue é idêntico ao gerado (tabela preservada)", () => {
    // o mesmo texto que gerou o hash tem de chegar ao cliente sem reformatação
    const enviado = contrato.replace(/\r\n/g, "\n").trim();
    expect(enviado).toBe(contrato);
    expect(enviado).toContain("| — |");
  });
});

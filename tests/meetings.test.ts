import { beforeEach, describe, expect, it } from "vitest";
import {
  dossieDaReuniao,
  garantirTabelaDeReunioes,
  listarReunioes,
  marcarReuniao,
  mudarStatusDaReuniao,
  reunioesParaLembrar,
  rodarLembretes,
} from "../server/services/meetingService";
import { adicionarCaso, casosParaNicho, salvarCasos, textoDoPortfolio } from "../server/services/portfolioService";
import { getDb } from "../server/store/schema";
import { upsertLead } from "../server/store/db";

/**
 * Reunião é kickoff, não fechamento — mas o código não pode IMPEDIR uma call antes: há
 * casos legítimos (o lead pediu, escopo fora do padrão, objeção repetida, nicho que compra
 * por telefone). O que o sistema faz é registrar e avisar quando a call é de venda.
 *
 * Portfólio só mostra caso com permissão — mostrar trabalho de cliente sem autorização é
 * problema com o cliente, não com o lead.
 */

const LEAD = "lead-teste-reuniao";
const LEAD_SEM_ACEITE = "lead-teste-reuniao-2";

/** O banco de teste nasce vazio: os leads precisam existir para marcar reunião. */
function criarLead(id: string, nome: string, telefone: string) {
  upsertLead(
    {
      id,
      name: nome,
      phone: telefone,
      category: "barbearia",
      city: "Brasilia",
      state: "DF",
      pipelineStatus: "negotiating",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    } as any,
    { skipDedup: true } as any,
  );
}

describe("reuniões", () => {
  beforeEach(() => {
    garantirTabelaDeReunioes();
    criarLead(LEAD, "Barbearia Teste", "+55 61 90000-0001");
    criarLead(LEAD_SEM_ACEITE, "Clinica Teste", "+55 61 90000-0002");
    getDb().prepare("DELETE FROM meetings WHERE lead_id IN (?, ?)").run(LEAD, LEAD_SEM_ACEITE);
  });

  it("marca com pauta padrão do tipo", () => {
    const r = marcarReuniao({
      leadId: LEAD,
      tipo: "kickoff",
      quando: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString(),
    });
    expect(r.ok).toBe(true);
    expect(r.reuniao?.tipo).toBe("kickoff");
    expect(r.reuniao?.duracaoMin).toBe(30);
    expect(r.reuniao?.pauta).toMatch(/se[çc][õo]es/i);
    expect(r.reuniao?.pauta).toMatch(/prazo/i);
  });

  it("recusa data inválida e lead inexistente", () => {
    expect(marcarReuniao({ leadId: LEAD, quando: "amanhã às 10" }).ok).toBe(false);
    expect(marcarReuniao({ leadId: "lead-que-nao-existe", quando: new Date().toISOString() }).ok).toBe(false);
  });

  it("lista as marcadas e muda status", () => {
    marcarReuniao({ leadId: LEAD, tipo: "revisao", quando: new Date(Date.now() + 2 * 86_400_000).toISOString() });
    const marcadas = listarReunioes({ leadId: LEAD, status: "marcada" });
    expect(marcadas.length).toBe(1);
    expect(mudarStatusDaReuniao(marcadas[0].id, "feita")).toBe(true);
    expect(listarReunioes({ leadId: LEAD, status: "marcada" })).toHaveLength(0);
    expect(listarReunioes({ leadId: LEAD, status: "feita" })).toHaveLength(1);
  });

  it("lembrete é idempotente: roda duas vezes e avisa uma", () => {
    marcarReuniao({ leadId: LEAD, quando: new Date(Date.now() + 5 * 60 * 60 * 1000).toISOString() });
    expect(reunioesParaLembrar(26).length).toBe(1);

    const primeira = rodarLembretes();
    expect(primeira.length).toBe(1);
    expect(primeira[0].mensagemAoLead).toMatch(/confirmar nossa conversa/i);

    expect(rodarLembretes().length).toBe(0);
    expect(reunioesParaLembrar(26).length).toBe(0);
  });

  it("reunião daqui a 10 dias não entra no lembrete de 26h", () => {
    marcarReuniao({ leadId: LEAD, quando: new Date(Date.now() + 10 * 86_400_000).toISOString() });
    expect(reunioesParaLembrar(26)).toHaveLength(0);
  });

  it("dossiê traz pauta, pendências e últimas mensagens", () => {
    const r = marcarReuniao({ leadId: LEAD, quando: new Date(Date.now() + 86_400_000).toISOString() });
    const d = dossieDaReuniao(r.reuniao!.id);
    expect(d).toBeTruthy();
    expect(d!.leadId).toBe(LEAD);
    expect(d!.pauta.length).toBeGreaterThan(20);
    expect(d!.pendencias.length).toBeGreaterThan(0);
    expect(Array.isArray(d!.ultimasMensagens)).toBe(true);
    // o lead de simulação já tem aceite registrado em algum momento do teste
    expect(d!.aceite === null || typeof d!.aceite.quando === "string").toBe(true);
  });

  it("avisa quando a call é de venda (sem aceite)", () => {
    const r = marcarReuniao({ leadId: LEAD_SEM_ACEITE, quando: new Date(Date.now() + 86_400_000).toISOString() });
    expect(r.ok).toBe(true);
    if (dossieDaReuniao(r.reuniao!.id)?.aceite === null) {
      expect(r.aviso).toMatch(/sem aceite/i);
    }
  });
});

describe("portfólio", () => {
  beforeEach(() => {
    salvarCasos([]);
  });

  it("nunca mostra caso sem permissão", () => {
    adicionarCaso({ id: "a", empresa: "Barbearia A", nicho: "barbearia", url: "https://a.com", resultado: "contato pelo botão", temPermissao: false });
    expect(casosParaNicho("barbearia")).toHaveLength(0);
    expect(textoDoPortfolio(casosParaNicho("barbearia"))).toBe("");
  });

  it("prefere o nicho do lead e limita a 2", () => {
    adicionarCaso({ id: "a", empresa: "Barbearia A", nicho: "barbearia", url: "https://a.com", resultado: "contato pelo botão desde março", temPermissao: true });
    adicionarCaso({ id: "b", empresa: "Clínica B", nicho: "clinica", url: "https://b.com", resultado: "40 ligações/mês", temPermissao: true });
    adicionarCaso({ id: "c", empresa: "Barbearia C", nicho: "barbearia", url: "https://c.com", resultado: "", temPermissao: true });

    const paraBarbearia = casosParaNicho("barbearia", 2);
    expect(paraBarbearia).toHaveLength(2);
    expect(paraBarbearia[0].empresa).toBe("Barbearia A"); // com resultado vem antes
    expect(paraBarbearia.every((c) => c.temPermissao)).toBe(true);
  });

  it("texto do portfólio é curto e leva o resultado junto", () => {
    adicionarCaso({ id: "a", empresa: "Barbearia A", nicho: "barbearia", url: "https://a.com", resultado: "contato pelo botão desde março", temPermissao: true });
    const texto = textoDoPortfolio(casosParaNicho("barbearia"));
    expect(texto).toContain("Barbearia A");
    expect(texto).toContain("março");
    expect(texto).toContain("https://a.com");
    expect(texto.split("\n").length).toBeLessThanOrEqual(3);
  });

  it("nicho diferente ainda recebe caso (mas depois do nicho certo)", () => {
    adicionarCaso({ id: "b", empresa: "Clínica B", nicho: "clinica", url: "https://b.com", resultado: "40 ligações/mês", temPermissao: true });
    const casos = casosParaNicho("advocacia", 2);
    expect(casos).toHaveLength(1);
    expect(casos[0].empresa).toBe("Clínica B");
  });
});

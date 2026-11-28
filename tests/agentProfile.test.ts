import { describe, expect, it } from "vitest";
import { perfisDeAgentes, perfilDaClara, promptDoRepositorio } from "../server/services/agentProfileService";

/**
 * A tela de perfil serve para responder "o que a gente manda para ela, com que prompt e
 * por qual funil". Se o serviço devolver vazio, a tela mente com cara de completa — por
 * isso cada bloco tem conteúdo mínimo verificado aqui.
 */

describe("perfil da Clara", () => {
  const perfil = perfilDaClara();

  it("identifica agente, canal e rotina", () => {
    expect(perfil.id).toBe("clara");
    expect(perfil.nome).toBe("Clara");
    expect(perfil.canal.tipo).toBe("WhatsApp");
    expect(perfil.jobId).toBeTruthy();
    expect(perfil.rotina).toMatch(/minuto/i);
  });

  it("traz as 5 etapas do funil, cada uma com gatilho e proibição", () => {
    expect(perfil.funil.etapas).toHaveLength(5);
    expect(perfil.funil.etapas.map((e) => e.numero)).toEqual([1, 2, 3, 4, 5]);
    for (const etapa of perfil.funil.etapas) {
      expect(etapa.nome.length, `etapa ${etapa.numero}`).toBeGreaterThan(3);
      expect(etapa.objetivo.length).toBeGreaterThan(15);
      expect(etapa.gatilho.length).toBeGreaterThan(10);
      expect(etapa.proximaAcao.length).toBeGreaterThan(10);
      expect(etapa.proibido.length).toBeGreaterThan(10);
    }
  });

  it("a última etapa é produção — e produção só depois do aceite", () => {
    const producao = perfil.funil.etapas[4];
    expect(producao.nome).toMatch(/produ/i);
    expect(producao.gatilho).toMatch(/aceite/i);
  });

  it("lista os portões que não podem ser furados", () => {
    expect(perfil.funil.portoes.length).toBeGreaterThanOrEqual(5);
    expect(perfil.funil.portoes.join(" ")).toMatch(/prévia|previa/i);
    expect(perfil.funil.portoes.join(" ")).toMatch(/preço|preco/i);
  });

  it("mostra o que a gente manda para ela", () => {
    expect(perfil.recebe.length).toBeGreaterThanOrEqual(3);
    const texto = perfil.recebe.map((b) => `${b.bloco} ${b.itens.join(" ")}`).join(" ");
    expect(texto).toMatch(/dossi[êe]/i);
    expect(texto).toMatch(/etapa/i);
    expect(texto).toMatch(/pol[íi]tica/i);
    for (const bloco of perfil.recebe) expect(bloco.itens.length, bloco.bloco).toBeGreaterThanOrEqual(2);
  });

  it("lista as ferramentas reais (oferta, cobrança, contrato, aceite)", () => {
    const rotas = perfil.ferramentas.map((f) => f.rota);
    expect(rotas).toContain("/api/agent/oferta");
    expect(rotas).toContain("/api/agent/cobranca");
    expect(rotas).toContain("/api/agent/contrato");
    expect(rotas).toContain("/api/agent/aceite");
  });

  it("o prompt do repositório é lido com seções", () => {
    const repo = promptDoRepositorio();
    expect(repo, "server/prompts/clara.md precisa existir a partir do cwd").toBeTruthy();
    expect(repo!.texto.length).toBeGreaterThan(20000);
    const bloco = perfil.prompt.noRepositorio;
    expect(bloco).toBeTruthy();
    expect(bloco!.secoes.length).toBeGreaterThan(5);
    expect(bloco!.secoes[0].titulo.length).toBeGreaterThan(3);
    // soma das seções não pode passar do texto (sinal de contagem errada)
    const soma = bloco!.secoes.reduce((s, x) => s + x.chars, 0);
    expect(soma).toBeLessThanOrEqual(bloco!.chars + 200);
  });

  it("quando existe prompt em produção, compara com o repositório", () => {
    const producao = perfil.prompt.emProducao;
    if (!producao) return; // ambiente sem jobs.json: a tela mostra "não encontrado"
    expect(producao.chars).toBeGreaterThan(1000);
    expect(producao.secoes.length).toBeGreaterThan(3);
    expect(typeof perfil.prompt.sincronizados).toBe("boolean");
  });

  it("números ao vivo têm os status do CRM", () => {
    expect(typeof perfil.numeros.mensagens24h).toBe("number");
    expect(typeof perfil.numeros.aceites).toBe("number");
    expect(perfil.numeros.porStatus).toBeTypeOf("object");
  });
});

describe("lista de agentes", () => {
  it("registra a Clara e deixa espaço para os próximos", () => {
    const lista = perfisDeAgentes();
    expect(lista.some((a) => a.id === "clara")).toBe(true);
    expect(lista[0].nome).toBe("Clara");
  });
});

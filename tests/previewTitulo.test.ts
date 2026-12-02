import { describe, expect, it } from "vitest";
import { refinarPagina } from "../server/services/previewPolish";

const pagina = (h1: string) => `<!doctype html><html><head><title>x</title></head><body>
<h1>${h1}</h1><p>texto</p></body></html>`;

describe("refino do título — não colar palavras", () => {
  it("troca <br> do h1 por espaço", () => {
    const { html } = refinarPagina(pagina("Dentista em<br>Taguatinga,<br>com hora marcada."), {
      name: "COSINI ODONTO",
      city: "Taguatinga",
      category: "Clínica odontológica",
    });
    const titulo = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)![1];
    expect(titulo).not.toMatch(/<br/i);
    // o texto não pode ficar "emTaguatinga,com"
    expect(titulo.replace(/<[^>]+>/g, "")).not.toContain("emTaguatinga");
  });

  it("mantém a cidade junta (Três Lagoas não quebra)", () => {
    const { html } = refinarPagina(pagina("<span>Dentista em Três Lagoas</span>"), {
      name: "Clínica X",
      city: "Três Lagoas",
      category: "Clínica odontológica",
    });
    const titulo = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)![1];
    expect(titulo).toContain("Três&nbsp;Lagoas");
  });
});

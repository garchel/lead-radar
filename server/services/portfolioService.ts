import { getSetting, setSetting } from "../store/db";

/**
 * Portfólio: os casos que a Clara pode mostrar.
 *
 * Regras que o catálogo carrega e o prompt respeita:
 *  - nunca antes da prévia (a prévia é a prova; portfólio antes dela esfria a página);
 *  - 2 casos por vez, do nicho mais próximo, nunca galeria;
 *  - cada caso tem um resultado concreto, não só o link;
 *  - só entra caso com PERMISSÃO do cliente para exibir nome e endereço.
 */

export interface CasoDePortfolio {
  id: string;
  empresa: string;
  nicho: string;
  url: string;
  /** Resultado concreto: "recebe contato pelo botão desde março", "+40% de ligações". */
  resultado: string;
  /** Data de publicação (YYYY-MM) — prova de que está no ar há tempo. */
  noArDesde?: string;
  /** Sem permissão registrada, o caso não é mostrado a ninguém. */
  temPermissao: boolean;
}

const CHAVE = "portfolio_casos";

function normalizar(v: string): string {
  return String(v || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim();
}

export function listarCasos(): CasoDePortfolio[] {
  try {
    const bruto = getSetting(CHAVE);
    if (!bruto) return [];
    const dados = JSON.parse(bruto);
    if (!Array.isArray(dados)) return [];
    return dados
      .filter((c: any) => c && c.empresa && c.url)
      .map((c: any) => ({
        id: String(c.id || c.empresa),
        empresa: String(c.empresa),
        nicho: String(c.nicho || ""),
        url: String(c.url),
        resultado: String(c.resultado || ""),
        noArDesde: c.noArDesde ? String(c.noArDesde) : undefined,
        temPermissao: c.temPermissao === true,
      }));
  } catch {
    return [];
  }
}

export function salvarCasos(casos: CasoDePortfolio[]): CasoDePortfolio[] {
  const limpos = casos
    .filter((c) => c && String(c.empresa || "").trim() && String(c.url || "").trim())
    .map((c) => ({
      id: String(c.id || c.empresa).trim(),
      empresa: String(c.empresa).trim(),
      nicho: String(c.nicho || "").trim(),
      url: String(c.url).trim(),
      resultado: String(c.resultado || "").trim(),
      noArDesde: c.noArDesde ? String(c.noArDesde) : undefined,
      temPermissao: c.temPermissao === true,
    }));
  setSetting(CHAVE, JSON.stringify(limpos));
  return limpos;
}

export function adicionarCaso(caso: CasoDePortfolio): CasoDePortfolio[] {
  const atuais = listarCasos().filter((c) => normalizar(c.id) !== normalizar(caso.id || caso.empresa));
  return salvarCasos([...atuais, caso]);
}

/**
 * Casos para mostrar, do nicho mais próximo.
 *
 * Sem permissão não aparece — nem como "exemplo anônimo". Mostrar trabalho de cliente sem
 * autorização é problema com o cliente, não com o lead.
 */
export function casosParaNicho(nicho: string, limite = 2): CasoDePortfolio[] {
  const alvo = normalizar(nicho);
  const permitidos = listarCasos().filter((c) => c.temPermissao);
  if (!permitidos.length) return [];

  const mesmoNicho = permitidos.filter((c) => alvo && normalizar(c.nicho) === alvo);
  const outros = permitidos.filter((c) => !mesmoNicho.includes(c));

  // Dentro do nicho, primeiro quem tem resultado concreto.
  const ordenar = (lista: CasoDePortfolio[]) =>
    [...lista].sort((a, b) => Number(Boolean(b.resultado)) - Number(Boolean(a.resultado)));

  return [...ordenar(mesmoNicho), ...ordenar(outros)].slice(0, Math.max(1, limite));
}

/** Texto pronto para colar no WhatsApp — sem link solto e com o resultado junto. */
export function textoDoPortfolio(casos: CasoDePortfolio[]): string {
  if (!casos.length) return "";
  const linhas = casos.map((c) => `• *${c.empresa}* — ${c.resultado || "no ar"} ${c.url}`);
  return ["Deixa eu te mostrar um que já está no ar:", ...linhas].join("\n");
}

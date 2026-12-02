import { ehLeadDeSimulacao } from "./simulationService";
import type { CommercialPackage, CommercialPolicy } from "./commercialPolicy";
import { brl, chavePixPara, planoDePagamento } from "./paymentPlan";

/**
 * Contrato em blocos: um documento, duas saídas.
 *
 * Antes o texto era montado direto como string, e a versão para imprimir seria outra
 * cópia — as duas divergem na primeira edição. Agora o documento é uma lista de blocos
 * e cada saída (texto para WhatsApp, HTML para imprimir) é só um renderizador.
 *
 * O escopo é o ponto sensível: as seções vêm do nicho do cliente e do que foi acordado,
 * não de uma lista fixa. Uma barbearia e uma clínica não têm o mesmo Anexo I.
 */

export type Bloco =
  | { tipo: "titulo"; texto: string }
  | { tipo: "subtitulo"; texto: string }
  | { tipo: "paragrafo"; texto: string }
  | { tipo: "lista"; itens: string[] }
  | { tipo: "tabela"; cabecalho: string[]; linhas: string[][] }
  /** Bloco de assinatura: linhas para assinar, como em contrato de verdade. */
  | {
      tipo: "assinatura";
      local: string;
      data: string;
      partes: Array<{ papel: string; nome: string; doc?: string }>;
      testemunhas?: Array<{ papel: string; nome?: string; doc?: string }>;
    };

/**
 * Número do contrato.
 *
 * Contrato sem número parece rascunho — e num eventual desacordo "o contrato de 30/11" é
 * ambíguo quando o cliente recebeu três documentos. O número é estável por lead + pacote +
 * data: reenviar o mesmo contrato gera o mesmo número, gerar outro muda.
 */
export function numeroDoContrato(dados: { leadId?: string; pacote: CommercialPackage; data: Date }): string {
  const ano = dados.data.getFullYear();
  const mes = String(dados.data.getMonth() + 1).padStart(2, "0");
  const base = `${dados.leadId || "sem-lead"}|${dados.pacote.id}|${ano}-${mes}`;
  let h = 0;
  for (let i = 0; i < base.length; i++) h = (h * 31 + base.charCodeAt(i)) % 0xffffff;
  return `VP-${ano}${mes}-${h.toString(36).toUpperCase().padStart(4, "0").slice(0, 4)}`;
}

export interface DadosDoContrato {
  /** Nome/razão social do cliente. */
  contratante: string;
  contratanteDoc?: string;
  contratanteEndereco?: string;
  contratanteTelefone?: string;
  contratanteEmail?: string;
  representante?: string;
  contratada: string;
  contratadaCnpj?: string;
  contratadaEndereco?: string;
  contratadaEmail?: string;
  contratadaResponsavel?: string;
  /** Nicho do negócio: muda as seções sugeridas e o texto do objeto. */
  nicho?: string;
  /** Seções efetivamente contratadas, na ordem em que aparecem na página. */
  secoes?: string[];
  pacote: CommercialPackage;
  policy: CommercialPolicy;
  leadId?: string;
  data: Date;
}

function dataBR(d: Date): string {
  return d.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
}

/** CPF/CNPJ com máscara: contrato com "73665657172" parece digitação, não documento. */
function formatarDoc(doc?: string): string {
  const d = String(doc || "").replace(/\D/g, "");
  if (d.length === 11) return d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, "$1.$2.$3-$4");
  if (d.length === 14) return d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, "$1.$2.$3/$4-$5");
  return String(doc || "").trim();
}

/** CPF tem 11 dígitos, CNPJ tem 14. O rótulo segue o número, não o palpite. */
function rotuloDoDocumento(doc: string | undefined): string {
  const digitos = String(doc || "").replace(/\D/g, "");
  if (digitos.length === 14) return "CNPJ";
  if (digitos.length === 11) return "CPF";
  return "CPF/CNPJ";
}

/** "CPF/CNPJ: 123..." ou nada. Contrato com "CPF/CNPJ: —" parece inacabado. */
function qualificacao(doc: string | undefined, rotulo: string): string | undefined {
  const v = String(doc || "").trim();
  if (!v) return undefined;
  return `${rotulo}: ${formatarDoc(v)}`;
}

function ou(valor: string | undefined, vazio = "—"): string {
  const v = String(valor || "").trim();
  return v || vazio;
}

/**
 * Seções do contrato.
 *
 * O que o cliente escolheu manda. Quando ele não escolheu (contrato gerado antes da
 * conversa), usa o escopo que o pacote prevê — é melhor um Anexo I genérico do que um
 * Anexo I em branco.
 */
export function secoesDoContrato(dados: DadosDoContrato): string[] {
  const escolhidas = (dados.secoes || []).map((s) => String(s || "").trim()).filter(Boolean);
  if (escolhidas.length) return escolhidas.slice(0, 12);
  const base = (dados.pacote.sections || []).map((s) => String(s || "").trim()).filter(Boolean);
  return base.length ? base : dados.pacote.benefits.slice(0, 6);
}

export function documentoDoContrato(dados: DadosDoContrato): Bloco[] {
  const { pacote, policy } = dados;
  const plano = planoDePagamento(policy, pacote);
  const [entrada, saldo] = plano.parcelas;
  const secoes = secoesDoContrato(dados);
  const nicho = String(dados.nicho || "").trim();
  const blocos: Bloco[] = [];

  blocos.push({ tipo: "titulo", texto: "Contrato de criação e publicação de site" });
  blocos.push({
    tipo: "subtitulo",
    texto: `Prestação de serviço · uma página · pacote ${pacote.name} · aceite eletrônico`,
  });

  blocos.push({ tipo: "titulo", texto: "1. Partes" });
  /**
   * Qualificação das partes — só o que existe.
   *
   * A tabela antiga imprimia "CPF ou CNPJ: —", "Endereço: —", "E-mail: —": quatro linhas de
   * travessão no primeiro parágrafo do contrato, que é exatamente o que faz um documento
   * parecer rascunho. Linha vazia dos DOIS lados não entra.
   */
  /**
   * Nome = marca; a pessoa aparece na linha "Responsável".
   *
   * Cliente que lê "Paulo Victor Carvalho de Oliveira" na coluna CONTRATADA pensa que está
   * contratando um freelancer — e é a marca que ele procurou. A identificação legal não se
   * perde: o responsável e o CPF ficam na mesma tabela, duas linhas abaixo.
   */
  const emPF = policy.empresa?.tipo === "pf";
  const nomeExibidoContratada = emPF ? policy.companyName : dados.contratada;
  // Em PF o responsável é a pessoa. Sem o campo preenchido, `contratada` já é o nome dela —
  // usar isso evita a tabela mostrar a marca e esconder quem responde.
  const responsavelPF = emPF ? String(dados.contratadaResponsavel || dados.contratada || "").trim() : "";

  const linhasDeQualificacao: Array<[string, string | undefined, string | undefined]> = [
    ["Nome ou razão social", dados.contratante, nomeExibidoContratada],
    ...(emPF
      ? [["Responsável", dados.representante, responsavelPF] as [string, string | undefined, string | undefined]]
      : []),
    ["CPF ou CNPJ", formatarDoc(dados.contratanteDoc), formatarDoc(dados.contratadaCnpj)],
    ["Endereço", dados.contratanteEndereco, dados.contratadaEndereco],
    ["Telefone", dados.contratanteTelefone, policy.empresa?.telefone],
    ["E-mail", dados.contratanteEmail, dados.contratadaEmail],
    ...(policy.empresa?.tipo === "pj" ? [["Representante", dados.representante, dados.contratadaResponsavel] as [string, string | undefined, string | undefined]] : []),
  ];
  const preenchida = (v?: string) => String(v || "").trim().length > 0;
  blocos.push({
    tipo: "tabela",
    cabecalho: ["Parte", "Contratante", "Contratada"],
    linhas: linhasDeQualificacao
      .filter(([, a, b]) => preenchida(a) || preenchida(b))
      .map(([rotulo, a, b]) => [rotulo, preenchida(a) ? String(a) : "", preenchida(b) ? String(b) : ""]),
  });
  blocos.push({ tipo: "paragrafo", texto: "As partes acima identificadas têm entre si justo e contratado o seguinte:" });

  blocos.push({ tipo: "titulo", texto: "2. Objeto" });
  blocos.push({
    tipo: "paragrafo",
    texto:
      "A CONTRATADA prestará serviço de criação, montagem e publicação de um site de uma página" +
      (nicho ? ` para o negócio do CONTRATANTE no segmento de ${nicho}` : " para o negócio do CONTRATANTE") +
      `, no pacote ${pacote.name}, com o escopo do Anexo I, que integra este contrato para todos os efeitos.`,
  });
  blocos.push({
    tipo: "paragrafo",
    texto:
      "O serviço é de meio: a CONTRATADA entrega o site descrito no Anexo I, não se obrigando a resultado de vendas, de posicionamento em buscadores ou de número de visitas.",
  });

  blocos.push({ tipo: "titulo", texto: "3. Prazo" });
  blocos.push({
    tipo: "lista",
    itens: [
      `Entrega em ${policy.deliveryDays[0]} a ${policy.deliveryDays[1]} dias úteis, contados do dia útil seguinte ao último destes fatos: entrada paga (cláusula 4) e conteúdo recebido (textos, fotos, logotipo e contato).`,
      "Atraso no envio do conteúdo desloca o prazo na mesma proporção.",
      "Cada rodada de ajuste após a publicação acrescenta até 2 dias úteis.",
    ],
  });

  blocos.push({ tipo: "titulo", texto: "4. Preço e forma de pagamento" });
  blocos.push({
    tipo: "tabela",
    cabecalho: ["Pacote", "Total", "Na aprovação", "Com o site no ar"],
    linhas: [[pacote.name, brl(plano.total), brl(entrada.valor), brl(saldo.valor)]],
  });
  blocos.push({
    tipo: "lista",
    itens: [
      `A entrada de ${brl(entrada.valor)} reserva a vaga na fila e abate o total: não é valor adicional.`,
      "O saldo é devido com o site pronto e no ar, antes da publicação no domínio do CONTRATANTE.",
      "Não há mensalidade obrigatória; manutenção é contrato à parte.",
      "Pagamento por Pix, para a chave informada pela CONTRATADA. A CONTRATADA nunca pede senha, código ou dados de cartão.",
      "A nota fiscal é enviada em meio eletrônico.",
    ],
  });

  blocos.push({ tipo: "titulo", texto: "5. Garantia e direito de arrependimento" });
  blocos.push({
    tipo: "lista",
    itens: [
      `O CONTRATANTE tem ${policy.garantiaDias} dias corridos, contados da publicação, para desistir sem justificar (art. 49 do CDC).`,
      "Nesse caso a CONTRATADA devolve tudo o que foi pago, em até 10 dias úteis, e retira o site do ar.",
      "Desistência antes da produção: a entrada volta integralmente, sem retenção.",
      "A devolução e a retirada do ar são a consequência única da garantia, ressalvada a cláusula 6.",
    ],
  });

  blocos.push({ tipo: "titulo", texto: "6. Direitos autorais e momento da cessão" });
  blocos.push({
    tipo: "lista",
    itens: [
      "Textos, imagens produzidas e código são de autoria da CONTRATADA (Lei 9.610/98).",
      "A cessão dos direitos de uso e o domínio passam ao CONTRATANTE só depois de dois fatos, juntos: fim da garantia (cláusula 5) e quitação integral do preço (cláusula 4).",
      "Até lá o site fica no endereço provisório, em licença de avaliação: pode acessar, testar e divulgar o link, mas não recebe domínio, código-fonte nem arquivos.",
      "Reproduzir o site, os textos ou as imagens antes da cessão, inclusive por inteligência artificial, é uso não autorizado (Lei 9.610/98).",
      "Depois da cessão, o uso é livre para o negócio, vedada a revenda do mesmo material como serviço de criação.",
    ],
  });

  blocos.push({ tipo: "titulo", texto: "7. Domínio e hospedagem" });
  blocos.push({
    tipo: "lista",
    itens: [
      "O domínio é registrado no nome do CONTRATANTE, que responde pela renovação anual.",
      "Durante a avaliação a hospedagem fica na conta da CONTRATADA; depois, pode ser mantida por manutenção ou transferida.",
      "A CONTRATADA não responde por indisponibilidade de registrador, hospedagem ou serviço de terceiro.",
    ],
  });

  blocos.push({ tipo: "titulo", texto: "8. Obrigações do CONTRATANTE" });
  blocos.push({
    tipo: "lista",
    itens: [
      "Enviar em até 5 dias úteis da aprovação os textos, fotos, logotipo e contato.",
      "Responder pela veracidade das informações e pela autorização das imagens enviadas.",
      "Indicar um único responsável pelas aprovações.",
    ],
  });

  blocos.push({ tipo: "titulo", texto: "9. O que não está incluído" });
  blocos.push({
    tipo: "lista",
    itens: [
      "anúncios e gestão de tráfego pago, redes sociais e produção de conteúdo periódico;",
      "e-mail corporativo, sistemas de agendamento de terceiros e integrações não descritas no Anexo I;",
      "manutenção, atualizações e suporte após o prazo de garantia, salvo contratação à parte;",
      "garantia de posição, de tráfego ou de faturamento: a CONTRATADA otimiza título e descrição do site, sem prometer colocação em buscadores;",
      "registro e renovação anual do domínio, cujo custo é do CONTRATANTE.",
    ],
  });

  blocos.push({ tipo: "titulo", texto: "10. Limitação de responsabilidade" });
  blocos.push({
    tipo: "paragrafo",
    texto:
      "A responsabilidade da CONTRATADA limita-se ao valor efetivamente pago, ressalvados dolo e vedação legal. Não responde por lucros cessantes, perda de oportunidade ou resultado comercial do negócio.",
  });

  blocos.push({ tipo: "titulo", texto: "11. Proteção de dados" });
  blocos.push({
    tipo: "paragrafo",
    texto:
      "Os dados pessoais informados são tratados para execução deste contrato, emissão de nota fiscal e comunicação sobre o serviço, com base no art. 7º, II e V, da Lei 13.709/2018 (LGPD). Não são vendidos nem cedidos a terceiros, salvo obrigação legal. O titular pode solicitar acesso, correção ou eliminação pelo e-mail indicado no preâmbulo.",
  });

  blocos.push({ tipo: "titulo", texto: "12. Rescisão" });
  blocos.push({
    tipo: "lista",
    itens: [
      "Qualquer parte pode rescindir este contrato mediante comunicação escrita, respondendo pelos valores correspondentes ao que já foi executado.",
      "Antes da publicação, a rescisão pelo CONTRATANTE gera devolução integral da entrada.",
      "Depois da publicação, aplica-se a cláusula 5.",
    ],
  });

  blocos.push({ tipo: "titulo", texto: "13. Aceite eletrônico" });
  blocos.push({
    tipo: "paragrafo",
    texto:
      "Este contrato pode ser aceito por meio eletrônico, inclusive por mensagem em aplicativo, com registro de data, hora e telefone de origem, com a mesma validade da assinatura manuscrita (art. 10, §2º, da MP 2.200-2/2001). O texto recebido é idêntico a este documento.",
  });

  blocos.push({ tipo: "titulo", texto: "14. Disposições gerais e foro" });
  blocos.push({
    tipo: "paragrafo",
    texto:
      "Regido pelas leis brasileiras. Fica eleito o foro de Brasília/DF, ressalvado o direito do consumidor de demandar em seu domicílio. Tolerar um descumprimento não cria novação.",
  });
  blocos.push({ tipo: "paragrafo", texto: "E, por estarem de acordo, as partes firmam o presente em duas vias de igual teor." });

  // ---- Anexo I: o escopo é o que foi escolhido, não uma lista fixa ----
  blocos.push({ tipo: "titulo", texto: "Anexo I — Escopo do serviço" });
  blocos.push({
    tipo: "paragrafo",
    texto: `Seções contratadas para o pacote ${pacote.name}${nicho ? ` (segmento: ${nicho})` : ""}, na ordem de exibição na página:`,
  });
  blocos.push({ tipo: "lista", itens: secoes.map((s, i) => `${i + 1}. ${s}`) });
  // Item padrão que o cliente já escolheu como seção não se repete no Anexo.
  const jaTem = (termo: string) => secoes.some((s) => s.toLowerCase().includes(termo));
  const padrao: string[] = [];
  if (!jaTem("whatsapp")) padrao.push("Botão de WhatsApp que abre a conversa já preenchida.");
  padrao.push("Publicação no ar com link próprio para compartilhar.");
  padrao.push(`${pacote.revisions} rodada${pacote.revisions > 1 ? "s" : ""} de ajuste após a publicação.`);
  padrao.push(`Entrega em ${policy.deliveryDays[0]} a ${policy.deliveryDays[1]} dias úteis após o conteúdo.`);
  blocos.push({ tipo: "lista", itens: padrao });

  blocos.push({ tipo: "subtitulo", texto: "Como funciona a aprovação" });
  blocos.push({
    tipo: "lista",
    itens: [
      "A CONTRATADA publica a primeira versão em endereço provisório próprio e envia o link ao CONTRATANTE.",
      "O CONTRATANTE aponta, de uma só vez, todos os ajustes que quiser dentro da rodada contratada.",
      "A CONTRATADA aplica os ajustes e devolve o link para conferência.",
      "Aprovado o site e quitado o saldo, o domínio é publicado no nome do CONTRATANTE.",
    ],
  });

  const cidadeContrato = String(policy.empresa?.cidade || "").trim() || "Brasília/DF";
  blocos.push({
    tipo: "assinatura",
    local: cidadeContrato,
    data: dataBR(dados.data),
    partes: [
      {
        papel: "CONTRATADA",
        nome: emPF ? policy.companyName : dados.contratada,
        doc: emPF
          ? [
              // só repete o nome embaixo se ele for diferente do que já está na linha
              responsavelPF && responsavelPF !== policy.companyName ? responsavelPF : "",
              qualificacao(dados.contratadaCnpj, rotuloDoDocumento(dados.contratadaCnpj)),
            ]
              .filter(Boolean)
              .join(" — ") || undefined
          : qualificacao(dados.contratadaCnpj, rotuloDoDocumento(dados.contratadaCnpj)),
      },
      {
        papel: "CONTRATANTE",
        nome: dados.contratante,
        doc: qualificacao(dados.contratanteDoc, rotuloDoDocumento(dados.contratanteDoc)),
      },
    ],
    // Sem testemunhas: em ticket baixo elas não agregam prova — o aceite eletrônico
    // registrado (cláusula 13) é o que se usa se houver discussão. Duas linhas em branco
    // só aumentam o documento e sugerem que ele está incompleto.
  });


  // Assinatura por ÚLTIMO, depois do Anexo I.
  // Assinar antes do anexo deixa o escopo fora do que foi assinado — e é a primeira coisa
  // que um cliente insatisfeito aponta.
  return blocos;
}

/** Texto puro, para WhatsApp e para o agente colar na conversa. */
export function renderizarTexto(blocos: Bloco[]): string {
  const linhas: string[] = [];
  for (const b of blocos) {
    if (b.tipo === "titulo") {
      linhas.push("", b.texto.toUpperCase(), "");
    } else if (b.tipo === "subtitulo") {
      linhas.push("", b.texto, "");
    } else if (b.tipo === "paragrafo") {
      linhas.push(b.texto, "");
    } else if (b.tipo === "lista") {
      for (const item of b.itens) linhas.push(`- ${item}`);
      linhas.push("");
    } else if (b.tipo === "assinatura") {
      linhas.push("", `${b.local}, ${b.data}.`, "");
      for (const parte of b.partes) {
        linhas.push("_______________________________________________");
        linhas.push(parte.nome);
        if (parte.doc) linhas.push(parte.doc);
        linhas.push(parte.papel, "");
      }
      if (b.testemunhas?.length) {
        linhas.push("TESTEMUNHAS", "");
        for (const t of b.testemunhas) {
          linhas.push("_______________________________________________");
          linhas.push(t.papel, "");
        }
      }
    } else if (b.tipo === "tabela") {
      linhas.push(b.cabecalho.filter(Boolean).join(" | "));
      for (const l of b.linhas) linhas.push(l.join(" | "));
      linhas.push("");
    }
  }
  return linhas.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

export function contratoDeUmaPagina(dados: DadosDoContrato): string {
  return renderizarTexto(documentoDoContrato(dados));
}

/** Texto curto para mandar no WhatsApp antes do contrato completo. */
export function resumoDoContrato(policy: CommercialPolicy, pacote: CommercialPackage, leadId?: string): string {
  const plano = planoDePagamento(policy, pacote);
  const { chave } = chavePixPara(policy, leadId);
  const linhas = [
    "Antes de começar, o combinado em 5 linhas:",
    "",
    `• ${pacote.name}: ${brl(plano.total)}`,
    `• ${brl(plano.parcelas[0].valor)} agora, ${brl(plano.parcelas[1].valor)} com o site no ar`,
    `• ${policy.garantiaDias} dias de garantia depois de publicado`,
    "• o domínio passa para o seu nome ao final",
  ];
  if (!chave) linhas.push("", "Te mando o contrato de uma página para você ler antes de qualquer pagamento.");
  return linhas.join("\n");
}

/** Só para simulação: o contrato de teste não pode vazar para lead real. */
export function ehContratoDeTeste(leadId?: string): boolean {
  return Boolean(leadId && ehLeadDeSimulacao(leadId));
}
